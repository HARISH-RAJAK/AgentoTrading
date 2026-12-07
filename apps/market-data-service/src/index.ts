import express from 'express';
import { getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import { CandleRepository, createPgPool, createRedisClient } from '@trading-agent/database';
import {
  MarketTypeSchema,
  REDIS_CHANNELS,
  SupportedExchangeSchema,
  TimeframeSchema,
} from '@trading-agent/shared-types';
import { fetchOfficialFuturesMetrics, fetchOfficialKlinesWithMeta } from './connectors.js';
import { OfficialExchangeStreamManager } from './wsStreams.js';

export {
  fetchOfficialFuturesMetrics,
  fetchOfficialKlines,
  fetchOfficialKlinesWithMeta,
  generateDeterministicSeedCandles,
} from './connectors.js';

const env = getEnv();
const logger = createLogger('market-data-service');
const metrics = createServiceMetrics('market-data-service');
const pool = createPgPool();
const redis = createRedisClient();
const candleRepo = new CandleRepository(pool);
const streamManager = new OfficialExchangeStreamManager();

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'market-data-service' });
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', metrics.registry.contentType);
  res.send(await metrics.registry.metrics());
});

app.get('/api/internal/market', async (req, res) => {
  const exchange = SupportedExchangeSchema.parse(req.query.exchange ?? 'binance');
  const marketType = MarketTypeSchema.parse(req.query.marketType ?? 'futures');
  const symbol = String(req.query.symbol ?? 'BTCUSDT').toUpperCase();
  const timeframe = TimeframeSchema.parse(req.query.timeframe ?? '15m');
  const limit = Math.min(Number(req.query.limit ?? 250), 1000);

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

  if (redis.status === 'ready') {
    streamManager.subscribe(exchange, marketType, symbol, timeframe, (ex, mt, sym, tf, candle) => {
      metrics.eventsProcessed.inc({ service: 'market-data-service', event: 'ws_candle' });
      void redis.xadd(
        REDIS_CHANNELS.STREAM_CANDLES,
        'MAXLEN',
        '~',
        '5000',
        '*',
        'payload',
        JSON.stringify({ exchange: ex, marketType: mt, symbol: sym, timeframe: tf, candle }),
      );
      if (candle.isClosed) {
        void candleRepo.upsertCandles(ex, mt, sym, tf, [candle]).catch(() => undefined);
      }
    });
  }

  res.json({ exchange, marketType, symbol, timeframe, dataSource, candles, futures });
});

async function start() {
  await redis.connect().catch(() => {
    logger.warn('Redis unavailable at startup; running HTTP market data mode');
  });
  app.listen(env.MARKET_DATA_PORT, () => {
    logger.info({ port: env.MARKET_DATA_PORT }, 'Market Data Service listening');
  });
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  void start();
}
