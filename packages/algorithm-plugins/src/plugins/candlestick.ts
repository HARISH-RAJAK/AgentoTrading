import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { detectCandlestickPatterns } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

const CANDLESTICK_SPECS: Array<{ id: string; matchPrefix: string; name: string }> = [
  { id: 'candlestick.engulfing', matchPrefix: 'engulfing', name: 'Engulfing Pattern' },
  { id: 'candlestick.pin_bar', matchPrefix: 'hammer', name: 'Pin Bar' },
  { id: 'candlestick.hammer', matchPrefix: 'hammer', name: 'Hammer' },
  { id: 'candlestick.shooting_star', matchPrefix: 'shooting_star', name: 'Shooting Star' },
  { id: 'candlestick.doji', matchPrefix: 'doji', name: 'Doji Indecision' },
  { id: 'candlestick.morning_star', matchPrefix: 'morning_star', name: 'Morning Star' },
  { id: 'candlestick.evening_star', matchPrefix: 'evening_star', name: 'Evening Star' },
  { id: 'candlestick.three_white_soldiers', matchPrefix: 'three_white_soldiers', name: 'Three White Soldiers' },
  { id: 'candlestick.three_black_crows', matchPrefix: 'three_black_crows', name: 'Three Black Crows' },
  { id: 'candlestick.harami', matchPrefix: 'harami', name: 'Harami Pattern' },
  { id: 'candlestick.tweezer_top', matchPrefix: 'tweezer_top', name: 'Tweezer Top' },
  { id: 'candlestick.tweezer_bottom', matchPrefix: 'tweezer_bottom', name: 'Tweezer Bottom' },
];

export const candlestickPlugins: AlgorithmPlugin[] = CANDLESTICK_SPECS.map((spec) =>
  definePlugin({
    id: spec.id,
    name: spec.name,
    category: 'candlestick',
    description: `Detects ${spec.name} price action signal.`,
    evaluate(ctx, _params, cfg, meta) {
      const patterns = detectCandlestickPatterns(ctx.candles);
      const hit = patterns.find((p) => p.id.includes(spec.matchPrefix));
      if (!hit) {
        return makeFeature(meta, { detected: false }, 50, 'neutral', 0.3, cfg, `${spec.name}: none`);
      }
      const score = hit.bias === 'bullish' ? 82 : hit.bias === 'bearish' ? 18 : 50;
      return makeFeature(meta, { detected: true, name: hit.name }, score, hit.bias, hit.confidence, cfg, `Detected ${hit.name}`);
    },
  }),
);
