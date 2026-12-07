import type {
  AnalysisSnapshot,
  ProbabilityResult,
  RiskPlan,
  FeatureOutput,
} from '@trading-agent/shared-types';
import { getEnv } from '@trading-agent/config';

export interface ExecutionOrderRequest {
  exchange: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  mode: 'paper' | 'live';
}

export interface ExecutionOrderResponse {
  orderId: string;
  status: 'filled_paper' | 'rejected' | 'queued_live';
  reason?: string;
  executedAt: number;
}

export class ExecutionAgent {
  execute(req: ExecutionOrderRequest, riskPlan: RiskPlan): ExecutionOrderResponse {
    if (req.quantity <= 0) {
      return {
        orderId: `rej-${Date.now()}`,
        status: 'rejected',
        reason: 'Invalid quantity <= 0',
        executedAt: Date.now(),
      };
    }
    if (riskPlan.riskRewardRatio < 1.0) {
      return {
        orderId: `rej-${Date.now()}`,
        status: 'rejected',
        reason: 'Pre-trade risk guardrail blocked R:R < 1.0',
        executedAt: Date.now(),
      };
    }
    if (req.mode === 'live') {
      return {
        orderId: `live-${Date.now()}`,
        status: 'rejected',
        reason: 'Live exchange API execution requires explicit API key vault activation',
        executedAt: Date.now(),
      };
    }
    return {
      orderId: `paper-${Date.now()}`,
      status: 'filled_paper',
      executedAt: Date.now(),
    };
  }
}

export async function runChiefReasoningAgent(input: {
  exchange: string;
  symbol: string;
  timeframe: string;
  currentPrice: number;
  probability: ProbabilityResult;
  riskPlan: RiskPlan;
  features: FeatureOutput[];
}): Promise<AnalysisSnapshot['reasoning']> {
  const env = getEnv();
  const disclaimer =
    'Probabilistic market analysis only — not financial advice. No trade setup guarantees profit.';

  try {
    const res = await fetch(`${env.LLM_SERVICE_URL}/api/internal/reason`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        exchange: input.exchange,
        symbol: input.symbol,
        timeframe: input.timeframe,
        currentPrice: input.currentPrice,
        probability: input.probability,
        riskPlan: input.riskPlan,
        topFeatures: input.probability.featureImportance,
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const json = (await res.json()) as AnalysisSnapshot['reasoning'];
      return { ...json, disclaimer };
    }
  } catch {
    // Graceful deterministic synthesis fallback when llm-service is offline
  }

  const bullReasons = input.features
    .filter((f) => f.bias === 'bullish' && f.score >= 65)
    .slice(0, 4)
    .map((f) => `${f.name}: ${f.summary} (${f.score.toFixed(0)}/100)`);

  const bearReasons = input.features
    .filter((f) => f.bias === 'bearish' && f.score <= 35)
    .slice(0, 4)
    .map((f) => `${f.name}: ${f.summary} (${f.score.toFixed(0)}/100)`);

  const { action, overallConfidence, categoryScores, filteredOutReason } = input.probability;
  const summary = filteredOutReason
    ? `${input.symbol} (${input.timeframe}) is currently NEUTRAL (${overallConfidence.toFixed(1)}% weighted confidence). Filter active: ${filteredOutReason}.`
    : `${input.symbol} (${input.timeframe}) shows a ${action.replace('_', ' ')} probability bias at ${overallConfidence.toFixed(1)}% weighted confidence (Trend ${categoryScores.trend.toFixed(0)}, Structure ${categoryScores.market_structure.toFixed(0)}, Liquidity ${categoryScores.liquidity.toFixed(0)}, Volume ${categoryScores.volume.toFixed(0)}). Suggested R:R ${input.riskPlan.riskRewardRatio}:1 with SL at ${input.riskPlan.stopLoss}.`;

  return {
    summary,
    bullCase: bullReasons.length > 0 ? bullReasons : ['No strong bullish confluences detected'],
    bearCase: bearReasons.length > 0 ? bearReasons : ['No strong bearish confluences detected'],
    invalidation: `Setup invalidates if price closes beyond Stop Loss (${input.riskPlan.stopLoss}) or breaks opposing structural swing.`,
    provider: env.LLM_PROVIDER,
    model: env.LLM_MODEL,
    disclaimer,
  };
}
