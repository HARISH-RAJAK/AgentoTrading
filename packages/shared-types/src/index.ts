import { z } from 'zod';
import type { GraphExecutionTrace } from './langgraph.js';
export * from './langgraph.js';

export const SupportedExchangeSchema = z.enum(['binance', 'bybit', 'okx', 'tradingview']);
export type SupportedExchange = z.infer<typeof SupportedExchangeSchema>;

export const MarketTypeSchema = z.enum(['spot', 'futures']);
export type MarketType = z.infer<typeof MarketTypeSchema>;

export const TimeframeSchema = z.enum([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '12h',
  '1d',
  '1w',
]);
export type Timeframe = z.infer<typeof TimeframeSchema>;

export const AlgorithmCategorySchema = z.enum([
  'trend',
  'momentum',
  'volume',
  'volatility',
  'smc',
  'order_flow',
  'support_resistance',
  'candlestick',
  'market_stats',
  'futures',
  'multi_timeframe',
  'pattern',
  'ml_features',
  'risk',
  'news_sentiment',
]);
export type AlgorithmCategory = z.infer<typeof AlgorithmCategorySchema>;

export const BiasSchema = z.enum(['bullish', 'bearish', 'neutral']);
export type Bias = z.infer<typeof BiasSchema>;

export const RecommendationActionSchema = z.enum([
  'STRONG_BUY',
  'BUY',
  'NEUTRAL',
  'SELL',
  'STRONG_SELL',
]);
export type RecommendationAction = z.infer<typeof RecommendationActionSchema>;

export interface OHLCVCandle {
  timestamp: number; // Unix ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume?: number;
  trades?: number;
  isClosed?: boolean;
}

export interface FuturesMetrics {
  openInterest: number;
  openInterestChangePct: number;
  fundingRate: number;
  longShortRatio: number;
  takerBuySellRatio: number;
  markPrice: number;
  indexPrice: number;
  basisPct: number;
  estimatedLiquidationClusters: Array<{
    price: number;
    side: 'long' | 'short';
    intensity: number;
  }>;
  timestamp: number;
}

export interface SentimentMetrics {
  fearGreedIndex?: number; // 0..100
  newsScore?: number; // 0..100
  socialScore?: number; // 0..100
  whaleNetFlowUsd?: number;
  exchangeNetInflowUsd?: number;
  stablecoinNetFlowUsd?: number;
  upcomingHighImpactEvent?: boolean;
  headlines: Array<{ title: string; sentiment: Bias; publishedAt: number }>;
  timestamp: number;
}

export interface MarketContext {
  exchange: SupportedExchange;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  dataSource?: 'live_exchange' | 'synthetic_fallback';
  candles: OHLCVCandle[];
  higherTimeframeCandles?: Partial<Record<Timeframe, OHLCVCandle[]>>;
  futures?: FuturesMetrics;
  sentiment?: SentimentMetrics;
  accountBalanceUsd?: number;
  riskPerTradePct?: number;
}

export interface PluginRuntimeConfig {
  enabled: boolean;
  priority: number;
  confidenceMultiplier: number;
  thresholds: Record<string, number>;
  params: Record<string, number | boolean | string>;
}

