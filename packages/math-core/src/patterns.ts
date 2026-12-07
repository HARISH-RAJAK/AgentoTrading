import type { Bias, OHLCVCandle } from '@trading-agent/shared-types';
import { detectSwings } from './structure.js';
import { linearRegression } from './utils.js';

export interface PatternMatch {
  id: string;
  name: string;
  bias: Bias;
  confidence: number;
}

export function detectCandlestickPatterns(candles: readonly OHLCVCandle[]): PatternMatch[] {
  const matches: PatternMatch[] = [];
  if (candles.length < 3) return matches;

  const c1 = candles[candles.length - 3]!;
  const c2 = candles[candles.length - 2]!;
  const c3 = candles[candles.length - 1]!;

  const body = (c: OHLCVCandle) => Math.abs(c.close - c.open);
  const range = (c: OHLCVCandle) => Math.max(1e-9, c.high - c.low);
  const upperWick = (c: OHLCVCandle) => c.high - Math.max(c.open, c.close);
  const lowerWick = (c: OHLCVCandle) => Math.min(c.open, c.close) - c.low;
  const isBull = (c: OHLCVCandle) => c.close > c.open;
  const isBear = (c: OHLCVCandle) => c.close < c.open;

  // Engulfing
  if (isBear(c2) && isBull(c3) && c3.close > c2.open && c3.open <= c2.close) {
    matches.push({ id: 'bullish_engulfing', name: 'Bullish Engulfing', bias: 'bullish', confidence: 0.78 });
  } else if (isBull(c2) && isBear(c3) && c3.close < c2.open && c3.open >= c2.close) {
    matches.push({ id: 'bearish_engulfing', name: 'Bearish Engulfing', bias: 'bearish', confidence: 0.78 });
  }

  // Hammer / Pin Bar / Shooting Star / Doji
  const b3 = body(c3);
  const r3 = range(c3);
  if (b3 / r3 < 0.12) {
    matches.push({ id: 'doji', name: 'Doji', bias: 'neutral', confidence: 0.6 });
  }
  if (lowerWick(c3) > b3 * 2.2 && upperWick(c3) < b3 * 0.7) {
    matches.push({ id: 'hammer', name: 'Hammer / Bullish Pin Bar', bias: 'bullish', confidence: 0.74 });
  }
  if (upperWick(c3) > b3 * 2.2 && lowerWick(c3) < b3 * 0.7) {
    matches.push({ id: 'shooting_star', name: 'Shooting Star / Bearish Pin Bar', bias: 'bearish', confidence: 0.74 });
  }

  // Morning Star / Evening Star
  if (isBear(c1) && body(c2) < body(c1) * 0.4 && isBull(c3) && c3.close > (c1.open + c1.close) / 2) {
    matches.push({ id: 'morning_star', name: 'Morning Star', bias: 'bullish', confidence: 0.82 });
  }
  if (isBull(c1) && body(c2) < body(c1) * 0.4 && isBear(c3) && c3.close < (c1.open + c1.close) / 2) {
    matches.push({ id: 'evening_star', name: 'Evening Star', bias: 'bearish', confidence: 0.82 });
  }

  // Three White Soldiers / Three Black Crows
  if (isBull(c1) && isBull(c2) && isBull(c3) && c2.close > c1.close && c3.close > c2.close) {
    matches.push({ id: 'three_white_soldiers', name: 'Three White Soldiers', bias: 'bullish', confidence: 0.76 });
  }
  if (isBear(c1) && isBear(c2) && isBear(c3) && c2.close < c1.close && c3.close < c2.close) {
    matches.push({ id: 'three_black_crows', name: 'Three Black Crows', bias: 'bearish', confidence: 0.76 });
  }

  // Harami & Tweezers
  if (isBear(c2) && isBull(c3) && c3.open > c2.close && c3.close < c2.open) {
    matches.push({ id: 'bullish_harami', name: 'Bullish Harami', bias: 'bullish', confidence: 0.65 });
  } else if (isBull(c2) && isBear(c3) && c3.open < c2.close && c3.close > c2.open) {
    matches.push({ id: 'bearish_harami', name: 'Bearish Harami', bias: 'bearish', confidence: 0.65 });
  }

  if (Math.abs(c2.high - c3.high) / Math.max(1e-9, c2.high) < 0.001 && isBull(c2) && isBear(c3)) {
    matches.push({ id: 'tweezer_top', name: 'Tweezer Top', bias: 'bearish', confidence: 0.68 });
  }
  if (Math.abs(c2.low - c3.low) / Math.max(1e-9, c2.low) < 0.001 && isBear(c2) && isBull(c3)) {
    matches.push({ id: 'tweezer_bottom', name: 'Tweezer Bottom', bias: 'bullish', confidence: 0.68 });
  }

  return matches;
}

