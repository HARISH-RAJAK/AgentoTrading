import { Annotation } from '@langchain/langgraph';
import type {
  AgentStatusSnapshot,
  AnalysisSnapshot,
  FeatureOutput,
  GraphRoutingConfig,
  MarketContext,
  NodeTraceEvent,
  OverlayPrimitive,
  ProbabilityResult,
  RiskPlan,
  StrategyConfig,
} from '@trading-agent/shared-types';

export interface SupervisorPlan {
  activeAgents: string[];
  skippedAgents: Array<{ agent: string; reason: string }>;
  invokeLlm: boolean;
  confidenceCap?: number;
}

export interface CriticState {
  reflectionCount: number;
  verdict: 'pending' | 'approved' | 'revise' | 'downgraded';
  conflictsDetected: string[];
  reanalysisTargets: string[];
  confidenceHistory: Array<{ stage: string; confidence: number }>;
}

export interface MemoryContextState {
  shortTermSessionNotes: string[];
  recentTradesSummary: string;
  learnedPreferences: Record<string, unknown>;
  retrievedDocs: Array<{ source: string; title: string; content: string; score: number }>;
}

export interface GraphErrorItem {
  node: string;
  message: string;
  recovered: boolean;
}

export const TradingStateAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  threadId: Annotation<string>(),
  triggerType: Annotation<'tick' | 'candle_close' | 'manual' | 'chat'>(),
  startedAt: Annotation<number>(),
  marketData: Annotation<MarketContext>(),
  strategyConfig: Annotation<StrategyConfig>(),
  graphConfig: Annotation<GraphRoutingConfig>(),
  skipLlmFlag: Annotation<boolean>(),

  extractedFeatures: Annotation<Record<string, FeatureOutput>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  probabilityVector: Annotation<ProbabilityResult | undefined>(),
  riskParameters: Annotation<RiskPlan | undefined>(),
  activeZones: Annotation<OverlayPrimitive[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  agentStatuses: Annotation<AgentStatusSnapshot[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),

  supervisorPlan: Annotation<SupervisorPlan>(),
  criticState: Annotation<CriticState>({
    reducer: (_prev, next) => next,
    default: () => ({
      reflectionCount: 0,
      verdict: 'pending',
      conflictsDetected: [],
      reanalysisTargets: [],
      confidenceHistory: [],
    }),
  }),
  memoryContext: Annotation<MemoryContextState>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({
      shortTermSessionNotes: [],
      recentTradesSummary: '',
      learnedPreferences: {},
      retrievedDocs: [],
    }),
  }),

  reasoningOutput: Annotation<AnalysisSnapshot['reasoning'] | undefined>(),
  executionTrace: Annotation<NodeTraceEvent[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  errors: Annotation<GraphErrorItem[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
});

export type TradingGraphState = typeof TradingStateAnnotation.State;
