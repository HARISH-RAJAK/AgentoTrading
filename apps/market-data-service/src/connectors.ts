import type {
  FuturesMetrics,
  MarketType,
  OHLCVCandle,
  SupportedExchange,
  Timeframe,
} from '@trading-agent/shared-types';
import { createLogger } from '@trading-agent/logger';

const logger = createLogger('exchange-connectors');

function timeframeToMs(tf: Timeframe): number {
  const map: Record<Timeframe, number> = {
    '1m': 60_000,
    '3m': 180_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
    '2h': 7_200_000,
    '4h': 14_400_000,
    '6h': 21_600_000,
    '12h': 43_200_000,
    '1d': 86_400_000,
    '1w': 604_800_000,
  };
  return map[tf];
}

function toBybitInterval(tf: Timeframe): string {
  const map: Record<Timeframe, string> = {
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
  return map[tf];
}

function toOkxBar(tf: Timeframe): string {
  const map: Record<Timeframe, string> = {
    '1m': '1m',
    '3m': '3m',
    '5m': '5m',
    '15m': '15m',
    '30m': '30m',
    '1h': '1H',
    '2h': '2H',
    '4h': '4H',
    '6h': '6H',
    '12h': '12H',
    '1d': '1D',
    '1w': '1W',
  };
  return map[tf];
}

export function normalizeSymbolForExchange(
  exchange: SupportedExchange,
  rawSymbol: string,
  marketType: MarketType,
): string {
  const clean = rawSymbol.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (exchange === 'okx') {
    if (clean.includes('-')) {
      return marketType === 'futures' && !clean.endsWith('-SWAP') ? `${clean}-SWAP` : clean;
    }
    const base = clean.replace(/(USDT|USDC|USD)$/, '');
    const quote = clean.slice(base.length) || 'USDT';
    return marketType === 'futures' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
  }
  return clean.replace(/-/g, '').replace(/PERP$/, '');
}

export async function fetchOfficialKlinesWithMeta(
  exchange: SupportedExchange,
  marketType: MarketType,
  symbol: string,
  timeframe: Timeframe,
  limit = 250,
): Promise<{ candles: OHLCVCandle[]; dataSource: 'live_exchange' | 'synthetic_fallback' }> {
  const targetExchange = exchange === 'tradingview' ? 'binance' : exchange;
  const normSym = normalizeSymbolForExchange(targetExchange, symbol, marketType);

  try {
    if (targetExchange === 'binance') {
      const host = marketType === 'futures' ? 'https://fapi.binance.com' : 'https://api.binance.com';
      const ep = marketType === 'futures' ? '/fapi/v1/klines' : '/api/v3/klines';
      const res = await fetch(`${host}${ep}?symbol=${normSym}&interval=${timeframe}&limit=${limit}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
      const rows = (await res.json()) as Array<Array<string | number>>;
      return {
        dataSource: 'live_exchange',
        candles: rows.map((r) => ({
          timestamp: Number(r[0]),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
          takerBuyVolume: Number(r[9]),
          isClosed: true,
        })),
      };
    }

    if (targetExchange === 'bybit') {
      const category = marketType === 'futures' ? 'linear' : 'spot';
      const interval = toBybitInterval(timeframe);
      const res = await fetch(
        `https://api.bybit.com/v5/market/kline?category=${category}&symbol=${normSym}&interval=${interval}&limit=${limit}`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
      const json = (await res.json()) as { result?: { list?: string[][] } };
      const list = json.result?.list ?? [];
      return {
        dataSource: 'live_exchange',
        candles: list
          .slice()
          .reverse()
          .map((r) => ({
            timestamp: Number(r[0]),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
            isClosed: true,
          })),
      };
    }

    if (targetExchange === 'okx') {
      const bar = toOkxBar(timeframe);
      const res = await fetch(
        `https://www.okx.com/api/v5/market/candles?instId=${normSym}&bar=${bar}&limit=${Math.min(limit, 300)}`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (!res.ok) throw new Error(`OKX HTTP ${res.status}`);
      const json = (await res.json()) as { data?: string[][] };
      const data = json.data ?? [];
      return {
        dataSource: 'live_exchange',
        candles: data
          .slice()
          .reverse()
          .map((r) => ({
            timestamp: Number(r[0]),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
            isClosed: true,
          })),
      };
    }
  } catch (err) {
    logger.warn({ exchange, symbol, timeframe, err: (err as Error).message }, 'Official API unreachable; generating deterministic fallback candles');
  }

  return {
    dataSource: 'synthetic_fallback',
    candles: generateDeterministicSeedCandles(symbol, timeframe, limit),
  };
}

export async function fetchOfficialKlines(
  exchange: SupportedExchange,
  marketType: MarketType,
  symbol: string,
  timeframe: Timeframe,
  limit = 250,
): Promise<OHLCVCandle[]> {
  const res = await fetchOfficialKlinesWithMeta(exchange, marketType, symbol, timeframe, limit);
  return res.candles;
}

export async function fetchOfficialFuturesMetrics(
  exchange: SupportedExchange,
  symbol: string,
  lastPrice: number,
): Promise<FuturesMetrics | undefined> {
  const target = exchange === 'tradingview' ? 'binance' : exchange;
  const normSym = normalizeSymbolForExchange(target, symbol, 'futures');

  try {
    if (target === 'binance') {
      const [premRes, oiRes, oiHistRes, lsRes, takerRes] = await Promise.all([
        fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${normSym}`, {
          signal: AbortSignal.timeout(4000),
        }),
        fetch(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${normSym}`, {
          signal: AbortSignal.timeout(4000),
        }),
        fetch(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${normSym}&period=15m&limit=2`, {
          signal: AbortSignal.timeout(4000),
        }).catch(() => null),
        fetch(`https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${normSym}&period=15m&limit=1`, {
          signal: AbortSignal.timeout(4000),
        }).catch(() => null),
        fetch(`https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${normSym}&period=15m&limit=1`, {
          signal: AbortSignal.timeout(4000),
        }).catch(() => null),
      ]);

      if (premRes.ok && oiRes.ok) {
        const prem = (await premRes.json()) as {
          markPrice: string;
          indexPrice: string;
          lastFundingRate: string;
        };
        const oi = (await oiRes.json()) as { openInterest: string };
        const markPrice = Number(prem.markPrice) || lastPrice;
        const indexPrice = Number(prem.indexPrice) || lastPrice;

        let openInterestChangePct = 0;
        if (oiHistRes && oiHistRes.ok) {
          const hist = (await oiHistRes.json()) as Array<{ sumOpenInterest: string }>;
          if (hist.length >= 2) {
            const prev = Number(hist[0]!.sumOpenInterest);
            const cur = Number(hist[hist.length - 1]!.sumOpenInterest);
            if (prev > 0) openInterestChangePct = ((cur - prev) / prev) * 100;
          }
        }

        let longShortRatio = 1;
        if (lsRes && lsRes.ok) {
          const ls = (await lsRes.json()) as Array<{ longShortRatio: string }>;
          if (ls[0]?.longShortRatio) longShortRatio = Number(ls[0].longShortRatio) || 1;
        }

        let takerBuySellRatio = 1;
        if (takerRes && takerRes.ok) {
          const tk = (await takerRes.json()) as Array<{ buySellRatio: string }>;
          if (tk[0]?.buySellRatio) takerBuySellRatio = Number(tk[0].buySellRatio) || 1;
        }

        return {
          openInterest: Number(oi.openInterest) || 0,
          openInterestChangePct: Number(openInterestChangePct.toFixed(3)),
          fundingRate: Number(prem.lastFundingRate) || 0,
          longShortRatio,
          takerBuySellRatio,
          markPrice,
          indexPrice,
          basisPct: ((markPrice - indexPrice) / Math.max(1e-9, indexPrice)) * 100,
          estimatedLiquidationClusters: [],
          timestamp: Date.now(),
        };
      }
    }

    if (target === 'bybit') {
      const res = await fetch(
        `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${normSym}`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          result?: {
            list?: Array<{
              openInterest: string;
              fundingRate: string;
              markPrice: string;
              indexPrice: string;
            }>;
          };
        };
        const t = json.result?.list?.[0];
        if (t) {
          const markPrice = Number(t.markPrice) || lastPrice;
          const indexPrice = Number(t.indexPrice) || lastPrice;
          return {
            openInterest: Number(t.openInterest) || 0,
            openInterestChangePct: 0,
            fundingRate: Number(t.fundingRate) || 0,
            longShortRatio: 1,
            takerBuySellRatio: 1,
            markPrice,
            indexPrice,
            basisPct: ((markPrice - indexPrice) / Math.max(1e-9, indexPrice)) * 100,
            estimatedLiquidationClusters: [],
            timestamp: Date.now(),
          };
        }
      }
    }
  } catch (err) {
    logger.debug({ err: (err as Error).message }, 'Official futures metrics unavailable');
  }

  // Never inject fake futures metrics when exchange derivatives endpoints are unavailable
  return undefined;
}

export function generateDeterministicSeedCandles(
  symbol: string,
  timeframe: Timeframe,
  count = 250,
): OHLCVCandle[] {
  const stepMs = timeframeToMs(timeframe);
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const basePrice = symbol.includes('BTC')
    ? 92_000
    : symbol.includes('ETH')
      ? 3_200
      : symbol.includes('SOL')
        ? 185
        : 100;

  let price = basePrice * 0.94;
  const candles: OHLCVCandle[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const idx = count - i;
    const wave = Math.sin(idx * 0.14) * 0.0045 + Math.cos(idx * 0.05) * 0.0025 + 0.0003;
    const open = price;
    const close = open * (1 + wave);
    const high = Math.max(open, close) * (1 + Math.abs(Math.sin(idx * 0.37)) * 0.003);
    const low = Math.min(open, close) * (1 - Math.abs(Math.cos(idx * 0.29)) * 0.003);
    const volume = 120 + Math.abs(Math.sin(idx * 0.22)) * 280;
    const takerBuyVolume = close >= open ? volume * 0.62 : volume * 0.38;
    candles.push({
      timestamp: now - i * stepMs,
      open,
      high,
      low,
      close,
      volume,
      takerBuyVolume,
      isClosed: i > 0,
    });
    price = close;
  }
  return candles;
}