export function detectChartPatterns(candles: readonly OHLCVCandle[]): PatternMatch[] {
  const matches: PatternMatch[] = [];
  if (candles.length < 30) return matches;

  const recent = candles.slice(-60);
  const highs = recent.map((c) => c.high);
  const lows = recent.map((c) => c.low);
  const topSlope = linearRegression(highs).slope;
  const botSlope = linearRegression(lows).slope;

  const swings = detectSwings(recent, 3);
  const swingHighs = swings.filter((s) => s.type === 'high');
  const swingLows = swings.filter((s) => s.type === 'low');

  const avgPrice = recent[recent.length - 1]!.close || 1;
  const normTop = topSlope / avgPrice;
  const normBot = botSlope / avgPrice;

  if (Math.abs(normTop) < 0.0004 && normBot > 0.0005) {
    matches.push({ id: 'ascending_triangle', name: 'Ascending Triangle', bias: 'bullish', confidence: 0.72 });
  } else if (normTop < -0.0005 && Math.abs(normBot) < 0.0004) {
    matches.push({ id: 'descending_triangle', name: 'Descending Triangle', bias: 'bearish', confidence: 0.72 });
  } else if (normTop < -0.0003 && normBot > 0.0003) {
    matches.push({ id: 'symmetrical_triangle', name: 'Symmetrical Triangle', bias: 'neutral', confidence: 0.65 });
  } else if (Math.abs(normTop) < 0.0003 && Math.abs(normBot) < 0.0003) {
    matches.push({ id: 'rectangle', name: 'Consolidation Rectangle', bias: 'neutral', confidence: 0.64 });
  } else if (normTop > 0.0004 && normBot > 0.0006 && normBot > normTop) {
    matches.push({ id: 'rising_wedge', name: 'Rising Wedge', bias: 'bearish', confidence: 0.68 });
  } else if (normTop < -0.0006 && normBot < -0.0004 && normTop < normBot) {
    matches.push({ id: 'falling_wedge', name: 'Falling Wedge', bias: 'bullish', confidence: 0.68 });
  }

  // Double Top / Double Bottom
  if (swingHighs.length >= 2) {
    const h1 = swingHighs[swingHighs.length - 2]!;
    const h2 = swingHighs[swingHighs.length - 1]!;
    if (Math.abs(h1.price - h2.price) / h1.price < 0.004) {
      matches.push({ id: 'double_top', name: 'Double Top', bias: 'bearish', confidence: 0.71 });
    }
  }
  if (swingLows.length >= 2) {
    const l1 = swingLows[swingLows.length - 2]!;
    const l2 = swingLows[swingLows.length - 1]!;
    if (Math.abs(l1.price - l2.price) / l1.price < 0.004) {
      matches.push({ id: 'double_bottom', name: 'Double Bottom', bias: 'bullish', confidence: 0.71 });
    }
  }

  // Head & Shoulders / Inverse H&S
  if (swingHighs.length >= 3) {
    const [ls, head, rs] = swingHighs.slice(-3) as [typeof swingHighs[0], typeof swingHighs[0], typeof swingHighs[0]];
    if (head.price > ls.price && head.price > rs.price && Math.abs(ls.price - rs.price) / ls.price < 0.015) {
      matches.push({ id: 'head_and_shoulders', name: 'Head & Shoulders', bias: 'bearish', confidence: 0.75 });
    }
  }
  if (swingLows.length >= 3) {
    const [ls, head, rs] = swingLows.slice(-3) as [typeof swingLows[0], typeof swingLows[0], typeof swingLows[0]];
    if (head.price < ls.price && head.price < rs.price && Math.abs(ls.price - rs.price) / ls.price < 0.015) {
      matches.push({ id: 'inverse_head_and_shoulders', name: 'Inverse Head & Shoulders', bias: 'bullish', confidence: 0.75 });
    }
  }

  return matches;
}
