import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { TradingRAGStore } from '../packages/rag-knowledge/src/index.js';
import { MultiAgentOrchestrator } from '../apps/ai-orchestrator/src/pipeline.js';
import { generateDeterministicSeedCandles } from '../apps/market-data-service/src/connectors.js';
import { createApiApp } from '../apps/api-gateway/src/index.js';

describe('LangGraph StateGraph, Supervisor, Critic, Memory & RAG', () => {
  it('retrieves SMC/ICT/Wyckoff/Risk chunks and ingests custom strategy docs', () => {
    const rag = new TradingRAGStore();
    const hits = rag.retrieve('bullish order block fvg liquidity sweep', ['smc', 'ict'], 3);
    expect(hits.length).toBe(3);
    expect(hits[0]!.score).toBeGreaterThan(0);

    rag.addDocument({
      domain: 'custom',
      title: 'London Open Silver Bullet',
      tags: ['london', 'fvg', 'killzone'],
      content: 'Enter on 1m/5m FVG displacement after London session sweeps Asian session lows.',
    });

    const customHits = rag.retrieve('London session silver bullet FVG', ['london'], 2);
    expect(customHits.some((h) => h.chunk.title === 'London Open Silver Bullet')).toBe(true);
  });

  it('routes conditionally via Supervisor rules, produces executionTrace & criticVerdict', async () => {
    const orchestrator = new MultiAgentOrchestrator();
    const candles = generateDeterministicSeedCandles('BTCUSDT', '1m', 200);

    // 1m Spot triggers both default rules: skip NewsMacroAgent (1m) and skip FuturesDataAgent (spot)
    const snap = await orchestrator.analyze(
      { exchange: 'binance', marketType: 'spot', symbol: 'BTCUSDT', timeframe: '1m', candles },
      false,
      'tick',
    );

    expect(snap.graphTrace).toBeDefined();
    expect(snap.graphTrace!.nodes.some((n) => n.nodeId === 'SupervisorAgent')).toBe(true);
    expect(snap.graphTrace!.nodes.some((n) => n.nodeId === 'CriticAgent')).toBe(true);
    expect(snap.graphTrace!.nodes.some((n) => n.nodeId === 'ChiefReasoningAgent')).toBe(true);

    const skippedNews = snap.graphTrace!.nodes.find(
      (n) => n.nodeId === 'NewsMacroAgent' && n.status === 'skipped',
    );
    const skippedFutures = snap.graphTrace!.nodes.find(
      (n) => n.nodeId === 'FuturesDataAgent' && n.status === 'skipped',
    );
    expect(skippedNews).toBeDefined();
    expect(skippedFutures).toBeDefined();
    // Dual-path tick mode skips LLM cleanly
    expect(snap.reasoning.provider).toBe('deterministic');
  });

  it('serves dynamic LangGraph config, node toggle, RAG upload, and trace endpoints on API Gateway', async () => {
    const app = createApiApp();
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const gRes = await fetch(`${base}/api/v1/config/graph`);
      expect(gRes.status).toBe(200);

      const patchNode = await fetch(`${base}/api/v1/config/graph/nodes/MLFeatureAgent`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false, profile: { verbose: false } }),
      });
      expect(patchNode.status).toBe(200);
      const patched = (await patchNode.json()) as { node: { enabled: boolean } };
      expect(patched.node.enabled).toBe(false);

      const ragRes = await fetch(`${base}/api/v1/rag/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: 'custom',
          title: 'NY Killzone Strategy',
          tags: ['ny', 'ict'],
          content: 'Wait for 08:30 EST news sweep before taking FVG continuation.',
        }),
      });
      expect(ragRes.status).toBe(201);

      const analysisRes = await fetch(`${base}/api/v1/analysis/binance/futures/ETHUSDT/15m`);
      expect(analysisRes.status).toBe(200);

      const tracesRes = await fetch(`${base}/api/v1/traces`);
      expect(tracesRes.status).toBe(200);
      const tracesData = (await tracesRes.json()) as { traces: Array<{ runId: string }> };
      expect(tracesData.traces.length).toBeGreaterThanOrEqual(1);
    } finally {
      server.close();
    }
  });
});
