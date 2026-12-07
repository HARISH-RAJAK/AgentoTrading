import { z } from 'zod';

export const AgentExecutionModeSchema = z.enum(['deterministic', 'llm']);
export type AgentExecutionMode = z.infer<typeof AgentExecutionModeSchema>;

export const AgentProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string(),
  goal: z.string(),
  backstory: z.string(),
  mode: AgentExecutionModeSchema,
  verbose: z.boolean().default(true),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const GraphNodeConfigSchema = z.object({
  enabled: z.boolean().default(true),
  priority: z.number().min(1).max(100).default(10),
  parallelGroup: z.number().int().min(1).max(10).default(1),
  timeoutMs: z.number().int().min(50).max(30_000).default(3000),
  retries: z.number().int().min(0).max(3).default(1),
  profile: AgentProfileSchema,
});
export type GraphNodeConfig = z.infer<typeof GraphNodeConfigSchema>;

export const ConditionOperatorSchema = z.enum([
  'eq',
  'neq',
  'in',
  'not_in',
  'gt',
  'lt',
  'gte',
  'lte',
]);
export type ConditionOperator = z.infer<typeof ConditionOperatorSchema>;

export const GraphRoutingActionSchema = z.enum([
  'skip_agent',
  'force_agent',
  'enable_llm',
  'cap_confidence',
]);
export type GraphRoutingAction = z.infer<typeof GraphRoutingActionSchema>;

export const GraphRoutingRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean().default(true),
  when: z.object({
    field: z.string(),
    op: ConditionOperatorSchema,
    value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.array(z.number())]),
  }),
  action: GraphRoutingActionSchema,
  target: z.string(),
});
export type GraphRoutingRule = z.infer<typeof GraphRoutingRuleSchema>;

export const GraphRoutingConfigSchema = z.object({
  id: z.string().default('default'),
  name: z.string().default('LangGraph Dual-Path Institutional OS'),
  maxReflections: z.number().int().min(0).max(3).default(2),
  fastTickSkipLlm: z.boolean().default(true),
  llmConfidenceDeltaThreshold: z.number().min(0).max(50).default(5),
  nodes: z.record(GraphNodeConfigSchema),
  rules: z.array(GraphRoutingRuleSchema),
  updatedAt: z.string(),
});
export type GraphRoutingConfig = z.infer<typeof GraphRoutingConfigSchema>;

export interface NodeTraceEvent {
  nodeId: string;
  role: string;
  status: 'completed' | 'skipped' | 'retried' | 'failed';
  startedAt: number;
  endedAt: number;
  durationMs: number;
  skippedReason?: string;
  verboseLogs: string[];
  confidenceBefore?: number;
  confidenceAfter?: number;
  error?: string;
}

export interface GraphExecutionTrace {
  runId: string;
  threadId: string;
  triggerType: 'tick' | 'candle_close' | 'manual' | 'chat';
  reflectionCount: number;
  criticVerdict: 'pending' | 'approved' | 'revise' | 'downgraded';
  conflictsDetected: string[];
  confidenceEvolution: Array<{ stage: string; confidence: number }>;
  nodes: NodeTraceEvent[];
  ragCitations: Array<{ source: string; title: string; score: number }>;
  totalDurationMs: number;
}

export interface RAGDocumentChunk {
  id: string;
  domain: 'smc' | 'ict' | 'wyckoff' | 'dow_theory' | 'risk_management' | 'custom';
  title: string;
  tags: string[];
  content: string;
  createdAt?: string;
}

export interface MemoryLesson {
  id: string;
  symbol: string;
  timeframe: string;
  regime: string;
  action: string;
  outcome: 'win' | 'loss' | 'breakeven';
  realizedRr: number;
  lesson: string;
  createdAt: number;
}

export const LANGGRAPH_REDIS_CHANNELS = {
  PUBSUB_GRAPH_CONFIG_UPDATED: 'pubsub:graph-config:updated',
  PUBSUB_TRACE_EVENT: 'pubsub:graph:trace',
} as const;
