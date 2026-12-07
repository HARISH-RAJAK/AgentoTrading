import express from 'express';
import { getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import type { ProbabilityResult, RiskPlan } from '@trading-agent/shared-types';

const env = getEnv();
const logger = createLogger('llm-service');
const metrics = createServiceMetrics('llm-service');

interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

function resolveProviderConfig(providerOverride?: string, modelOverride?: string): ProviderConfig | null {
  const provider = (providerOverride || env.LLM_PROVIDER).toLowerCase();
  if (provider === 'mock') return null;

  if (provider === 'openai' && env.OPENAI_API_KEY) {
    return {
      baseUrl: env.OPENAI_BASE_URL,
      apiKey: env.OPENAI_API_KEY,
      model: modelOverride || env.LLM_MODEL || 'gpt-4o-mini',
    };
  }
  if (provider === 'qwen' && env.QWEN_API_KEY) {
    return {
      baseUrl: env.QWEN_BASE_URL,
      apiKey: env.QWEN_API_KEY,
      model: modelOverride || 'qwen-plus',
    };
  }
  if (provider === 'deepseek' && env.DEEPSEEK_API_KEY) {
    return {
      baseUrl: env.DEEPSEEK_BASE_URL,
      apiKey: env.DEEPSEEK_API_KEY,
      model: modelOverride || 'deepseek-chat',
    };
  }
  if (provider === 'llama') {
    return {
      baseUrl: env.LLAMA_BASE_URL,
      apiKey: 'ollama',
      model: modelOverride || env.LLAMA_MODEL || 'llama3.1:8b',
    };
  }
  return null;
}

async function callChatCompletion(
  cfg: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<string> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`LLM HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'llm-service', provider: env.LLM_PROVIDER });
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', metrics.registry.contentType);
  res.send(await metrics.registry.metrics());
});

app.post('/api/internal/reason', async (req, res) => {
  const body = req.body as {
    exchange: string;
    symbol: string;
    timeframe: string;
    currentPrice: number;
    probability: ProbabilityResult;
    riskPlan: RiskPlan;
    topFeatures: ProbabilityResult['featureImportance'];
    provider?: string;
    model?: string;
  };

  const cfg = resolveProviderConfig(body.provider, body.model);
  const topList = (body.topFeatures ?? [])
    .slice(0, 6)
    .map((f) => `- ${f.name}: score ${f.score}/100 (contribution ${f.contribution})`)
    .join('\n');

  if (cfg) {
    try {
      const system =
        'You are the Chief Reasoning Agent for an institutional multi-agent trading assistant. NEVER invent numbers or recalculate indicators. Only explain the supplied deterministic scores, probability, and risk plan concisely. Never promise guaranteed profits. Return valid JSON with keys: summary (string), bullCase (string[]), bearCase (string[]), invalidation (string).';
      const user = `Asset: ${body.exchange} ${body.symbol} (${body.timeframe}) @ ${body.currentPrice}\nAction: ${body.probability.action} (${body.probability.overallConfidence}%)\nCategory Scores: ${JSON.stringify(body.probability.categoryScores)}\nRisk Plan: Entry ${body.riskPlan.suggestedEntry}, SL ${body.riskPlan.stopLoss}, TP1 ${body.riskPlan.takeProfits[0]?.price}, R:R ${body.riskPlan.riskRewardRatio}\nTop Features:\n${topList}`;
      const raw = await callChatCompletion(cfg, system, user);
      const cleaned = raw.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(cleaned) as {
        summary: string;
        bullCase: string[];
        bearCase: string[];
        invalidation: string;
      };
      metrics.eventsProcessed.inc({ service: 'llm-service', event: 'reason_llm' });
      res.json({
        ...parsed,
        provider: body.provider || env.LLM_PROVIDER,
        model: cfg.model,
      });
      return;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'LLM provider failed; using deterministic synthesis');
    }
  }

  const p = body.probability;
  res.json({
    summary: p.filteredOutReason
      ? `${body.symbol} (${body.timeframe}) stands at NEUTRAL (${p.overallConfidence.toFixed(1)}% weighted confidence). Trade filter triggered: ${p.filteredOutReason}.`
      : `${body.symbol} (${body.timeframe}) registers ${p.action.replace('_', ' ')} at ${p.overallConfidence.toFixed(1)}% weighted confidence. Strongest drivers: ${(body.topFeatures ?? []).slice(0, 3).map((f) => f.name).join(', ')}.`,
    bullCase: (body.topFeatures ?? [])
      .filter((f) => f.score >= 60)
      .slice(0, 3)
      .map((f) => `${f.name} bullish (${f.score.toFixed(0)}/100)`),
    bearCase: (body.topFeatures ?? [])
      .filter((f) => f.score <= 40)
      .slice(0, 3)
      .map((f) => `${f.name} bearish (${f.score.toFixed(0)}/100)`),
    invalidation: `Setup invalidates on candle close beyond SL ${body.riskPlan.stopLoss}.`,
    provider: 'mock',
    model: 'deterministic-synthesizer',
  });
});

app.post('/api/internal/chat', async (req, res) => {
  const { question, context, provider, model } = req.body as {
    question: string;
    context?: Record<string, unknown>;
    provider?: string;
    model?: string;
  };
  const cfg = resolveProviderConfig(provider, model);

  if (cfg) {
    try {
      const reply = await callChatCompletion(
        cfg,
        'You are an AI trading assistant explaining deterministic market structure, liquidity, volume, indicators, and risk metrics. Never guarantee profits.',
        `Context: ${JSON.stringify(context ?? {})}\n\nUser Question: ${question}`,
      );
      res.json({ reply, provider: provider || env.LLM_PROVIDER, model: cfg.model });
      return;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'LLM chat fallback');
    }
  }

  const sym = String((context as { symbol?: string } | undefined)?.symbol ?? 'the asset');
  const prob = (context as { probability?: ProbabilityResult } | undefined)?.probability;
  res.json({
    reply: prob
      ? `Based on the current deterministic multi-agent state for ${sym}, overall weighted confidence is ${prob.overallConfidence.toFixed(1)}% (${prob.action}). Trend=${prob.categoryScores.trend.toFixed(0)}, Structure=${prob.categoryScores.market_structure.toFixed(0)}, Liquidity=${prob.categoryScores.liquidity.toFixed(0)}, Volume=${prob.categoryScores.volume.toFixed(0)}. Question noted: "${question}".`
      : `Current live analysis context is loading for ${sym}. Regarding "${question}", always validate structure, liquidity sweeps, and minimum 1.5:1 risk-reward before entering.`,
    provider: 'mock',
    model: 'deterministic-chat',
  });
});

app.listen(env.LLM_SERVICE_PORT, () => {
  logger.info({ port: env.LLM_SERVICE_PORT, provider: env.LLM_PROVIDER }, 'LLM Service listening');
});
