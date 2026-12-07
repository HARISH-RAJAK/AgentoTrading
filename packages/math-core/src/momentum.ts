import type { OHLCVCandle } from '@trading-agent/shared-types';
import { ema, sma } from './movingAverages.js';
import { clamp, mean, typicalPrices } from './utils.js';

export function rsi(values: readonly number[], period = 14): number[] {
  if (values.length <= period) return [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i]! - values[i - 1]!;
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  const out: number[] = [];
  const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  out.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + firstRs));

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i]! - values[i - 1]!;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const val = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push(clamp(val, 0, 100));
  }
  return out;
}

export function stochasticRsi(
  values: readonly number[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kPeriod = 3,
  dPeriod = 3,
): { k: number; d: number } {
  const rsiSeries = rsi(values, rsiPeriod);
  if (rsiSeries.length < stochPeriod) return { k: 50, d: 50 };
  const rawK: number[] = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i++) {
    const win = rsiSeries.slice(i - stochPeriod + 1, i + 1);
    const minR = Math.min(...win);
    const maxR = Math.max(...win);
    rawK.push(maxR === minR ? 50 : ((rsiSeries[i]! - minR) / (maxR - minR)) * 100);
  }
  const kSeries = sma(rawK, kPeriod);
  const dSeries = sma(kSeries, dPeriod);
  return {
    k: kSeries[kSeries.length - 1] ?? 50,
    d: dSeries[dSeries.length - 1] ?? 50,
  };
}

export function macd(
  values: readonly number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): { macdLine: number; signalLine: number; histogram: number } {
  const fast = ema(values, fastPeriod);
  const slow = ema(values, slowPeriod);
  if (slow.length === 0) return { macdLine: 0, signalLine: 0, histogram: 0 };

  const offset = fast.length - slow.length;
  const macdSeries: number[] = [];
  for (let i = 0; i < slow.length; i++) {
    macdSeries.push(fast[i + offset]! - slow[i]!);
  }
  const sigSeries = ema(macdSeries, signalPeriod);
  const macdLine = macdSeries[macdSeries.length - 1] ?? 0;
  const signalLine = sigSeries[sigSeries.length - 1] ?? macdLine;
  return { macdLine, signalLine, histogram: macdLine - signalLine };
}

export function cci(candles: readonly OHLCVCandle[], period = 20): number {
  if (candles.length < period) return 0;
  const tp = typicalPrices(candles).slice(-period);
  const avg = mean(tp);
  const meanDev = mean(tp.map((v) => Math.abs(v - avg)));
  if (meanDev === 0) return 0;
  return (tp[tp.length - 1]! - avg) / (0.015 * meanDev);
}

export function roc(values: readonly number[], period = 12): number {
  if (values.length <= period) return 0;
  const prev = values[values.length - 1 - period]!;
  const cur = values[values.length - 1]!;
  return prev === 0 ? 0 : ((cur - prev) / prev) * 100;
}

export function momentumOscillator(values: readonly number[], period = 10): number {
  if (values.length <= period) return 0;
  return values[values.length - 1]! - values[values.length - 1 - period]!;
}

export function trix(values: readonly number[], period = 15): number {
  const e1 = ema(values, period);
  const e2 = ema(e1, period);
  const e3 = ema(e2, period);
  if (e3.length < 2) return 0;
  const prev = e3[e3.length - 2]!;
  const cur = e3[e3.length - 1]!;
  return prev === 0 ? 0 : ((cur - prev) / prev) * 100;
}

export function awesomeOscillator(candles: readonly OHLCVCandle[]): number {
  if (candles.length < 34) return 0;
  const medians = candles.map((c) => (c.high + c.low) / 2);
  const fast = sma(medians, 5);
  const slow = sma(medians, 34);
  if (slow.length === 0) return 0;
  return (fast[fast.length - 1] ?? 0) - (slow[slow.length - 1] ?? 0);
}

export function ppo(values: readonly number[], fast = 12, slow = 26): number {
  const f = ema(values, fast);
  const s = ema(values, slow);
  if (s.length === 0) return 0;
  const slowVal = s[s.length - 1]!;
  const fastVal = f[f.length - 1]!;
  return slowVal === 0 ? 0 : ((fastVal - slowVal) / slowVal) * 100;
}

export function dpo(values: readonly number[], period = 20): number {
  const shift = Math.floor(period / 2) + 1;
  if (values.length < period + shift) return 0;
  const smaSeries = sma(values, period);
  const targetIdx = smaSeries.length - 1 - shift;
  if (targetIdx < 0) return 0;
  return values[values.length - 1]! - smaSeries[targetIdx]!;
}
