import type { AlgorithmPlugin, OHLCVCandle } from '@trading-agent/shared-types';
import { analyzeMarketStructure, clamp, closes, ema, last } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

function getHtfCandles(candles: readonly OHLCVCandle[], htfMap?: Partial<Record<string, OHLCVCandle[]>>): OHLCVCandle[] {
  if (htfMap) {
    const firstKey = Object.keys(htfMap)[0];
    if (firstKey && htfMap[firstKey] && htfMap[firstKey]!.length >= 20) {
      return htfMap[firstKey]!;
    }
  }
  // Deterministic 4x bar aggregation fallback
  const agg: OHLCVCandle[] = [];
  for (let i = 0; i + 3 < candles.length; i += 4) {
    const chunk = candles.slice(i, i + 4);
    agg.push({
      timestamp: chunk[0]!.timestamp,
      open: chunk[0]!.open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk[chunk.length - 1]!.close,
      volume: chunk.reduce((a, b) => a + b.volume, 0),
    });
  }
  return agg;
}

export const mtfPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'mtf.trend_alignment',
    name: 'MTF Trend Alignment',
    category: 'multi_timeframe',
    description: 'Compares LTF EMA trend with HTF EMA trend.',
    evaluate(ctx, _params, cfg, meta) {
      const ltfC = closes(ctx.candles);
      const htf = getHtfCandles(ctx.candles, ctx.higherTimeframeCandles);
      const htfC = closes(htf);
      const ltfBull = (last(ltfC) ?? 0) > (last(ema(ltfC, 20)) ?? 0);
      const htfBull = (last(htfC) ?? 0) > (last(ema(htfC, 20)) ?? 0);
      const aligned = ltfBull === htfBull;
      const score = aligned ? (ltfBull ? 88 : 12) : 50;
      const bias = aligned ? (ltfBull ? 'bullish' : 'bearish') : 'neutral';
      return makeFeature(meta, { ltfBull, htfBull, aligned }, score, bias, aligned ? 0.88 : 0.45, cfg, aligned ? `MTF aligned ${bias}` : 'MTF conflict');
    },
  }),
  definePlugin({
    id: 'mtf.htf_confirmation',
    name: 'HTF Structure Confirmation',
    category: 'multi_timeframe',
    description: 'Verifies higher-timeframe structural direction.',
    evaluate(ctx, _params, cfg, meta) {
      const htf = getHtfCandles(ctx.candles, ctx.higherTimeframeCandles);
      const ms = analyzeMarketStructure(htf, 2);
      const score = ms.trend === 'bullish' ? 84 : ms.trend === 'bearish' ? 16 : 50;
      return makeFeature(meta, { htfTrend: ms.trend }, score, ms.trend === 'ranging' ? 'neutral' : ms.trend, 0.84, cfg, `HTF structure: ${ms.trend}`);
    },
  }),
  definePlugin({
    id: 'mtf.ltf_entry',
    name: 'LTF Precision Entry Trigger',
    category: 'multi_timeframe',
    description: 'Checks LTF momentum pullbacks aligned with HTF.',
    evaluate(ctx, _params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const e20 = last(ema(c, 20)) ?? price;
      const dist = Math.abs(price - e20) / Math.max(1e-9, price);
      const near = dist < 0.006;
      const bull = price >= e20;
      const score = near ? (bull ? 78 : 22) : 52;
      return makeFeature(meta, { distToEma20: dist }, score, near ? (bull ? 'bullish' : 'bearish') : 'neutral', 0.72, cfg, near ? 'Near LTF EMA20 trigger' : 'Extended from EMA20');
    },
  }),
  definePlugin({
    id: 'mtf.fractal_analysis',
    name: 'Bill Williams / SMC Fractal Alignment',
    category: 'multi_timeframe',
    description: 'Counts fractal structural consistency across LTF & HTF.',
    evaluate(ctx, _params, cfg, meta) {
      const ltfMs = analyzeMarketStructure(ctx.candles, 2);
      const htfMs = analyzeMarketStructure(getHtfCandles(ctx.candles, ctx.higherTimeframeCandles), 2);
      const same = ltfMs.trend === htfMs.trend && ltfMs.trend !== 'ranging';
      const score = same ? (ltfMs.trend === 'bullish' ? 85 : 15) : 50;
      return makeFeature(meta, { ltf: ltfMs.trend, htf: htfMs.trend }, score, same ? (ltfMs.trend as 'bullish' | 'bearish') : 'neutral', same ? 0.82 : 0.45, cfg, `Fractals ${same ? 'aligned' : 'divergent'}`);
    },
  }),
  definePlugin({
    id: 'mtf.bos',
    name: 'Multi-Timeframe BOS',
    category: 'multi_timeframe',
    description: 'Detects synchronized HTF + LTF Break of Structure.',
    evaluate(ctx, _params, cfg, meta) {
      const ltfBreaks = analyzeMarketStructure(ctx.candles, 2).breaks;
      const htfBreaks = analyzeMarketStructure(getHtfCandles(ctx.candles, ctx.higherTimeframeCandles), 2).breaks;
      const lastLtf = ltfBreaks[ltfBreaks.length - 1];
      const lastHtf = htfBreaks[htfBreaks.length - 1];
      const sync = lastLtf && lastHtf && lastLtf.direction === lastHtf.direction;
      const score = sync ? (lastLtf.direction === 'bullish' ? 90 : 10) : lastLtf ? (lastLtf.direction === 'bullish' ? 72 : 28) : 50;
      const bias = sync ? lastLtf.direction : lastLtf?.direction ?? 'neutral';
      return makeFeature(meta, { sync: Boolean(sync), ltf: lastLtf?.type ?? 'none' }, clamp(score, 5, 95), bias, sync ? 0.9 : 0.5, cfg, sync ? `Synchronized MTF BOS (${bias})` : 'No MTF BOS sync');
    },
  }),
];
