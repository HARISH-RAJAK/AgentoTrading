import type {
  AlgorithmCategory,
  Bias,
  FeatureOutput,
  ProbabilityResult,
  RecommendationAction,
  RiskPlan,
  ScoringDimension,
  StrategyConfig,
} from '@trading-agent/shared-types';
import { clamp } from '@trading-agent/math-core';

const CATEGORY_TO_DIMENSION: Record<AlgorithmCategory, ScoringDimension> = {
  trend: 'trend',
  multi_timeframe: 'trend',
  smc: 'market_structure',
  pattern: 'market_structure',
  support_resistance: 'liquidity',
  candlestick: 'market_structure',
  volume: 'volume',
  momentum: 'momentum',
  market_stats: 'momentum',
  order_flow: 'order_flow',
  ml_features: 'order_flow',
  futures: 'liquidity',
  volatility: 'risk',
  risk: 'risk',
  news_sentiment: 'news',
};

export function aggregateCategoryScores(
  features: FeatureOutput[],
  config: StrategyConfig,
): Record<ScoringDimension, number> {
  const buckets: Record<ScoringDimension, { weightedSum: number; totalWeight: number }> = {
    trend: { weightedSum: 0, totalWeight: 0 },
    market_structure: { weightedSum: 0, totalWeight: 0 },
    liquidity: { weightedSum: 0, totalWeight: 0 },
    volume: { weightedSum: 0, totalWeight: 0 },
    momentum: { weightedSum: 0, totalWeight: 0 },
    order_flow: { weightedSum: 0, totalWeight: 0 },
    risk: { weightedSum: 0, totalWeight: 0 },
    news: { weightedSum: 0, totalWeight: 0 },
  };

  for (const f of features) {
    // Only active triggered signals & continuous indicators affect the score.
    // Idle (untriggered pattern/event) and unavailable (missing feed) detectors NEVER dilute real data.
    if (f.signalState === 'idle' || f.signalState === 'unavailable') continue;

    const dim =
      f.category === 'smc' &&
      (f.featureId.includes('liquidity') ||
        f.featureId.includes('bsl') ||
        f.featureId.includes('ssl') ||
        f.featureId.includes('equal'))
        ? 'liquidity'
        : CATEGORY_TO_DIMENSION[f.category];

    const priority = config.algorithms[f.featureId]?.priority ?? 1;
    const w = Math.max(0.05, priority * f.weightMultiplier * (0.35 + f.confidence * 0.65));
    buckets[dim].weightedSum += f.score * w;
    buckets[dim].totalWeight += w;
  }

  const result = {} as Record<ScoringDimension, number>;
  (Object.keys(buckets) as ScoringDimension[]).forEach((dim) => {
    const b = buckets[dim];
    result[dim] = b.totalWeight > 0 ? Math.round((b.weightedSum / b.totalWeight) * 100) / 100 : -1;
  });

  return result;
}

export function evaluateProbability(
  features: FeatureOutput[],
  riskPlan: RiskPlan,
  config: StrategyConfig,
): ProbabilityResult {
  const rawCategoryScores = aggregateCategoryScores(features, config);
  const categoryScores = { ...rawCategoryScores };

  const weights = config.weights;
  // Re-normalize across categories that actually have active signals (never dilute with unavailable categories)
  let activeTotalWeight = 0;
  (Object.keys(weights) as ScoringDimension[]).forEach((dim) => {
    if (rawCategoryScores[dim] >= 0) {
      activeTotalWeight += Math.max(0, weights[dim]);
    } else {
      categoryScores[dim] = 50; // Neutral display only when no active data exists
    }
  });
  const totalWeight = activeTotalWeight || 100;

  let directionalBullScore = 0;
  (Object.keys(weights) as ScoringDimension[]).forEach((dim) => {
    if (rawCategoryScores[dim] < 0) return;
    const w = Math.max(0, weights[dim]) / totalWeight;
    directionalBullScore += rawCategoryScores[dim] * w;
  });

  // Convert directional score (0..100 where 50 is neutral) into directional confidence & action
  const bearScore = 100 - directionalBullScore;
  const bias: Bias =
    directionalBullScore >= 54 ? 'bullish' : directionalBullScore <= 46 ? 'bearish' : 'neutral';

  const activeFeatures = features.filter((f) => f.signalState !== 'idle' && f.signalState !== 'unavailable');

  // Confidence reflects conviction in the dominant direction scaled with active feature alignment
  const rawConviction = Math.max(directionalBullScore, bearScore);
  const alignmentBonus =
    bias === 'neutral'
      ? 0
      : (activeFeatures.filter((f) => f.bias === bias).length / Math.max(1, activeFeatures.length)) * 15;
  const overallConfidence = clamp(
    Math.round((rawConviction * 0.85 + alignmentBonus) * 10) / 10,
    5,
    99,
  );

  // Low-quality setup filters
  const chopFeature = features.find((f) => f.featureId === 'volatility.choppiness');
  const chopValue =
    typeof chopFeature?.rawValue === 'object' && chopFeature.rawValue !== null
      ? Number((chopFeature.rawValue as Record<string, unknown>).choppiness ?? 50)
      : 50;

  const macroFeature = features.find((f) => f.featureId === 'news.economic_calendar');
  const hasMacroRisk =
    typeof macroFeature?.rawValue === 'object' && macroFeature.rawValue !== null
      ? Boolean((macroFeature.rawValue as Record<string, unknown>).upcomingHighImpactEvent)
      : false;

  let filteredOutReason: string | undefined;
  if (riskPlan.riskRewardRatio < config.minRiskRewardRatio) {
    filteredOutReason = `Risk-Reward ${riskPlan.riskRewardRatio.toFixed(2)} below minimum ${config.minRiskRewardRatio}`;
  } else if (chopValue > config.maxChoppinessFilter) {
    filteredOutReason = `Market choppy (Choppiness ${chopValue.toFixed(1)} > ${config.maxChoppinessFilter})`;
  } else if (hasMacroRisk) {
    filteredOutReason = 'High-impact macro event imminent';
  } else if (overallConfidence < config.minConfidenceForSignal) {
    filteredOutReason = `Confidence ${overallConfidence.toFixed(1)}% below threshold ${config.minConfidenceForSignal}%`;
  }

  let action: RecommendationAction = 'NEUTRAL';
  if (!filteredOutReason && bias !== 'neutral') {
    if (bias === 'bullish') {
      action = overallConfidence >= 80 ? 'STRONG_BUY' : 'BUY';
    } else {
      action = overallConfidence >= 80 ? 'STRONG_SELL' : 'SELL';
    }
  }

  const mlFeatures = features.filter((f) => f.category === 'ml_features');
  const mlProbabilityUp =
    mlFeatures.length > 0
      ? Math.round(
          (mlFeatures.reduce((sum, f) => sum + f.score / 100, 0) / mlFeatures.length) * 1000,
        ) / 1000
      : undefined;

  const featureImportance = activeFeatures
    .map((f) => ({
      featureId: f.featureId,
      name: f.name,
      score: f.score,
      contribution: Math.round(Math.abs(f.score - 50) * f.confidence * f.weightMultiplier * 10) / 10,
    }))
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 12);

  return {
    overallConfidence,
    action,
    bias,
    categoryScores,
    mlProbabilityUp,
    filteredOutReason,
    featureImportance,
  };
}
