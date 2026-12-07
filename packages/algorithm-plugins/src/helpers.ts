import type {
  AlgorithmCategory,
  AlgorithmPlugin,
  Bias,
  FeatureOutput,
  MarketContext,
  PluginRuntimeConfig,
} from '@trading-agent/shared-types';
import { clamp } from '@trading-agent/math-core';

export function formatDynamicPrice(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  if (abs === 0) return '0';
  if (abs >= 100) return val.toFixed(2);
  if (abs >= 1) return val.toFixed(4);
  if (abs >= 0.01) return val.toFixed(5);
  return val.toFixed(8);
}

export function roundDynamicPrice(val: number): number {
  return Number(formatDynamicPrice(val));
}

function inferSignalState(
  rawValue: number | Record<string, number | string | boolean>,
  summary: string,
): 'active' | 'idle' | 'unavailable' {
  const lower = summary.toLowerCase();
  if (lower.includes('unavailable') || lower.includes('insufficient')) {
    return 'unavailable';
  }
  if (typeof rawValue === 'object' && rawValue !== null) {
    if (rawValue.available === false) return 'unavailable';
    if (rawValue.detected === false) return 'idle';
    if (rawValue.sweep === 'none') return 'idle';
    if (rawValue.count === 0) return 'idle';
    if (rawValue.bprCount === 0) return 'idle';
    if (rawValue.activeImbalances === 0) return 'idle';
    if (rawValue.volumeImbalances === 0) return 'idle';
    if (rawValue.clusters === 0) return 'idle';
  }
  if (
    lower.startsWith('no ') ||
    lower.endsWith(': none') ||
    lower.includes('not formed') ||
    lower.startsWith('outside ')
  ) {
    return 'idle';
  }
  return 'active';
}

export function makeFeature(
  plugin: Pick<AlgorithmPlugin, 'id' | 'name' | 'category'> & { description?: string },
  rawValue: number | Record<string, number | string | boolean>,
  score: number,
  bias: Bias,
  confidence: number,
  config: PluginRuntimeConfig,
  summary: string,
  metadata?: Record<string, unknown>,
  explicitState?: 'active' | 'idle' | 'unavailable',
): FeatureOutput {
  const signalState = explicitState ?? inferSignalState(rawValue, summary);
  return {
    featureId: plugin.id,
    name: plugin.name,
    category: plugin.category,
    description: plugin.description,
    signalState,
    rawValue,
    score: clamp(Math.round(score * 100) / 100, 0, 100),
    bias,
    confidence: signalState === 'active' ? clamp(confidence, 0, 1) : 0,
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
    meta: { id: string; name: string; category: AlgorithmCategory; description: string },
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
        description: spec.description,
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
