import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { analyzeOrderFlow, clamp, last } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

export const orderFlowPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'order_flow.bullish_ob',
    name: 'Bullish Order Block',
    category: 'order_flow',
    description: 'Detects active unmitigated bullish demand order blocks.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const bullObs = of.orderBlocks.filter((o) => o.direction === 'bullish' && !o.mitigated);
      const price = last(ctx.candles)?.close ?? 0;
      const near = bullObs.some((o) => price >= o.bottom * 0.995 && price <= o.top * 1.015);
      const score = near ? 86 : bullObs.length > 0 ? 68 : 50;
      return makeFeature(meta, { count: bullObs.length, near }, score, bullObs.length > 0 ? 'bullish' : 'neutral', near ? 0.88 : 0.65, cfg, `${bullObs.length} active Bullish OBs`);
    },
  }),
  definePlugin({
    id: 'order_flow.bearish_ob',
    name: 'Bearish Order Block',
    category: 'order_flow',
    description: 'Detects active unmitigated bearish supply order blocks.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const bearObs = of.orderBlocks.filter((o) => o.direction === 'bearish' && !o.mitigated);
      const price = last(ctx.candles)?.close ?? 0;
      const near = bearObs.some((o) => price >= o.bottom * 0.985 && price <= o.top * 1.005);
      const score = near ? 14 : bearObs.length > 0 ? 32 : 50;
      return makeFeature(meta, { count: bearObs.length, near }, score, bearObs.length > 0 ? 'bearish' : 'neutral', near ? 0.88 : 0.65, cfg, `${bearObs.length} active Bearish OBs`);
    },
  }),
  definePlugin({
    id: 'order_flow.breaker_block',
    name: 'Breaker Block',
    category: 'order_flow',
    description: 'Detects failed Order Blocks flipped to opposing S/R.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const breakers = of.orderBlocks.filter((o) => o.kind === 'breaker');
      const latest = breakers[breakers.length - 1];
      const bias = !latest ? 'neutral' : latest.direction === 'bullish' ? 'bearish' : 'bullish';
      const score = bias === 'bullish' ? 76 : bias === 'bearish' ? 24 : 50;
      return makeFeature(meta, { count: breakers.length }, score, bias, breakers.length > 0 ? 0.78 : 0.4, cfg, `${breakers.length} Breaker Blocks`);
    },
  }),
  definePlugin({
    id: 'order_flow.mitigation_block',
    name: 'Mitigation Block',
    category: 'order_flow',
    description: 'Tracks partially mitigated institutional zones.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const mitigated = of.orderBlocks.filter((o) => o.mitigated);
      return makeFeature(meta, { count: mitigated.length }, clamp(50 + mitigated.length * 4, 45, 75), 'neutral', 0.62, cfg, `${mitigated.length} mitigated zones`);
    },
  }),
  definePlugin({
    id: 'order_flow.fvg',
    name: 'Fair Value Gap (FVG)',
    category: 'order_flow',
    description: 'Three-candle imbalance magnet and support/resistance.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const active = of.fvgs.filter((f) => !f.inverse);
      const bullCount = active.filter((f) => f.direction === 'bullish').length;
      const bearCount = active.filter((f) => f.direction === 'bearish').length;
      const diff = bullCount - bearCount;
      const score = clamp(50 + diff * 10, 15, 85);
      const bias = diff > 0 ? 'bullish' : diff < 0 ? 'bearish' : 'neutral';
      return makeFeature(meta, { bullCount, bearCount }, score, bias, 0.82, cfg, `FVG Bull=${bullCount} Bear=${bearCount}`);
    },
  }),
  definePlugin({
    id: 'order_flow.inverse_fvg',
    name: 'Inverse Fair Value Gap (IFVG)',
    category: 'order_flow',
    description: 'Flipped FVG acting as continuation/reversal confirmation.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const inv = of.fvgs.filter((f) => f.inverse);
      const latest = inv[inv.length - 1];
      const bias = !latest ? 'neutral' : latest.direction === 'bullish' ? 'bearish' : 'bullish';
      const score = bias === 'bullish' ? 78 : bias === 'bearish' ? 22 : 50;
      return makeFeature(meta, { count: inv.length }, score, bias, inv.length > 0 ? 0.78 : 0.4, cfg, `${inv.length} Inverse FVGs`);
    },
  }),
  definePlugin({
    id: 'order_flow.imbalance',
    name: 'Price Imbalance Intensity',
    category: 'order_flow',
    description: 'Aggregates open inefficiency across active FVGs.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const score = clamp(50 + of.fvgs.length * 4, 45, 85);
      return makeFeature(meta, { activeImbalances: of.fvgs.length }, score, 'neutral', 0.7, cfg, `${of.fvgs.length} open inefficiencies`);
    },
  }),
  definePlugin({
    id: 'order_flow.bpr',
    name: 'Balanced Price Range (BPR)',
    category: 'order_flow',
    description: 'Detects overlapping bullish and bearish FVGs.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      const score = of.bprCount > 0 ? 74 : 50;
      return makeFeature(meta, { bprCount: of.bprCount }, score, 'neutral', of.bprCount > 0 ? 0.75 : 0.4, cfg, `${of.bprCount} BPR overlaps`);
    },
  }),
  definePlugin({
    id: 'order_flow.rejection_block',
    name: 'Rejection Block',
    category: 'order_flow',
    description: 'Long rejection wicks at swing extremes.',
    evaluate(ctx, _params, cfg, meta) {
      const c = last(ctx.candles);
      if (!c) return makeFeature(meta, {}, 50, 'neutral', 0.3, cfg, 'No candle');
      const upper = c.high - Math.max(c.open, c.close);
      const lower = Math.min(c.open, c.close) - c.low;
      const body = Math.max(1e-9, Math.abs(c.close - c.open));
      const bias = lower > body * 1.5 ? 'bullish' : upper > body * 1.5 ? 'bearish' : 'neutral';
      const score = bias === 'bullish' ? 76 : bias === 'bearish' ? 24 : 50;
      return makeFeature(meta, { upperWick: upper, lowerWick: lower }, score, bias, 0.72, cfg, `Rejection block: ${bias}`);
    },
  }),
  definePlugin({
    id: 'order_flow.volume_imbalance',
    name: 'Volume Imbalance (Open/Close Gap)',
    category: 'order_flow',
    description: 'Counts consecutive candle body gaps.',
    evaluate(ctx, _params, cfg, meta) {
      const of = analyzeOrderFlow(ctx.candles);
      return makeFeature(meta, { volumeImbalances: of.volumeImbalances }, clamp(50 + of.volumeImbalances * 3, 50, 80), 'neutral', 0.65, cfg, `${of.volumeImbalances} volume imbalances`);
    },
  }),
];
