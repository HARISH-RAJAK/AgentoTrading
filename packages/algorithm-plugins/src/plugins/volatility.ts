import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import {
  atr,
  bollingerBands,
  choppinessIndex,
  clamp,
  closes,
  donchianChannel,
  historicalVolatility,
  keltnerChannel,
  last,
  stdDev,
} from '@trading-agent/math-core';
import { definePlugin, formatDynamicPrice, makeFeature } from '../helpers.js';

export const volatilityPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'volatility.atr',
    name: 'Average True Range (ATR)',
    category: 'volatility',
    description: 'Measures average candle range expansion.',
    defaultParams: { period: 14 },
    evaluate(ctx, params, cfg, meta) {
      const val = last(atr(ctx.candles, Number(params.period))) ?? 0;
      const price = Math.max(1e-9, last(ctx.candles)?.close ?? 1);
      const atrPct = (val / price) * 100;
      const score = clamp(75 - Math.abs(atrPct - 1.5) * 10, 25, 85);
      return makeFeature(meta, { atr: val, atrPct }, score, 'neutral', 0.75, cfg, `ATR=${formatDynamicPrice(val)} (${atrPct.toFixed(2)}%)`);
    },
  }),
  definePlugin({
    id: 'volatility.bollinger',
    name: 'Bollinger Bands',
    category: 'volatility',
    description: 'Volatility envelope squeeze and %B positioning.',
    defaultParams: { period: 20, multiplier: 2 },
    evaluate(ctx, params, cfg, meta) {
      const bb = last(bollingerBands(closes(ctx.candles), Number(params.period), Number(params.multiplier)));
      const pctB = bb?.percentB ?? 0.5;
      const score = clamp(pctB * 80 + 10, 10, 90);
      const bias = pctB > 0.6 ? 'bullish' : pctB < 0.4 ? 'bearish' : 'neutral';
      return makeFeature(meta, bb ?? { percentB: 0.5 }, score, bias, 0.72, cfg, `BB %B=${(pctB * 100).toFixed(1)}%`);
    },
  }),
  definePlugin({
    id: 'volatility.keltner',
    name: 'Keltner Channel',
    category: 'volatility',
    description: 'ATR-based trend volatility channel.',
    defaultParams: { emaPeriod: 20, atrPeriod: 10, multiplier: 2 },
    evaluate(ctx, params, cfg, meta) {
      const kc = last(keltnerChannel(ctx.candles, Number(params.emaPeriod), Number(params.atrPeriod), Number(params.multiplier)));
      const price = last(ctx.candles)?.close ?? 0;
      const bias = !kc ? 'neutral' : price > kc.upper ? 'bullish' : price < kc.lower ? 'bearish' : price > kc.middle ? 'bullish' : 'bearish';
      const score = !kc ? 50 : price > kc.upper ? 84 : price < kc.lower ? 16 : price > kc.middle ? 62 : 38;
      return makeFeature(meta, kc ?? {}, score, bias, 0.7, cfg, `Keltner ${bias}`);
    },
  }),
  definePlugin({
    id: 'volatility.donchian',
    name: 'Donchian Channel',
    category: 'volatility',
    description: 'Breakout channel over N-period highs/lows.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const dc = last(donchianChannel(ctx.candles, Number(params.period)));
      const price = last(ctx.candles)?.close ?? 0;
      const span = dc ? Math.max(1e-9, dc.upper - dc.lower) : 1;
      const pos = dc ? (price - dc.lower) / span : 0.5;
      const score = clamp(pos * 100, 5, 95);
      const bias = pos > 0.65 ? 'bullish' : pos < 0.35 ? 'bearish' : 'neutral';
      return makeFeature(meta, dc ?? {}, score, bias, 0.72, cfg, `Donchian pos ${(pos * 100).toFixed(0)}%`);
    },
  }),
  definePlugin({
    id: 'volatility.stddev',
    name: 'Standard Deviation',
    category: 'volatility',
    description: 'Rolling return dispersion.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles).slice(-Number(params.period));
      const sd = stdDev(c);
      const price = Math.max(1e-9, last(c) ?? 1);
      const sdPct = (sd / price) * 100;
      const score = clamp(70 - Math.abs(sdPct - 2) * 8, 25, 85);
      return makeFeature(meta, { stdDev: sd, sdPct }, score, 'neutral', 0.65, cfg, `StdDev=${sdPct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'volatility.historical',
    name: 'Historical Volatility',
    category: 'volatility',
    description: 'Annualized log-return volatility.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const hv = historicalVolatility(closes(ctx.candles), Number(params.period));
      const score = clamp(75 - Math.abs(hv - 45) * 0.4, 20, 85);
      return makeFeature(meta, { hv }, score, 'neutral', 0.65, cfg, `HV=${hv.toFixed(1)}%`);
    },
  }),
  definePlugin({
    id: 'volatility.choppiness',
    name: 'Choppiness Index',
    category: 'volatility',
    description: 'Distinguishes trending (<38.2) vs choppy (>61.8) regimes.',
    defaultParams: { period: 14 },
    evaluate(ctx, params, cfg, meta) {
      const ci = choppinessIndex(ctx.candles, Number(params.period));
      const trendingQuality = clamp(100 - ci, 10, 95);
      return makeFeature(meta, { choppiness: ci }, trendingQuality, 'neutral', 0.85, cfg, `Choppiness=${ci.toFixed(1)} (${ci < 38.2 ? 'Trending' : ci > 61.8 ? 'Choppy' : 'Balanced'})`);
    },
  }),
];
