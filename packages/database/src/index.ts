import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { getEnv } from '@trading-agent/config';
import { createLogger } from '@trading-agent/logger';
import type {
  AnalysisSnapshot,
  GraphExecutionTrace,
  GraphRoutingConfig,
  MemoryLesson,
  OHLCVCandle,
  RAGDocumentChunk,
  StrategyConfig,
  SupportedExchange,
  MarketType,
  Timeframe,
} from '@trading-agent/shared-types';

const logger = createLogger('database');

export function createPgPool(connectionString = getEnv().DATABASE_URL): Pool {
  const pool = new Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  pool.on('error', (err) => {
    logger.error({ err }, 'Unexpected PostgreSQL pool error');
  });
  return pool;
}

export function createRedisClient(redisUrl = getEnv().REDIS_URL): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  });
  client.on('error', (err) => {
    logger.warn({ err: err.message }, 'Redis connection error');
  });
  return client;
}

export async function runMigrations(pool: Pool): Promise<void> {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const schemaPath = path.resolve(dir, 'schema.sql');
  const fallbackSrcPath = path.resolve(dir, '../src/schema.sql');
  const sqlPath = fs.existsSync(schemaPath) ? schemaPath : fallbackSrcPath;
  const sql = fs.readFileSync(sqlPath, 'utf-8');
  await pool.query(sql);
  logger.info('Database schema migration verified');
}

export class StrategyConfigRepository {
  constructor(
    private readonly pool: Pool,
    private readonly redis?: Redis,
  ) {}

  private readonly cacheKey = 'config:strategy:active';

  async getActive(fallback: StrategyConfig): Promise<StrategyConfig> {
    if (this.redis && this.redis.status === 'ready') {
      const cached = await this.redis.get(this.cacheKey);
      if (cached) {
        return JSON.parse(cached) as StrategyConfig;
      }
    }

    try {
      const res = await this.pool.query<{ config_json: StrategyConfig }>(
        'SELECT config_json FROM strategy_configs WHERE is_active = TRUE ORDER BY updated_at DESC LIMIT 1',
      );
      if (res.rows[0]?.config_json) {
        const cfg = res.rows[0].config_json;
        if (this.redis && this.redis.status === 'ready') {
          await this.redis.set(this.cacheKey, JSON.stringify(cfg), 'EX', 300);
        }
        return cfg;
      }
    } catch (err) {
      logger.warn({ err }, 'Failed reading strategy_configs from DB; using fallback');
    }

    return fallback;
  }

  async save(config: StrategyConfig, updatedBy = 'system'): Promise<StrategyConfig> {
    const next: StrategyConfig = {
      ...config,
      updatedAt: new Date().toISOString(),
    };
    await this.pool.query(
      `INSERT INTO strategy_configs (id, name, is_active, config_json, updated_by, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         is_active = EXCLUDED.is_active,
         config_json = EXCLUDED.config_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()`,
      [next.id, next.name, next.isActive, JSON.stringify(next), updatedBy],
    );

    if (this.redis && this.redis.status === 'ready') {
      await this.redis.set(this.cacheKey, JSON.stringify(next), 'EX', 300);
    }
    return next;
  }
}

export class CandleRepository {
  constructor(private readonly pool: Pool) {}

