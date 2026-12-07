import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { atr, clamp, last } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

function baseRiskMetrics(ctx: Parameters<AlgorithmPlugin['evaluate']>[0]) {
  const price = last(ctx.candles)?.close ?? 1;
  const atrVal = last(atr(ctx.candles, 14)) ?? price * 0.01;
  const stopDist = Math.max(atrVal * 1.5, price * 0.004);
  const targetDist = stopDist * 2.2;
  const rr = targetDist / stopDist;
  const balance = ctx.accountBalanceUsd ?? 10_000;
  const riskPct = ctx.riskPerTradePct ?? 1;
  const riskUsd = balance * (riskPct / 100);
  const posUnits = riskUsd / stopDist;
  const winProb = 0.55;
  const kelly = Math.max(0, winProb - (1 - winProb) / rr) * 100;
  return { price, atrVal, stopDist, targetDist, rr, balance, riskPct, posUnits, kelly };
}

export const riskPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'risk.position_size',
    name: 'Position Sizing Engine',
    category: 'risk',
    description: 'Calculates unit size normalized to account risk budget.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const notional = m.posUnits * m.price;
      const leverage = notional / m.balance;
      const score = clamp(90 - Math.max(0, leverage - 3) * 10, 30, 92);
      return makeFeature(meta, { units: m.posUnits, notionalUsd: notional, effectiveLeverage: leverage }, score, 'neutral', 0.85, cfg, `Size=${m.posUnits.toFixed(4)} (${leverage.toFixed(2)}x)`);
    },
  }),
  definePlugin({
    id: 'risk.kelly_criterion',
    name: 'Kelly Criterion Fraction',
    category: 'risk',
    description: 'Half-Kelly optimal capital allocation cap.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const halfKelly = clamp(m.kelly * 0.5, 0, 5);
      const score = clamp(50 + halfKelly * 10, 35, 90);
      return makeFeature(meta, { fullKellyPct: m.kelly, halfKellyPct: halfKelly }, score, 'neutral', 0.8, cfg, `Half-Kelly=${halfKelly.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'risk.fixed_fractional',
    name: 'Fixed Fractional Risk',
    category: 'risk',
    description: 'Enforces fixed % equity risk per setup.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const safe = m.riskPct <= 2;
      return makeFeature(meta, { riskPct: m.riskPct }, safe ? 85 : 35, 'neutral', 0.9, cfg, `Fixed risk=${m.riskPct}%`);
    },
  }),
  definePlugin({
    id: 'risk.max_drawdown',
    name: 'Max Drawdown Guard',
    category: 'risk',
    description: 'Checks stop distance & volatility stress against drawdown ceiling.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const stopPct = (m.stopDist / m.price) * 100;
      const score = clamp(95 - stopPct * 8, 25, 95);
      return makeFeature(meta, { stopPct }, score, 'neutral', 0.85, cfg, `Stop dist=${stopPct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'risk.rr_ratio',
    name: 'Risk-Reward Ratio',
    category: 'risk',
    description: 'Evaluates minimum R:R feasibility.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const score = clamp(40 + m.rr * 20, 20, 95);
      return makeFeature(meta, { rr: m.rr }, score, 'neutral', 0.9, cfg, `R:R=${m.rr.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'risk.volatility_sizing',
    name: 'Volatility-Adjusted Sizing',
    category: 'risk',
    description: 'Scales position exposure inversely with ATR %.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      const atrPct = (m.atrVal / m.price) * 100;
      const score = clamp(85 - atrPct * 10, 30, 90);
      return makeFeature(meta, { atrPct }, score, 'neutral', 0.8, cfg, `Vol-adjusted ATR=${atrPct.toFixed(2)}%`);
    },
  }),
  definePlugin({
    id: 'risk.atr_stop_loss',
    name: 'ATR Stop Loss Placement',
    category: 'risk',
    description: 'Places structural stop outside 1.5x ATR noise.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      return makeFeature(meta, { atrStopDistance: m.stopDist }, 80, 'neutral', 0.85, cfg, `ATR SL dist=${m.stopDist.toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'risk.trailing_stop',
    name: 'Dynamic Trailing Stop',
    category: 'risk',
    description: 'Defines Chandelier-style trailing stop activation.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      return makeFeature(meta, { trailOffset: m.atrVal * 2 }, 76, 'neutral', 0.78, cfg, `Trailing offset=${(m.atrVal * 2).toFixed(2)}`);
    },
  }),
  definePlugin({
    id: 'risk.break_even',
    name: 'Break-Even Trigger Logic',
    category: 'risk',
    description: 'Moves SL to entry once 1R target is reached.',
    evaluate(ctx, _params, cfg, meta) {
      const m = baseRiskMetrics(ctx);
      return makeFeature(meta, { breakEvenR: 1.0, triggerDist: m.stopDist }, 82, 'neutral', 0.85, cfg, 'Break-even @ +1.0R');
    },
  }),
];
