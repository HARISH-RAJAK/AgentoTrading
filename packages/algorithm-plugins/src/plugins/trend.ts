import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import {
  adx,
  aroon,
  clamp,
  closes,
  ema,
  hma,
  ichimoku,
  kama,
  last,
  parabolicSar,
  sma,
  supertrend,
  vwma,
  wma,
} from '@trading-agent/math-core';
import { definePlugin, maBiasScore, makeFeature } from '../helpers.js';

export const trendPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'trend.ema_ribbon',
    name: 'EMA Ribbon (20/50/100/200)',
    category: 'trend',
    description: 'Evaluates multi-EMA stack alignment across 20, 50, 100, and 200 periods.',
    defaultParams: { p1: 20, p2: 50, p3: 100, p4: 200 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const e20 = last(ema(c, Number(params.p1))) ?? price;
      const e50 = last(ema(c, Number(params.p2))) ?? price;
      const e100 = last(ema(c, Number(params.p3))) ?? price;
      const e200 = last(ema(c, Number(params.p4))) ?? price;

      let bullPairs = 0;
      if (price > e20) bullPairs++;
      if (e20 > e50) bullPairs++;
      if (e50 > e100) bullPairs++;
      if (e100 > e200) bullPairs++;

      const score = 10 + (bullPairs / 4) * 80;
      const bias = bullPairs >= 3 ? 'bullish' : bullPairs <= 1 ? 'bearish' : 'neutral';
      return makeFeature(
        meta,
        { e20, e50, e100, e200, bullPairs },
        score,
        bias,
        Math.abs(bullPairs - 2) / 2,
        cfg,
        `EMA stack ${bullPairs}/4 bullish (${bias})`,
      );
    },
  }),
  definePlugin({
    id: 'trend.sma',
    name: 'Simple Moving Average (SMA)',
    category: 'trend',
    description: 'Price position relative to SMA.',
    defaultParams: { period: 50 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const val = last(sma(c, Number(params.period))) ?? price;
      const res = maBiasScore(price, val);
      return makeFeature(meta, { sma: val, pctDiff: res.pctDiff }, res.score, res.bias, 0.7, cfg, `Price ${(res.pctDiff * 100).toFixed(2)}% vs SMA`);
    },
  }),
  definePlugin({
    id: 'trend.vwma',
    name: 'Volume Weighted Moving Average (VWMA)',
    category: 'trend',
    description: 'Volume-weighted trend baseline.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const price = last(ctx.candles)?.close ?? 0;
      const val = last(vwma(ctx.candles, Number(params.period))) ?? price;
      const res = maBiasScore(price, val);
      return makeFeature(meta, { vwma: val }, res.score, res.bias, 0.75, cfg, `Price vs VWMA(${params.period}) ${res.bias}`);
    },
  }),
  definePlugin({
    id: 'trend.hma',
    name: 'Hull Moving Average (HMA)',
    category: 'trend',
    description: 'Low-lag Hull Moving Average slope & price cross.',
    defaultParams: { period: 21 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const series = hma(c, Number(params.period));
      const cur = last(series) ?? last(c) ?? 0;
      const prev = series[series.length - 2] ?? cur;
      const rising = cur > prev;
      const price = last(c) ?? 0;
      const score = price > cur && rising ? 85 : price < cur && !rising ? 15 : 50;
      const bias = score > 60 ? 'bullish' : score < 40 ? 'bearish' : 'neutral';
      return makeFeature(meta, { hma: cur, rising }, score, bias, 0.78, cfg, `HMA(${params.period}) is ${rising ? 'rising' : 'falling'}`);
    },
  }),
  definePlugin({
    id: 'trend.wma',
    name: 'Weighted Moving Average (WMA)',
    category: 'trend',
    description: 'Linearly weighted moving average trend signal.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const val = last(wma(c, Number(params.period))) ?? price;
      const res = maBiasScore(price, val);
      return makeFeature(meta, { wma: val }, res.score, res.bias, 0.65, cfg, `WMA(${params.period}) ${res.bias}`);
    },
  }),
  definePlugin({
    id: 'trend.kama',
    name: 'Kaufman Adaptive Moving Average (KAMA)',
    category: 'trend',
    description: 'Volatility-adaptive trend filter.',
    defaultParams: { erPeriod: 10, fast: 2, slow: 30 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const val = last(kama(c, Number(params.erPeriod), Number(params.fast), Number(params.slow))) ?? price;
      const res = maBiasScore(price, val);
      return makeFeature(meta, { kama: val }, res.score, res.bias, 0.76, cfg, `KAMA ${res.bias}`);
    },
  }),
  definePlugin({
    id: 'trend.supertrend',
    name: 'SuperTrend',
    category: 'trend',
    description: 'ATR-based SuperTrend directional regime.',
    defaultParams: { period: 10, multiplier: 3 },
    evaluate(ctx, params, cfg, meta) {
      const st = last(supertrend(ctx.candles, Number(params.period), Number(params.multiplier)));
      const dir = st?.direction ?? 'bullish';
      const score = dir === 'bullish' ? 84 : 16;
      return makeFeature(meta, { value: st?.value ?? 0, direction: dir }, score, dir, 0.85, cfg, `SuperTrend ${dir}`);
    },
  }),
  definePlugin({
    id: 'trend.adx',
    name: 'ADX & Directional Index',
    category: 'trend',
    description: 'Measures trend strength and +DI/-DI dominance.',
    defaultParams: { period: 14 },
    defaultThresholds: { strongTrend: 25 },
    evaluate(ctx, params, cfg, meta) {
      const res = adx(ctx.candles, Number(params.period));
      const strong = res.adx >= (cfg.thresholds.strongTrend ?? 25);
      const bull = res.plusDI > res.minusDI;
      const base = bull ? 55 + clamp(res.adx, 0, 40) : 45 - clamp(res.adx, 0, 40);
      const bias = !strong ? 'neutral' : bull ? 'bullish' : 'bearish';
      return makeFeature(meta, res, base, bias, clamp(res.adx / 50, 0.3, 0.95), cfg, `ADX ${res.adx.toFixed(1)} (${bias})`);
    },
  }),
  definePlugin({
    id: 'trend.aroon',
    name: 'Aroon Indicator',
    category: 'trend',
    description: 'Detects emerging trends via Aroon Up/Down oscillator.',
    defaultParams: { period: 25 },
    evaluate(ctx, params, cfg, meta) {
      const res = aroon(ctx.candles, Number(params.period));
      const score = clamp(50 + res.oscillator * 0.45, 5, 95);
      const bias = res.oscillator > 20 ? 'bullish' : res.oscillator < -20 ? 'bearish' : 'neutral';
      return makeFeature(meta, res, score, bias, 0.72, cfg, `Aroon Osc ${res.oscillator.toFixed(0)}`);
    },
  }),
  definePlugin({
    id: 'trend.ichimoku',
    name: 'Ichimoku Cloud',
    category: 'trend',
    description: 'Tenkan/Kijun cross and Kumo cloud position.',
    evaluate(ctx, _params, cfg, meta) {
      const ichi = ichimoku(ctx.candles);
      const price = last(ctx.candles)?.close ?? 0;
      const cloudTop = Math.max(ichi.senkouA, ichi.senkouB);
      const cloudBot = Math.min(ichi.senkouA, ichi.senkouB);
      let pts = 0;
      if (price > cloudTop) pts += 2;
      else if (price < cloudBot) pts -= 2;
      if (ichi.tenkan > ichi.kijun) pts += 1;
      else if (ichi.tenkan < ichi.kijun) pts -= 1;
      const score = clamp(50 + pts * 13, 10, 90);
      const bias = pts >= 2 ? 'bullish' : pts <= -2 ? 'bearish' : 'neutral';
      return makeFeature(meta, ichi, score, bias, 0.8, cfg, `Ichimoku ${bias} (pts=${pts})`);
    },
  }),
  definePlugin({
    id: 'trend.parabolic_sar',
    name: 'Parabolic SAR',
    category: 'trend',
    description: 'Trailing stop-and-reverse trend indicator.',
    defaultParams: { step: 0.02, maxAf: 0.2 },
    evaluate(ctx, params, cfg, meta) {
      const res = parabolicSar(ctx.candles, Number(params.step), Number(params.maxAf));
      const score = res.trend === 'bullish' ? 78 : 22;
      return makeFeature(meta, res, score, res.trend, 0.72, cfg, `Parabolic SAR ${res.trend}`);
    },
  }),
];