  async upsertCandles(
    exchange: SupportedExchange,
    marketType: MarketType,
    symbol: string,
    timeframe: Timeframe,
    candles: OHLCVCandle[],
  ): Promise<number> {
    if (candles.length === 0) return 0;

    const values: unknown[] = [];
    const placeholders: string[] = [];

    candles.forEach((c, idx) => {
      const base = idx * 11;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, to_timestamp($${base + 5}::double precision / 1000.0), $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11})`,
      );
      values.push(
        exchange,
        marketType,
        symbol.toUpperCase(),
        timeframe,
        c.timestamp,
        c.open,
        c.high,
        c.low,
        c.close,
        c.volume,
        c.takerBuyVolume ?? null,
      );
    });

    await this.pool.query(
      `INSERT INTO ohlcv_candles (exchange, market_type, symbol, timeframe, ts, open, high, low, close, volume, taker_buy_volume)
       VALUES ${placeholders.join(', ')}
       ON CONFLICT (exchange, market_type, symbol, timeframe, ts) DO UPDATE SET
         high = GREATEST(ohlcv_candles.high, EXCLUDED.high),
         low = LEAST(ohlcv_candles.low, EXCLUDED.low),
         close = EXCLUDED.close,
         volume = EXCLUDED.volume,
         taker_buy_volume = COALESCE(EXCLUDED.taker_buy_volume, ohlcv_candles.taker_buy_volume)`,
      values,
    );
    return candles.length;
  }

  async getCandles(
    exchange: SupportedExchange,
    marketType: MarketType,
    symbol: string,
    timeframe: Timeframe,
    limit = 500,
  ): Promise<OHLCVCandle[]> {
    const res = await this.pool.query<{
      ts: Date;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      taker_buy_volume: number | null;
    }>(
      `SELECT ts, open, high, low, close, volume, taker_buy_volume
       FROM ohlcv_candles
       WHERE exchange = $1 AND market_type = $2 AND symbol = $3 AND timeframe = $4
       ORDER BY ts DESC
       LIMIT $5`,
      [exchange, marketType, symbol.toUpperCase(), timeframe, limit],
    );

    return res.rows
      .reverse()
      .map((r) => ({
        timestamp: new Date(r.ts).getTime(),
        open: Number(r.open),
        high: Number(r.high),
        low: Number(r.low),
        close: Number(r.close),
        volume: Number(r.volume),
        takerBuyVolume: r.taker_buy_volume !== null ? Number(r.taker_buy_volume) : undefined,
        isClosed: true,
      }));
  }
}

export class RecommendationRepository {
  constructor(private readonly pool: Pool) {}

  async saveSnapshot(snapshot: AnalysisSnapshot): Promise<void> {
    await this.pool.query(
      `INSERT INTO recommendations (
        id, exchange, market_type, symbol, timeframe, action, confidence,
        entry_price, stop_loss, take_profits, risk_reward_ratio,
        category_scores, feature_vector, reasoning
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12::jsonb, $13::jsonb, $14::jsonb)
      ON CONFLICT (id) DO NOTHING`,
      [
        snapshot.id,
        snapshot.exchange,
        snapshot.marketType,
        snapshot.symbol,
        snapshot.timeframe,
        snapshot.probability.action,
        snapshot.probability.overallConfidence,
        snapshot.riskPlan.suggestedEntry,
        snapshot.riskPlan.stopLoss,
        JSON.stringify(snapshot.riskPlan.takeProfits),
        snapshot.riskPlan.riskRewardRatio,
        JSON.stringify(snapshot.probability.categoryScores),
        JSON.stringify(snapshot.features),
        JSON.stringify(snapshot.reasoning),
      ],
    );
  }

  async getRecent(symbol?: string, limit = 50): Promise<Array<Record<string, unknown>>> {
    const res = symbol
      ? await this.pool.query(
          'SELECT * FROM recommendations WHERE symbol = $1 ORDER BY created_at DESC LIMIT $2',
          [symbol.toUpperCase(), limit],
        )
      : await this.pool.query('SELECT * FROM recommendations ORDER BY created_at DESC LIMIT $1', [
          limit,
        ]);
    return res.rows;
  }
}

export class GraphConfigRepository {
  constructor(
    private readonly pool: Pool,
    private readonly redis?: Redis,
  ) {}

  private readonly cacheKey = 'config:graph:active';

  async getActive(fallback: GraphRoutingConfig): Promise<GraphRoutingConfig> {
    if (this.redis && this.redis.status === 'ready') {
      const cached = await this.redis.get(this.cacheKey);
      if (cached) return JSON.parse(cached) as GraphRoutingConfig;
    }
    try {
      const res = await this.pool.query<{ config_json: GraphRoutingConfig }>(
        'SELECT config_json FROM graph_configs WHERE is_active = TRUE ORDER BY updated_at DESC LIMIT 1',
      );
      if (res.rows[0]?.config_json) {
        const cfg = res.rows[0].config_json;
        if (this.redis && this.redis.status === 'ready') {
          await this.redis.set(this.cacheKey, JSON.stringify(cfg), 'EX', 300);
        }
        return cfg;
      }
    } catch (err) {
      logger.warn({ err }, 'Failed reading graph_configs; using fallback');
    }
    return fallback;
  }

  async save(config: GraphRoutingConfig, updatedBy = 'system'): Promise<GraphRoutingConfig> {
    const next: GraphRoutingConfig = { ...config, updatedAt: new Date().toISOString() };
    await this.pool.query(
      `INSERT INTO graph_configs (id, name, is_active, config_json, updated_by, updated_at)
       VALUES ($1, $2, TRUE, $3::jsonb, $4, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         config_json = EXCLUDED.config_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()`,
      [next.id, next.name, JSON.stringify(next), updatedBy],
    );
    if (this.redis && this.redis.status === 'ready') {
      await this.redis.set(this.cacheKey, JSON.stringify(next), 'EX', 300);
    }
    return next;
  }
}

export class MemoryRepository {
  constructor(
    private readonly pool: Pool,
    private readonly redis?: Redis,
  ) {}

  async saveLesson(lesson: MemoryLesson): Promise<void> {
    await this.pool.query(
      `INSERT INTO memory_lessons (id, symbol, timeframe, regime, action, outcome, realized_rr, lesson)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        lesson.id,
        lesson.symbol.toUpperCase(),
        lesson.timeframe,
        lesson.regime,
        lesson.action,
        lesson.outcome,
        lesson.realizedRr,
        lesson.lesson,
      ],
    );
  }

  async getRecentLessons(symbol: string, limit = 10): Promise<MemoryLesson[]> {
    const res = await this.pool.query<{
      id: string;
      symbol: string;
      timeframe: string;
      regime: string;
      action: string;
      outcome: 'win' | 'loss' | 'breakeven';
      realized_rr: number;
      lesson: string;
      created_at: Date;
    }>(
      'SELECT * FROM memory_lessons WHERE symbol = $1 ORDER BY created_at DESC LIMIT $2',
      [symbol.toUpperCase(), limit],
    );
    return res.rows.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      timeframe: r.timeframe,
      regime: r.regime,
      action: r.action,
      outcome: r.outcome,
      realizedRr: Number(r.realized_rr),
      lesson: r.lesson,
      createdAt: new Date(r.created_at).getTime(),
    }));
  }

  async setSessionNotes(threadId: string, notes: string[]): Promise<void> {
    if (this.redis && this.redis.status === 'ready') {
      await this.redis.set(`memory:short:${threadId}`, JSON.stringify(notes.slice(-20)), 'EX', 3600 * 12);
    }
  }

  async getSessionNotes(threadId: string): Promise<string[]> {
    if (this.redis && this.redis.status === 'ready') {
      const raw = await this.redis.get(`memory:short:${threadId}`);
      if (raw) return JSON.parse(raw) as string[];
    }
    return [];
  }
}

