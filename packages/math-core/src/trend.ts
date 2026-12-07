import type { OHLCVCandle } from '@trading-agent/shared-types';
import { atr } from './volatility.js';
import { clamp } from './utils.js';

export function supertrend(
  candles: readonly OHLCVCandle[],
  period = 10,
  multiplier = 3,
): Array<{ value: number; direction: 'bullish' | 'bearish' }> {
  const atrSeries = atr(candles, period);
  if (atrSeries.length === 0) return [];
  const offset = candles.length - atrSeries.length;

  let finalUpper = 0;
  let finalLower = 0;
  let prevDir: 'bullish' | 'bearish' = 'bullish';
  const out: Array<{ value: number; direction: 'bullish' | 'bearish' }> = [];

  for (let i = 0; i < atrSeries.length; i++) {
    const c = candles[i + offset]!;
    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atrSeries[i]!;
    const basicLower = hl2 - multiplier * atrSeries[i]!;

    if (i === 0) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      prevDir = c.close >= hl2 ? 'bullish' : 'bearish';
    } else {
      const prevClose = candles[i + offset - 1]!.close;
      finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
      finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;

      if (prevDir === 'bullish' && c.close < finalLower) {
        prevDir = 'bearish';
      } else if (prevDir === 'bearish' && c.close > finalUpper) {
        prevDir = 'bullish';
      }
    }

    out.push({
      value: prevDir === 'bullish' ? finalLower : finalUpper,
      direction: prevDir,
    });
  }
  return out;
}

export function adx(
  candles: readonly OHLCVCandle[],
  period = 14,
): { adx: number; plusDI: number; minusDI: number } {
  if (candles.length < period * 2) return { adx: 20, plusDI: 20, minusDI: 20 };

  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i]!;
    const prev = candles[i - 1]!;
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    tr.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close),
      ),
    );
  }

  let smTR = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let smPlus = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let smMinus = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dxList: number[] = [];
  let lastPlusDI = 0;
  let lastMinusDI = 0;

  for (let i = period; i < tr.length; i++) {
    smTR = smTR - smTR / period + tr[i]!;
    smPlus = smPlus - smPlus / period + plusDM[i]!;
    smMinus = smMinus - smMinus / period + minusDM[i]!;
    lastPlusDI = smTR === 0 ? 0 : (smPlus / smTR) * 100;
    lastMinusDI = smTR === 0 ? 0 : (smMinus / smTR) * 100;
    const diSum = lastPlusDI + lastMinusDI;
    dxList.push(diSum === 0 ? 0 : (Math.abs(lastPlusDI - lastMinusDI) / diSum) * 100);
  }

  if (dxList.length < period) {
    return { adx: dxList[dxList.length - 1] ?? 20, plusDI: lastPlusDI, minusDI: lastMinusDI };
  }

  let adxVal = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adxVal = (adxVal * (period - 1) + dxList[i]!) / period;
  }

  return {
    adx: clamp(adxVal, 0, 100),
    plusDI: clamp(lastPlusDI, 0, 100),
    minusDI: clamp(lastMinusDI, 0, 100),
  };
}

export function aroon(
  candles: readonly OHLCVCandle[],
  period = 25,
): { up: number; down: number; oscillator: number } {
  if (candles.length < period + 1) return { up: 50, down: 50, oscillator: 0 };
  const window = candles.slice(-(period + 1));
  let highIdx = 0;
  let lowIdx = 0;
  for (let i = 1; i < window.length; i++) {
    if (window[i]!.high >= window[highIdx]!.high) highIdx = i;
    if (window[i]!.low <= window[lowIdx]!.low) lowIdx = i;
  }
  const periodsSinceHigh = period - highIdx;
  const periodsSinceLow = period - lowIdx;
  const up = ((period - periodsSinceHigh) / period) * 100;
  const down = ((period - periodsSinceLow) / period) * 100;
  return { up, down, oscillator: up - down };
}

export function ichimoku(candles: readonly OHLCVCandle[]): {
  tenkan: number;
  kijun: number;
  senkouA: number;
  senkouB: number;
  chikou: number;
} {
  const midHL = (slice: readonly OHLCVCandle[]) => {
    let hi = -Infinity;
    let lo = Infinity;
    for (const c of slice) {
      if (c.high > hi) hi = c.high;
      if (c.low < lo) lo = c.low;
    }
    return (hi + lo) / 2;
  };
  const tenkan = midHL(candles.slice(-9));
  const kijun = midHL(candles.slice(-26));
  const senkouA = (tenkan + kijun) / 2;
  const senkouB = midHL(candles.slice(-52));
  const chikou = candles[candles.length - 1]?.close ?? 0;
  return { tenkan, kijun, senkouA, senkouB, chikou };
}

export function parabolicSar(
  candles: readonly OHLCVCandle[],
  step = 0.02,
  maxAf = 0.2,
): { sar: number; trend: 'bullish' | 'bearish' } {
  if (candles.length < 3) {
    const c = candles[candles.length - 1];
    return { sar: c?.low ?? 0, trend: 'bullish' };
  }

  let isLong = candles[1]!.close >= candles[0]!.close;
  let sar = isLong ? candles[0]!.low : candles[0]!.high;
  let ep = isLong ? candles[1]!.high : candles[1]!.low;
  let af = step;

  for (let i = 2; i < candles.length; i++) {
    const c = candles[i]!;
    const prev = candles[i - 1]!;
    sar = sar + af * (ep - sar);

    if (isLong) {
      sar = Math.min(sar, prev.low, candles[i - 2]!.low);
      if (c.low < sar) {
        isLong = false;
        sar = ep;
        ep = c.low;
        af = step;
      } else if (c.high > ep) {
        ep = c.high;
        af = Math.min(maxAf, af + step);
      }
    } else {
      sar = Math.max(sar, prev.high, candles[i - 2]!.high);
      if (c.high > sar) {
        isLong = true;
        sar = ep;
        ep = c.high;
        af = step;
      } else if (c.low < ep) {
        ep = c.low;
        af = Math.min(maxAf, af + step);
      }
    }
  }

  return { sar, trend: isLong ? 'bullish' : 'bearish' };
}
