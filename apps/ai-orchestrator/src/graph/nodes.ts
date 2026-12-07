import type {
  AgentStatusSnapshot,
  AlgorithmCategory,
  FeatureOutput,
  GraphNodeConfig,
  NodeTraceEvent,
} from '@trading-agent/shared-types';
import type { AlgorithmRegistry } from '@trading-agent/algorithm-plugins';
import { clamp, last } from '@trading-agent/math-core';
import { sharedRagStore, synthesizeReasoningWithLangChain } from '@trading-agent/llm-service';
import type { MemoryRepository } from '@trading-agent/database';
import { evaluateProbability } from '../engines/probabilityEngine.js';
import { runChartDrawingAgent, runRiskManagementAgent } from '../agents/riskAndDrawingAgents.js';
import { evaluateRulePredicate } from './ruleEvaluator.js';
import type { TradingGraphState } from './state.js';

export const DETERMINISTIC_AGENT_CATEGORIES: Record<string, AlgorithmCategory[]> = {
  TrendAgent: ['trend'],
  MomentumAgent: ['momentum', 'market_stats'],
  VolumeAnalysisAgent: ['volume'],
  VolatilityAgent: ['volatility'],
  MarketStructureAgent: ['smc'],
  OrderFlowICTAgent: ['order_flow'],
  SupportResistancePatternAgent: ['support_resistance', 'pattern', 'candlestick'],
  MultiTimeframeAgent: ['multi_timeframe'],
  FuturesDataAgent: ['futures'],
  NewsMacroAgent: ['news_sentiment'],
  MLFeatureAgent: ['ml_features'],
};

