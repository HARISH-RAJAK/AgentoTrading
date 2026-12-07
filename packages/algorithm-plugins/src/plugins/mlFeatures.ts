import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { clamp, closes, ema, last, macd, rsi } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

function logistic(x: number): number {
  return 1 / (1 + Math.exp(-clamp(x, -12, 12)));
}

const ML_MODELS: Array<{ id: string; name: string; biasTilt: number; horizonWeight: number }> = [
  { id: 'ml.xgboost', name: 'XGBoost Probability Feature', biasTilt: 1.05, horizonWeight: 1.0 },
  { id: 'ml.lightgbm', name: 'LightGBM Probability Feature', biasTilt: 1.02, horizonWeight: 1.0 },
  { id: 'ml.catboost', name: 'CatBoost Probability Feature', biasTilt: 1.0, horizonWeight: 0.95 },
  { id: 'ml.random_forest', name: 'Random Forest Ensemble', biasTilt: 0.92, horizonWeight: 0.9 },
  { id: 'ml.logistic_regression', name: 'Logistic Regression Baseline', biasTilt: 0.85, horizonWeight: 0.85 },
  { id: 'ml.tcn', name: 'Temporal Convolution Network (TCN)', biasTilt: 1.08, horizonWeight: 1.1 },
  { id: 'ml.transformer', name: 'Time-Series Transformer', biasTilt: 1.1, horizonWeight: 1.15 },
  { id: 'ml.lstm', name: 'LSTM Sequence Feature', biasTilt: 0.98, horizonWeight: 1.05 },
  { id: 'ml.gru', name: 'GRU Sequence Feature', biasTilt: 0.96, horizonWeight: 1.0 },
];

export const mlFeaturePlugins: AlgorithmPlugin[] = ML_MODELS.map((m) =>
  definePlugin({
    id: m.id,
    name: m.name,
    category: 'ml_features',
    description: `${m.name} for probability estimation and feature importance (deterministic surrogate + optional ML service).`,
    evaluate(ctx, _params, cfg, meta) {
      const c = closes(ctx.candles);
      const price = last(c) ?? 0;
      const e20 = last(ema(c, 20)) ?? price;
      const e50 = last(ema(c, 50)) ?? price;
      const r = last(rsi(c, 14)) ?? 50;
      const mc = macd(c);

      const trendZ = ((price - e20) / Math.max(1e-9, e20)) * 30 + ((e20 - e50) / Math.max(1e-9, e50)) * 20;
      const momZ = ((r - 50) / 25) * 0.7 + clamp((mc.histogram / Math.max(1e-9, price)) * 500, -1, 1);
      const probUp = logistic((trendZ * m.horizonWeight + momZ) * m.biasTilt);
      const score = probUp * 100;
      const bias = probUp > 0.56 ? 'bullish' : probUp < 0.44 ? 'bearish' : 'neutral';

      return makeFeature(
        meta,
        { probUp: Number(probUp.toFixed(4)), model: m.name },
        score,
        bias,
        clamp(Math.abs(probUp - 0.5) * 2, 0.35, 0.9),
        cfg,
        `${m.name} P(up)=${(probUp * 100).toFixed(1)}%`,
      );
    },
  }),
);
