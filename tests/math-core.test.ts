import { describe, expect, it } from 'vitest';
import type { OHLCVCandle } from '@trading-agent/shared-types';
import {
  adx,
  analyzeLiquidity,
  analyzeMarketStructure,
  analyzeOrderFlow,
  atr,
  bollingerBands,
  choppinessIndex,
  detectCandlestickPatterns,
  ema,
  hma,
  macd,
  rsi,
  sma,
  supertrend,
  volumeProfile,
  vwap,
} from '../packages/math-core/src/index.js';

function makeTrendingCandles(count = 120, direction: 'up' | 'down' = 'up'): OHLCVCandle[] {
  const out: OHLCVCandle[] = [];
  let price = 100;
  const start = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const trend = direction === 'up' ? 0.25 : -0.25;
    const step = trend + Math.sin(i * 0.55) * 1.6;
    const open = price;
    const close = Math.max(5, open + step);
    const high = Math.max(open, close) + 0.6;
    const low = Math.min(open, close) - 0.5;
    out.push({
      timestamp: start + i * 60_000,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 10) * 15,
      takerBuyVolume: direction === 'up' ? 75 : 35,
      isClosed: true,
    });
    price = close;
  }
  return out;
}

describe('math-core deterministic primitives', () => {
  it('computes SMA, EMA, and HMA accurately', () => {
    const vals = [10, 12, 14, 16, 18, 20, 22, 24, 26, 28];
    const s = sma(vals, 5);
    expect(s[s.length - 1]).toBe(24);
    const e = ema(vals, 5);
    expect(e.length).toBe(6);
    expect(e[e.length - 1]!).toBeGreaterThan(22);
    const h = hma(vals, 4);
    expect(h.length).toBeGreaterThan(0);
  });

  it('computes trend, momentum, volatility, and volume indicators', () => {
    const candles = makeTrendingCandles(120, 'up');
    const closes = candles.map((c) => c.close);

    const st = supertrend(candles, 10, 3);
    expect(st[st.length - 1]?.direction).toBe('bullish');

    const adxVal = adx(candles, 14);
    expect(adxVal.adx).toBeGreaterThan(0);

    const r = rsi(closes, 14);
    expect(r[r.length - 1]!).toBeGreaterThan(50);

    const m = macd(closes);
    expect(m.macdLine).toBeGreaterThan(0);

    const a = atr(candles, 14);
    expect(a[a.length - 1]!).toBeGreaterThan(0);

    const bb = bollingerBands(closes, 20, 2);
    expect(bb[bb.length - 1]!.upper).toBeGreaterThan(bb[bb.length - 1]!.lower);

    const ci = choppinessIndex(candles, 14);
    expect(ci).toBeGreaterThanOrEqual(0);
    expect(ci).toBeLessThanOrEqual(100);

    const vp = volumeProfile(candles, 16);
    expect(vp.vah).toBeGreaterThanOrEqual(vp.poc);
    expect(vp.poc).toBeGreaterThanOrEqual(vp.val);

    expect(vwap(candles)).toBeGreaterThan(100);
  });

  it('detects Market Structure, Liquidity, Order Flow FVGs, and Candlestick patterns', () => {
    const candles = makeTrendingCandles(80, 'up');
    // Inject a clear bullish FVG in the final 3 candles
    const baseTime = candles[candles.length - 1]!.timestamp;
    candles.push(
      { timestamp: baseTime + 60_000, open: 140, high: 141, low: 139, close: 140.5, volume: 200 },
      { timestamp: baseTime + 120_000, open: 140.5, high: 146, low: 140.2, close: 145.5, volume: 450 },
      { timestamp: baseTime + 180_000, open: 145.5, high: 147, low: 143, close: 146.5, volume: 300 },
    );

    const ms = analyzeMarketStructure(candles, 3);
    expect(ms.swings.length).toBeGreaterThan(0);

    const liq = analyzeLiquidity(candles);
    expect(liq.bslLevel).toBeGreaterThan(liq.sslLevel);

    const of = analyzeOrderFlow(candles);
    expect(of.fvgs.some((f) => f.direction === 'bullish')).toBe(true);

    // Inject bullish engulfing
    const patCandles: OHLCVCandle[] = [
      { timestamp: 1, open: 105, high: 106, low: 100, close: 101, volume: 100 },
      { timestamp: 2, open: 102, high: 103, low: 99, close: 100, volume: 100 },
      { timestamp: 3, open: 99.5, high: 105, low: 99, close: 104, volume: 150 },
    ];
    const patterns = detectCandlestickPatterns(patCandles);
    expect(patterns.some((p) => p.id === 'bullish_engulfing')).toBe(true);
  });
});
