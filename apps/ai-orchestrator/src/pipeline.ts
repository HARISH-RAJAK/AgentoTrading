import { randomUUID } from 'node:crypto';
import type {
  AgentStatusSnapshot,
  AnalysisSnapshot,
  MarketContext,
  StrategyConfig,
} from '@trading-agent/shared-types';
import { AlgorithmRegistry } from '@trading-agent/algorithm-plugins';
import { createDefaultStrategyConfig } from '@trading-agent/config';
import { last } from '@trading-agent/math-core';
import { evaluateProbability } from './engines/probabilityEngine.js';
import { runChartDrawingAgent, runRiskManagementAgent } from './agents/riskAndDrawingAgents.js';
import { runChiefReasoningAgent } from './agents/executionAndReasoning.js';

export class MultiAgentOrchestrator {
  readonly registry: AlgorithmRegistry;
  private config: StrategyConfig;

  constructor(initialConfig?: StrategyConfig) {
    this.registry = new AlgorithmRegistry();
    this.config =
      initialConfig ?? createDefaultStrategyConfig(this.registry.buildDefaultRuntimeConfigs());
  }

  getStrategyConfig(): StrategyConfig {
    return this.config;
  }

  updateStrategyConfig(next: StrategyConfig): void {
    this.config = next;
  }

  async analyze(ctx: MarketContext, skipLlm = false): Promise<AnalysisSnapshot> {
    const statuses: AgentStatusSnapshot[] = [];
    const t0 = performance.now();

    // 1. Evaluate all enabled deterministic algorithm plugins grouped conceptually by agent
    const tFeat = performance.now();
    const features = this.registry.evaluateAll(ctx, this.config);
    const featLatency = Math.round((performance.now() - tFeat) * 100) / 100;

    const agentGroups: Array<{ name: string; cats: string[] }> = [
      { name: 'TrendAgent', cats: ['trend'] },
      { name: 'MomentumAgent', cats: ['momentum', 'market_stats'] },
      { name: 'VolumeAnalysisAgent', cats: ['volume'] },
      { name: 'VolatilityAgent', cats: ['volatility'] },
      { name: 'MarketStructureAgent', cats: ['smc'] },
      { name: 'OrderFlowICTAgent', cats: ['order_flow'] },
      { name: 'SupportResistancePatternAgent', cats: ['support_resistance', 'pattern', 'candlestick'] },
      { name: 'MultiTimeframeAgent', cats: ['multi_timeframe'] },
      { name: 'FuturesDataAgent', cats: ['futures'] },
      { name: 'NewsMacroAgent', cats: ['news_sentiment'] },
      { name: 'MLFeatureAgent', cats: ['ml_features'] },
    ];

    for (const g of agentGroups) {
      const count = features.filter((f) => g.cats.includes(f.category)).length;
      statuses.push({
        agentName: g.name,
        status: 'completed',
        latencyMs: Math.max(0.1, Math.round((featLatency / agentGroups.length) * 100) / 100),
        signalCount: count,
        lastRunAt: Date.now(),
      });
    }

    // Preliminary directional consensus for Risk Plan orientation
    const bullCount = features.filter((f) => f.bias === 'bullish').length;
    const bearCount = features.filter((f) => f.bias === 'bearish').length;
    const prelimBias = bullCount > bearCount ? 'bullish' : bearCount > bullCount ? 'bearish' : 'neutral';

    const tRisk = performance.now();
    const riskPlan = runRiskManagementAgent(ctx, prelimBias);
    statuses.push({
      agentName: 'RiskManagementAgent',
      status: 'completed',
      latencyMs: Math.max(0.1, Math.round((performance.now() - tRisk) * 100) / 100),
      signalCount: 1,
      lastRunAt: Date.now(),
    });

    // 2. Dynamic Probability Engine
    const tProb = performance.now();
    const probability = evaluateProbability(features, riskPlan, this.config);
    statuses.push({
      agentName: 'ProbabilityEngine',
      status: 'completed',
      latencyMs: Math.max(0.1, Math.round((performance.now() - tProb) * 100) / 100),
      signalCount: probability.featureImportance.length,
      lastRunAt: Date.now(),
    });

    // Recompute risk plan aligned with final Probability bias if flipped
    const alignedRiskPlan =
      probability.bias !== prelimBias
        ? runRiskManagementAgent(ctx, probability.bias)
        : riskPlan;

    // 3. Chart Drawing Agent
    const tDraw = performance.now();
    const overlays = runChartDrawingAgent(
      ctx,
      alignedRiskPlan,
      probability.bias,
      probability.overallConfidence,
    );
    statuses.push({
      agentName: 'ChartDrawingAgent',
      status: 'completed',
      latencyMs: Math.max(0.1, Math.round((performance.now() - tDraw) * 100) / 100),
      signalCount: overlays.length,
      lastRunAt: Date.now(),
    });

    // 4. Chief Reasoning Agent (LLM synthesis — deterministic fallback during high-speed backtests)
    const currentPrice = last(ctx.candles)?.close ?? 0;
    const tReason = performance.now();
    const reasoning = skipLlm
      ? {
          summary: `${ctx.symbol} ${probability.action} (${probability.overallConfidence.toFixed(1)}%)`,
          bullCase: [],
          bearCase: [],
          invalidation: `SL ${alignedRiskPlan.stopLoss}`,
          provider: 'deterministic',
          model: 'backtest-fast',
          disclaimer: 'Probabilistic backtest evaluation.',
        }
      : await runChiefReasoningAgent({
          exchange: ctx.exchange,
          symbol: ctx.symbol,
          timeframe: ctx.timeframe,
          currentPrice,
          probability,
          riskPlan: alignedRiskPlan,
          features,
        });
    statuses.push({
      agentName: 'ChiefReasoningAgent',
      status: 'completed',
      latencyMs: Math.round((performance.now() - tReason) * 100) / 100,
      signalCount: 1,
      lastRunAt: Date.now(),
    });

    return {
      id: randomUUID(),
      exchange: ctx.exchange,
      marketType: ctx.marketType,
      symbol: ctx.symbol.toUpperCase(),
      timeframe: ctx.timeframe,
      currentPrice,
      timestamp: Date.now(),
      probability,
      riskPlan: alignedRiskPlan,
      features,
      overlays,
      agentStatuses: statuses,
      futures: ctx.futures,
      sentiment: ctx.sentiment,
      reasoning: {
        ...reasoning,
        summary: `${reasoning.summary} [Pipeline ${Math.round(performance.now() - t0)}ms]`,
      },
    };
  }
}
