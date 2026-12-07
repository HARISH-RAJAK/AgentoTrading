import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { analyzeLiquidity, analyzeMarketStructure, clamp } from '@trading-agent/math-core';
import { definePlugin, formatDynamicPrice, makeFeature } from '../helpers.js';

export const smcPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'smc.market_structure',
    name: 'Market Structure (HH/HL/LH/LL)',
    category: 'smc',
    description: 'Identifies structural swing progression.',
    defaultParams: { lookback: 3 },
    evaluate(ctx, params, cfg, meta) {
      const ms = analyzeMarketStructure(ctx.candles, Number(params.lookback));
      const score = ms.trend === 'bullish' ? 85 : ms.trend === 'bearish' ? 15 : 50;
      const bias = ms.trend === 'ranging' ? 'neutral' : ms.trend;
      return makeFeature(meta, { trend: ms.trend, swingCount: ms.swings.length }, score, bias, 0.88, cfg, `Market Structure: ${ms.trend}`);
    },
  }),
  definePlugin({
    id: 'smc.bos',
    name: 'Break of Structure (BOS)',
    category: 'smc',
    description: 'Detects continuation Break of Structure.',
    evaluate(ctx, _params, cfg, meta) {
      const ms = analyzeMarketStructure(ctx.candles);
      const bos = ms.breaks.find((b) => b.type === 'BOS');
      const score = !bos ? 50 : bos.direction === 'bullish' ? 88 : 12;
      return makeFeature(meta, { detected: Boolean(bos), level: bos?.level ?? 0 }, score, bos?.direction ?? 'neutral', bos ? 0.9 : 0.4, cfg, bos ? `${bos.direction} BOS @ ${formatDynamicPrice(bos.level)}` : 'No active BOS');
    },
  }),
  definePlugin({
    id: 'smc.choch',
    name: 'Change of Character (CHOCH)',
    category: 'smc',
    description: 'Detects structural trend reversal.',
    evaluate(ctx, _params, cfg, meta) {
      const ms = analyzeMarketStructure(ctx.candles);
      const choch = ms.breaks.find((b) => b.type === 'CHOCH');
      const score = !choch ? 50 : choch.direction === 'bullish' ? 86 : 14;
      return makeFeature(meta, { detected: Boolean(choch), level: choch?.level ?? 0 }, score, choch?.direction ?? 'neutral', choch ? 0.9 : 0.4, cfg, choch ? `${choch.direction} CHOCH @ ${formatDynamicPrice(choch.level)}` : 'No CHOCH');
    },
  }),
  definePlugin({
    id: 'smc.mss',
    name: 'Market Structure Shift (MSS)',
    category: 'smc',
    description: 'Detects aggressive displacement structure shift.',
    evaluate(ctx, _params, cfg, meta) {
      const ms = analyzeMarketStructure(ctx.candles);
      const mss = ms.breaks.find((b) => b.type === 'MSS');
      const score = !mss ? 50 : mss.direction === 'bullish' ? 87 : 13;
      return makeFeature(meta, { detected: Boolean(mss) }, score, mss?.direction ?? 'neutral', mss ? 0.88 : 0.35, cfg, mss ? `${mss.direction} MSS` : 'No MSS');
    },
  }),
  definePlugin({
    id: 'smc.liquidity_grab',
    name: 'Liquidity Grab / Stop Hunt',
    category: 'smc',
    description: 'Detects wick sweeps beyond BSL/SSL followed by reclaim.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const score = liq.recentSweep === 'bullish_sweep' ? 88 : liq.recentSweep === 'bearish_sweep' ? 12 : 50;
      const bias = liq.recentSweep === 'bullish_sweep' ? 'bullish' : liq.recentSweep === 'bearish_sweep' ? 'bearish' : 'neutral';
      return makeFeature(meta, { sweep: liq.recentSweep }, score, bias, liq.recentSweep === 'none' ? 0.4 : 0.88, cfg, `Liquidity sweep: ${liq.recentSweep}`);
    },
  }),
  definePlugin({
    id: 'smc.equal_high',
    name: 'Equal Highs (EQH)',
    category: 'smc',
    description: 'Detects resting buy-side liquidity pools above equal highs.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const count = liq.equalHighs.length;
      return makeFeature(meta, { count, nearestLevel: liq.equalHighs[count - 1] ?? 0 }, clamp(50 + count * 8, 50, 82), count > 0 ? 'bullish' : 'neutral', 0.72, cfg, `${count} Equal High pools`, { levels: liq.equalHighs });
    },
  }),
  definePlugin({
    id: 'smc.equal_low',
    name: 'Equal Lows (EQL)',
    category: 'smc',
    description: 'Detects resting sell-side liquidity pools below equal lows.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const count = liq.equalLows.length;
      return makeFeature(meta, { count, nearestLevel: liq.equalLows[count - 1] ?? 0 }, clamp(50 - count * 8, 18, 50), count > 0 ? 'bearish' : 'neutral', 0.72, cfg, `${count} Equal Low pools`, { levels: liq.equalLows });
    },
  }),
  definePlugin({
    id: 'smc.bsl',
    name: 'Buy-Side Liquidity (BSL)',
    category: 'smc',
    description: 'Tracks nearest upside liquidity magnet.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const price = ctx.candles[ctx.candles.length - 1]?.close ?? liq.bslLevel;
      const distPct = ((liq.bslLevel - price) / Math.max(1e-9, price)) * 100;
      return makeFeature(meta, { bsl: liq.bslLevel, distPct }, clamp(60 + distPct * 2, 40, 85), 'bullish', 0.7, cfg, `BSL @ ${formatDynamicPrice(liq.bslLevel)}`);
    },
  }),
  definePlugin({
    id: 'smc.ssl',
    name: 'Sell-Side Liquidity (SSL)',
    category: 'smc',
    description: 'Tracks nearest downside liquidity magnet.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const price = ctx.candles[ctx.candles.length - 1]?.close ?? liq.sslLevel;
      const distPct = ((price - liq.sslLevel) / Math.max(1e-9, price)) * 100;
      return makeFeature(meta, { ssl: liq.sslLevel, distPct }, clamp(40 - distPct * 2, 15, 60), 'bearish', 0.7, cfg, `SSL @ ${formatDynamicPrice(liq.sslLevel)}`);
    },
  }),
  definePlugin({
    id: 'smc.internal_liquidity',
    name: 'Internal Range Liquidity (IRL)',
    category: 'smc',
    description: 'Monitors internal swing liquidity inside current dealing range.',
    evaluate(ctx, _params, cfg, meta) {
      const ms = analyzeMarketStructure(ctx.candles, 2);
      const internalCount = ms.swings.slice(-6).length;
      return makeFeature(meta, { internalSwings: internalCount }, clamp(45 + internalCount * 4, 40, 78), 'neutral', 0.65, cfg, `${internalCount} internal swings`);
    },
  }),
  definePlugin({
    id: 'smc.external_liquidity',
    name: 'External Range Liquidity (ERL)',
    category: 'smc',
    description: 'Monitors major external swing highs/lows.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const score = liq.recentSweep !== 'none' ? 78 : 55;
      return makeFeature(meta, { bsl: liq.bslLevel, ssl: liq.sslLevel }, score, 'neutral', 0.72, cfg, `ERL ${formatDynamicPrice(liq.sslLevel)} - ${formatDynamicPrice(liq.bslLevel)}`);
    },
  }),
  definePlugin({
    id: 'smc.premium_zone',
    name: 'Premium Zone (>50% Range)',
    category: 'smc',
    description: 'Identifies high-value shorting zones above equilibrium.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const inPremium = liq.zone === 'premium';
      return makeFeature(meta, { zone: liq.zone }, inPremium ? 28 : 55, inPremium ? 'bearish' : 'neutral', 0.75, cfg, inPremium ? 'Price in Premium zone' : 'Outside Premium');
    },
  }),
  definePlugin({
    id: 'smc.discount_zone',
    name: 'Discount Zone (<50% Range)',
    category: 'smc',
    description: 'Identifies high-value accumulation zones below equilibrium.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const inDiscount = liq.zone === 'discount';
      return makeFeature(meta, { zone: liq.zone }, inDiscount ? 78 : 45, inDiscount ? 'bullish' : 'neutral', 0.75, cfg, inDiscount ? 'Price in Discount zone' : 'Outside Discount');
    },
  }),
  definePlugin({
    id: 'smc.equilibrium',
    name: 'Dealing Range Equilibrium (50%)',
    category: 'smc',
    description: 'Distance from dealing range midpoint.',
    evaluate(ctx, _params, cfg, meta) {
      const liq = analyzeLiquidity(ctx.candles);
      const price = ctx.candles[ctx.candles.length - 1]?.close ?? liq.equilibrium;
      const diffPct = ((price - liq.equilibrium) / Math.max(1e-9, liq.equilibrium)) * 100;
      const bias = liq.zone === 'discount' ? 'bullish' : liq.zone === 'premium' ? 'bearish' : 'neutral';
      return makeFeature(meta, { equilibrium: liq.equilibrium, diffPct }, clamp(50 - diffPct * 5, 15, 85), bias, 0.7, cfg, `Equilibrium @ ${formatDynamicPrice(liq.equilibrium)}`);
    },
  }),
];
