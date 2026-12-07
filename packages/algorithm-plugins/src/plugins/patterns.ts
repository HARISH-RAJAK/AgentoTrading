import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { detectChartPatterns } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

const CHART_PATTERNS: Array<{ id: string; key: string; name: string }> = [
  { id: 'pattern.ascending_triangle', key: 'ascending_triangle', name: 'Ascending Triangle' },
  { id: 'pattern.descending_triangle', key: 'descending_triangle', name: 'Descending Triangle' },
  { id: 'pattern.symmetrical_triangle', key: 'symmetrical_triangle', name: 'Symmetrical Triangle' },
  { id: 'pattern.flag', key: 'flag', name: 'Bull/Bear Flag' },
  { id: 'pattern.pennant', key: 'pennant', name: 'Pennant' },
  { id: 'pattern.cup_and_handle', key: 'cup_and_handle', name: 'Cup and Handle' },
  { id: 'pattern.double_top', key: 'double_top', name: 'Double Top' },
  { id: 'pattern.double_bottom', key: 'double_bottom', name: 'Double Bottom' },
  { id: 'pattern.head_and_shoulders', key: 'head_and_shoulders', name: 'Head and Shoulders' },
  { id: 'pattern.inverse_head_and_shoulders', key: 'inverse_head_and_shoulders', name: 'Inverse Head and Shoulders' },
  { id: 'pattern.wedge', key: 'wedge', name: 'Rising / Falling Wedge' },
  { id: 'pattern.rectangle', key: 'rectangle', name: 'Rectangle Range' },
];

export const patternPlugins: AlgorithmPlugin[] = CHART_PATTERNS.map((p) =>
  definePlugin({
    id: p.id,
    name: p.name,
    category: 'pattern',
    description: `Geometric detector for ${p.name} formations.`,
    evaluate(ctx, _params, cfg, meta) {
      const detected = detectChartPatterns(ctx.candles);
      const hit = detected.find((m) => m.id.includes(p.key));
      if (!hit) {
        return makeFeature(meta, { detected: false }, 50, 'neutral', 0.3, cfg, `${p.name}: not formed`);
      }
      const score = hit.bias === 'bullish' ? 80 : hit.bias === 'bearish' ? 20 : 50;
      return makeFeature(meta, { detected: true, name: hit.name }, score, hit.bias, hit.confidence, cfg, `Detected ${hit.name}`);
    },
  }),
);
