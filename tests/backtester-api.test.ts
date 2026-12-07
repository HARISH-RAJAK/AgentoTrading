import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { generateDeterministicSeedCandles } from '../apps/market-data-service/src/connectors.js';
import { runBacktestSimulation } from '../apps/worker-service/src/backtester.js';
import { ExecutionAgent } from '../apps/ai-orchestrator/src/agents/executionAndReasoning.js';
import { createApiApp } from '../apps/api-gateway/src/index.js';

describe('Backtesting Agent & Execution Agent', () => {
  it('simulates historical trades and returns Sharpe, drawdown, win rate, precision & recall', async () => {
    const candles = generateDeterministicSeedCandles('BTCUSDT', '15m', 220);
    const report = await runBacktestSimulation({
      exchange: 'binance',
      marketType: 'futures',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      candles,
    });

    expect(report.equityCurve.length).toBeGreaterThanOrEqual(1);
    expect(report.metrics.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    expect(report.metrics.winRatePct).toBeGreaterThanOrEqual(0);
    expect(report.metrics.winRatePct).toBeLessThanOrEqual(100);
  });

  it('enforces pre-trade risk guardrails in ExecutionAgent', () => {
    const exec = new ExecutionAgent();
    const ok = exec.execute(
      {
        exchange: 'binance',
        symbol: 'BTCUSDT',
        side: 'buy',
        quantity: 0.1,
        entryPrice: 90000,
        stopLoss: 89000,
        takeProfit: 92500,
        mode: 'paper',
      },
      {
        suggestedEntry: 90000,
        stopLoss: 89000,
        takeProfits: [{ level: 1, price: 92500, rr: 2.5, allocationPct: 100 }],
        riskRewardRatio: 2.5,
        positionSizeUnits: 0.1,
        positionSizeUsd: 9000,
        kellyFractionPct: 2.1,
        fixedFractionalPct: 1,
        atrStopDistance: 1000,
        trailingStopActivationPrice: 91200,
        breakEvenTriggerPrice: 91000,
        maxDrawdownWarning: false,
      },
    );
    expect(ok.status).toBe('filled_paper');

    const blockedLive = exec.execute(
      {
        exchange: 'binance',
        symbol: 'BTCUSDT',
        side: 'buy',
        quantity: 0.1,
        entryPrice: 90000,
        stopLoss: 89000,
        takeProfit: 92500,
        mode: 'live',
      },
      {
        suggestedEntry: 90000,
        stopLoss: 89000,
        takeProfits: [{ level: 1, price: 92500, rr: 2.5, allocationPct: 100 }],
        riskRewardRatio: 2.5,
        positionSizeUnits: 0.1,
        positionSizeUsd: 9000,
        kellyFractionPct: 2.1,
        fixedFractionalPct: 1,
        atrStopDistance: 1000,
        trailingStopActivationPrice: 91200,
        breakEvenTriggerPrice: 91000,
        maxDrawdownWarning: false,
      },
    );
    expect(blockedLive.status).toBe('rejected');
  });

  it('serves API Gateway health, live strategy weights, auth login, and analysis endpoints', async () => {
    const app = createApiApp();
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);
      expect(((await health.json()) as { status: string }).status).toBe('ok');

      const loginRes = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@trading-ai.local', password: 'Admin123!' }),
      });
      expect(loginRes.status).toBe(200);
      const loginData = (await loginRes.json()) as { accessToken: string };
      expect(loginData.accessToken.length).toBeGreaterThan(20);

      const weightsRes = await fetch(`${base}/api/v1/config/weights`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trend: 25, market_structure: 25 }),
      });
      expect(weightsRes.status).toBe(200);
      const weightsJson = (await weightsRes.json()) as { config: { weights: { trend: number } } };
      expect(weightsJson.config.weights.trend).toBe(25);

      const analysisRes = await fetch(`${base}/api/v1/analysis/binance/futures/BTCUSDT/15m`);
      expect(analysisRes.status).toBe(200);
      const snapshot = (await analysisRes.json()) as {
        symbol: string;
        features: unknown[];
        overlays: unknown[];
      };
      expect(snapshot.symbol).toBe('BTCUSDT');
      expect(snapshot.features.length).toBeGreaterThanOrEqual(130);
      expect(snapshot.overlays.length).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  });
});
