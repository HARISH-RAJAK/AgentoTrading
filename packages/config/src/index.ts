import 'dotenv/config';
import { z } from 'zod';
import {
  DEFAULT_CATEGORY_WEIGHTS,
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
  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-only-jwt-secret-key-replace-in-production'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGIN: z.string().default('*'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  LLM_PROVIDER: z.enum(['openai', 'qwen', 'llama', 'deepseek', 'mock']).default('mock'),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  QWEN_API_KEY: z.string().optional().default(''),
  QWEN_BASE_URL: z.string().default('https://dashscope.aliyuncs.com/compatible-mode/v1'),
  DEEPSEEK_API_KEY: z.string().optional().default(''),
  DEEPSEEK_BASE_URL: z.string().default('https://api.deepseek.com/v1'),
  LLAMA_BASE_URL: z.string().default('http://localhost:11434/v1'),
  LLAMA_MODEL: z.string().default('llama3.1:8b'),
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
