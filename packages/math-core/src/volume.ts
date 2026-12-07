import type { OHLCVCandle } from '@trading-agent/shared-types';
import { clamp } from './utils.js';

export function obv(candles: readonly OHLCVCandle[]): number[] {
  if (candles.length === 0) return [];
  const out: number[] = [candles[0]!.volume];
  for (let i = 1; i < candles.length; i++) {
    const prev = out[i - 1]!;
    const cur = candles[i]!;
    const prevClose = candles[i - 1]!.close;
    if (cur.close > prevClose) out.push(prev + cur.volume);
    else if (cur.close < prevClose) out.push(prev - cur.volume);
    else out.push(prev);
  }
  return out;
}

export function cmf(candles: readonly OHLCVCandle[], period = 20): number {
  if (candles.length < period) return 0;
  const slice = candles.slice(-period);
  let mfvSum = 0;
  let volSum = 0;
  for (const c of slice) {
    const range = c.high - c.low;
    const multiplier = range === 0 ? 0 : (c.close - c.low - (c.high - c.close)) / range;
    mfvSum += multiplier * c.volume;
    volSum += c.volume;
  }
  return volSum === 0 ? 0 : clamp(mfvSum / volSum, -1, 1);
}

export function vwap(candles: readonly OHLCVCandle[]): number {
  if (candles.length === 0) return 0;
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume;
    vol += c.volume;
  }
  return vol === 0 ? candles[candles.length - 1]!.close : pv / vol;
}

export function volumeProfile(
  candles: readonly OHLCVCandle[],
  bins = 24,
): { poc: number; vah: number; val: number } {
  if (candles.length === 0) return { poc: 0, vah: 0, val: 0 };
  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (const c of candles) {
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }
  const span = maxHigh - minLow;
  if (span <= 0) return { poc: candles[0]!.close, vah: maxHigh, val: minLow };

  const step = span / bins;
  const buckets = new Array<number>(bins).fill(0);
  let totalVol = 0;

  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    const idx = clamp(Math.floor((tp - minLow) / step), 0, bins - 1);
    buckets[idx]! += c.volume;
    totalVol += c.volume;
  }

  let pocIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (buckets[i]! > buckets[pocIdx]!) pocIdx = i;
  }

  // Value Area (70% volume around POC)
  let vaVol = buckets[pocIdx]!;
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  const target = totalVol * 0.7;

  while (vaVol < target && (loIdx > 0 || hiIdx < bins - 1)) {
    const leftVol = loIdx > 0 ? buckets[loIdx - 1]! : -1;
    const rightVol = hiIdx < bins - 1 ? buckets[hiIdx + 1]! : -1;
    if (rightVol >= leftVol && hiIdx < bins - 1) {
      hiIdx++;
      vaVol += buckets[hiIdx]!;
    } else if (loIdx > 0) {
      loIdx--;
      vaVol += buckets[loIdx]!;
    } else {
      break;
    }
  }

  return {
    poc: minLow + (pocIdx + 0.5) * step,
    vah: minLow + (hiIdx + 1) * step,
    val: minLow + loIdx * step,
  };
}

export function volumeDelta(candles: readonly OHLCVCandle[], lookback = 20): {
  delta: number;
  cumulativeDelta: number;
  buyRatio: number;
} {
  const slice = candles.slice(-lookback);
  let buyVol = 0;
  let sellVol = 0;
  for (const c of slice) {
    if (c.takerBuyVolume !== undefined) {
      const b = clamp(c.takerBuyVolume, 0, c.volume);
      buyVol += b;
      sellVol += c.volume - b;
    } else {
      const range = c.high - c.low;
      const buyFrac = range === 0 ? (c.close >= c.open ? 0.6 : 0.4) : (c.close - c.low) / range;
      buyVol += c.volume * buyFrac;
      sellVol += c.volume * (1 - buyFrac);
    }
  }
  const total = buyVol + sellVol;
  const lastCandle = slice[slice.length - 1];
  const lastDelta = lastCandle
    ? (lastCandle.takerBuyVolume ?? lastCandle.volume * 0.5) * 2 - lastCandle.volume
    : 0;
  return {
    delta: lastDelta,
    cumulativeDelta: buyVol - sellVol,
    buyRatio: total === 0 ? 0.5 : buyVol / total,
  };
}

export function mfi(candles: readonly OHLCVCandle[], period = 14): number {
  if (candles.length <= period) return 50;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const cur = candles[i]!;
    const prev = candles[i - 1]!;
    const curTp = (cur.high + cur.low + cur.close) / 3;
    const prevTp = (prev.high + prev.low + prev.close) / 3;
    const rawMf = curTp * cur.volume;
    if (curTp > prevTp) posFlow += rawMf;
    else if (curTp < prevTp) negFlow += rawMf;
  }
  if (negFlow === 0) return posFlow === 0 ? 50 : 100;
  const mr = posFlow / negFlow;
  return clamp(100 - 100 / (1 + mr), 0, 100);
}

export function easeOfMovement(candles: readonly OHLCVCandle[], period = 14): number {
  if (candles.length <= period) return 0;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const cur = candles[i]!;
    const prev = candles[i - 1]!;
    const dm = (cur.high + cur.low) / 2 - (prev.high + prev.low) / 2;
    const range = cur.high - cur.low;
    const boxRatio = range === 0 || cur.volume === 0 ? 1 : cur.volume / 1_000_000 / range;
    sum += boxRatio === 0 ? 0 : dm / boxRatio;
  }
  return sum / period;
}

export function accumulationDistribution(candles: readonly OHLCVCandle[]): number[] {
  let ad = 0;
  return candles.map((c) => {
    const range = c.high - c.low;
    const clv = range === 0 ? 0 : (c.close - c.low - (c.high - c.close)) / range;
    ad += clv * c.volume;
    return ad;
  });
}

export function pvt(candles: readonly OHLCVCandle[]): number[] {
  if (candles.length === 0) return [];
  const out: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i]!;
    const prevClose = candles[i - 1]!.close;
    const pct = prevClose === 0 ? 0 : (cur.close - prevClose) / prevClose;
    out.push(out[i - 1]! + pct * cur.volume);
  }
  return out;
}
