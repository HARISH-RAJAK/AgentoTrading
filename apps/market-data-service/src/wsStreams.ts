import WebSocket from 'ws';
import type {
  MarketType,
  OHLCVCandle,
  SupportedExchange,
  Timeframe,
} from '@trading-agent/shared-types';
import { createLogger } from '@trading-agent/logger';
import { normalizeSymbolForExchange } from './connectors.js';

const logger = createLogger('ws-streams');

export type CandleTickHandler = (
  exchange: SupportedExchange,
  marketType: MarketType,
  symbol: string,
  timeframe: Timeframe,
  candle: OHLCVCandle,
) => void;

export class OfficialExchangeStreamManager {
  private readonly connections = new Map<string, WebSocket>();

  subscribe(
    exchange: SupportedExchange,
    marketType: MarketType,
    symbol: string,
    timeframe: Timeframe,
    onCandle: CandleTickHandler,
  ): void {
    const target = exchange === 'tradingview' ? 'binance' : exchange;
    const normSym = normalizeSymbolForExchange(target, symbol, marketType);
    const key = `${target}:${marketType}:${normSym}:${timeframe}`;
    if (this.connections.has(key)) return;

    if (target === 'binance') {
      const base =
        marketType === 'futures'
          ? 'wss://fstream.binance.com/ws'
          : 'wss://stream.binance.com:9443/ws';
      const stream = `${normSym.toLowerCase()}@kline_${timeframe}`;
      const ws = new WebSocket(`${base}/${stream}`);
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            k?: {
              t: number;
              o: string;
              h: string;
              l: string;
              c: string;
              v: string;
              V: string;
              x: boolean;
            };
          };
          if (!msg.k) return;
          onCandle(exchange, marketType, symbol.toUpperCase(), timeframe, {
            timestamp: msg.k.t,
            open: Number(msg.k.o),
            high: Number(msg.k.h),
            low: Number(msg.k.l),
            close: Number(msg.k.c),
            volume: Number(msg.k.v),
            takerBuyVolume: Number(msg.k.V),
            isClosed: msg.k.x,
          });
        } catch (err) {
          logger.debug({ err }, 'Malformed Binance WS tick');
        }
      });
      ws.on('error', (err) => {
        logger.warn({ key, err: err.message }, 'Binance WS error');
      });
      ws.on('close', () => {
        this.connections.delete(key);
      });
      this.connections.set(key, ws);
      return;
    }

    if (target === 'bybit') {
      const endpoint =
        marketType === 'futures'
          ? 'wss://stream.bybit.com/v5/public/linear'
          : 'wss://stream.bybit.com/v5/public/spot';
      const ws = new WebSocket(endpoint);
      const tfMap: Record<Timeframe, string> = {
        '1m': '1',
        '3m': '3',
        '5m': '5',
        '15m': '15',
        '30m': '30',
        '1h': '60',
        '2h': '120',
        '4h': '240',
        '6h': '360',
        '12h': '720',
        '1d': 'D',
        '1w': 'W',
      };
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: [`kline.${tfMap[timeframe]}.${normSym}`],
          }),
        );
      });
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            data?: Array<{
              start: number;
              open: string;
              high: string;
              low: string;
              close: string;
              volume: string;
              confirm: boolean;
            }>;
          };
          const k = msg.data?.[0];
          if (!k) return;
          onCandle(exchange, marketType, symbol.toUpperCase(), timeframe, {
            timestamp: Number(k.start),
            open: Number(k.open),
            high: Number(k.high),
            low: Number(k.low),
            close: Number(k.close),
            volume: Number(k.volume),
            isClosed: k.confirm,
          });
        } catch (err) {
          logger.debug({ err }, 'Malformed Bybit WS tick');
        }
      });
      ws.on('error', (err) => logger.warn({ key, err: err.message }, 'Bybit WS error'));
      ws.on('close', () => this.connections.delete(key));
      this.connections.set(key, ws);
      return;
    }

    if (target === 'okx') {
      const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: [{ channel: `candle${timeframe}`, instId: normSym }],
          }),
        );
      });
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { data?: string[][] };
          const r = msg.data?.[0];
          if (!r) return;
          onCandle(exchange, marketType, symbol.toUpperCase(), timeframe, {
            timestamp: Number(r[0]),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
            isClosed: r[8] === '1',
          });
        } catch (err) {
          logger.debug({ err }, 'Malformed OKX WS tick');
        }
      });
      ws.on('error', (err) => logger.warn({ key, err: err.message }, 'OKX WS error'));
      ws.on('close', () => this.connections.delete(key));
      this.connections.set(key, ws);
    }
  }

  closeAll(): void {
    for (const ws of this.connections.values()) {
      ws.close();
    }
    this.connections.clear();
  }
}
