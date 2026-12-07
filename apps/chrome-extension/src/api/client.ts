import type {
  AnalysisSnapshot,
  GraphRoutingConfig,
  RAGDocumentChunk,
  ScoringDimension,
  StrategyConfig,
} from '@trading-agent/shared-types';
import type { DetectedChartContext } from '../store/useTradingStore';

export async function fetchAnalysis(
  apiUrl: string,
  ctx: DetectedChartContext,
  token?: string | null,
): Promise<AnalysisSnapshot> {
  const res = await fetch(
    `${apiUrl}/api/v1/analysis/${ctx.exchange}/${ctx.marketType}/${ctx.symbol}/${ctx.timeframe}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    },
  );
  if (!res.ok) throw new Error(`Analysis HTTP ${res.status}`);
  return (await res.json()) as AnalysisSnapshot;
}

export async function fetchStrategyConfig(
  apiUrl: string,
): Promise<{ config: StrategyConfig; plugins: Array<{ id: string; name: string; category: string; description: string }> }> {
  const res = await fetch(`${apiUrl}/api/v1/config/strategy`);
  if (!res.ok) throw new Error(`Config HTTP ${res.status}`);
  return (await res.json()) as {
    config: StrategyConfig;
    plugins: Array<{ id: string; name: string; category: string; description: string }>;
  };
}

export async function updateCategoryWeights(
  apiUrl: string,
  weights: Record<ScoringDimension, number>,
): Promise<{ config: StrategyConfig }> {
  const res = await fetch(`${apiUrl}/api/v1/config/weights`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(weights),
  });
  if (!res.ok) throw new Error(`Weights update HTTP ${res.status}`);
  return (await res.json()) as { config: StrategyConfig };
}

export async function updateAlgorithmConfig(
  apiUrl: string,
  algorithmId: string,
  patch: { enabled?: boolean; priority?: number; confidenceMultiplier?: number },
): Promise<void> {
  const res = await fetch(`${apiUrl}/api/v1/config/algorithms/${encodeURIComponent(algorithmId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Algorithm update HTTP ${res.status}`);
}

export async function fetchGraphConfig(
  apiUrl: string,
): Promise<{ graphConfig: GraphRoutingConfig }> {
  const res = await fetch(`${apiUrl}/api/v1/config/graph`);
  if (!res.ok) throw new Error(`Graph config HTTP ${res.status}`);
  return (await res.json()) as { graphConfig: GraphRoutingConfig };
}

export async function updateGraphNode(
  apiUrl: string,
  nodeId: string,
  patch: { enabled?: boolean; profile?: { verbose?: boolean } },
): Promise<{ graphConfig: GraphRoutingConfig }> {
  const res = await fetch(`${apiUrl}/api/v1/config/graph/nodes/${encodeURIComponent(nodeId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Graph node update HTTP ${res.status}`);
  return (await res.json()) as { graphConfig: GraphRoutingConfig };
}

export async function updateGraphConfig(
  apiUrl: string,
  patch: Partial<GraphRoutingConfig>,
): Promise<{ graphConfig: GraphRoutingConfig }> {
  const res = await fetch(`${apiUrl}/api/v1/config/graph`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Graph config update HTTP ${res.status}`);
  return (await res.json()) as { graphConfig: GraphRoutingConfig };
}

export async function ingestRagDocument(
  apiUrl: string,
  doc: { domain: RAGDocumentChunk['domain']; title: string; tags: string[]; content: string },
): Promise<{ document: RAGDocumentChunk }> {
  const res = await fetch(`${apiUrl}/api/v1/rag/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error(`RAG upload HTTP ${res.status}`);
  return (await res.json()) as { document: RAGDocumentChunk };
}

export async function askReasoningChat(
  apiUrl: string,
  question: string,
  context: AnalysisSnapshot | null,
): Promise<{ reply: string; provider: string; model: string }> {
  const res = await fetch(`${apiUrl}/api/v1/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, context }),
  });
  if (!res.ok) throw new Error(`Chat HTTP ${res.status}`);
  return (await res.json()) as { reply: string; provider: string; model: string };
}

export async function runBacktest(
  apiUrl: string,
  ctx: DetectedChartContext,
): Promise<{
  dataSource?: 'live_exchange' | 'synthetic_fallback';
  candleCount?: number;
  metrics: {
    totalTrades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    profitFactor: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    precision?: number;
    recall?: number;
    totalReturnPct: number;
  };
  trades?: Array<{
    entryTime: number;
    exitTime: number;
    side: 'long' | 'short';
    entryPrice: number;
    exitPrice: number;
    pnlPct: number;
    rr: number;
    outcome: 'win' | 'loss';
  }>;
}> {
  const res = await fetch(`${apiUrl}/api/v1/backtests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      exchange: ctx.exchange,
      marketType: ctx.marketType,
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      limit: 600,
    }),
  });
  if (!res.ok) throw new Error(`Backtest HTTP ${res.status}`);
  return (await res.json()) as Awaited<ReturnType<typeof runBacktest>>;
}