async function withTimeoutAndRetries<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  retries: number,
): Promise<{ result: T; attempts: number }> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);
      return { result, attempts: attempt };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export function buildGraphNodes(
  registry: AlgorithmRegistry,
  memoryRepo?: MemoryRepository,
) {
  const shortTermMemoryFallback = new Map<string, string[]>();

  async function loadMemoryNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const startedAt = Date.now();
    let shortNotes = shortTermMemoryFallback.get(state.threadId) ?? [];
    let recentTradesSummary = 'No historical lessons recorded yet.';

    if (memoryRepo) {
      const [redisNotes, lessons] = await Promise.all([
        memoryRepo.getSessionNotes(state.threadId).catch(() => []),
        memoryRepo.getRecentLessons(state.marketData.symbol, 5).catch(() => []),
      ]);
      if (redisNotes.length > 0) shortNotes = redisNotes;
      if (lessons.length > 0) {
        recentTradesSummary = lessons
          .map((l) => `${l.symbol} ${l.timeframe} [${l.regime}] ${l.action} -> ${l.outcome} (${l.realizedRr}R): ${l.lesson}`)
          .join(' | ');
      }
    }

    const endedAt = Date.now();
    return {
      memoryContext: {
        shortTermSessionNotes: shortNotes,
        recentTradesSummary,
        learnedPreferences: {},
        retrievedDocs: [],
      },
      executionTrace: [
        {
          nodeId: 'load_memory',
          role: 'Memory Layer',
          status: 'completed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          verboseLogs: [
            `Loaded ${shortNotes.length} short-term session notes`,
            `Long-term memory: ${recentTradesSummary.slice(0, 120)}`,
          ],
        },
      ],
    };
  }

  async function supervisorNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const startedAt = Date.now();
    const activeAgents: string[] = [];
    const skippedAgents: Array<{ agent: string; reason: string }> = [];
    const verboseLogs: string[] = [];
    let invokeLlm = !state.skipLlmFlag;
    let confidenceCap: number | undefined;

    const isReflectionPass = state.criticState.reflectionCount > 0;
    const targets = new Set(state.criticState.reanalysisTargets);

    const forceAgents = new Set<string>();
    const skipByRule = new Map<string, string>();

    for (const rule of state.graphConfig.rules) {
      if (evaluateRulePredicate(state as unknown as Record<string, unknown>, rule)) {
        if (rule.action === 'skip_agent') skipByRule.set(rule.target, `Rule: ${rule.name}`);
        if (rule.action === 'force_agent') forceAgents.add(rule.target);
        if (rule.action === 'enable_llm') invokeLlm = !state.skipLlmFlag;
        if (rule.action === 'cap_confidence') confidenceCap = Number(rule.target) || 70;
        verboseLogs.push(`Rule matched [${rule.name}] -> ${rule.action}(${rule.target})`);
      }
    }

    if (state.triggerType === 'tick' && state.graphConfig.fastTickSkipLlm) {
      invokeLlm = false;
      verboseLogs.push('Dual-path tick mode: skipping LLM for <30ms latency');
    }

    const agentNames = Object.keys(DETERMINISTIC_AGENT_CATEGORIES);
    for (const name of agentNames) {
      const nodeCfg: GraphNodeConfig | undefined = state.graphConfig.nodes[name];
      if (isReflectionPass && targets.size > 0 && !targets.has(name)) {
        skippedAgents.push({ agent: name, reason: 'Targeted reflection pass' });
        continue;
      }
      if (forceAgents.has(name)) {
        activeAgents.push(name);
        continue;
      }
      if (nodeCfg && !nodeCfg.enabled) {
        skippedAgents.push({ agent: name, reason: 'Disabled in Graph Studio' });
        continue;
      }
      const ruleReason = skipByRule.get(name);
      if (ruleReason) {
        skippedAgents.push({ agent: name, reason: ruleReason });
        continue;
      }
      activeAgents.push(name);
    }

    const endedAt = Date.now();
    verboseLogs.push(
      `Supervisor scheduled ${activeAgents.length} parallel agents; skipped ${skippedAgents.length}`,
    );

    return {
      supervisorPlan: { activeAgents, skippedAgents, invokeLlm, confidenceCap },
      executionTrace: [
        {
          nodeId: 'SupervisorAgent',
          role: 'Dynamic Graph Router',
          status: 'completed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          verboseLogs,
        },
      ],
    };
  }

  async function parallelAgentsNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const allPlugins = registry.getAll();
    const traceEvents: NodeTraceEvent[] = [];
    const statuses: AgentStatusSnapshot[] = [];
    const nextFeatures: Record<string, FeatureOutput> = {};
    const errors: TradingGraphState['errors'] = [];

    for (const skip of state.supervisorPlan.skippedAgents) {
      const now = Date.now();
      traceEvents.push({
        nodeId: skip.agent,
        role: state.graphConfig.nodes[skip.agent]?.profile.role ?? skip.agent,
        status: 'skipped',
        startedAt: now,
        endedAt: now,
        durationMs: 0,
        skippedReason: skip.reason,
        verboseLogs: [`Skipped: ${skip.reason}`],
      });
    }

    const tasks = state.supervisorPlan.activeAgents.map(async (agentName) => {
      const nodeCfg = state.graphConfig.nodes[agentName];
      const cats = DETERMINISTIC_AGENT_CATEGORIES[agentName] ?? [];
      const startedAt = Date.now();
      const timeoutMs = nodeCfg?.timeoutMs ?? 2000;
      const retries = nodeCfg?.retries ?? 1;
      const role = nodeCfg?.profile.role ?? agentName;
      const verbose = nodeCfg?.profile.verbose ?? true;

      try {
        const { result: outputs, attempts } = await withTimeoutAndRetries(
          async () => {
            const groupPlugins = allPlugins.filter((p) => cats.includes(p.category));
            const res: FeatureOutput[] = [];
            for (const plugin of groupPlugins) {
              const runtimeCfg = state.strategyConfig.algorithms[plugin.id] ?? {
                enabled: true,
                priority: 1,
                confidenceMultiplier: 1,
                thresholds: { ...plugin.defaultThresholds },
                params: { ...plugin.defaultParams },
              };
              if (!runtimeCfg.enabled) continue;
              const mergedParams = { ...plugin.defaultParams, ...runtimeCfg.params };
              res.push(plugin.evaluate(state.marketData, mergedParams, runtimeCfg));
            }
            return res;
          },
          timeoutMs,
          retries,
        );

        for (const out of outputs) nextFeatures[out.featureId] = out;
        const endedAt = Date.now();
        const durationMs = endedAt - startedAt;

        statuses.push({
          agentName,
          status: 'completed',
          latencyMs: Math.max(0.1, durationMs),
          signalCount: outputs.length,
          lastRunAt: endedAt,
        });

        traceEvents.push({
          nodeId: agentName,
          role,
          status: attempts > 1 ? 'retried' : 'completed',
          startedAt,
          endedAt,
          durationMs,
          verboseLogs: verbose
            ? [
                `Goal: ${nodeCfg?.profile.goal ?? 'Deterministic analysis'}`,
                `Evaluated ${outputs.length} plugins in ${durationMs}ms`,
                ...outputs.slice(0, 3).map((o) => `${o.name}: ${o.score.toFixed(0)}/100 (${o.bias})`),
              ]
            : [],
        });
      } catch (err) {
        const endedAt = Date.now();
        const msg = (err as Error).message;
        errors.push({ node: agentName, message: msg, recovered: true });
        statuses.push({
          agentName,
          status: 'error',
          latencyMs: endedAt - startedAt,
          signalCount: 0,
          lastRunAt: endedAt,
        });
        traceEvents.push({
          nodeId: agentName,
          role,
          status: 'failed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          error: msg,
          verboseLogs: [`Circuit-breaker recovered error: ${msg}`],
        });
      }
    });

    await Promise.all(tasks);

    return {
      extractedFeatures: nextFeatures,
      agentStatuses: statuses,
      executionTrace: traceEvents,
      errors,
    };
  }

  async function aggregatorNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const startedAt = Date.now();
    const featureList = Object.values(state.extractedFeatures);
    const bullCount = featureList.filter((f) => f.bias === 'bullish').length;
    const bearCount = featureList.filter((f) => f.bias === 'bearish').length;
    const prelimBias = bullCount > bearCount ? 'bullish' : bearCount > bullCount ? 'bearish' : 'neutral';

    const prelimRisk = runRiskManagementAgent(state.marketData, prelimBias);
    const prob = evaluateProbability(featureList, prelimRisk, state.strategyConfig);

    if (state.supervisorPlan.confidenceCap !== undefined) {
      prob.overallConfidence = Math.min(prob.overallConfidence, state.supervisorPlan.confidenceCap);
    }

    const alignedRisk =
      prob.bias !== prelimBias
        ? runRiskManagementAgent(state.marketData, prob.bias)
        : prelimRisk;

    const overlays = runChartDrawingAgent(
      state.marketData,
      alignedRisk,
      prob.bias,
      prob.overallConfidence,
    );

    const endedAt = Date.now();
    const stageLabel =
      state.criticState.reflectionCount === 0
        ? 'initial_aggregate'
        : `reflection_${state.criticState.reflectionCount}`;

    return {
      probabilityVector: prob,
      riskParameters: alignedRisk,
      activeZones: overlays,
      agentStatuses: [
        {
          agentName: 'ProbabilityEngine',
          status: 'completed',
          latencyMs: Math.max(0.1, endedAt - startedAt),
          signalCount: prob.featureImportance.length,
          lastRunAt: endedAt,
        },
        {
          agentName: 'RiskManagementAgent',
          status: 'completed',
          latencyMs: 0.2,
          signalCount: 1,
          lastRunAt: endedAt,
        },
        {
          agentName: 'ChartDrawingAgent',
          status: 'completed',
          latencyMs: 0.2,
          signalCount: overlays.length,
          lastRunAt: endedAt,
        },
      ],
      criticState: {
        ...state.criticState,
        confidenceHistory: [
          ...state.criticState.confidenceHistory,
          { stage: stageLabel, confidence: prob.overallConfidence },
        ],
      },
      executionTrace: [
        {
          nodeId: 'FeatureAggregator_Risk_Drawing',
          role: 'Probability, Risk & Chart Cartographer',
          status: 'completed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          confidenceAfter: prob.overallConfidence,
          verboseLogs: [
            `Aggregated ${featureList.length} features -> ${prob.action} (${prob.overallConfidence}%)`,
            `Risk Plan R:R=${alignedRisk.riskRewardRatio}:1, SL=${alignedRisk.stopLoss}`,
            `Generated ${overlays.length} chart overlay primitives`,
          ],
        },
      ],
    };
  }

  async function criticNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const startedAt = Date.now();
    const prob = state.probabilityVector!;
    const risk = state.riskParameters!;
    const conflicts: string[] = [];
    const reanalysisTargets: string[] = [];
    const confidenceBefore = prob.overallConfidence;

    const trendScore = prob.categoryScores.trend;
    const structScore = prob.categoryScores.market_structure;

    // 1. Check severe directional conflict between Trend and Market Structure
    if (Math.abs(trendScore - structScore) > 35 && prob.action !== 'NEUTRAL') {
      conflicts.push(
        `Trend (${trendScore.toFixed(0)}) diverges sharply from Market Structure (${structScore.toFixed(0)})`,
      );
      reanalysisTargets.push('MultiTimeframeAgent', 'OrderFlowICTAgent');
    }

    // 2. Check missing high-priority agent recovery
    if (state.errors.length > 0 && prob.overallConfidence > 75) {
      conflicts.push(`Degraded confidence: ${state.errors.length} agent error(s) occurred`);
    }

    // 3. Risk-Reward guardrail check
    if (risk.riskRewardRatio < state.strategyConfig.minRiskRewardRatio && prob.action !== 'NEUTRAL') {
      conflicts.push(
        `R:R ${risk.riskRewardRatio} < minimum ${state.strategyConfig.minRiskRewardRatio}`,
      );
    }

    let verdict: TradingGraphState['criticState']['verdict'] = 'approved';
    const nextProb = { ...prob };

    if (conflicts.length > 0) {
      if (state.criticState.reflectionCount < state.graphConfig.maxReflections && reanalysisTargets.length > 0) {
        verdict = 'revise';
      } else {
        verdict = 'downgraded';
        nextProb.overallConfidence = clamp(Math.round((prob.overallConfidence - 8) * 10) / 10, 5, 95);
        if (nextProb.overallConfidence < state.strategyConfig.minConfidenceForSignal) {
          nextProb.action = 'NEUTRAL';
          nextProb.filteredOutReason = `Critic downgraded: ${conflicts.join('; ')}`;
        }
      }
    }

    const endedAt = Date.now();
    return {
      probabilityVector: nextProb,
      agentStatuses: [
        {
          agentName: 'CriticAgent',
          status: 'completed',
          latencyMs: Math.max(0.1, endedAt - startedAt),
          signalCount: conflicts.length,
          lastRunAt: endedAt,
        },
      ],
      criticState: {
        reflectionCount:
          verdict === 'revise'
            ? state.criticState.reflectionCount + 1
            : state.criticState.reflectionCount,
        verdict,
        conflictsDetected: conflicts,
        reanalysisTargets,
        confidenceHistory: [
          ...state.criticState.confidenceHistory,
          { stage: `critic_${verdict}`, confidence: nextProb.overallConfidence },
        ],
      },
      executionTrace: [
        {
          nodeId: 'CriticAgent',
          role: state.graphConfig.nodes.CriticAgent?.profile.role ?? 'Setup Auditor',
          status: 'completed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          confidenceBefore,
          confidenceAfter: nextProb.overallConfidence,
          verboseLogs:
            conflicts.length > 0
              ? [`Verdict: ${verdict.toUpperCase()}`, ...conflicts]
              : ['Verdict: APPROVED — all deterministic & risk checks consistent'],
        },
      ],
    };
  }

  async function chiefReasoningNode(state: TradingGraphState): Promise<Partial<TradingGraphState>> {
    const startedAt = Date.now();
    const prob = state.probabilityVector!;
    const risk = state.riskParameters!;
    const currentPrice = last(state.marketData.candles)?.close ?? 0;

    // RAG retrieval exclusively inside ChiefReasoningAgent
    const queryTags = [
      prob.bias,
      ...prob.featureImportance.slice(0, 4).map((f) => f.featureId.split('.').pop() ?? ''),
    ];
    const retrieved = sharedRagStore.retrieve(
      `${state.marketData.symbol} ${prob.action} smart money structure liquidity`,
      queryTags,
      3,
    );

    const ragDocs = retrieved.map((r) => ({
      source: r.chunk.domain,
      title: r.chunk.title,
      content: r.chunk.content,
      score: r.score,
    }));

    const chiefProfile = state.graphConfig.nodes.ChiefReasoningAgent?.profile;
    const rolePrompt = chiefProfile
      ? `${chiefProfile.role}: ${chiefProfile.goal} (${chiefProfile.backstory})`
      : undefined;

    const reasoning = state.supervisorPlan.invokeLlm
      ? await synthesizeReasoningWithLangChain({
          exchange: state.marketData.exchange,
          symbol: state.marketData.symbol,
          timeframe: state.marketData.timeframe,
          currentPrice,
          probability: prob,
          riskPlan: risk,
          topFeatures: prob.featureImportance,
          ragContext: ragDocs,
          memoryNotes: state.memoryContext.recentTradesSummary,
          criticConflicts: state.criticState.conflictsDetected,
          rolePrompt,
        })
      : {
          summary: prob.filteredOutReason
            ? `${state.marketData.symbol} (${state.marketData.timeframe}) is NEUTRAL (${prob.overallConfidence.toFixed(1)}%). ${prob.filteredOutReason}.`
            : `${state.marketData.symbol} (${state.marketData.timeframe}) ${prob.action.replace('_', ' ')} at ${prob.overallConfidence.toFixed(1)}% weighted confidence (R:R ${risk.riskRewardRatio}:1, SL ${risk.stopLoss}).`,
          bullCase: Object.values(state.extractedFeatures)
            .filter((f) => f.bias === 'bullish' && f.score >= 65)
            .slice(0, 3)
            .map((f) => `${f.name}: ${f.summary}`),
          bearCase: Object.values(state.extractedFeatures)
            .filter((f) => f.bias === 'bearish' && f.score <= 35)
            .slice(0, 3)
            .map((f) => `${f.name}: ${f.summary}`),
          invalidation: `Setup invalidates beyond SL ${risk.stopLoss}.`,
          provider: 'deterministic',
          model: 'fast-path',
          disclaimer:
            'Probabilistic market analysis only — not financial advice. No trade setup guarantees profit.',
        };

    const note = `[${new Date().toISOString()}] ${prob.action} ${prob.overallConfidence}% @ ${currentPrice}`;
    const nextNotes = [...state.memoryContext.shortTermSessionNotes, note].slice(-20);
    shortTermMemoryFallback.set(state.threadId, nextNotes);
    if (memoryRepo) {
      void memoryRepo.setSessionNotes(state.threadId, nextNotes).catch(() => undefined);
    }

    const endedAt = Date.now();
    return {
      reasoningOutput: reasoning,
      memoryContext: {
        ...state.memoryContext,
        shortTermSessionNotes: nextNotes,
        retrievedDocs: ragDocs,
      },
      agentStatuses: [
        {
          agentName: 'ChiefReasoningAgent',
          status: 'completed',
          latencyMs: Math.max(0.1, endedAt - startedAt),
          signalCount: ragDocs.length,
          lastRunAt: endedAt,
        },
      ],
      executionTrace: [
        {
          nodeId: 'ChiefReasoningAgent',
          role: chiefProfile?.role ?? 'Lead Strategist',
          status: 'completed',
          startedAt,
          endedAt,
          durationMs: endedAt - startedAt,
          verboseLogs: [
            `RAG retrieved ${ragDocs.length} playbook chunks (${ragDocs.map((d) => d.title).join(', ')})`,
            `Provider: ${reasoning.provider}/${reasoning.model}`,
          ],
        },
      ],
    };
  }

  return {
    loadMemoryNode,
    supervisorNode,
    parallelAgentsNode,
    aggregatorNode,
    criticNode,
    chiefReasoningNode,
  };
}
