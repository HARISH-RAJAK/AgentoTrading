import type {
  AlgorithmCategory,
  AlgorithmPlugin,
  Bias,
  FeatureOutput,
  MarketContext,
  PluginRuntimeConfig,
} from '@trading-agent/shared-types';
import { clamp } from '@trading-agent/math-core';

export function makeFeature(
  plugin: Pick<AlgorithmPlugin, 'id' | 'name' | 'category'>,
  rawValue: number | Record<string, number | string | boolean>,
  score: number,
  bias: Bias,
  confidence: number,
  config: PluginRuntimeConfig,
  summary: string,
  metadata?: Record<string, unknown>,
): FeatureOutput {
  return {
    featureId: plugin.id,
    name: plugin.name,
    category: plugin.category,
    rawValue,
    score: clamp(Math.round(score * 100) / 100, 0, 100),
    bias,
    confidence: clamp(confidence, 0, 1),
    weightMultiplier: config.confidenceMultiplier,
    summary,
    metadata,
  };
}

export function definePlugin<
  TParams extends Record<string, number | boolean | string> = Record<
    string,
    number | boolean | string
  >,
>(spec: {
  id: string;
  name: string;
  category: AlgorithmCategory;
  description: string;
  defaultParams?: TParams;
  defaultThresholds?: Record<string, number>;
  evaluate: (
    ctx: MarketContext,
    params: TParams,
    config: PluginRuntimeConfig,
    meta: { id: string; name: string; category: AlgorithmCategory },
  ) => FeatureOutput;
}): AlgorithmPlugin<TParams> {
  return {
    id: spec.id,
    name: spec.name,
    category: spec.category,
    description: spec.description,
    defaultParams: (spec.defaultParams ?? {}) as TParams,
    defaultThresholds: spec.defaultThresholds ?? {},
    evaluate(ctx, params, config) {
      return spec.evaluate(ctx, params, config, {
        id: spec.id,
        name: spec.name,
        category: spec.category,
      });
    },
  };
}

export function maBiasScore(price: number, maVal: number, pctScale = 0.02): {
  score: number;
  bias: Bias;
  pctDiff: number;
} {
  if (!Number.isFinite(maVal) || maVal <= 0) return { score: 50, bias: 'neutral', pctDiff: 0 };
  const pctDiff = (price - maVal) / maVal;
  const normalized = clamp(50 + (pctDiff / pctScale) * 40, 5, 95);
  const bias: Bias = pctDiff > 0.001 ? 'bullish' : pctDiff < -0.001 ? 'bearish' : 'neutral';
  return { score: normalized, bias, pctDiff };
}
