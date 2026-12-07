import { randomUUID } from 'node:crypto';
import express from 'express';
import { Worker } from 'bullmq';
import { getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import { createPgPool, createRedisClient } from '@trading-agent/database';
import {
  REDIS_CHANNELS,
  type MarketType,
  type OHLCVCandle,
  type SentimentMetrics,
  type SupportedExchange,
  type Timeframe,
} from '@trading-agent/shared-types';
import { runBacktestSimulation } from './backtester.js';

export { runBacktestSimulation } from './backtester.js';

const env = getEnv();
const logger = createLogger('worker-service');
const metrics = createServiceMetrics('worker-service');
const pool = createPgPool();

let latestSentiment: SentimentMetrics = {
  fearGreedIndex: 55,
  newsScore: 54,
  socialScore: 52,
  whaleNetFlowUsd: 12_000_000,
  exchangeNetInflowUsd: -8_500_000,
  stablecoinNetFlowUsd: 18_000_000,
  upcomingHighImpactEvent: false,
  headlines: [],
  timestamp: Date.now(),
};

async function refreshSentiment(): Promise<SentimentMetrics> {
  try {
    const res = await fetch(env.FEAR_GREED_API_URL, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ value: string }> };
      const fg = Number(json.data?.[0]?.value ?? 55);
      latestSentiment = { ...latestSentiment, fearGreedIndex: fg, timestamp: Date.now() };
    }
  } catch {
    // Keep cached fallback when offline
  }
  return latestSentiment;
}

async function startService() {
  const redis = createRedisClient();
  await redis.connect().catch(() => logger.warn('Redis unavailable for BullMQ workers'));

  if (redis.status === 'ready') {
    new Worker(
      REDIS_CHANNELS.QUEUE_BACKTEST,
      async (job) => {
        const data = job.data as {
          id?: string;
          exchange: SupportedExchange;
          marketType: MarketType;
          symbol: string;
          timeframe: Timeframe;
          candles: OHLCVCandle[];
        };
        const result = await runBacktestSimulation(data);
        const runId = data.id ?? randomUUID();
        await pool
          .query(
            `INSERT INTO backtest_runs (id, exchange, symbol, timeframe, start_ts, end_ts, config_snapshot, metrics, trades, status)
             VALUES ($1, $2, $3, $4, NOW(), NOW(), '{}'::jsonb, $5::jsonb, $6::jsonb, 'completed')`,
            [
              runId,
              data.exchange,
              data.symbol,
              data.timeframe,
              JSON.stringify(result.metrics),
              JSON.stringify(result.trades),
            ],
          )
          .catch(() => undefined);
        metrics.eventsProcessed.inc({ service: 'worker-service', event: 'backtest_completed' });
        return result;
      },
      { connection: redis },
    );

    new Worker(
      REDIS_CHANNELS.QUEUE_NEWS_SYNC,
      async () => refreshSentiment(),
      { connection: redis },
    );
  }

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'worker-service' });
  });

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get('/api/internal/sentiment', async (_req, res) => {
    res.json(await refreshSentiment());
  });

  app.post('/api/internal/backtest', async (req, res) => {
    const result = await runBacktestSimulation(req.body);
    res.json(result);
  });

  app.listen(env.WORKER_PORT, () => {
    logger.info({ port: env.WORKER_PORT }, 'Worker Service listening');
  });
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  void startService();
}
