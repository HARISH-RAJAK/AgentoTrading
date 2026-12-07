import type { OHLCVCandle } from '@trading-agent/shared-types';
import { linearRegression } from './utils.js';

export interface SwingPoint {
  index: number;
  time: number;
  price: number;
  type: 'high' | 'low';
  label?: 'HH' | 'LH' | 'HL' | 'LL';
}

export interface StructureBreak {
  type: 'BOS' | 'CHOCH' | 'MSS';
  direction: 'bullish' | 'bearish';
  time: number;
  level: number;
}

export interface OrderBlockZone {
  direction: 'bullish' | 'bearish';
  kind: 'order_block' | 'breaker' | 'mitigation' | 'rejection';
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  strength: number;
}

export interface FairValueGapZone {
  direction: 'bullish' | 'bearish';
  inverse: boolean;
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  filledPct: number;
}

export function detectSwings(candles: readonly OHLCVCandle[], lookback = 3): SwingPoint[] {
  const swings: SwingPoint[] = [];
  if (candles.length < lookback * 2 + 1) return swings;

  for (let i = lookback; i < candles.length - lookback; i++) {
    const cur = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j]!.high >= cur.high) isHigh = false;
      if (candles[j]!.low <= cur.low) isLow = false;
    }
    if (isHigh) swings.push({ index: i, time: cur.timestamp, price: cur.high, type: 'high' });
    if (isLow) swings.push({ index: i, time: cur.timestamp, price: cur.low, type: 'low' });
  }

  let prevHigh: SwingPoint | null = null;
  let prevLow: SwingPoint | null = null;
  for (const s of swings) {
    if (s.type === 'high') {
      if (prevHigh) s.label = s.price > prevHigh.price ? 'HH' : 'LH';
      prevHigh = s;
    } else {
      if (prevLow) s.label = s.price > prevLow.price ? 'HL' : 'LL';
      prevLow = s;
    }
  }
  return swings;
}

export function analyzeMarketStructure(candles: readonly OHLCVCandle[], lookback = 3): {
  swings: SwingPoint[];
  breaks: StructureBreak[];
  trend: 'bullish' | 'bearish' | 'ranging';
} {
  const swings = detectSwings(candles, lookback);
  const breaks: StructureBreak[] = [];
  let trend: 'bullish' | 'bearish' | 'ranging' = 'ranging';

  const highs = swings.filter((s) => s.type === 'high');
  const lows = swings.filter((s) => s.type === 'low');

  const lastHigh = highs[highs.length - 1];
  const prevHigh = highs[highs.length - 2];
  const lastLow = lows[lows.length - 1];
  const prevLow = lows[lows.length - 2];

  if (lastHigh && prevHigh && lastLow && prevLow) {
    if (lastHigh.price > prevHigh.price && lastLow.price > prevLow.price) trend = 'bullish';
    else if (lastHigh.price < prevHigh.price && lastLow.price < prevLow.price) trend = 'bearish';
  }

  const lastCandle = candles[candles.length - 1];
  if (lastCandle && lastHigh && lastLow) {
    if (lastCandle.close > lastHigh.price) {
      breaks.push({
        type: trend === 'bearish' ? 'CHOCH' : 'BOS',
        direction: 'bullish',
        time: lastCandle.timestamp,
        level: lastHigh.price,
      });
      if (trend === 'bearish') {
        breaks.push({
          type: 'MSS',
          direction: 'bullish',
          time: lastCandle.timestamp,
          level: lastHigh.price,
        });
      }
      trend = 'bullish';
    } else if (lastCandle.close < lastLow.price) {
      breaks.push({
        type: trend === 'bullish' ? 'CHOCH' : 'BOS',
        direction: 'bearish',
        time: lastCandle.timestamp,
        level: lastLow.price,
      });
      if (trend === 'bullish') {
        breaks.push({
          type: 'MSS',
          direction: 'bearish',
          time: lastCandle.timestamp,
          level: lastLow.price,
        });
      }
      trend = 'bearish';
    }
  }

  return { swings, breaks, trend };
}

