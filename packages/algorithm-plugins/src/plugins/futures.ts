import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { clamp, last } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

export const futuresPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'futures.open_interest',
    name: 'Open Interest Trend',
    category: 'futures',
    description: 'Evaluates OI expansion/contraction aligned with price.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Futures OI unavailable');
      const priceUp = (last(ctx.candles)?.close ?? 0) >= (last(ctx.candles)?.open ?? 0);
      const oiUp = f.openInterestChangePct > 0;
      const score = oiUp && priceUp ? 80 : oiUp && !priceUp ? 20 : 50;
      const bias = oiUp && priceUp ? 'bullish' : oiUp && !priceUp ? 'bearish' : 'neutral';
      return makeFeature(meta, { oi: f.openInterest, oiChangePct: f.openInterestChangePct }, score, bias, 0.8, cfg, `OI ${f.openInterestChangePct >= 0 ? '+' : ''}${f.openInterestChangePct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'futures.funding_rate',
    name: 'Funding Rate Crowding',
    category: 'futures',
    description: 'Detects overcrowded long/short perpetual positioning.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Funding unavailable');
      const frBps = f.fundingRate * 10_000;
      // Slightly negative funding in uptrend is contrarian bullish; extreme positive is crowded long
      const score = frBps > 5 ? 30 : frBps < -3 ? 75 : 55;
      const bias = frBps > 5 ? 'bearish' : frBps < -3 ? 'bullish' : 'neutral';
      return makeFeature(meta, { fundingRate: f.fundingRate, bps: frBps }, score, bias, 0.75, cfg, `Funding ${(f.fundingRate * 100).toFixed(4)}%`);
    },
  }),
  definePlugin({
    id: 'futures.long_short_ratio',
    name: 'Long / Short Account Ratio',
    category: 'futures',
    description: 'Tracks retail positioning skew.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'L/S unavailable');
      const r = f.longShortRatio;
      const score = r > 2.2 ? 30 : r < 0.7 ? 75 : 52;
      const bias = r > 2.2 ? 'bearish' : r < 0.7 ? 'bullish' : 'neutral';
      return makeFeature(meta, { longShortRatio: r }, score, bias, 0.7, cfg, `L/S Ratio=${r.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'futures.liquidation_heatmap',
    name: 'Liquidation Heatmap Clusters',
    category: 'futures',
    description: 'Identifies nearby short vs long liquidation magnets.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f || f.estimatedLiquidationClusters.length === 0) {
        return makeFeature(meta, { clusters: 0 }, 50, 'neutral', 0.35, cfg, 'No liquidation clusters');
      }
      const shortLiq = f.estimatedLiquidationClusters.filter((c) => c.side === 'short').reduce((a, b) => a + b.intensity, 0);
      const longLiq = f.estimatedLiquidationClusters.filter((c) => c.side === 'long').reduce((a, b) => a + b.intensity, 0);
      const score = shortLiq > longLiq ? 72 : longLiq > shortLiq ? 28 : 50;
      const bias = shortLiq > longLiq ? 'bullish' : longLiq > shortLiq ? 'bearish' : 'neutral';
      return makeFeature(meta, { shortLiq, longLiq }, score, bias, 0.74, cfg, `Liq magnet: ${bias}`);
    },
  }),
  definePlugin({
    id: 'futures.taker_ratio',
    name: 'Taker Buy / Sell Ratio',
    category: 'futures',
    description: 'Measures market-order taker aggression.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Taker ratio unavailable');
      const score = clamp(50 + (f.takerBuySellRatio - 1) * 50, 15, 85);
      const bias = f.takerBuySellRatio > 1.08 ? 'bullish' : f.takerBuySellRatio < 0.92 ? 'bearish' : 'neutral';
      return makeFeature(meta, { takerBuySellRatio: f.takerBuySellRatio }, score, bias, 0.8, cfg, `Taker B/S=${f.takerBuySellRatio.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'futures.basis',
    name: 'Futures Basis Spread',
    category: 'futures',
    description: 'Spot-to-futures contango/backwardation premium.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Basis unavailable');
      const score = clamp(50 + f.basisPct * 40, 20, 80);
      const bias = f.basisPct > 0.05 ? 'bullish' : f.basisPct < -0.05 ? 'bearish' : 'neutral';
      return makeFeature(meta, { basisPct: f.basisPct }, score, bias, 0.68, cfg, `Basis ${f.basisPct.toFixed(3)}%`);
    },
  }),
  definePlugin({
    id: 'futures.mark_price',
    name: 'Mark Price Divergence',
    category: 'futures',
    description: 'Checks spot last price dislocation vs Mark Price.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      const close = last(ctx.candles)?.close ?? 0;
      if (!f || close <= 0) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Mark price unavailable');
      const divPct = ((close - f.markPrice) / f.markPrice) * 100;
      return makeFeature(meta, { markPrice: f.markPrice, divPct }, clamp(50 - divPct * 15, 25, 75), 'neutral', 0.6, cfg, `Mark=${f.markPrice.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'futures.index_price',
    name: 'Index Price Anchor',
    category: 'futures',
    description: 'Tracks perpetual spread vs underlying composite index.',
    evaluate(ctx, _params, cfg, meta) {
      const f = ctx.futures;
      if (!f) return makeFeature(meta, { available: false }, 50, 'neutral', 0.3, cfg, 'Index price unavailable');
      const spreadPct = ((f.markPrice - f.indexPrice) / Math.max(1e-9, f.indexPrice)) * 100;
      return makeFeature(meta, { indexPrice: f.indexPrice, spreadPct }, clamp(50 + spreadPct * 20, 25, 75), 'neutral', 0.6, cfg, `Index=${f.indexPrice.toFixed(2)}`);
    },
  }),
];
