import { randomUUID } from 'node:crypto';
import { END, MemorySaver, START, StateGraph } from '@langchain/langgraph';
import type {
  AnalysisSnapshot,
  GraphExecutionTrace,
  GraphRoutingConfig,
  MarketContext,
  StrategyConfig,
} from '@trading-agent/shared-types';
import type { AlgorithmRegistry } from '@trading-agent/algorithm-plugins';
import type { MemoryRepository } from '@trading-agent/database';
import { last } from '@trading-agent/math-core';
import { TradingStateAnnotation, type TradingGraphState } from './state.js';
import { buildGraphNodes } from './nodes.js';

export function createTradingStateGraph(
  registry: AlgorithmRegistry,
  memoryRepo?: MemoryRepository,
) {
  const nodes = buildGraphNodes(registry, memoryRepo);
  const checkpointer = new MemorySaver();

  const graph = new StateGraph(TradingStateAnnotation)
    .addNode('load_memory', nodes.loadMemoryNode)
    .addNode('supervisor', nodes.supervisorNode)
    .addNode('parallel_agents', nodes.parallelAgentsNode)
    .addNode('aggregator', nodes.aggregatorNode)
    .addNode('critic', nodes.criticNode)
    .addNode('chief_reasoning', nodes.chiefReasoningNode)
    .addEdge(START, 'load_memory')
    .addEdge('load_memory', 'supervisor')
    .addEdge('supervisor', 'parallel_agents')
    .addEdge('parallel_agents', 'aggregator')
    .addEdge('aggregator', 'critic')
    .addConditionalEdges(
      'critic',
      (state: TradingGraphState) =>
        state.criticState.verdict === 'revise' ? 'supervisor' : 'chief_reasoning',
      {
        supervisor: 'supervisor',
        chief_reasoning: 'chief_reasoning',
      },
    )
    .addEdge('chief_reasoning', END);

  return graph.compile({ checkpointer });
}

export async function executeTradingGraph(input: {
  compiledGraph: ReturnType<typeof createTradingStateGraph>;
  marketData: MarketContext;
  strategyConfig: StrategyConfig;
  graphConfig: GraphRoutingConfig;
  triggerType?: 'tick' | 'candle_close' | 'manual' | 'chat';
  skipLlm?: boolean;
}): Promise<AnalysisSnapshot> {
  const runId = randomUUID();
  const threadId = `${input.marketData.exchange}:${input.marketData.marketType}:${input.marketData.symbol.toUpperCase()}:${input.marketData.timeframe}`;
  const startedAt = Date.now();

  const finalState = await input.compiledGraph.invoke(
    {
      runId,
      threadId,
      triggerType: input.triggerType ?? 'manual',
      startedAt,
      marketData: input.marketData,
      strategyConfig: input.strategyConfig,
      graphConfig: input.graphConfig,
      skipLlmFlag: Boolean(input.skipLlm),
    },
    { configurable: { thread_id: `${threadId}:${runId}` } },
  );

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const trace: GraphExecutionTrace = {
    runId,
    threadId,
    triggerType: finalState.triggerType,
    reflectionCount: finalState.criticState.reflectionCount,
    criticVerdict: finalState.criticState.verdict,
    conflictsDetected: finalState.criticState.conflictsDetected,
    confidenceEvolution: finalState.criticState.confidenceHistory,
    nodes: finalState.executionTrace,
    ragCitations: finalState.memoryContext.retrievedDocs.map((d) => ({
      source: d.source,
      title: d.title,
      score: d.score,
    })),
    totalDurationMs,
  };

  const currentPrice = last(input.marketData.candles)?.close ?? 0;

  return {
    id: runId,
    exchange: input.marketData.exchange,
    marketType: input.marketData.marketType,
    symbol: input.marketData.symbol.toUpperCase(),
    timeframe: input.marketData.timeframe,
    dataSource: input.marketData.dataSource ?? 'live_exchange',
    currentPrice,
    timestamp: Date.now(),
    probability: finalState.probabilityVector!,
    riskPlan: finalState.riskParameters!,
    features: Object.values(finalState.extractedFeatures),
    overlays: finalState.activeZones,
    agentStatuses: finalState.agentStatuses,
    futures: input.marketData.futures,
    sentiment: input.marketData.sentiment,
    graphTrace: trace,
    reasoning: finalState.reasoningOutput!,
  };
}
