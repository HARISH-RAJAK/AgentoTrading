import type { OHLCVCandle } from '@trading-agent/shared-types';
import { clamp } from './utils.js';

export function sma(values: readonly number[], period: number): number[] {
  if (period <= 0 || values.length < period) return [];
  const out: number[] = [];
  let windowSum = 0;
  for (let i = 0; i < values.length; i++) {
    windowSum += values[i]!;
    if (i >= period) {
      windowSum -= values[i - period]!;
    }
    if (i >= period - 1) {
      out.push(windowSum / period);
    }
  }
  return out;
}

export function ema(values: readonly number[], period: number): number[] {
  if (period <= 0 || values.length < period) return [];
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i]!;
  let prev = seed / period;
  const out: number[] = [prev];
  for (let i = period; i < values.length; i++) {
    prev = values[i]! * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function wma(values: readonly number[], period: number): number[] {
  if (period <= 0 || values.length < period) return [];
  const denom = (period * (period + 1)) / 2;
  const out: number[] = [];
  for (let i = period - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < period; j++) {
      weighted += values[i - period + 1 + j]! * (j + 1);
    }
    out.push(weighted / denom);
  }
  return out;
}

export function vwma(candles: readonly OHLCVCandle[], period: number): number[] {
  if (period <= 0 || candles.length < period) return [];
  const out: number[] = [];
  for (let i = period - 1; i < candles.length; i++) {
    let pv = 0;
    let vol = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const c = candles[j]!;
      pv += c.close * c.volume;
      vol += c.volume;
    }
    out.push(vol === 0 ? candles[i]!.close : pv / vol);
  }
  return out;
}

export function hma(values: readonly number[], period: number): number[] {
  if (period < 2 || values.length < period) return [];
  const halfPeriod = Math.max(1, Math.floor(period / 2));
  const sqrtPeriod = Math.max(1, Math.round(Math.sqrt(period)));
  const wmaHalf = wma(values, halfPeriod);
  const wmaFull = wma(values, period);
  if (wmaFull.length === 0) return [];
  const offset = wmaHalf.length - wmaFull.length;
  const diff: number[] = [];
  for (let i = 0; i < wmaFull.length; i++) {
    diff.push(2 * wmaHalf[i + offset]! - wmaFull[i]!);
  }
  return wma(diff, sqrtPeriod);
}

export function kama(
  values: readonly number[],
  erPeriod = 10,
  fastPeriod = 2,
  slowPeriod = 30,
): number[] {
  if (values.length <= erPeriod) return [];
  const fastSC = 2 / (fastPeriod + 1);
  const slowSC = 2 / (slowPeriod + 1);
  const out: number[] = [values[erPeriod]!];

  for (let i = erPeriod + 1; i < values.length; i++) {
    const change = Math.abs(values[i]! - values[i - erPeriod]!);
    let volatility = 0;
    for (let j = i - erPeriod + 1; j <= i; j++) {
      volatility += Math.abs(values[j]! - values[j - 1]!);
    }
    const er = volatility === 0 ? 0 : clamp(change / volatility, 0, 1);
    const sc = (er * (fastSC - slowSC) + slowSC) ** 2;
    const prev = out[out.length - 1]!;
    out.push(prev + sc * (values[i]! - prev));
  }
  return out;
}