export interface FeatureOutput {
  featureId: string;
  name: string;
  category: AlgorithmCategory;
  description?: string;
  signalState?: 'active' | 'idle' | 'unavailable';
  rawValue: number | Record<string, number | string | boolean>;
  score: number; // 0..100
  bias: Bias;
  confidence: number; // 0..1
  weightMultiplier: number;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface AlgorithmPlugin<
  TParams extends Record<string, number | boolean | string> = Record<
    string,
    number | boolean | string
  >,
> {
  id: string;
  name: string;
  category: AlgorithmCategory;
  description: string;
  defaultParams: TParams;
  defaultThresholds: Record<string, number>;
  evaluate(
    ctx: MarketContext,
    params: TParams,
    config: PluginRuntimeConfig,
  ): FeatureOutput;
}

export type ScoringDimension =
  | 'trend'
  | 'market_structure'
  | 'liquidity'
  | 'volume'
  | 'momentum'
  | 'order_flow'
  | 'risk'
  | 'news';

export const DEFAULT_CATEGORY_WEIGHTS: Record<ScoringDimension, number> = {
  trend: 20,
  market_structure: 20,
  liquidity: 15,
  volume: 15,
  momentum: 10,
  order_flow: 10,
  risk: 5,
  news: 5,
};

export interface StrategyConfig {
  id: string;
  name: string;
  isActive: boolean;
  weights: Record<ScoringDimension, number>;
  minConfidenceForSignal: number;
  minRiskRewardRatio: number;
  maxChoppinessFilter: number;
  algorithms: Record<string, PluginRuntimeConfig>;
  updatedAt: string;
}

export interface RiskPlan {
  suggestedEntry: number;
  stopLoss: number;
  takeProfits: Array<{ level: number; price: number; rr: number; allocationPct: number }>;
  riskRewardRatio: number;
  positionSizeUnits: number;
  positionSizeUsd: number;
  kellyFractionPct: number;
  fixedFractionalPct: number;
  atrStopDistance: number;
  trailingStopActivationPrice: number;
  breakEvenTriggerPrice: number;
  maxDrawdownWarning: boolean;
}

export interface ProbabilityResult {
  overallConfidence: number; // 0..100
  action: RecommendationAction;
  bias: Bias;
  categoryScores: Record<ScoringDimension, number>;
  mlProbabilityUp?: number;
  filteredOutReason?: string;
  featureImportance: Array<{ featureId: string; name: string; contribution: number; score: number }>;
}

export type OverlayKind =
  | 'trendline'
  | 'horizontal_line'
  | 'zone'
  | 'marker'
  | 'arrow'
  | 'label'
  | 'trade_setup';

export interface BaseOverlayPrimitive {
  id: string;
  kind: OverlayKind;
  category: string;
  label?: string;
  color: string;
  opacity?: number;
  confidence?: number;
  invalidated?: boolean;
  expiresAt?: number;
}

export interface TrendlineOverlay extends BaseOverlayPrimitive {
  kind: 'trendline';
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
  dashed?: boolean;
}

export interface HorizontalLineOverlay extends BaseOverlayPrimitive {
  kind: 'horizontal_line';
  price: number;
  dashed?: boolean;
  lineWidth?: number;
}

export interface ZoneOverlay extends BaseOverlayPrimitive {
  kind: 'zone';
  startTime: number;
  endTime: number;
  topPrice: number;
  bottomPrice: number;
  zoneType: 'order_block' | 'fvg' | 'supply' | 'demand' | 'liquidity' | 'bpr';
  direction: Bias;
}

export interface MarkerOverlay extends BaseOverlayPrimitive {
  kind: 'marker';
  time: number;
  price: number;
  shape: 'circle' | 'triangle_up' | 'triangle_down' | 'tag';
  text: string;
}

export interface ArrowOverlay extends BaseOverlayPrimitive {
  kind: 'arrow';
  time: number;
  price: number;
  direction: 'up' | 'down';
}

export interface LabelOverlay extends BaseOverlayPrimitive {
  kind: 'label';
  time: number;
  price: number;
  text: string;
}

export interface TradeSetupOverlay extends BaseOverlayPrimitive {
  kind: 'trade_setup';
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrices: number[];
  direction: 'long' | 'short';
}

export type OverlayPrimitive =
  | TrendlineOverlay
  | HorizontalLineOverlay
  | ZoneOverlay
  | MarkerOverlay
  | ArrowOverlay
  | LabelOverlay
  | TradeSetupOverlay;

export interface AgentStatusSnapshot {
  agentName: string;
  status: 'idle' | 'running' | 'completed' | 'error';
  latencyMs: number;
  signalCount: number;
  lastRunAt: number;
}

export interface AnalysisSnapshot {
  id: string;
  exchange: SupportedExchange;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  dataSource?: 'live_exchange' | 'synthetic_fallback';
  currentPrice: number;
  timestamp: number;
  probability: ProbabilityResult;
  riskPlan: RiskPlan;
  features: FeatureOutput[];
  overlays: OverlayPrimitive[];
  agentStatuses: AgentStatusSnapshot[];
  futures?: FuturesMetrics;
  sentiment?: SentimentMetrics;
  graphTrace?: GraphExecutionTrace;
  reasoning: {
    summary: string;
    bullCase: string[];
    bearCase: string[];
    invalidation: string;
    provider: string;
    model: string;
    disclaimer: string;
  };
}

export const REDIS_CHANNELS = {
  STREAM_CANDLES: 'stream:market:candles',
  STREAM_FUTURES: 'stream:market:futures',
  STREAM_FEATURES: 'stream:features:vector',
  PUBSUB_CONFIG_UPDATED: 'pubsub:config:updated',
  PUBSUB_ANALYSIS_READY: 'pubsub:analysis:ready',
  PUBSUB_OVERLAY_DIFF: 'pubsub:overlay:diff',
  QUEUE_BACKTEST: 'queue:backtest',
  QUEUE_HISTORICAL_INGEST: 'queue:historical-ingest',
  QUEUE_LEARNING_EVAL: 'queue:learning-eval',
  QUEUE_NEWS_SYNC: 'queue:news-sync',
} as const;

export const ClientSubscriptionSchema = z.object({
  type: z.enum(['subscribe', 'unsubscribe', 'ping']),
  exchange: SupportedExchangeSchema.optional(),
  marketType: MarketTypeSchema.optional(),
  symbol: z.string().min(2).max(24).optional(),
  timeframe: TimeframeSchema.optional(),
});
export type ClientSubscriptionMessage = z.infer<typeof ClientSubscriptionSchema>;