export class KnowledgeRepository {
  constructor(private readonly pool: Pool) {}

  async upsertChunk(chunk: RAGDocumentChunk, embedding?: number[]): Promise<void> {
    await this.pool.query(
      `INSERT INTO knowledge_chunks (id, domain, title, tags, content, embedding_json)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         tags = EXCLUDED.tags,
         content = EXCLUDED.content,
         embedding_json = COALESCE(EXCLUDED.embedding_json, knowledge_chunks.embedding_json)`,
      [
        chunk.id,
        chunk.domain,
        chunk.title,
        JSON.stringify(chunk.tags),
        chunk.content,
        embedding ? JSON.stringify(embedding) : null,
      ],
    );
  }

  async listChunks(domain?: string): Promise<RAGDocumentChunk[]> {
    const res = domain
      ? await this.pool.query('SELECT id, domain, title, tags, content, created_at FROM knowledge_chunks WHERE domain = $1', [domain])
      : await this.pool.query('SELECT id, domain, title, tags, content, created_at FROM knowledge_chunks');
    return res.rows.map((r: Record<string, unknown>) => ({
      id: String(r.id),
      domain: r.domain as RAGDocumentChunk['domain'],
      title: String(r.title),
      tags: (r.tags as string[]) ?? [],
      content: String(r.content),
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : undefined,
    }));
  }
}

export class TraceRepository {
  constructor(private readonly pool: Pool) {}

  async saveTrace(trace: GraphExecutionTrace): Promise<void> {
    await this.pool.query(
      `INSERT INTO execution_traces (run_id, thread_id, trigger_type, reflection_count, critic_verdict, total_duration_ms, trace_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (run_id) DO NOTHING`,
      [
        trace.runId,
        trace.threadId,
        trace.triggerType,
        trace.reflectionCount,
        trace.criticVerdict,
        trace.totalDurationMs,
        JSON.stringify(trace),
      ],
    );
  }
}
