import type { OHLCVCandle } from '@trading-agent/shared-types';
import { clamp, stdDev } from './utils.js';

export function trueRange(candles: readonly OHLCVCandle[]): number[] {
  if (candles.length === 0) return [];
  const out: number[] = [candles[0]!.high - candles[0]!.low];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i]!;
    const prevClose = candles[i - 1]!.close;
    out.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prevClose),
        Math.abs(cur.low - prevClose),
      ),
    );
  }
  return out;
}

export function atr(candles: readonly OHLCVCandle[], period = 14): number[] {
  const tr = trueRange(candles);
  if (tr.length < period) return [];
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i]!;
  let prev = sum / period;
  const out: number[] = [prev];
  for (let i = period; i < tr.length; i++) {
    prev = (prev * (period - 1) + tr[i]!) / period;
    out.push(prev);
  }
  return out;
}

export function bollingerBands(
  values: readonly number[],
  period = 20,
  multiplier = 2,
): Array<{ upper: number; middle: number; lower: number; bandwidth: number; percentB: number }> {
  if (values.length < period) return [];
  const out: Array<{
    upper: number;
    middle: number;
    lower: number;
    bandwidth: number;
    percentB: number;
  }> = [];

  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1);
    const middle = slice.reduce((a, b) => a + b, 0) / period;
    const sd = stdDev(slice);
    const upper = middle + multiplier * sd;
    const lower = middle - multiplier * sd;
    const bandwidth = middle === 0 ? 0 : (upper - lower) / middle;
    const span = upper - lower;
    const percentB = span === 0 ? 0.5 : (values[i]! - lower) / span;
    out.push({ upper, middle, lower, bandwidth, percentB });
  }
  return out;
}

export function keltnerChannel(
  candles: readonly OHLCVCandle[],
  emaPeriod = 20,
  atrPeriod = 10,
  multiplier = 2,
): Array<{ upper: number; middle: number; lower: number }> {
  if (candles.length < Math.max(emaPeriod, atrPeriod)) return [];
  const atrSeries = atr(candles, atrPeriod);
  const closes = candles.map((c) => c.close);
  const k = 2 / (emaPeriod + 1);
  let prevEma = closes.slice(0, emaPeriod).reduce((a, b) => a + b, 0) / emaPeriod;
  const emaSeries: number[] = [prevEma];
  for (let i = emaPeriod; i < closes.length; i++) {
    prevEma = closes[i]! * k + prevEma * (1 - k);
    emaSeries.push(prevEma);
  }

  const len = Math.min(emaSeries.length, atrSeries.length);
  const emaOff = emaSeries.length - len;
  const atrOff = atrSeries.length - len;
  const out: Array<{ upper: number; middle: number; lower: number }> = [];
  for (let i = 0; i < len; i++) {
    const mid = emaSeries[i + emaOff]!;
    const a = atrSeries[i + atrOff]!;
    out.push({ upper: mid + multiplier * a, middle: mid, lower: mid - multiplier * a });
  }
  return out;
}

export function donchianChannel(
  candles: readonly OHLCVCandle[],
  period = 20,
): Array<{ upper: number; middle: number; lower: number }> {
  if (candles.length < period) return [];
  const out: Array<{ upper: number; middle: number; lower: number }> = [];
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j]!.high > hi) hi = candles[j]!.high;
      if (candles[j]!.low < lo) lo = candles[j]!.low;
    }
    out.push({ upper: hi, middle: (hi + lo) / 2, lower: lo });
  }
  return out;
}

export function historicalVolatility(values: readonly number[], period = 20, annualize = 365): number {
  if (values.length <= period) return 0;
  const logReturns: number[] = [];
  for (let i = values.length - period; i < values.length; i++) {
    const prev = values[i - 1]!;
    const cur = values[i]!;
    if (prev > 0 && cur > 0) {
      logReturns.push(Math.log(cur / prev));
    }
  }
  return stdDev(logReturns) * Math.sqrt(annualize) * 100;
}

export function choppinessIndex(candles: readonly OHLCVCandle[], period = 14): number {
  if (candles.length < period + 1) return 50;
  const tr = trueRange(candles);
  const sliceTr = tr.slice(-period);
  const sumTr = sliceTr.reduce((a, b) => a + b, 0);

  let highest = -Infinity;
  let lowest = Infinity;
  for (let i = candles.length - period; i < candles.length; i++) {
    if (candles[i]!.high > highest) highest = candles[i]!.high;
    if (candles[i]!.low < lowest) lowest = candles[i]!.low;
  }

  const range = highest - lowest;
  if (range <= 0 || sumTr <= 0) return 50;
  const ci = (100 * Math.log10(sumTr / range)) / Math.log10(period);
  return clamp(ci, 0, 100);
}
