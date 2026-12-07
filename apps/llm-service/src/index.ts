import express from 'express';
import { z } from 'zod';
import { ChatOpenAI } from '@langchain/openai';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOllama } from '@langchain/ollama';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { getEnv } from '@trading-agent/config';
import { createLogger, createServiceMetrics } from '@trading-agent/logger';
import { TradingRAGStore } from '@trading-agent/rag-knowledge';
import type { AnalysisSnapshot, ProbabilityResult, RiskPlan } from '@trading-agent/shared-types';

const logger = createLogger('llm-service');
const metrics = createServiceMetrics('llm-service');
export const sharedRagStore = new TradingRAGStore();

export const ReasoningStructuredSchema = z.object({
  summary: z.string().describe('Concise natural-language explanation of the deterministic setup'),
  bullCase: z.array(z.string()).describe('Top bullish evidence from provided features'),
  bearCase: z.array(z.string()).describe('Top bearish evidence or risk factors'),
  invalidation: z.string().describe('Clear invalidation condition using exact SL/swing levels'),
});

export function createLangChainChatModel(
  providerOverride?: string,
  modelOverride?: string,
): { model: BaseChatModel; provider: string; modelName: string } | null {
  const env = getEnv();
  const provider = (providerOverride || env.LLM_PROVIDER).toLowerCase();
  if (provider === 'mock') return null;

  if (provider === 'openai' && env.OPENAI_API_KEY) {
    const modelName = modelOverride || env.LLM_MODEL || 'gpt-4o-mini';
    return {
      provider: 'openai',
      modelName,
      model: new ChatOpenAI({
        apiKey: env.OPENAI_API_KEY,
        model: modelName,
        temperature: 0.2,
        configuration: { baseURL: env.OPENAI_BASE_URL },
      }),
    };
  }

  if (provider === 'qwen' && env.QWEN_API_KEY) {
    const modelName = modelOverride || 'qwen-plus';
    return {
      provider: 'qwen',
      modelName,
      model: new ChatOpenAI({
        apiKey: env.QWEN_API_KEY,
        model: modelName,
        temperature: 0.2,
        configuration: { baseURL: env.QWEN_BASE_URL },
      }),
    };
  }

  if (provider === 'deepseek' && env.DEEPSEEK_API_KEY) {
    const modelName = modelOverride || 'deepseek-chat';
    return {
      provider: 'deepseek',
      modelName,
      model: new ChatOpenAI({
        apiKey: env.DEEPSEEK_API_KEY,
        model: modelName,
        temperature: 0.2,
        configuration: { baseURL: env.DEEPSEEK_BASE_URL },
      }),
    };
  }

  if (provider === 'vllm') {
    const modelName = modelOverride || env.LLM_MODEL || 'Qwen/Qwen2.5-7B-Instruct';
    return {
      provider: 'vllm',
      modelName,
      model: new ChatOpenAI({
        apiKey: 'vllm-local',
        model: modelName,
        temperature: 0.2,
        configuration: { baseURL: env.VLLM_BASE_URL },
      }),
    };
  }

  if (provider === 'claude' && env.ANTHROPIC_API_KEY) {
    const modelName = modelOverride || 'claude-3-5-sonnet-latest';
    return {
      provider: 'claude',
      modelName,
      model: new ChatAnthropic({
        apiKey: env.ANTHROPIC_API_KEY,
        model: modelName,
        temperature: 0.2,
      }),
    };
  }

  if (provider === 'gemini' && env.GEMINI_API_KEY) {
    const modelName = modelOverride || 'gemini-2.0-flash';
    return {
      provider: 'gemini',
      modelName,
      model: new ChatGoogleGenerativeAI({
        apiKey: env.GEMINI_API_KEY,
        model: modelName,
        temperature: 0.2,
      }),
    };
  }

  if (provider === 'llama') {
    const modelName = modelOverride || env.LLAMA_MODEL || 'llama3.1:8b';
    return {
      provider: 'llama',
      modelName,
      model: new ChatOllama({
        baseUrl: env.LLAMA_BASE_URL.replace(/\/v1\/?$/, ''),
        model: modelName,
        temperature: 0.2,
      }),
    };
  }

  return null;
}

export interface ReasonInput {
  exchange: string;
  symbol: string;
  timeframe: string;
  currentPrice: number;
  probability: ProbabilityResult;
  riskPlan: RiskPlan;
  topFeatures: ProbabilityResult['featureImportance'];
  ragContext?: Array<{ title: string; content: string; score: number }>;
  memoryNotes?: string;
  criticConflicts?: string[];
  rolePrompt?: string;
  provider?: string;
  model?: string;
}

