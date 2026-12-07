import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import {
  awesomeOscillator,
  cci,
  clamp,
  closes,
  dpo,
  last,
  macd,
  momentumOscillator,
  ppo,
  roc,
  rsi,
  stochasticRsi,
  trix,
} from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

export const momentumPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'momentum.rsi',
    name: 'Relative Strength Index (RSI)',
    category: 'momentum',
    description: 'Wilder RSI momentum and overbought/oversold regime.',
    defaultParams: { period: 14 },
    defaultThresholds: { overbought: 70, oversold: 30 },
    evaluate(ctx, params, cfg, meta) {
      const val = last(rsi(closes(ctx.candles), Number(params.period))) ?? 50;
      const ob = cfg.thresholds.overbought ?? 70;
      const os = cfg.thresholds.oversold ?? 30;
      const bias = val > 55 && val < ob ? 'bullish' : val <= os ? 'bullish' : val < 45 && val > os ? 'bearish' : val >= ob ? 'bearish' : 'neutral';
      const score = val <= os ? 80 : val >= ob ? 20 : val;
      return makeFeature(meta, { rsi: val }, score, bias, 0.78, cfg, `RSI(${params.period})=${val.toFixed(1)}`);
    },
  }),
  definePlugin({
    id: 'momentum.stoch_rsi',
    name: 'Stochastic RSI',
    category: 'momentum',
    description: 'Fast StochRSI K/D crossover and extreme zones.',
    defaultParams: { rsiPeriod: 14, stochPeriod: 14, kPeriod: 3, dPeriod: 3 },
    evaluate(ctx, params, cfg, meta) {
      const res = stochasticRsi(closes(ctx.candles), Number(params.rsiPeriod), Number(params.stochPeriod), Number(params.kPeriod), Number(params.dPeriod));
      const score = res.k > res.d && res.k < 80 ? 74 : res.k < res.d && res.k > 20 ? 26 : 50;
      const bias = score > 60 ? 'bullish' : score < 40 ? 'bearish' : 'neutral';
      return makeFeature(meta, res, score, bias, 0.7, cfg, `StochRSI K=${res.k.toFixed(1)} D=${res.d.toFixed(1)}`);
    },
  }),
  definePlugin({
    id: 'momentum.macd',
    name: 'MACD (12/26/9)',
    category: 'momentum',
    description: 'MACD histogram & signal line momentum.',
    defaultParams: { fast: 12, slow: 26, signal: 9 },
    evaluate(ctx, params, cfg, meta) {
      const res = macd(closes(ctx.candles), Number(params.fast), Number(params.slow), Number(params.signal));
      const price = Math.max(1e-9, last(ctx.candles)?.close ?? 1);
      const normHist = (res.histogram / price) * 1000;
      const score = clamp(50 + normHist * 12, 10, 90);
      const bias = res.histogram > 0 && res.macdLine > res.signalLine ? 'bullish' : res.histogram < 0 ? 'bearish' : 'neutral';
      return makeFeature(meta, res, score, bias, 0.8, cfg, `MACD hist=${res.histogram.toFixed(4)}`);
    },
  }),
  definePlugin({
    id: 'momentum.cci',
    name: 'Commodity Channel Index (CCI)',
    category: 'momentum',
    description: 'Statistical price deviation from typical mean.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const val = cci(ctx.candles, Number(params.period));
      const score = clamp(50 + val * 0.2, 10, 90);
      const bias = val > 100 ? 'bullish' : val < -100 ? 'bearish' : 'neutral';
      return makeFeature(meta, { cci: val }, score, bias, 0.68, cfg, `CCI(${params.period})=${val.toFixed(1)}`);
    },
  }),
  definePlugin({
    id: 'momentum.roc',
    name: 'Rate of Change (ROC)',
    category: 'momentum',
    description: 'Percentage price velocity over N periods.',
    defaultParams: { period: 12 },
    evaluate(ctx, params, cfg, meta) {
      const val = roc(closes(ctx.candles), Number(params.period));
      const score = clamp(50 + val * 8, 5, 95);
      const bias = val > 0.5 ? 'bullish' : val < -0.5 ? 'bearish' : 'neutral';
      return makeFeature(meta, { roc: val }, score, bias, 0.65, cfg, `ROC=${val.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'momentum.oscillator',
    name: 'Momentum Oscillator',
    category: 'momentum',
    description: 'Absolute price momentum delta.',
    defaultParams: { period: 10 },
    evaluate(ctx, params, cfg, meta) {
      const c = closes(ctx.candles);
      const val = momentumOscillator(c, Number(params.period));
      const price = Math.max(1e-9, last(c) ?? 1);
      const pct = (val / price) * 100;
      const score = clamp(50 + pct * 8, 5, 95);
      const bias = pct > 0.3 ? 'bullish' : pct < -0.3 ? 'bearish' : 'neutral';
      return makeFeature(meta, { momentum: val, pct }, score, bias, 0.65, cfg, `Momentum=${pct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'momentum.trix',
    name: 'TRIX Triple Smoothed EMA',
    category: 'momentum',
    description: 'Noise-filtered triple EMA rate of change.',
    defaultParams: { period: 15 },
    evaluate(ctx, params, cfg, meta) {
      const val = trix(closes(ctx.candles), Number(params.period));
      const score = clamp(50 + val * 120, 10, 90);
      const bias = val > 0.02 ? 'bullish' : val < -0.02 ? 'bearish' : 'neutral';
      return makeFeature(meta, { trix: val }, score, bias, 0.72, cfg, `TRIX=${val.toFixed(4)}`);
    },
  }),
  definePlugin({
    id: 'momentum.awesome_oscillator',
    name: 'Awesome Oscillator (AO)',
    category: 'momentum',
    description: 'Median price 5/34 SMA momentum.',
    evaluate(ctx, _params, cfg, meta) {
      const val = awesomeOscillator(ctx.candles);
      const price = Math.max(1e-9, last(ctx.candles)?.close ?? 1);
      const norm = (val / price) * 1000;
      const score = clamp(50 + norm * 4, 10, 90);
      const bias = val > 0 ? 'bullish' : val < 0 ? 'bearish' : 'neutral';
      return makeFeature(meta, { ao: val }, score, bias, 0.7, cfg, `AO=${val.toFixed(3)}`);
    },
  }),
  definePlugin({
    id: 'momentum.ppo',
    name: 'Percentage Price Oscillator (PPO)',
    category: 'momentum',
    description: 'Normalized percentage EMA spread.',
    defaultParams: { fast: 12, slow: 26 },
    evaluate(ctx, params, cfg, meta) {
      const val = ppo(closes(ctx.candles), Number(params.fast), Number(params.slow));
      const score = clamp(50 + val * 15, 10, 90);
      const bias = val > 0.1 ? 'bullish' : val < -0.1 ? 'bearish' : 'neutral';
      return makeFeature(meta, { ppo: val }, score, bias, 0.72, cfg, `PPO=${val.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'momentum.dpo',
    name: 'Detrended Price Oscillator (DPO)',
    category: 'momentum',
    description: 'Isolates short-term cycles from longer trends.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const val = dpo(closes(ctx.candles), Number(params.period));
      const price = Math.max(1e-9, last(ctx.candles)?.close ?? 1);
      const pct = (val / price) * 100;
      const score = clamp(50 + pct * 10, 10, 90);
      const bias = pct > 0.2 ? 'bullish' : pct < -0.2 ? 'bearish' : 'neutral';
      return makeFeature(meta, { dpo: val }, score, bias, 0.6, cfg, `DPO=${pct.toFixed(2)}%`);
    },
  }),
];
