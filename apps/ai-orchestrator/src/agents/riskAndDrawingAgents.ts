import type {
  Bias,
  MarketContext,
  OverlayPrimitive,
  RiskPlan,
} from '@trading-agent/shared-types';
import {
  analyzeLiquidity,
  analyzeMarketStructure,
  analyzeOrderFlow,
  atr,
  detectSwings,
  detectTrendlines,
  last,
} from '@trading-agent/math-core';

function roundPrice(val: number): number {
  const abs = Math.abs(val);
  if (abs === 0) return 0;
  if (abs >= 100) return Number(val.toFixed(2));
  if (abs >= 1) return Number(val.toFixed(4));
  if (abs >= 0.01) return Number(val.toFixed(6));
  return Number(val.toFixed(8));
}

export function runRiskManagementAgent(ctx: MarketContext, preliminaryBias: Bias): RiskPlan {
  const price = last(ctx.candles)?.close ?? 1;
  const atrVal = last(atr(ctx.candles, 14)) ?? price * 0.012;
  const stopDist = Math.max(atrVal * 1.6, price * 0.004);

  const isShort = preliminaryBias === 'bearish';
  const dir = isShort ? -1 : 1;

  const stopLoss = roundPrice(price - dir * stopDist);
  const tp1 = roundPrice(price + dir * stopDist * 1.5);
  const tp2 = roundPrice(price + dir * stopDist * 2.5);
  const tp3 = roundPrice(price + dir * stopDist * 3.8);

  const rr = Number(((Math.abs(tp2 - price)) / Math.max(1e-9, stopDist)).toFixed(2));
  const balance = ctx.accountBalanceUsd ?? 10_000;
  const riskPct = ctx.riskPerTradePct ?? 1.0;
  const riskUsd = balance * (riskPct / 100);
  const positionSizeUnits = Number((riskUsd / Math.max(1e-9, stopDist)).toFixed(6));
  const positionSizeUsd = Number((positionSizeUnits * price).toFixed(2));

  const winProb = 0.54;
  const fullKelly = Math.max(0, (winProb - (1 - winProb) / Math.max(0.5, rr)) * 100);
  const kellyFractionPct = Number((fullKelly * 0.5).toFixed(2));

  return {
    suggestedEntry: roundPrice(price),
    stopLoss,
    takeProfits: [
      { level: 1, price: tp1, rr: 1.5, allocationPct: 40 },
      { level: 2, price: tp2, rr: 2.5, allocationPct: 40 },
      { level: 3, price: tp3, rr: 3.8, allocationPct: 20 },
    ],
    riskRewardRatio: rr,
    positionSizeUnits,
    positionSizeUsd,
    kellyFractionPct,
    fixedFractionalPct: riskPct,
    atrStopDistance: roundPrice(stopDist),
    trailingStopActivationPrice: roundPrice(price + dir * stopDist * 1.2),
    breakEvenTriggerPrice: roundPrice(price + dir * stopDist),
    maxDrawdownWarning: (stopDist / Math.max(1e-9, price)) * 100 > 4.5,
  };
}

