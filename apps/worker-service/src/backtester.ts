import type {
  MarketType,
  OHLCVCandle,
  StrategyConfig,
  SupportedExchange,
  Timeframe,
} from '@trading-agent/shared-types';
import { MultiAgentOrchestrator } from '@trading-agent/ai-orchestrator';

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  pnlPct: number;
  rr: number;
  confidence: number;
  outcome: 'win' | 'loss';
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  precision: number;
  recall: number;
  totalReturnPct: number;
}

export async function runBacktestSimulation(input: {
  exchange: SupportedExchange;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCVCandle[];
  config?: StrategyConfig;
  windowSize?: number;
}): Promise<{ metrics: BacktestMetrics; trades: BacktestTrade[]; equityCurve: number[] }> {
  const orchestrator = new MultiAgentOrchestrator(input.config);
  const windowSize =
    input.windowSize ?? Math.min(200, Math.max(60, Math.floor(input.candles.length * 0.4)));
  const trades: BacktestTrade[] = [];
  const equityCurve: number[] = [100];
  let equity = 100;
  let peakEquity = 100;
  let maxDrawdownPct = 0;

  let i = windowSize;
  while (i < input.candles.length - 5) {
    const slice = input.candles.slice(i - windowSize, i + 1);
    const snap = await orchestrator.analyze(
      {
        exchange: input.exchange,
        marketType: input.marketType,
        symbol: input.symbol,
        timeframe: input.timeframe,
        candles: slice,
      },
      true,
      'tick',
    );

    const act = snap.probability.action;
    if (act === 'BUY' || act === 'STRONG_BUY' || act === 'SELL' || act === 'STRONG_SELL') {
      const side: 'long' | 'short' = act.includes('BUY') ? 'long' : 'short';
      const entry = snap.riskPlan.suggestedEntry;
      const sl = snap.riskPlan.stopLoss;
      const tp = snap.riskPlan.takeProfits[1]?.price ?? snap.riskPlan.takeProfits[0]!.price;

      let exitPrice = input.candles[Math.min(input.candles.length - 1, i + 15)]!.close;
      let exitTime = input.candles[Math.min(input.candles.length - 1, i + 15)]!.timestamp;
      let exitBar = i + 15;

      for (let k = i + 1; k <= Math.min(input.candles.length - 1, i + 20); k++) {
        const bar = input.candles[k]!;
        if (side === 'long') {
          if (bar.low <= sl) {
            exitPrice = sl;
            exitTime = bar.timestamp;
            exitBar = k;
            break;
          }
          if (bar.high >= tp) {
            exitPrice = tp;
            exitTime = bar.timestamp;
            exitBar = k;
            break;
          }
        } else {
          if (bar.high >= sl) {
            exitPrice = sl;
            exitTime = bar.timestamp;
            exitBar = k;
            break;
          }
          if (bar.low <= tp) {
            exitPrice = tp;
            exitTime = bar.timestamp;
            exitBar = k;
            break;
          }
        }
      }

      const rawRet = side === 'long' ? (exitPrice - entry) / entry : (entry - exitPrice) / entry;
      const pnlPct = rawRet * 100;
      const riskDistPct = Math.abs(entry - sl) / Math.max(1e-9, entry);
      const rr = riskDistPct > 0 ? rawRet / riskDistPct : 0;

      trades.push({
        entryTime: input.candles[i]!.timestamp,
        exitTime,
        side,
        entryPrice: entry,
        exitPrice,
        stopLoss: sl,
        takeProfit: tp,
        pnlPct: Number(pnlPct.toFixed(3)),
        rr: Number(rr.toFixed(2)),
        confidence: snap.probability.overallConfidence,
        outcome: pnlPct > 0 ? 'win' : 'loss',
      });

      equity = equity * (1 + rawRet);
      equityCurve.push(Number(equity.toFixed(2)));
      if (equity > peakEquity) peakEquity = equity;
      const dd = ((peakEquity - equity) / peakEquity) * 100;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;

      i = exitBar + 1;
      continue;
    }

    i += 3;
  }

  const wins = trades.filter((t) => t.outcome === 'win').length;
  const losses = trades.length - wins;
  const grossWin = trades.filter((t) => t.pnlPct > 0).reduce((a, b) => a + b.pnlPct, 0);
  const grossLoss = Math.abs(
    trades.filter((t) => t.pnlPct <= 0).reduce((a, b) => a + b.pnlPct, 0),
  );
  const winRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3 : 0;

  const rets = trades.map((t) => t.pnlPct);
  const avgRet = rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const std =
    rets.length > 1
      ? Math.sqrt(rets.reduce((a, b) => a + (b - avgRet) ** 2, 0) / (rets.length - 1))
      : 1;
  const sharpeRatio = std > 0 ? (avgRet / std) * Math.sqrt(Math.max(1, trades.length)) : 0;

  return {
    metrics: {
      totalTrades: trades.length,
      wins,
      losses,
      winRatePct: Number(winRatePct.toFixed(2)),
      profitFactor: Number(profitFactor.toFixed(2)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      sharpeRatio: Number(sharpeRatio.toFixed(2)),
      precision: Number((winRatePct / 100).toFixed(3)),
      recall: Number((trades.length > 0 ? Math.min(1, wins / Math.max(1, trades.length)) : 0).toFixed(3)),
      totalReturnPct: Number((equity - 100).toFixed(2)),
    },
    trades,
    equityCurve,
  };
}
