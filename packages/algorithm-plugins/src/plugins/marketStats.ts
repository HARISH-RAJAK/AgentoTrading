import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { atr, clamp, closes, historicalVolatility, last } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

export const marketStatsPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'stats.atr_pct',
    name: 'ATR %',
    category: 'market_stats',
    description: 'ATR normalized as a percentage of spot price.',
    evaluate(ctx, _params, cfg, meta) {
      const val = last(atr(ctx.candles, 14)) ?? 0;
      const price = Math.max(1e-9, last(ctx.candles)?.close ?? 1);
      const atrPct = (val / price) * 100;
      return makeFeature(meta, { atrPct }, clamp(75 - Math.abs(atrPct - 1.2) * 10, 25, 85), 'neutral', 0.75, cfg, `ATR %=${atrPct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'stats.daily_range',
    name: 'Daily Range Expansion',
    category: 'market_stats',
    description: 'High-low range over last 24 bars.',
    evaluate(ctx, _params, cfg, meta) {
      const slice = ctx.candles.slice(-24);
      const hi = slice.length ? Math.max(...slice.map((c) => c.high)) : 0;
      const lo = slice.length ? Math.min(...slice.map((c) => c.low)) : 0;
      const price = Math.max(1e-9, last(slice)?.close ?? 1);
      const rangePct = ((hi - lo) / price) * 100;
      return makeFeature(meta, { rangePct, hi, lo }, clamp(50 + rangePct * 2, 35, 85), 'neutral', 0.65, cfg, `24-bar range ${rangePct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'stats.weekly_range',
    name: 'Weekly Range Profile',
    category: 'market_stats',
    description: 'Position within trailing 100-bar range.',
    evaluate(ctx, _params, cfg, meta) {
      const slice = ctx.candles.slice(-100);
      const hi = slice.length ? Math.max(...slice.map((c) => c.high)) : 0;
      const lo = slice.length ? Math.min(...slice.map((c) => c.low)) : 0;
      const price = last(slice)?.close ?? lo;
      const pos = hi === lo ? 0.5 : (price - lo) / (hi - lo);
      return makeFeature(meta, { rangePos: pos }, clamp(pos * 100, 10, 90), pos > 0.6 ? 'bullish' : pos < 0.4 ? 'bearish' : 'neutral', 0.68, cfg, `Weekly range pos ${(pos * 100).toFixed(0)}%`);
    },
  }),
  definePlugin({
    id: 'stats.monthly_range',
    name: 'Monthly Macro Range',
    category: 'market_stats',
    description: 'Macro structural range percentile across full buffer.',
    evaluate(ctx, _params, cfg, meta) {
      const hi = ctx.candles.length ? Math.max(...ctx.candles.map((c) => c.high)) : 0;
      const lo = ctx.candles.length ? Math.min(...ctx.candles.map((c) => c.low)) : 0;
      const price = last(ctx.candles)?.close ?? lo;
      const pos = hi === lo ? 0.5 : (price - lo) / (hi - lo);
      return makeFeature(meta, { macroPos: pos }, clamp(pos * 100, 10, 90), pos > 0.6 ? 'bullish' : pos < 0.4 ? 'bearish' : 'neutral', 0.65, cfg, `Macro range ${(pos * 100).toFixed(0)}%`);
    },
  }),
  definePlugin({
    id: 'stats.volatility_pct',
    name: 'Volatility %',
    category: 'market_stats',
    description: 'Normalized annualized volatility percentile.',
    evaluate(ctx, _params, cfg, meta) {
      const hv = historicalVolatility(closes(ctx.candles), 20);
      return makeFeature(meta, { volatilityPct: hv }, clamp(70 - Math.abs(hv - 40) * 0.3, 25, 85), 'neutral', 0.65, cfg, `Vol=${hv.toFixed(1)}%`);
    },
  }),
  definePlugin({
    id: 'stats.gap_detection',
    name: 'Gap Detection',
    category: 'market_stats',
    description: 'Detects open-to-previous-close price gaps.',
    evaluate(ctx, _params, cfg, meta) {
      const cur = ctx.candles[ctx.candles.length - 1];
      const prev = ctx.candles[ctx.candles.length - 2];
      if (!cur || !prev) return makeFeature(meta, { gapPct: 0 }, 50, 'neutral', 0.3, cfg, 'No gap');
      const gapPct = ((cur.open - prev.close) / Math.max(1e-9, prev.close)) * 100;
      const bias = gapPct > 0.15 ? 'bullish' : gapPct < -0.15 ? 'bearish' : 'neutral';
      return makeFeature(meta, { gapPct }, clamp(50 + gapPct * 25, 15, 85), bias, 0.65, cfg, `Gap ${gapPct.toFixed(3)}%`);
    },
  }),
  definePlugin({
    id: 'stats.candle_body_ratio',
    name: 'Candle Body Ratio',
    category: 'market_stats',
    description: 'Body-to-range conviction ratio of latest candle.',
    evaluate(ctx, _params, cfg, meta) {
      const c = last(ctx.candles);
      if (!c) return makeFeature(meta, { ratio: 0.5 }, 50, 'neutral', 0.3, cfg, 'No data');
      const range = Math.max(1e-9, c.high - c.low);
      const ratio = Math.abs(c.close - c.open) / range;
      const bull = c.close >= c.open;
      const score = bull ? 50 + ratio * 40 : 50 - ratio * 40;
      return makeFeature(meta, { bodyRatio: ratio }, score, ratio > 0.5 ? (bull ? 'bullish' : 'bearish') : 'neutral', 0.72, cfg, `Body ${(ratio * 100).toFixed(0)}%`);
    },
  }),
  definePlugin({
    id: 'stats.wick_ratio',
    name: 'Wick Rejection Ratio',
    category: 'market_stats',
    description: 'Compares lower vs upper wick pressure.',
    evaluate(ctx, _params, cfg, meta) {
      const c = last(ctx.candles);
      if (!c) return makeFeature(meta, { wickBalance: 0 }, 50, 'neutral', 0.3, cfg, 'No data');
      const range = Math.max(1e-9, c.high - c.low);
      const upper = (c.high - Math.max(c.open, c.close)) / range;
      const lower = (Math.min(c.open, c.close) - c.low) / range;
      const diff = lower - upper;
      const score = clamp(50 + diff * 60, 15, 85);
      const bias = diff > 0.2 ? 'bullish' : diff < -0.2 ? 'bearish' : 'neutral';
      return makeFeature(meta, { upperWickRatio: upper, lowerWickRatio: lower }, score, bias, 0.68, cfg, `Wick balance ${(diff * 100).toFixed(0)}%`);
    },
  }),
];