export async function synthesizeReasoningWithLangChain(
  input: ReasonInput,
): Promise<AnalysisSnapshot['reasoning']> {
  const disclaimer =
    'Probabilistic market analysis only — not financial advice. No trade setup guarantees profit.';
  const adapter = createLangChainChatModel(input.provider, input.model);

  const ragSection = (input.ragContext ?? [])
    .map((d) => `[${d.title} (sim=${d.score})]: ${d.content}`)
    .join('\n');

  if (adapter) {
    try {
      const structured = adapter.model.withStructuredOutput(ReasoningStructuredSchema);
      const sys = new SystemMessage(
        input.rolePrompt ??
          'You are the Chief Reasoning Agent of an institutional LangGraph trading OS. NEVER invent or recalculate numbers. Only interpret the verified deterministic scores, probability, risk plan, critic audit, and retrieved RAG playbooks. Never guarantee profits.',
      );
      const topList = (input.topFeatures ?? [])
        .slice(0, 6)
        .map((f) => `- ${f.name}: score ${f.score}/100 (contribution ${f.contribution})`)
        .join('\n');
      const user = new HumanMessage(
        `Asset: ${input.exchange} ${input.symbol} (${input.timeframe}) @ ${input.currentPrice}\n` +
          `Action: ${input.probability.action} (${input.probability.overallConfidence}%)\n` +
          `Category Scores: ${JSON.stringify(input.probability.categoryScores)}\n` +
          `Risk Plan: Entry ${input.riskPlan.suggestedEntry}, SL ${input.riskPlan.stopLoss}, TP1 ${input.riskPlan.takeProfits[0]?.price}, R:R ${input.riskPlan.riskRewardRatio}\n` +
          `Critic Notes: ${(input.criticConflicts ?? []).join('; ') || 'None'}\n` +
          `Memory Context: ${input.memoryNotes || 'None'}\n` +
          `Top Deterministic Features:\n${topList}\n` +
          (ragSection ? `\nRetrieved RAG Knowledge:\n${ragSection}` : ''),
      );
      const rawParsed = await structured.invoke([sys, user]);
      const parsed = ReasoningStructuredSchema.parse(rawParsed);
      metrics.eventsProcessed.inc({ service: 'llm-service', event: 'reason_langchain' });
      return {
        summary: parsed.summary,
        bullCase: parsed.bullCase,
        bearCase: parsed.bearCase,
        invalidation: parsed.invalidation,
        provider: adapter.provider,
        model: adapter.modelName,
        disclaimer,
      };
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'LangChain provider invocation failed; using deterministic synthesis');
    }
  }

  const p = input.probability;
  const ragNote =
    input.ragContext && input.ragContext.length > 0
      ? ` Playbook context: ${input.ragContext[0]!.title}.`
      : '';
  const conflictNote =
    input.criticConflicts && input.criticConflicts.length > 0
      ? ` Critic notes: ${input.criticConflicts.join('; ')}.`
      : '';

  return {
    summary: p.filteredOutReason
      ? `${input.symbol} (${input.timeframe}) stands at NEUTRAL (${p.overallConfidence.toFixed(1)}% weighted confidence). Filter: ${p.filteredOutReason}.${conflictNote}`
      : `${input.symbol} (${input.timeframe}) registers ${p.action.replace('_', ' ')} at ${p.overallConfidence.toFixed(1)}% weighted confidence. Strongest drivers: ${(input.topFeatures ?? []).slice(0, 3).map((f) => f.name).join(', ')}.${ragNote}${conflictNote}`,
    bullCase: (input.topFeatures ?? [])
      .filter((f) => f.score >= 60)
      .slice(0, 3)
      .map((f) => `${f.name} bullish (${f.score.toFixed(0)}/100)`),
    bearCase: (input.topFeatures ?? [])
      .filter((f) => f.score <= 40)
      .slice(0, 3)
      .map((f) => `${f.name} bearish (${f.score.toFixed(0)}/100)`),
    invalidation: `Setup invalidates on candle close beyond SL ${input.riskPlan.stopLoss}.`,
    provider: 'mock',
    model: 'deterministic-synthesizer',
    disclaimer,
  };
}

export async function answerChatWithLangChain(input: {
  question: string;
  context?: Record<string, unknown>;
  provider?: string;
  model?: string;
}): Promise<{ reply: string; provider: string; model: string; citations: string[] }> {
  const retrieved = sharedRagStore.retrieve(input.question, [], 2);
  const citations = retrieved.map((r) => r.chunk.title);
  const adapter = createLangChainChatModel(input.provider, input.model);

  if (adapter) {
    try {
      const ragText = retrieved.map((r) => `- ${r.chunk.title}: ${r.chunk.content}`).join('\n');
      const msg = await adapter.model.invoke([
        new SystemMessage(
          'You are the Chief Reasoning Agent. Explain deterministic indicators, SMC/ICT zones, probability weights, and risk parameters clearly without inventing math or guaranteeing profits.',
        ),
        new HumanMessage(
          `Live State Context: ${JSON.stringify(input.context ?? {})}\n\nRAG Knowledge:\n${ragText}\n\nQuestion: ${input.question}`,
        ),
      ]);
      const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
      return { reply: content, provider: adapter.provider, model: adapter.modelName, citations };
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'LangChain chat failed; using deterministic chat');
    }
  }

  const sym = String((input.context as { symbol?: string } | undefined)?.symbol ?? 'the asset');
  const prob = (input.context as { probability?: ProbabilityResult } | undefined)?.probability;
  return {
    reply: prob
      ? `For ${sym}, weighted confidence is ${prob.overallConfidence.toFixed(1)}% (${prob.action}). Trend=${prob.categoryScores.trend.toFixed(0)}, Structure=${prob.categoryScores.market_structure.toFixed(0)}, Liquidity=${prob.categoryScores.liquidity.toFixed(0)}, Volume=${prob.categoryScores.volume.toFixed(0)}. Relevant playbook: ${citations[0] ?? 'Risk Management'}.`
      : `Analysis context loading for ${sym}. Playbook reference: ${citations[0] ?? 'SMC & Risk Management'}.`,
    provider: 'mock',
    model: 'deterministic-chat',
    citations,
  };
}

function startHttpServer() {
  const env = getEnv();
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
    res.json(await synthesizeReasoningWithLangChain(req.body as ReasonInput));
  });

  app.post('/api/internal/chat', async (req, res) => {
    res.json(await answerChatWithLangChain(req.body));
  });

  app.listen(env.LLM_SERVICE_PORT, () => {
    logger.info({ port: env.LLM_SERVICE_PORT, provider: env.LLM_PROVIDER }, 'LangChain LLM Service listening');
  });
}

if (process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')) {
  startHttpServer();
}
