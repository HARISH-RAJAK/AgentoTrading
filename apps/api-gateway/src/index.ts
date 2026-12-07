import { randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createDefaultGraphConfig, createDefaultStrategyConfig, getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import {
  createPgPool,
  createRedisClient,
  GraphConfigRepository,
  KnowledgeRepository,
  MemoryRepository,
  RecommendationRepository,
  runMigrations,
  StrategyConfigRepository,
  TraceRepository,
} from '@trading-agent/database';
import { MultiAgentOrchestrator } from '@trading-agent/ai-orchestrator';
import { answerChatWithLangChain, sharedRagStore } from '@trading-agent/llm-service';
import {
  GraphRoutingConfigSchema,
  LANGGRAPH_REDIS_CHANNELS,
  MarketTypeSchema,
  REDIS_CHANNELS,
  SupportedExchangeSchema,
  TimeframeSchema,
  type GraphExecutionTrace,
  type GraphRoutingConfig,
  type ScoringDimension,
  type StrategyConfig,
} from '@trading-agent/shared-types';
import { authenticateOptional, requireAuth, requireRole, signTokens } from './auth.js';

const env = getEnv();
const logger = createLogger('api-gateway');
const metrics = createServiceMetrics('api-gateway');
const pool = createPgPool();
const redis = createRedisClient();
const configRepo = new StrategyConfigRepository(pool, redis);
const graphConfigRepo = new GraphConfigRepository(pool, redis);
const knowledgeRepo = new KnowledgeRepository(pool);
const memoryRepo = new MemoryRepository(pool, redis);
const recRepo = new RecommendationRepository(pool);
const traceRepo = new TraceRepository(pool);
const orchestrator = new MultiAgentOrchestrator(undefined, undefined, memoryRepo);

let activeConfig: StrategyConfig = createDefaultStrategyConfig(
  orchestrator.registry.buildDefaultRuntimeConfigs(),
);
let activeGraphConfig: GraphRoutingConfig = createDefaultGraphConfig();
const recentTraces: GraphExecutionTrace[] = [];

// Demo/in-memory user store backed by Postgres when available
const localUsers = new Map<string, { id: string; email: string; passwordHash: string; role: 'admin' | 'trader' | 'viewer' }>();

function hashPassword(password: string): string {
  const salt = 'trading-agent-salt';
  return scryptSync(password, salt, 32).toString('hex');
}

function verifyPassword(password: string, hash: string): boolean {
  const derived = scryptSync(password, 'trading-agent-salt', 32);
  const target = Buffer.from(hash, 'hex');
  return derived.length === target.length && timingSafeEqual(derived, target);
}

localUsers.set('admin@trading-ai.local', {
  id: randomUUID(),
  email: 'admin@trading-ai.local',
  passwordHash: hashPassword('Admin123!'),
  role: 'admin',
});

async function getMarketSnapshot(
  exchange: z.infer<typeof SupportedExchangeSchema>,
  marketType: z.infer<typeof MarketTypeSchema>,
  symbol: string,
  timeframe: z.infer<typeof TimeframeSchema>,
  limit = 250,
) {
  const mdsUrl = `${env.MARKET_DATA_SERVICE_URL}/api/internal/market?exchange=${exchange}&marketType=${marketType}&symbol=${symbol}&timeframe=${timeframe}&limit=${limit}`;
  try {
    const res = await fetch(mdsUrl, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      return (await res.json()) as {
        dataSource?: 'live_exchange' | 'synthetic_fallback';
        candles: never[];
        futures?: never;
      };
    }
  } catch {
    // Fallback to direct official connector if standalone
  }
  const { fetchOfficialKlinesWithMeta, fetchOfficialFuturesMetrics } = await import(
    '@trading-agent/market-data-service'
  );
  const { candles, dataSource } = await fetchOfficialKlinesWithMeta(
    exchange,
    marketType,
    symbol,
    timeframe,
    limit,
  );
  const lastPrice = candles[candles.length - 1]?.close ?? 0;
  const futures =
    marketType === 'futures' && dataSource === 'live_exchange'
      ? await fetchOfficialFuturesMetrics(exchange, symbol, lastPrice)
      : undefined;
  return { dataSource, candles, futures };
}

export function createApiApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',') }));
  app.use(express.json({ limit: '4mb' }));
  app.use(
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.RATE_LIMIT_MAX_REQUESTS,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  app.use(authenticateOptional);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'api-gateway' });
  });

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get('/api/docs.json', (_req, res) => {
    res.json({
      openapi: '3.0.3',
      info: { title: 'Multi-Agent AI Trading Assistant API', version: '1.0.0' },
      paths: {
        '/api/v1/analysis/{exchange}/{marketType}/{symbol}/{timeframe}': { get: { summary: 'Run full multi-agent analysis' } },
        '/api/v1/config/strategy': { get: { summary: 'Get active strategy config' }, put: { summary: 'Update strategy config' } },
        '/api/v1/config/weights': { put: { summary: 'Update live scoring category weights' } },
        '/api/v1/config/algorithms/{id}': { put: { summary: 'Toggle or tune an algorithm plugin' } },
        '/api/v1/ai/chat': { post: { summary: 'Ask the Chief Reasoning Agent' } },
        '/api/v1/backtests': { post: { summary: 'Run historical backtest' } },
        '/api/v1/learning/metrics': { get: { summary: 'Get Learning Agent performance stats' } },
      },
    });
  });

  // --- Auth & RBAC ---
  app.post('/api/v1/auth/login', (req, res) => {
    const schema = z.object({ email: z.string().email(), password: z.string().min(6) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const user = localUsers.get(parsed.data.email.toLowerCase());
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    const tokens = signTokens({ sub: user.id, email: user.email, role: user.role });
    res.json({ user: { id: user.id, email: user.email, role: user.role }, ...tokens });
  });

  app.post('/api/v1/auth/register', (req, res) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(6),
      role: z.enum(['trader', 'viewer']).default('trader'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    if (localUsers.has(email)) {
      res.status(409).json({ error: 'User already exists' });
      return;
    }
    const user = {
      id: randomUUID(),
      email,
      passwordHash: hashPassword(parsed.data.password),
      role: parsed.data.role,
    };
    localUsers.set(email, user);
    const tokens = signTokens({ sub: user.id, email: user.email, role: user.role });
    res.status(201).json({ user: { id: user.id, email: user.email, role: user.role }, ...tokens });
  });

  // --- Live Analysis ---
  app.get('/api/v1/analysis/:exchange/:marketType/:symbol/:timeframe', async (req, res) => {
    const end = metrics.latencyHistogram.startTimer({ service: 'api-gateway', operation: 'analysis' });
    try {
      const exchange = SupportedExchangeSchema.parse(req.params.exchange);
      const marketType = MarketTypeSchema.parse(req.params.marketType);
      const symbol = String(req.params.symbol).toUpperCase();
      const timeframe = TimeframeSchema.parse(req.params.timeframe);

      const { dataSource, candles, futures } = await getMarketSnapshot(
        exchange,
        marketType,
        symbol,
        timeframe,
      );
      orchestrator.updateStrategyConfig(activeConfig);
      orchestrator.updateGraphConfig(activeGraphConfig);
      const snapshot = await orchestrator.analyze({
        exchange,
        marketType,
        symbol,
        timeframe,
        dataSource,
        candles,
        futures,
      });

      metrics.eventsProcessed.inc({ service: 'api-gateway', event: 'analysis_served' });
      void recRepo.saveSnapshot(snapshot).catch(() => undefined);
      if (snapshot.graphTrace) {
        recentTraces.unshift(snapshot.graphTrace);
        if (recentTraces.length > 30) recentTraces.pop();
        void traceRepo.saveTrace(snapshot.graphTrace).catch(() => undefined);
      }
      if (redis.status === 'ready') {
        void redis.publish(REDIS_CHANNELS.PUBSUB_ANALYSIS_READY, JSON.stringify(snapshot));
      }

      res.json(snapshot);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    } finally {
      end();
    }
  });

  // --- Dynamic Strategy Config / Live Weights / Algorithm Tuning ---
  app.get('/api/v1/config/strategy', (_req, res) => {
    res.json({
      config: activeConfig,
      plugins: orchestrator.registry.getAll().map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        description: p.description,
        defaultParams: p.defaultParams,
        defaultThresholds: p.defaultThresholds,
      })),
    });
  });

  app.put('/api/v1/config/weights', async (req, res) => {
    const schema = z.record(z.number().min(0).max(100));
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const nextWeights = { ...activeConfig.weights };
    for (const [k, v] of Object.entries(parsed.data)) {
      if (k in nextWeights) {
        nextWeights[k as ScoringDimension] = v;
      }
    }
    activeConfig = {
      ...activeConfig,
      weights: nextWeights,
      updatedAt: new Date().toISOString(),
    };
    orchestrator.updateStrategyConfig(activeConfig);
    await configRepo.save(activeConfig, 'api').catch(() => undefined);
    if (redis.status === 'ready') {
      await redis.publish(REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED, JSON.stringify(activeConfig));
    }
    res.json({ config: activeConfig });
  });

  app.put('/api/v1/config/algorithms/:id', async (req, res) => {
    const id = req.params.id;
    const schema = z.object({
      enabled: z.boolean().optional(),
      priority: z.number().min(0.1).max(5).optional(),
      confidenceMultiplier: z.number().min(0.1).max(3).optional(),
      thresholds: z.record(z.number()).optional(),
      params: z.record(z.union([z.number(), z.boolean(), z.string()])).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const current = activeConfig.algorithms[id] ?? {
      enabled: true,
      priority: 1,
      confidenceMultiplier: 1,
      thresholds: {},
      params: {},
    };
    activeConfig = {
      ...activeConfig,
      algorithms: {
        ...activeConfig.algorithms,
        [id]: {
          enabled: parsed.data.enabled ?? current.enabled,
          priority: parsed.data.priority ?? current.priority,
          confidenceMultiplier: parsed.data.confidenceMultiplier ?? current.confidenceMultiplier,
          thresholds: { ...current.thresholds, ...(parsed.data.thresholds ?? {}) },
          params: { ...current.params, ...(parsed.data.params ?? {}) },
        },
      },
      updatedAt: new Date().toISOString(),
    };
    orchestrator.updateStrategyConfig(activeConfig);
    await configRepo.save(activeConfig, 'api').catch(() => undefined);
    if (redis.status === 'ready') {
      await redis.publish(REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED, JSON.stringify(activeConfig));
    }
    res.json({ algorithmId: id, config: activeConfig.algorithms[id] });
  });

  app.put('/api/v1/config/strategy', requireAuth, requireRole('admin', 'trader'), async (req, res) => {
    const body = req.body as Partial<StrategyConfig>;
    activeConfig = {
      ...activeConfig,
      ...body,
      updatedAt: new Date().toISOString(),
    };
    orchestrator.updateStrategyConfig(activeConfig);
    await configRepo.save(activeConfig, 'api').catch(() => undefined);
    if (redis.status === 'ready') {
      await redis.publish(REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED, JSON.stringify(activeConfig));
    }
    res.json({ config: activeConfig });
  });

  // --- LangGraph Routing Config, Nodes, RAG & Execution Traces ---
  app.get('/api/v1/config/graph', (_req, res) => {
    res.json({ graphConfig: activeGraphConfig });
  });

  app.put('/api/v1/config/graph', async (req, res) => {
    const parsed = GraphRoutingConfigSchema.safeParse({
      ...activeGraphConfig,
      ...(req.body as Record<string, unknown>),
      updatedAt: new Date().toISOString(),
    });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    activeGraphConfig = parsed.data;
    orchestrator.updateGraphConfig(activeGraphConfig);
    await graphConfigRepo.save(activeGraphConfig, 'api').catch(() => undefined);
    if (redis.status === 'ready') {
      await redis.publish(
        LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED,
        JSON.stringify(activeGraphConfig),
      );
    }
    res.json({ graphConfig: activeGraphConfig });
  });

  app.put('/api/v1/config/graph/nodes/:nodeId', async (req, res) => {
    const nodeId = req.params.nodeId;
    const existing = activeGraphConfig.nodes[nodeId];
    if (!existing) {
      res.status(404).json({ error: `Unknown graph node: ${nodeId}` });
      return;
    }
    const patchSchema = z.object({
      enabled: z.boolean().optional(),
      priority: z.number().min(1).max(100).optional(),
      parallelGroup: z.number().int().min(1).max(10).optional(),
      timeoutMs: z.number().int().min(50).max(30_000).optional(),
      retries: z.number().int().min(0).max(3).optional(),
      profile: z
        .object({
          role: z.string().optional(),
          goal: z.string().optional(),
          backstory: z.string().optional(),
          verbose: z.boolean().optional(),
        })
        .optional(),
    });
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    activeGraphConfig = {
      ...activeGraphConfig,
      nodes: {
        ...activeGraphConfig.nodes,
        [nodeId]: {
          ...existing,
          enabled: parsed.data.enabled ?? existing.enabled,
          priority: parsed.data.priority ?? existing.priority,
          parallelGroup: parsed.data.parallelGroup ?? existing.parallelGroup,
          timeoutMs: parsed.data.timeoutMs ?? existing.timeoutMs,
          retries: parsed.data.retries ?? existing.retries,
          profile: {
            ...existing.profile,
            ...(parsed.data.profile ?? {}),
          },
        },
      },
      updatedAt: new Date().toISOString(),
    };
    orchestrator.updateGraphConfig(activeGraphConfig);
    await graphConfigRepo.save(activeGraphConfig, 'api').catch(() => undefined);
    if (redis.status === 'ready') {
      await redis.publish(
        LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED,
        JSON.stringify(activeGraphConfig),
      );
    }
    res.json({ nodeId, node: activeGraphConfig.nodes[nodeId], graphConfig: activeGraphConfig });
  });

  app.get('/api/v1/rag/documents', (_req, res) => {
    res.json({ documents: sharedRagStore.listDocuments() });
  });

  app.post('/api/v1/rag/documents', async (req, res) => {
    const schema = z.object({
      domain: z.enum(['smc', 'ict', 'wyckoff', 'dow_theory', 'risk_management', 'custom']).default('custom'),
      title: z.string().min(2),
      tags: z.array(z.string()).default([]),
      content: z.string().min(10),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const chunk = sharedRagStore.addDocument(parsed.data);
    await knowledgeRepo.upsertChunk(chunk).catch(() => undefined);
    res.status(201).json({ document: chunk });
  });

  app.get('/api/v1/traces', (_req, res) => {
    res.json({ traces: recentTraces });
  });

  // --- AI Chat ---
  app.post('/api/v1/ai/chat', async (req, res) => {
    try {
      const llmRes = await fetch(`${env.LLM_SERVICE_URL}/api/internal/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(8000),
      });
      if (llmRes.ok) {
        res.json(await llmRes.json());
        return;
      }
    } catch {
      // Direct in-process LangChain + RAG fallback
    }
    res.json(await answerChatWithLangChain(req.body));
  });

  // --- Backtesting ---
  app.post('/api/v1/backtests', async (req, res) => {
    try {
      const exchange = SupportedExchangeSchema.parse(req.body.exchange ?? 'binance');
      const marketType = MarketTypeSchema.parse(req.body.marketType ?? 'futures');
      const symbol = String(req.body.symbol ?? 'BTCUSDT').toUpperCase();
      const timeframe = TimeframeSchema.parse(req.body.timeframe ?? '15m');
      const limit = Math.min(1000, Math.max(200, Number(req.body.limit ?? 600)));
      const { dataSource, candles } = await getMarketSnapshot(
        exchange,
        marketType,
        symbol,
        timeframe,
        limit,
      );

      const { runBacktestSimulation } = await import('@trading-agent/worker-service');

      const report = await runBacktestSimulation({
        exchange,
        marketType,
        symbol,
        timeframe,
        candles,
        config: activeConfig,
      });
      res.json({
        dataSource: dataSource ?? 'live_exchange',
        candleCount: candles.length,
        metrics: report.metrics,
        trades: report.trades.slice(-15),
        equityCurve: report.equityCurve,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Learning & History ---
  app.get('/api/v1/learning/metrics', async (req, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
    const recent = await recRepo.getRecent(symbol, 30).catch(() => []);
    res.json({
      recentRecommendations: recent,
      summary: {
        evaluatedSignals: recent.length,
        note: 'Connect PostgreSQL & run live market tracking to accumulate realized trade outcomes.',
      },
    });
  });

  return app;
}

async function startServer() {
  await redis.connect().catch(() => logger.warn('Redis unavailable; using in-memory config'));
  await runMigrations(pool).catch(() => logger.warn('Postgres unavailable; running stateless mode'));
  activeConfig = await configRepo.getActive(activeConfig);
  activeGraphConfig = await graphConfigRepo.getActive(activeGraphConfig);
  const app = createApiApp();
  app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT }, 'API Gateway listening');
  });
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  void startServer();
}