export function analyzeLiquidity(candles: readonly OHLCVCandle[], tolerancePct = 0.0015): {
  equalHighs: number[];
  equalLows: number[];
  bslLevel: number;
  sslLevel: number;
  recentSweep: 'bullish_sweep' | 'bearish_sweep' | 'none';
  equilibrium: number;
  zone: 'premium' | 'discount' | 'equilibrium';
} {
  const swings = detectSwings(candles, 3);
  const highs = swings.filter((s) => s.type === 'high').map((s) => s.price);
  const lows = swings.filter((s) => s.type === 'low').map((s) => s.price);

  const equalHighs: number[] = [];
  for (let i = 1; i < highs.length; i++) {
    const diff = Math.abs(highs[i]! - highs[i - 1]!) / Math.max(1e-9, highs[i - 1]!);
    if (diff <= tolerancePct) equalHighs.push((highs[i]! + highs[i - 1]!) / 2);
  }

  const equalLows: number[] = [];
  for (let i = 1; i < lows.length; i++) {
    const diff = Math.abs(lows[i]! - lows[i - 1]!) / Math.max(1e-9, lows[i - 1]!);
    if (diff <= tolerancePct) equalLows.push((lows[i]! + lows[i - 1]!) / 2);
  }

  const recent = candles.slice(-50);
  const rangeHigh = recent.length > 0 ? Math.max(...recent.map((c) => c.high)) : 0;
  const rangeLow = recent.length > 0 ? Math.min(...recent.map((c) => c.low)) : 0;
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const lastCandle = candles[candles.length - 1];
  const price = lastCandle?.close ?? equilibrium;
  const span = rangeHigh - rangeLow;
  const relPos = span === 0 ? 0.5 : (price - rangeLow) / span;
  const zone: 'premium' | 'discount' | 'equilibrium' =
    relPos > 0.55 ? 'premium' : relPos < 0.45 ? 'discount' : 'equilibrium';

  const bslLevel = highs.length > 0 ? Math.max(...highs.slice(-4)) : rangeHigh;
  const sslLevel = lows.length > 0 ? Math.min(...lows.slice(-4)) : rangeLow;

  let recentSweep: 'bullish_sweep' | 'bearish_sweep' | 'none' = 'none';
  if (lastCandle) {
    if (lastCandle.low < sslLevel && lastCandle.close > sslLevel) recentSweep = 'bullish_sweep';
    else if (lastCandle.high > bslLevel && lastCandle.close < bslLevel) recentSweep = 'bearish_sweep';
  }

  return { equalHighs, equalLows, bslLevel, sslLevel, recentSweep, equilibrium, zone };
}

export function analyzeOrderFlow(candles: readonly OHLCVCandle[]): {
  orderBlocks: OrderBlockZone[];
  fvgs: FairValueGapZone[];
  bprCount: number;
  volumeImbalances: number;
} {
  const orderBlocks: OrderBlockZone[] = [];
  const fvgs: FairValueGapZone[] = [];
  let volumeImbalances = 0;

  if (candles.length < 5) return { orderBlocks, fvgs, bprCount: 0, volumeImbalances };

  const lastTime = candles[candles.length - 1]!.timestamp;

  // Detect FVGs and Volume Imbalances
  for (let i = 2; i < candles.length; i++) {
    const c1 = candles[i - 2]!;
    const c2 = candles[i - 1]!;
    const c3 = candles[i]!;

    // Bullish FVG: c1.high < c3.low
    if (c1.high < c3.low) {
      let filledPct = 0;
      const gap = c3.low - c1.high;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k]!.low < c3.low) {
          const depth = Math.min(gap, c3.low - Math.max(c1.high, candles[k]!.low));
          filledPct = Math.max(filledPct, depth / Math.max(1e-9, gap));
        }
      }
      fvgs.push({
        direction: 'bullish',
        inverse: filledPct >= 0.99 && candles[candles.length - 1]!.close < c1.high,
        startTime: c1.timestamp,
        endTime: lastTime,
        top: c3.low,
        bottom: c1.high,
        filledPct,
      });
    }

    // Bearish FVG: c1.low > c3.high
    if (c1.low > c3.high) {
      let filledPct = 0;
      const gap = c1.low - c3.high;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k]!.high > c3.high) {
          const depth = Math.min(gap, Math.min(c1.low, candles[k]!.high) - c3.high);
          filledPct = Math.max(filledPct, depth / Math.max(1e-9, gap));
        }
      }
      fvgs.push({
        direction: 'bearish',
        inverse: filledPct >= 0.99 && candles[candles.length - 1]!.close > c1.low,
        startTime: c1.timestamp,
        endTime: lastTime,
        top: c1.low,
        bottom: c3.high,
        filledPct,
      });
    }

    // Volume Imbalance (open-close gap between consecutive candles)
    const prevBodyTop = Math.max(c2.open, c2.close);
    const prevBodyBot = Math.min(c2.open, c2.close);
    const curBodyTop = Math.max(c3.open, c3.close);
    const curBodyBot = Math.min(c3.open, c3.close);
    if (curBodyBot > prevBodyTop || curBodyTop < prevBodyBot) {
      volumeImbalances++;
    }

    // Order Blocks: opposing candle prior to strong displacement
    const c2Body = Math.abs(c2.close - c2.open);
    const c1Body = Math.abs(c1.close - c1.open);
    if (c2.close > c2.open && c1.close < c1.open && c2Body > c1Body * 1.5) {
      const mitigated = candles.slice(i).some((x) => x.close < c1.low);
      orderBlocks.push({
        direction: 'bullish',
        kind: mitigated ? 'breaker' : 'order_block',
        startTime: c1.timestamp,
        endTime: lastTime,
        top: c1.high,
        bottom: c1.low,
        mitigated,
        strength: Math.min(1, c2Body / Math.max(1e-9, c1Body) / 3),
      });
    } else if (c2.close < c2.open && c1.close > c1.open && c2Body > c1Body * 1.5) {
      const mitigated = candles.slice(i).some((x) => x.close > c1.high);
      orderBlocks.push({
        direction: 'bearish',
        kind: mitigated ? 'breaker' : 'order_block',
        startTime: c1.timestamp,
        endTime: lastTime,
        top: c1.high,
        bottom: c1.low,
        mitigated,
        strength: Math.min(1, c2Body / Math.max(1e-9, c1Body) / 3),
      });
    }
  }

  // Balanced Price Range (overlapping bullish & bearish FVG)
  let bprCount = 0;
  const bullFvgs = fvgs.filter((f) => f.direction === 'bullish');
  const bearFvgs = fvgs.filter((f) => f.direction === 'bearish');
  for (const bf of bullFvgs) {
    for (const sf of bearFvgs) {
      if (Math.min(bf.top, sf.top) > Math.max(bf.bottom, sf.bottom)) bprCount++;
    }
  }

  return {
    orderBlocks: orderBlocks.slice(-8),
    fvgs: fvgs.filter((f) => f.filledPct < 0.98 || f.inverse).slice(-10),
    bprCount,
    volumeImbalances,
  };
}