export function runChartDrawingAgent(
  ctx: MarketContext,
  riskPlan: RiskPlan,
  bias: Bias,
  confidence: number,
): OverlayPrimitive[] {
  const overlays: OverlayPrimitive[] = [];
  if (ctx.candles.length < 10) return overlays;

  const lastCandle = ctx.candles[ctx.candles.length - 1]!;
  const firstCandle = ctx.candles[Math.max(0, ctx.candles.length - 60)]!;

  // 1. Trendlines (Support & Resistance channels)
  const tl = detectTrendlines(ctx.candles);
  if (tl.supportLine) {
    overlays.push({
      id: 'trendline-support',
      kind: 'trendline',
      category: 'support_resistance',
      label: 'Dynamic Support',
      color: '#10b981',
      opacity: 0.85,
      ...tl.supportLine,
    });
  }
  if (tl.resistanceLine) {
    overlays.push({
      id: 'trendline-resistance',
      kind: 'trendline',
      category: 'support_resistance',
      label: 'Dynamic Resistance',
      color: '#ef4444',
      opacity: 0.85,
      ...tl.resistanceLine,
    });
  }

  // 2. Order Blocks & Fair Value Gaps (auto-invalidating mitigated zones)
  const of = analyzeOrderFlow(ctx.candles);
  of.orderBlocks
    .filter((ob) => !ob.mitigated)
    .slice(-4)
    .forEach((ob, idx) => {
      overlays.push({
        id: `ob-${ob.direction}-${idx}`,
        kind: 'zone',
        category: 'order_flow',
        zoneType: 'order_block',
        direction: ob.direction,
        label: `${ob.direction === 'bullish' ? 'Bull OB' : 'Bear OB'}`,
        color: ob.direction === 'bullish' ? '#22c55e' : '#f43f5e',
        opacity: 0.18,
        confidence: Math.round(ob.strength * 100),
        startTime: ob.startTime,
        endTime: lastCandle.timestamp,
        topPrice: ob.top,
        bottomPrice: ob.bottom,
      });
    });

  of.fvgs.slice(-4).forEach((fvg, idx) => {
    overlays.push({
      id: `fvg-${fvg.direction}-${idx}`,
      kind: 'zone',
      category: 'order_flow',
      zoneType: 'fvg',
      direction: fvg.direction,
      label: fvg.inverse ? 'IFVG' : 'FVG',
      color: fvg.direction === 'bullish' ? '#38bdf8' : '#fb923c',
      opacity: 0.2,
      startTime: fvg.startTime,
      endTime: lastCandle.timestamp,
      topPrice: fvg.top,
      bottomPrice: fvg.bottom,
      invalidated: fvg.filledPct >= 0.98 && !fvg.inverse,
    });
  });

  // 3. Liquidity Pools (BSL, SSL, Equilibrium)
  const liq = analyzeLiquidity(ctx.candles);
  overlays.push(
    {
      id: 'liq-bsl',
      kind: 'horizontal_line',
      category: 'smc',
      label: 'BSL (Buy-Side Liquidity)',
      price: liq.bslLevel,
      color: '#eab308',
      dashed: true,
      opacity: 0.8,
    },
    {
      id: 'liq-ssl',
      kind: 'horizontal_line',
      category: 'smc',
      label: 'SSL (Sell-Side Liquidity)',
      price: liq.sslLevel,
      color: '#a855f7',
      dashed: true,
      opacity: 0.8,
    },
    {
      id: 'liq-eq',
      kind: 'horizontal_line',
      category: 'smc',
      label: 'Equilibrium (50%)',
      price: liq.equilibrium,
      color: '#64748b',
      dashed: true,
      opacity: 0.55,
    },
  );

  // 4. Market Structure Markers (HH/HL/LH/LL & BOS/CHOCH)
  const ms = analyzeMarketStructure(ctx.candles);
  const swings = detectSwings(ctx.candles, 3).slice(-6);
  for (const s of swings) {
    if (!s.label) continue;
    overlays.push({
      id: `swing-${s.index}-${s.type}`,
      kind: 'marker',
      category: 'smc',
      time: s.time,
      price: s.price,
      shape: s.type === 'high' ? 'triangle_down' : 'triangle_up',
      text: s.label,
      color: s.type === 'high' ? '#f87171' : '#34d399',
    });
  }

  for (const brk of ms.breaks) {
    overlays.push({
      id: `brk-${brk.type}-${brk.time}`,
      kind: 'label',
      category: 'smc',
      time: brk.time,
      price: brk.level,
      text: `${brk.type} (${brk.direction.toUpperCase()})`,
      color: brk.direction === 'bullish' ? '#10b981' : '#ef4444',
    });
  }

  // 5. Active Trade Setup (Entry, SL, TP1-3, Buy/Sell Arrow)
  if (bias !== 'neutral') {
    overlays.push({
      id: 'trade-setup-active',
      kind: 'trade_setup',
      category: 'risk',
      direction: bias === 'bullish' ? 'long' : 'short',
      entryPrice: riskPlan.suggestedEntry,
      stopLossPrice: riskPlan.stopLoss,
      takeProfitPrices: riskPlan.takeProfits.map((t) => t.price),
      color: bias === 'bullish' ? '#10b981' : '#ef4444',
      confidence,
      label: `${bias === 'bullish' ? 'BUY' : 'SELL'} ${confidence.toFixed(1)}% (R:R ${riskPlan.riskRewardRatio})`,
    });

    overlays.push({
      id: 'signal-arrow',
      kind: 'arrow',
      category: 'risk',
      time: lastCandle.timestamp,
      price: lastCandle.close,
      direction: bias === 'bullish' ? 'up' : 'down',
      color: bias === 'bullish' ? '#22c55e' : '#ef4444',
      label: `${bias === 'bullish' ? 'BUY' : 'SELL'}`,
    });
  }

  // Ensure all zone startTimes are valid
  return overlays.map((o) =>
    o.kind === 'zone' && o.startTime < firstCandle.timestamp
      ? { ...o, startTime: firstCandle.timestamp }
      : o,
  );
}
