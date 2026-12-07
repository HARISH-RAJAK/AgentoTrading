import 'dotenv/config';
import { z } from 'zod';
import {
  DEFAULT_CATEGORY_WEIGHTS,
  type GraphRoutingConfig,
  type PluginRuntimeConfig,
  type StrategyConfig,
} from '@trading-agent/shared-types';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z
    .string()
    .default('postgresql://trading_user:trading_pass@localhost:5432/trading_ai'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WS_PORT: z.coerce.number().int().positive().default(4001),
  MARKET_DATA_PORT: z.coerce.number().int().positive().default(4002),
  AI_ORCHESTRATOR_PORT: z.coerce.number().int().positive().default(4003),
  WORKER_PORT: z.coerce.number().int().positive().default(4004),
  LLM_SERVICE_PORT: z.coerce.number().int().positive().default(4005),
  ML_SERVICE_PORT: z.coerce.number().int().positive().default(4006),
  LLM_SERVICE_URL: z.string().default('http://localhost:4005'),
  ML_SERVICE_URL: z.string().default('http://localhost:4006'),
  MARKET_DATA_SERVICE_URL: z.string().default('http://localhost:4002'),
  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-only-jwt-secret-key-replace-in-production'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  LLM_PROVIDER: z
    .enum(['openai', 'qwen', 'llama', 'deepseek', 'claude', 'gemini', 'vllm', 'mock'])
    .default('mock'),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  QWEN_API_KEY: z.string().optional().default(''),
  QWEN_BASE_URL: z.string().default('https://dashscope.aliyuncs.com/compatible-mode/v1'),
  DEEPSEEK_API_KEY: z.string().optional().default(''),
  DEEPSEEK_BASE_URL: z.string().default('https://api.deepseek.com/v1'),
  LLAMA_BASE_URL: z.string().default('http://localhost:11434/v1'),
  LLAMA_MODEL: z.string().default('llama3.1:8b'),
  VLLM_BASE_URL: z.string().default('http://localhost:8000/v1'),
  CRYPTOPANIC_API_KEY: z.string().optional().default(''),
  FEAR_GREED_API_URL: z.string().default('https://api.alternative.me/fng/'),
  PROMETHEUS_METRICS_ENABLED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = EnvSchema.parse(process.env);
  }
  return cachedEnv;
}