export function pivotPoints(prev: OHLCVCandle): {
  p: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
} {
  const p = (prev.high + prev.low + prev.close) / 3;
  return {
    p,
    r1: 2 * p - prev.low,
    r2: p + (prev.high - prev.low),
    s1: 2 * p - prev.high,
    s2: p - (prev.high - prev.low),
  };
}

export function fibonacciLevels(high: number, low: number, uptrend: boolean): Record<string, number> {
  const diff = high - low;
  if (uptrend) {
    return {
      '0.382': high - diff * 0.382,
      '0.5': high - diff * 0.5,
      '0.618': high - diff * 0.618,
      '0.786': high - diff * 0.786,
      '1.272': low + diff * 1.272,
      '1.618': low + diff * 1.618,
    };
  }
  return {
    '0.382': low + diff * 0.382,
    '0.5': low + diff * 0.5,
    '0.618': low + diff * 0.618,
    '0.786': low + diff * 0.786,
    '1.272': high - diff * 1.272,
    '1.618': high - diff * 1.618,
  };
}

export function detectTrendlines(candles: readonly OHLCVCandle[]): {
  supportLine: { startTime: number; startPrice: number; endTime: number; endPrice: number } | null;
  resistanceLine: { startTime: number; startPrice: number; endTime: number; endPrice: number } | null;
  channelR2: number;
} {
  if (candles.length < 20) {
    return { supportLine: null, resistanceLine: null, channelR2: 0 };
  }
  const recent = candles.slice(-50);
  const highs = recent.map((c) => c.high);
  const lows = recent.map((c) => c.low);
  const regHigh = linearRegression(highs);
  const regLow = linearRegression(lows);

  const firstTime = recent[0]!.timestamp;
  const lastTime = recent[recent.length - 1]!.timestamp;
  const lastIdx = recent.length - 1;

  return {
    resistanceLine: {
      startTime: firstTime,
      startPrice: regHigh.intercept,
      endTime: lastTime,
      endPrice: regHigh.intercept + regHigh.slope * lastIdx,
    },
    supportLine: {
      startTime: firstTime,
      startPrice: regLow.intercept,
      endTime: lastTime,
      endPrice: regLow.intercept + regLow.slope * lastIdx,
    },
    channelR2: (regHigh.rSquared + regLow.rSquared) / 2,
  };
}
