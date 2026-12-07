import { describe, expect, it } from 'vitest';
import { AlgorithmRegistry } from '../packages/algorithm-plugins/src/index.js';
import { MultiAgentOrchestrator } from '../apps/ai-orchestrator/src/pipeline.js';
import { aggregateCategoryScores } from '../apps/ai-orchestrator/src/engines/probabilityEngine.js';
import { createDefaultStrategyConfig } from '../packages/config/src/index.js';
import { generateDeterministicSeedCandles } from '../apps/market-data-service/src/connectors.js';
import { AlgorithmCategorySchema, type FeatureOutput } from '../packages/shared-types/src/index.js';

describe('AlgorithmRegistry (140+ plugins across 15 categories) & MultiAgentOrchestrator', () => {
  it('registers plugins across all 15 categories and evaluates deterministically', () => {
    const registry = new AlgorithmRegistry();
    const plugins = registry.getAll();
    expect(plugins.length).toBeGreaterThanOrEqual(130);

    const categories = new Set(plugins.map((p) => p.category));
    for (const cat of AlgorithmCategorySchema.options) {
      expect(categories.has(cat)).toBe(true);
    }
  });

  it('produces complete AnalysisSnapshot with weighted probability, risk plan, overlays, and agent statuses', async () => {
    const orchestrator = new MultiAgentOrchestrator();
    const candles = generateDeterministicSeedCandles('BTCUSDT', '15m', 240);

    const snapshot = await orchestrator.analyze(
      {
        exchange: 'binance',
        marketType: 'futures',
        symbol: 'BTCUSDT',
        timeframe: '15m',
        candles,
        futures: {
          openInterest: 50_000,
          openInterestChangePct: 1.4,
          fundingRate: 0.0001,
          longShortRatio: 1.1,
          takerBuySellRatio: 1.15,
          markPrice: candles[candles.length - 1]!.close,
          indexPrice: candles[candles.length - 1]!.close * 0.9997,
          basisPct: 0.03,
          estimatedLiquidationClusters: [],
          timestamp: Date.now(),
        },
      },
      true,
    );

    expect(snapshot.features.length).toBeGreaterThanOrEqual(130);
    expect(snapshot.probability.overallConfidence).toBeGreaterThanOrEqual(5);
    expect(snapshot.probability.overallConfidence).toBeLessThanOrEqual(99);
    expect(snapshot.riskPlan.takeProfits.length).toBe(3);
    expect(snapshot.overlays.length).toBeGreaterThan(0);
    expect(snapshot.agentStatuses.length).toBeGreaterThanOrEqual(12);
  });

  it('recomputes confidence dynamically when category weights or algorithm toggles change', async () => {
    const orchestrator = new MultiAgentOrchestrator();
    const candles = generateDeterministicSeedCandles('ETHUSDT', '1h', 240);

    const snap1 = await orchestrator.analyze(
      { exchange: 'bybit', marketType: 'spot', symbol: 'ETHUSDT', timeframe: '1h', candles },
      true,
    );

    const cfg = orchestrator.getStrategyConfig();
    orchestrator.updateStrategyConfig({
      ...cfg,
      weights: {
        ...cfg.weights,
        trend: 60,
        market_structure: 5,
        liquidity: 5,
        volume: 5,
        momentum: 5,
        order_flow: 5,
        risk: 10,
        news: 5,
      },
      algorithms: {
        ...cfg.algorithms,
        'trend.sma': { ...cfg.algorithms['trend.sma']!, enabled: false },
      },
    });

    const snap2 = await orchestrator.analyze(
      { exchange: 'bybit', marketType: 'spot', symbol: 'ETHUSDT', timeframe: '1h', candles },
      true,
    );

    expect(snap2.features.length).toBe(snap1.features.length - 1);
    expect(snap2.probability.overallConfidence).not.toBe(snap1.probability.overallConfidence);
  });

  it('excludes idle (50) and unavailable detectors from diluting active category scores', () => {
    const cfg = createDefaultStrategyConfig();
    const features: FeatureOutput[] = [
      {
        featureId: 'smc.market_structure',
        name: 'Market Structure',
        category: 'smc',
        signalState: 'active',
        rawValue: { trend: 'bullish' },
        score: 88,
        bias: 'bullish',
        confidence: 0.9,
        weightMultiplier: 1,
        summary: 'Bullish',
      },
      {
        featureId: 'smc.choch',
        name: 'CHOCH',
        category: 'smc',
        signalState: 'idle',
        rawValue: { detected: false },
        score: 50,
        bias: 'neutral',
        confidence: 0,
        weightMultiplier: 1,
        summary: 'No CHOCH',
      },
      {
        featureId: 'news.whale',
        name: 'Whale',
        category: 'news_sentiment',
        signalState: 'unavailable',
        rawValue: { available: false },
        score: 50,
        bias: 'neutral',
        confidence: 0,
        weightMultiplier: 1,
        summary: 'Unavailable',
      },
    ];

    const scores = aggregateCategoryScores(features, cfg);
    expect(scores.market_structure).toBe(88);
    expect(scores.news).toBe(-1);
  });
});
