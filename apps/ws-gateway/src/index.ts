import http from 'node:http';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import { createRedisClient } from '@trading-agent/database';
import { MultiAgentOrchestrator } from '@trading-agent/ai-orchestrator';
import {
  ClientSubscriptionSchema,
  LANGGRAPH_REDIS_CHANNELS,
  REDIS_CHANNELS,
  type AnalysisSnapshot,
  type GraphRoutingConfig,
  type MarketType,
  type StrategyConfig,
  type SupportedExchange,
  type Timeframe,
} from '@trading-agent/shared-types';

const env = getEnv();
const logger = createLogger('ws-gateway');
const metrics = createServiceMetrics('ws-gateway');
const orchestrator = new MultiAgentOrchestrator();

interface RoomKeyMeta {
  exchange: SupportedExchange;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
}

const clientRooms = new Map<WebSocket, Set<string>>();
const roomMeta = new Map<string, RoomKeyMeta>();

function roomId(m: RoomKeyMeta): string {
  return `${m.exchange}:${m.marketType}:${m.symbol.toUpperCase()}:${m.timeframe}`;
}

function broadcastRoom(key: string, event: string, data: unknown): void {
  const payload = JSON.stringify({ event, data, timestamp: Date.now() });
  for (const [ws, rooms] of clientRooms.entries()) {
    if (ws.readyState === WebSocket.OPEN && rooms.has(key)) {
      ws.send(payload);
    }
  }
}

async function computeAndPushRoom(
  meta: RoomKeyMeta,
  triggerType: 'tick' | 'manual' = 'tick',
): Promise<void> {
  const key = roomId(meta);
  try {
    const { fetchOfficialKlinesWithMeta, fetchOfficialFuturesMetrics } = await import(
      '@trading-agent/market-data-service'
    );

    const { candles, dataSource } = await fetchOfficialKlinesWithMeta(
      meta.exchange,
      meta.marketType,
      meta.symbol,
      meta.timeframe,
      250,
    );
    const lastPrice = candles[candles.length - 1]?.close ?? 0;
    const futures =
      meta.marketType === 'futures' && dataSource === 'live_exchange'
        ? await fetchOfficialFuturesMetrics(meta.exchange, meta.symbol, lastPrice)
        : undefined;

    const snapshot = await orchestrator.analyze(
      {
        exchange: meta.exchange,
        marketType: meta.marketType,
        symbol: meta.symbol,
        timeframe: meta.timeframe,
        dataSource,
        candles,
        futures,
      },
      false,
      triggerType,
    );

    broadcastRoom(key, 'analysis_update', snapshot);
    metrics.eventsProcessed.inc({ service: 'ws-gateway', event: 'analysis_broadcast' });
  } catch (err) {
    logger.warn({ key, err: (err as Error).message }, 'Room broadcast failed');
  }
}

async function start() {
  const app = express();
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'ws-gateway', clients: clientRooms.size });
  });
  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    clientRooms.set(ws, new Set());
    ws.send(JSON.stringify({ event: 'connected', timestamp: Date.now() }));

    ws.on('message', (raw) => {
      try {
        const msg = ClientSubscriptionSchema.parse(JSON.parse(raw.toString()));
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ event: 'pong', timestamp: Date.now() }));
          return;
        }
        if (!msg.exchange || !msg.symbol || !msg.timeframe) return;
        const meta: RoomKeyMeta = {
          exchange: msg.exchange,
          marketType: msg.marketType ?? 'futures',
          symbol: msg.symbol.toUpperCase(),
          timeframe: msg.timeframe,
        };
        const key = roomId(meta);
        const rooms = clientRooms.get(ws)!;
        if (msg.type === 'subscribe') {
          rooms.add(key);
          roomMeta.set(key, meta);
          void computeAndPushRoom(meta, 'manual');
        } else if (msg.type === 'unsubscribe') {
          rooms.delete(key);
        }
      } catch (err) {
        ws.send(JSON.stringify({ event: 'error', message: (err as Error).message }));
      }
    });

    ws.on('close', () => {
      clientRooms.delete(ws);
    });
  });

  const redisSub = createRedisClient();
  await redisSub.connect().catch(() => logger.warn('Redis unavailable for WS Pub/Sub'));
  if (redisSub.status === 'ready') {
    await redisSub.subscribe(
      REDIS_CHANNELS.PUBSUB_ANALYSIS_READY,
      REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED,
      LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED,
    );
    redisSub.on('message', (channel, payload) => {
      if (channel === REDIS_CHANNELS.PUBSUB_ANALYSIS_READY) {
        const snap = JSON.parse(payload) as AnalysisSnapshot;
        const key = `${snap.exchange}:${snap.marketType}:${snap.symbol}:${snap.timeframe}`;
        broadcastRoom(key, 'analysis_update', snap);
      } else if (channel === REDIS_CHANNELS.PUBSUB_CONFIG_UPDATED) {
        const cfg = JSON.parse(payload) as StrategyConfig;
        orchestrator.updateStrategyConfig(cfg);
        for (const ws of clientRooms.keys()) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'config_updated', data: cfg }));
          }
        }
      } else if (channel === LANGGRAPH_REDIS_CHANNELS.PUBSUB_GRAPH_CONFIG_UPDATED) {
        const gcfg = JSON.parse(payload) as GraphRoutingConfig;
        orchestrator.updateGraphConfig(gcfg);
        for (const ws of clientRooms.keys()) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'graph_config_updated', data: gcfg }));
          }
        }
      }
    });
  }

  // Periodic live refresh for active subscribed chart rooms
  setInterval(() => {
    for (const [key, meta] of roomMeta.entries()) {
      const hasListeners = Array.from(clientRooms.values()).some((set) => set.has(key));
      if (hasListeners) {
        void computeAndPushRoom(meta);
      } else {
        roomMeta.delete(key);
      }
    }
  }, 5000);

  server.listen(env.WS_PORT, () => {
    logger.info({ port: env.WS_PORT }, 'WebSocket Gateway listening');
  });
}

void start();