export function createDefaultStrategyConfig(
  algorithmDefaults: Record<string, PluginRuntimeConfig> = {},
): StrategyConfig {
  return {
    id: 'default',
    name: 'Institutional Smart-Money Baseline',
    isActive: true,
    weights: { ...DEFAULT_CATEGORY_WEIGHTS },
    minConfidenceForSignal: 62,
    minRiskRewardRatio: 1.5,
    maxChoppinessFilter: 68,
    algorithms: algorithmDefaults,
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultGraphConfig(): GraphRoutingConfig {
  return {
    id: 'default',
    name: 'LangGraph Dual-Path Institutional OS',
    maxReflections: 2,
    fastTickSkipLlm: true,
    llmConfidenceDeltaThreshold: 5,
    nodes: {
      TrendAgent: {
        enabled: true,
        priority: 10,
        parallelGroup: 1,
        timeoutMs: 1500,
        retries: 1,
        profile: {
          id: 'TrendAgent',
          name: 'Trend Agent',
          role: 'Directional Trend Quant',
          goal: 'Evaluate multi-EMA ribbons, SuperTrend, ADX, Ichimoku, and adaptive MAs deterministically.',
          backstory: 'Specializes in separating genuine directional expansion from noise.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      MomentumAgent: {
        enabled: true,
        priority: 10,
        parallelGroup: 1,
        timeoutMs: 1500,
        retries: 1,
        profile: {
          id: 'MomentumAgent',
          name: 'Momentum & Stats Agent',
          role: 'Velocity & Exhaustion Specialist',
          goal: 'Quantify RSI, MACD, StochRSI, CCI, ROC, and candle efficiency statistics.',
          backstory: 'Monitors acceleration and divergence before mean-reversion snaps.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      VolumeAnalysisAgent: {
        enabled: true,
        priority: 10,
        parallelGroup: 1,
        timeoutMs: 1500,
        retries: 1,
        profile: {
          id: 'VolumeAnalysisAgent',
          name: 'Volume Flow Agent',
          role: 'Order-Flow Participation Analyst',
          goal: 'Track OBV, CMF, VWAP, Volume Profile POC/VAH/VAL, and taker volume delta.',
          backstory: 'Verifies whether price breakouts are backed by institutional participation.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      VolatilityAgent: {
        enabled: true,
        priority: 10,
        parallelGroup: 1,
        timeoutMs: 1500,
        retries: 1,
        profile: {
          id: 'VolatilityAgent',
          name: 'Volatility Regime Agent',
          role: 'Regime & Squeeze Classifier',
          goal: 'Measure ATR, Bollinger/Keltner/Donchian regimes, and Choppiness Index.',
          backstory: 'Filters out choppy range-bound environments where trend setups fail.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      MarketStructureAgent: {
        enabled: true,
        priority: 15,
        parallelGroup: 1,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'MarketStructureAgent',
          name: 'Market Structure & Liquidity Agent',
          role: 'Smart Money Structure & Liquidity Analyst',
          goal: 'Detect HH/HL/LH/LL, BOS, CHOCH, MSS, BSL/SSL, EQH/EQL, and liquidity sweeps.',
          backstory: 'Maps external/internal range liquidity and institutional stop hunts.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      OrderFlowICTAgent: {
        enabled: true,
        priority: 15,
        parallelGroup: 1,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'OrderFlowICTAgent',
          name: 'Order Flow & ICT Agent',
          role: 'Institutional Zone & Imbalance Specialist',
          goal: 'Locate unmitigated Order Blocks, Breakers, FVGs, IFVGs, and BPR zones.',
          backstory: 'Identifies exact institutional resting supply/demand footprints.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      SupportResistancePatternAgent: {
        enabled: true,
        priority: 12,
        parallelGroup: 1,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'SupportResistancePatternAgent',
          name: 'S/R & Pattern Recognition Agent',
          role: 'Classical Geometry & Candlestick Analyst',
          goal: 'Detect Swing S/R, Pivots, Fibonacci levels, Trendlines, Chart & Candlestick patterns.',
          backstory: 'Combines geometric channels with multi-candle reversal signatures.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      MultiTimeframeAgent: {
        enabled: true,
        priority: 18,
        parallelGroup: 2,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'MultiTimeframeAgent',
          name: 'Multi-Timeframe Alignment Agent',
          role: 'HTF/LTF Fractal Alignment Officer',
          goal: 'Confirm LTF triggers align with HTF market structure and MTF BOS.',
          backstory: 'Prevents counter-trend entries against higher-timeframe order flow.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      FuturesDataAgent: {
        enabled: true,
        priority: 14,
        parallelGroup: 2,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'FuturesDataAgent',
          name: 'Derivatives & Positioning Agent',
          role: 'Perpetual Futures Crowding Analyst',
          goal: 'Evaluate Open Interest, Funding Rate, Long/Short ratio, Basis, and Liquidation clusters.',
          backstory: 'Detects crowded leverage imbalances vulnerable to squeezes.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      NewsMacroAgent: {
        enabled: true,
        priority: 8,
        parallelGroup: 2,
        timeoutMs: 2500,
        retries: 1,
        profile: {
          id: 'NewsMacroAgent',
          name: 'News, Macro & On-Chain Sentiment Agent',
          role: 'Macro & Flow Risk Officer',
          goal: 'Track Fear & Greed, macro event flags, news/social sentiment, whale & stablecoin flows.',
          backstory: 'Protects trades from sudden macro shocks and exchange inflow spikes.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      MLFeatureAgent: {
        enabled: true,
        priority: 10,
        parallelGroup: 2,
        timeoutMs: 2000,
        retries: 1,
        profile: {
          id: 'MLFeatureAgent',
          name: 'ML Probability Ensemble Agent',
          role: 'Quantitative Probability Modeler',
          goal: 'Compute ensemble probability features across tree, linear, and sequence surrogates.',
          backstory: 'Provides calibrated probability baselines alongside deterministic rules.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      RiskManagementAgent: {
        enabled: true,
        priority: 25,
        parallelGroup: 3,
        timeoutMs: 1000,
        retries: 0,
        profile: {
          id: 'RiskManagementAgent',
          name: 'Risk Management Agent',
          role: 'Capital Preservation & Sizing Officer',
          goal: 'Calculate ATR SL, TP1-3 ladder, R:R ratio, Half-Kelly sizing, and break-even triggers.',
          backstory: 'Enforces strict downside protection before any setup is approved.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      ChartDrawingAgent: {
        enabled: true,
        priority: 25,
        parallelGroup: 3,
        timeoutMs: 1000,
        retries: 0,
        profile: {
          id: 'ChartDrawingAgent',
          name: 'Chart Drawing Agent',
          role: 'Visual Overlay Cartographer',
          goal: 'Convert active OBs, FVGs, trendlines, liquidity pools, and trade setup into overlay primitives.',
          backstory: 'Keeps chart visuals clean by auto-invalidating mitigated zones.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      CriticAgent: {
        enabled: true,
        priority: 30,
        parallelGroup: 4,
        timeoutMs: 1500,
        retries: 0,
        profile: {
          id: 'CriticAgent',
          name: 'Reflection / Critic Agent',
          role: 'Independent Setup Auditor',
          goal: 'Detect contradictory signals, insufficient R:R, excessive confidence, or choppy regimes.',
          backstory: 'Acts as devil’s advocate and triggers bounded re-analysis when conflicts arise.',
          mode: 'deterministic',
          verbose: true,
        },
      },
      ChiefReasoningAgent: {
        enabled: true,
        priority: 40,
        parallelGroup: 5,
        timeoutMs: 12_000,
        retries: 1,
        profile: {
          id: 'ChiefReasoningAgent',
          name: 'Chief Reasoning Agent',
          role: 'Lead Institutional Trading Strategist',
          goal: 'Synthesize deterministic state, long-term memory, and RAG playbooks into clear reasoning.',
          backstory: 'Never alters mathematical outputs; translates multi-agent consensus into actionable insight.',
          mode: 'llm',
          verbose: true,
        },
      },
    },
    rules: [
      {
        id: 'skip-news-scalping',
        name: 'Skip NewsMacroAgent on ultra-short scalping timeframes',
        enabled: true,
        when: { field: 'marketData.timeframe', op: 'in', value: ['1m', '3m'] },
        action: 'skip_agent',
        target: 'NewsMacroAgent',
      },
      {
        id: 'skip-futures-spot',
        name: 'Skip FuturesDataAgent on Spot markets',
        enabled: true,
        when: { field: 'marketData.marketType', op: 'eq', value: 'spot' },
        action: 'skip_agent',
        target: 'FuturesDataAgent',
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}
