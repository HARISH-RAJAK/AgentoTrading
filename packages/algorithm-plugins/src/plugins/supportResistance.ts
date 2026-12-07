import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import {
  clamp,
  closes,
  detectSwings,
  detectTrendlines,
  ema,
  fibonacciLevels,
  last,
  pivotPoints,
} from '@trading-agent/math-core';
import { definePlugin, maBiasScore, makeFeature } from '../helpers.js';

export const supportResistancePlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'sr.swing_high',
    name: 'Swing High Resistance',
    category: 'support_resistance',
    description: 'Distance to nearest overhead swing high.',
    evaluate(ctx, _params, cfg, meta) {
      const swings = detectSwings(ctx.candles, 3).filter((s) => s.type === 'high');
      const price = last(ctx.candles)?.close ?? 0;
      const nearest = swings[swings.length - 1]?.price ?? price;
      const distPct = ((nearest - price) / Math.max(1e-9, price)) * 100;
      const score = distPct < 0.2 ? 32 : 62;
      return makeFeature(meta, { swingHigh: nearest, distPct }, score, distPct < 0.2 ? 'bearish' : 'neutral', 0.75, cfg, `Swing High @ ${nearest.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.swing_low',
    name: 'Swing Low Support',
    category: 'support_resistance',
    description: 'Distance to nearest underlying swing low.',
    evaluate(ctx, _params, cfg, meta) {
      const swings = detectSwings(ctx.candles, 3).filter((s) => s.type === 'low');
      const price = last(ctx.candles)?.close ?? 0;
      const nearest = swings[swings.length - 1]?.price ?? price;
      const distPct = ((price - nearest) / Math.max(1e-9, price)) * 100;
      const score = distPct < 0.2 ? 72 : 48;
      return makeFeature(meta, { swingLow: nearest, distPct }, score, distPct < 0.2 ? 'bullish' : 'neutral', 0.75, cfg, `Swing Low @ ${nearest.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.pivot_points',
    name: 'Classic Pivot Points',
    category: 'support_resistance',
    description: 'Evaluates price relative to Pivot, R1/R2, and S1/S2.',
    evaluate(ctx, _params, cfg, meta) {
      const prev = ctx.candles[ctx.candles.length - 2] ?? ctx.candles[0];
      const price = last(ctx.candles)?.close ?? 0;
      if (!prev) return makeFeature(meta, {}, 50, 'neutral', 0.3, cfg, 'Insufficient candles');
      const pv = pivotPoints(prev);
      const bias = price > pv.p ? 'bullish' : price < pv.p ? 'bearish' : 'neutral';
      const score = price > pv.r1 ? 80 : price > pv.p ? 66 : price < pv.s1 ? 20 : 34;
      return makeFeature(meta, pv, score, bias, 0.7, cfg, `Price ${bias} vs Pivot ${pv.p.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.fib_retracement',
    name: 'Fibonacci Retracement (0.382–0.786)',
    category: 'support_resistance',
    description: 'Detects golden pocket (0.618) retracement reaction.',
    evaluate(ctx, _params, cfg, meta) {
      const recent = ctx.candles.slice(-60);
      if (recent.length < 5) return makeFeature(meta, {}, 50, 'neutral', 0.3, cfg, 'Insufficient data');
      const hi = Math.max(...recent.map((c) => c.high));
      const lo = Math.min(...recent.map((c) => c.low));
      const price = last(recent)?.close ?? lo;
      const uptrend = recent[recent.length - 1]!.close >= recent[0]!.close;
      const fibs = fibonacciLevels(hi, lo, uptrend);
      const gp = fibs['0.618'] ?? price;
      const nearGp = Math.abs(price - gp) / Math.max(1e-9, price) < 0.008;
      const score = nearGp ? (uptrend ? 82 : 18) : 52;
      return makeFeature(meta, fibs, score, nearGp ? (uptrend ? 'bullish' : 'bearish') : 'neutral', nearGp ? 0.8 : 0.5, cfg, `Fib 0.618 @ ${gp.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.fib_extension',
    name: 'Fibonacci Extension (1.272 / 1.618)',
    category: 'support_resistance',
    description: 'Projects institutional expansion target levels.',
    evaluate(ctx, _params, cfg, meta) {
      const recent = ctx.candles.slice(-60);
      const hi = Math.max(...recent.map((c) => c.high));
      const lo = Math.min(...recent.map((c) => c.low));
      const uptrend = (last(recent)?.close ?? 0) >= (recent[0]?.close ?? 0);
      const fibs = fibonacciLevels(hi, lo, uptrend);
      return makeFeature(meta, { ext1272: fibs['1.272'] ?? 0, ext1618: fibs['1.618'] ?? 0 }, uptrend ? 68 : 32, uptrend ? 'bullish' : 'bearish', 0.65, cfg, `Fib 1.618 target @ ${(fibs['1.618'] ?? 0).toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.trendline',
    name: 'Trendline Detection',
    category: 'support_resistance',
    description: 'Linear regression support & resistance trendlines.',
    evaluate(ctx, _params, cfg, meta) {
      const tl = detectTrendlines(ctx.candles);
      const slope = tl.supportLine ? tl.supportLine.endPrice - tl.supportLine.startPrice : 0;
      const bias = slope > 0 ? 'bullish' : slope < 0 ? 'bearish' : 'neutral';
      const score = bias === 'bullish' ? 74 : bias === 'bearish' ? 26 : 50;
      return makeFeature(meta, { channelR2: tl.channelR2 }, score, bias, clamp(tl.channelR2, 0.4, 0.9), cfg, `Trendline slope ${bias}`);
    },
  }),
  definePlugin({
    id: 'sr.dynamic_support',
    name: 'Dynamic Support (EMA 50/200)',
    category: 'support_resistance',
    description: 'Checks bounce/support proximity on dynamic EMAs.',
    evaluate(ctx, _params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const e50 = last(ema(c, 50)) ?? price;
      const res = maBiasScore(price, e50, 0.015);
      const near = Math.abs(res.pctDiff) < 0.005 && price >= e50;
      return makeFeature(meta, { ema50: e50 }, near ? 78 : res.score, res.bias, 0.72, cfg, `Dynamic support @ ${e50.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.dynamic_resistance',
    name: 'Dynamic Resistance (EMA 200)',
    category: 'support_resistance',
    description: 'Checks rejection/breakout against long-term EMA 200.',
    evaluate(ctx, _params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const e200 = last(ema(c, 200)) ?? price;
      const res = maBiasScore(price, e200, 0.025);
      return makeFeature(meta, { ema200: e200 }, res.score, res.bias, 0.75, cfg, `Dynamic EMA200 @ ${e200.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'sr.channel',
    name: 'Price Channel Detection',
    category: 'support_resistance',
    description: 'Quantifies regression channel fit (R²).',
    evaluate(ctx, _params, cfg, meta) {
      const tl = detectTrendlines(ctx.candles);
      const price = last(ctx.candles)?.close ?? 0;
      const sup = tl.supportLine?.endPrice ?? price;
      const res = tl.resistanceLine?.endPrice ?? price;
      const span = Math.max(1e-9, res - sup);
      const pos = clamp((price - sup) / span, 0, 1);
      const score = clamp(80 - pos * 60, 20, 80);
      const bias = pos < 0.3 ? 'bullish' : pos > 0.7 ? 'bearish' : 'neutral';
      return makeFeature(meta, { pos, channelR2: tl.channelR2 }, score, bias, 0.7, cfg, `Channel pos ${(pos * 100).toFixed(0)}%`);
    },
  }),
];
