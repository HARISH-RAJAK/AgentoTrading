import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import {
  accumulationDistribution,
  clamp,
  cmf,
  easeOfMovement,
  last,
  mfi,
  obv,
  pvt,
  sma,
  volumeDelta,
  volumeProfile,
  vwap,
} from '@trading-agent/math-core';
import { definePlugin, formatDynamicPrice, maBiasScore, makeFeature } from '../helpers.js';

export const volumePlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'volume.obv',
    name: 'On-Balance Volume (OBV)',
    category: 'volume',
    description: 'Cumulative volume flow trend vs its moving average.',
    evaluate(ctx, _params, cfg, meta) {
      const series = obv(ctx.candles);
      const cur = last(series) ?? 0;
      const avg = last(sma(series, 20)) ?? cur;
      const bias = cur > avg ? 'bullish' : cur < avg ? 'bearish' : 'neutral';
      const score = cur > avg ? 78 : cur < avg ? 22 : 50;
      return makeFeature(meta, { obv: cur, obvSma20: avg }, score, bias, 0.76, cfg, `OBV ${bias} vs SMA20`);
    },
  }),
  definePlugin({
    id: 'volume.cmf',
    name: 'Chaikin Money Flow (CMF)',
    category: 'volume',
    description: 'Volume-weighted accumulation/distribution pressure.',
    defaultParams: { period: 20 },
    evaluate(ctx, params, cfg, meta) {
      const val = cmf(ctx.candles, Number(params.period));
      const score = clamp(50 + val * 120, 5, 95);
      const bias = val > 0.05 ? 'bullish' : val < -0.05 ? 'bearish' : 'neutral';
      return makeFeature(meta, { cmf: val }, score, bias, 0.8, cfg, `CMF=${val.toFixed(3)}`);
    },
  }),
  definePlugin({
    id: 'volume.vwap',
    name: 'Volume Weighted Average Price (VWAP)',
    category: 'volume',
    description: 'Institutional fair value benchmark.',
    evaluate(ctx, _params, cfg, meta) {
      const price = last(ctx.candles)?.close ?? 0;
      const val = vwap(ctx.candles.slice(-100));
      const res = maBiasScore(price, val, 0.015);
      return makeFeature(meta, { vwap: val }, res.score, res.bias, 0.84, cfg, `Price ${res.bias} vs VWAP`);
    },
  }),
  definePlugin({
    id: 'volume.profile',
    name: 'Volume Profile (POC / VAH / VAL)',
    category: 'volume',
    description: 'Identifies Point of Control and 70% Value Area bounds.',
    defaultParams: { bins: 24 },
    evaluate(ctx, params, cfg, meta) {
      const vp = volumeProfile(ctx.candles.slice(-150), Number(params.bins));
      const price = last(ctx.candles)?.close ?? vp.poc;
      const bias = price > vp.vah ? 'bullish' : price < vp.val ? 'bearish' : price > vp.poc ? 'bullish' : 'bearish';
      const score = price > vp.vah ? 82 : price < vp.val ? 18 : price > vp.poc ? 65 : 35;
      return makeFeature(meta, vp, score, bias, 0.78, cfg, `VP POC=${formatDynamicPrice(vp.poc)}`);
    },
  }),
  definePlugin({
    id: 'volume.delta',
    name: 'Volume Delta & Aggressive Flow',
    category: 'volume',
    description: 'Net taker buy vs sell aggression.',
    defaultParams: { lookback: 20 },
    evaluate(ctx, params, cfg, meta) {
      const vd = volumeDelta(ctx.candles, Number(params.lookback));
      const score = clamp(vd.buyRatio * 100, 10, 90);
      const bias = vd.buyRatio > 0.54 ? 'bullish' : vd.buyRatio < 0.46 ? 'bearish' : 'neutral';
      return makeFeature(meta, vd, score, bias, 0.82, cfg, `Buy ratio ${(vd.buyRatio * 100).toFixed(1)}%`);
    },
  }),
  definePlugin({
    id: 'volume.mfi',
    name: 'Money Flow Index (MFI)',
    category: 'volume',
    description: 'Volume-weighted RSI.',
    defaultParams: { period: 14 },
    evaluate(ctx, params, cfg, meta) {
      const val = mfi(ctx.candles, Number(params.period));
      const bias = val < 25 ? 'bullish' : val > 75 ? 'bearish' : val > 55 ? 'bullish' : val < 45 ? 'bearish' : 'neutral';
      const score = val < 25 ? 80 : val > 75 ? 20 : val;
      return makeFeature(meta, { mfi: val }, score, bias, 0.75, cfg, `MFI=${val.toFixed(1)}`);
    },
  }),
  definePlugin({
    id: 'volume.eom',
    name: 'Ease of Movement (EOM)',
    category: 'volume',
    description: 'Price movement efficiency per unit of volume.',
    defaultParams: { period: 14 },
    evaluate(ctx, params, cfg, meta) {
      const val = easeOfMovement(ctx.candles, Number(params.period));
      const bias = val > 0 ? 'bullish' : val < 0 ? 'bearish' : 'neutral';
      const score = val > 0 ? 68 : val < 0 ? 32 : 50;
      return makeFeature(meta, { eom: val }, score, bias, 0.6, cfg, `EOM ${bias}`);
    },
  }),
  definePlugin({
    id: 'volume.ad_line',
    name: 'Accumulation / Distribution Line',
    category: 'volume',
    description: 'Cumulative Close Location Value weighted by volume.',
    evaluate(ctx, _params, cfg, meta) {
      const series = accumulationDistribution(ctx.candles);
      const cur = last(series) ?? 0;
      const avg = last(sma(series, 20)) ?? cur;
      const bias = cur > avg ? 'bullish' : cur < avg ? 'bearish' : 'neutral';
      const score = cur > avg ? 74 : cur < avg ? 26 : 50;
      return makeFeature(meta, { ad: cur, adSma20: avg }, score, bias, 0.72, cfg, `A/D ${bias}`);
    },
  }),
  definePlugin({
    id: 'volume.pvt',
    name: 'Price Volume Trend (PVT)',
    category: 'volume',
    description: 'Percentage price change cumulative volume trend.',
    evaluate(ctx, _params, cfg, meta) {
      const series = pvt(ctx.candles);
      const cur = last(series) ?? 0;
      const avg = last(sma(series, 20)) ?? cur;
      const bias = cur > avg ? 'bullish' : cur < avg ? 'bearish' : 'neutral';
      const score = cur > avg ? 72 : cur < avg ? 28 : 50;
      return makeFeature(meta, { pvt: cur }, score, bias, 0.7, cfg, `PVT ${bias}`);
    },
  }),
];
