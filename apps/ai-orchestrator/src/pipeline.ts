import type {
  AnalysisSnapshot,
  GraphRoutingConfig,
  MarketContext,
  StrategyConfig,
} from '@trading-agent/shared-types';
import { AlgorithmRegistry } from '@trading-agent/algorithm-plugins';
import { createDefaultGraphConfig, createDefaultStrategyConfig } from '@trading-agent/config';
import type { MemoryRepository } from '@trading-agent/database';
import { createTradingStateGraph, executeTradingGraph } from './graph/tradingGraph.js';

export class MultiAgentOrchestrator {
  readonly registry: AlgorithmRegistry;
  private config: StrategyConfig;
  private graphConfig: GraphRoutingConfig;
  private readonly compiledGraph: ReturnType<typeof createTradingStateGraph>;

  constructor(
    initialConfig?: StrategyConfig,
    initialGraphConfig?: GraphRoutingConfig,
    memoryRepo?: MemoryRepository,
  ) {
    this.registry = new AlgorithmRegistry();
    this.config =
      initialConfig ?? createDefaultStrategyConfig(this.registry.buildDefaultRuntimeConfigs());
    this.graphConfig = initialGraphConfig ?? createDefaultGraphConfig();
    this.compiledGraph = createTradingStateGraph(this.registry, memoryRepo);
  }

  getStrategyConfig(): StrategyConfig {
    return this.config;
  }

  updateStrategyConfig(next: StrategyConfig): void {
    this.config = next;
  }

  getGraphConfig(): GraphRoutingConfig {
    return this.graphConfig;
  }

  updateGraphConfig(next: GraphRoutingConfig): void {
    this.graphConfig = next;
  }

  async analyze(
    ctx: MarketContext,
    skipLlm = false,
    triggerType: 'tick' | 'candle_close' | 'manual' | 'chat' = 'manual',
  ): Promise<AnalysisSnapshot> {
    return executeTradingGraph({
      compiledGraph: this.compiledGraph,
      marketData: ctx,
      strategyConfig: this.config,
      graphConfig: this.graphConfig,
      triggerType,
      skipLlm,
    });
  }
}
