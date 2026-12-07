import express from 'express';
import { getEnv, createDefaultGraphConfig, createDefaultStrategyConfig } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import {
  createPgPool,
  createRedisClient,
  GraphConfigRepository,
  MemoryRepository,
  RecommendationRepository,
  StrategyConfigRepository,
  TraceRepository,
} from '@trading-agent/database';
import {
  LANGGRAPH_REDIS_CHANNELS,
  REDIS_CHANNELS,
  type GraphRoutingConfig,
  type MarketContext,
  type StrategyConfig,
} from '@trading-agent/shared-types';
import { MultiAgentOrchestrator } from './pipeline.js';

export { MultiAgentOrchestrator } from './pipeline.js';
export { evaluateProbability, aggregateCategoryScores } from './engines/probabilityEngine.js';
export { ExecutionAgent } from './agents/executionAndReasoning.js';

async function startService() {
  const env = getEnv();
  const logger = createLogger('ai-orchestrator');
  const metrics = createServiceMetrics('ai-orchestrator');
  const pool = createPgPool();
  const redis = createRedisClient();
  const redisSub = createRedisClient();
  const configRepo = new StrategyConfigRepository(pool, redis);
  const graphConfigRepo = new GraphConfigRepository(pool, redis);
  const memoryRepo = new MemoryRepository(pool, redis);
  const recRepo = new RecommendationRepository(pool);
  const traceRepo = new TraceRepository(pool);

  const orchestrator = new MultiAgentOrchestrator(undefined, undefined, memoryRepo);
  const defaultCfg = createDefaultStrategyConfig(
    orchestrator.registry.buildDefaultRuntimeConfigs(),
  );
  const defaultGraphCfg = createDefaultGraphConfig();

  await redis.connect().catch(() => logger.warn('Redis unavailable; using local config'));
  await redisSub.connect().catch(() => undefined);

  orchestrator.updateStrategyConfig(await configRepo.getActive(defaultCfg));
  orchestrator.updateGraphConfig(await graphConfigRepo.getActive(defaultGraphCfg));

  if (redisSub.status === 'ready') {
    await redisSub.subscribe(
      REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED,
      LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED,
    );
    redisSub.on('message', (channel, payload) => {
      try {
        if (channel === REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED) {
          const next = JSON.parse(payload) as StrategyConfig;
          orchestrator.updateStrategyConfig(next);
          logger.info({ configId: next.id }, 'Hot-reloaded strategy config via Pub/Sub');
        } else if (channel === LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED) {
          const nextGraph = JSON.parse(payload) as GraphRoutingConfig;
          orchestrator.updateGraphConfig(nextGraph);
          logger.info({ configId: nextGraph.id }, 'Hot-reloaded LangGraph config via Pub/Sub');
        }
      } catch (err) {
        logger.warn({ err }, 'Invalid config update message');
      }
    });
  }

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'ai-orchestrator',
      pluginsCount: orchestrator.registry.getAll().length,
    });
  });

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get('/api/internal/plugins', (_req, res) => {
    res.json({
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

  app.post('/api/internal/analyze', async (req, res) => {
    const end = metrics.latencyHistogram.startTimer({
      service: 'ai-orchestrator',
      operation: 'analyze',
    });
    try {
      const ctx = req.body as MarketContext;
      const snapshot = await orchestrator.analyze(ctx);
      metrics.eventsProcessed.inc({ service: 'ai-orchestrator', event: 'analysis_completed' });
      void recRepo.saveSnapshot(snapshot).catch(() => undefined);
      if (snapshot.graphTrace) {
        void traceRepo.saveTrace(snapshot.graphTrace).catch(() => undefined);
      }
      if (redis.status === 'ready') {
        void redis.publish(REDIS_CHANNELS.PUBSUB_ANALYSIS_READY, JSON.stringify(snapshot));
        if (snapshot.graphTrace) {
          void redis.publish(
            LANGGRAPH_REDIS_CHANNELS.PUBSUB_TRACE_EVENT,
            JSON.stringify(snapshot.graphTrace),
          );
        }
      }
      res.json(snapshot);
    } catch (err) {
      logger.error({ err }, 'Analysis failed');
      res.status(500).json({ error: (err as Error).message });
    } finally {
      end();
    }
  });

  app.listen(env.AI_ORCHESTRATOR_PORT, () => {
    logger.info(
      { port: env.AI_ORCHESTRATOR_PORT, plugins: orchestrator.registry.getAll().length },
      'AI Orchestrator listening',
    );
  });
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  void startService();
}
