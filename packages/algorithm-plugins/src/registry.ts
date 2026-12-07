import type {
  AlgorithmPlugin,
  FeatureOutput,
  MarketContext,
  PluginRuntimeConfig,
  StrategyConfig,
} from '@trading-agent/shared-types';
import { trendPlugins } from './plugins/trend.js';
import { momentumPlugins } from './plugins/momentum.js';
import { volumePlugins } from './plugins/volume.js';
import { volatilityPlugins } from './plugins/volatility.js';
import { smcPlugins } from './plugins/smc.js';
import { orderFlowPlugins } from './plugins/orderFlow.js';
import { supportResistancePlugins } from './plugins/supportResistance.js';
import { candlestickPlugins } from './plugins/candlestick.js';
import { marketStatsPlugins } from './plugins/marketStats.js';
import { futuresPlugins } from './plugins/futures.js';
import { mtfPlugins } from './plugins/mtf.js';
import { patternPlugins } from './plugins/patterns.js';
import { mlFeaturePlugins } from './plugins/mlFeatures.js';
import { riskPlugins } from './plugins/risk.js';
import { newsSentimentPlugins } from './plugins/newsSentiment.js';

export const BUILTIN_PLUGINS: AlgorithmPlugin[] = [
  ...trendPlugins,
  ...momentumPlugins,
  ...volumePlugins,
  ...volatilityPlugins,
  ...smcPlugins,
  ...orderFlowPlugins,
  ...supportResistancePlugins,
  ...candlestickPlugins,
  ...marketStatsPlugins,
  ...futuresPlugins,
  ...mtfPlugins,
  ...patternPlugins,
  ...mlFeaturePlugins,
  ...riskPlugins,
  ...newsSentimentPlugins,
];

export class AlgorithmRegistry {
  private readonly plugins = new Map<string, AlgorithmPlugin>();

  constructor(initialPlugins: AlgorithmPlugin[] = BUILTIN_PLUGINS) {
    for (const p of initialPlugins) {
      this.register(p);
    }
  }

  register(plugin: AlgorithmPlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  getAll(): AlgorithmPlugin[] {
    return Array.from(this.plugins.values());
  }

  get(id: string): AlgorithmPlugin | undefined {
    return this.plugins.get(id);
  }

  buildDefaultRuntimeConfigs(): Record<string, PluginRuntimeConfig> {
    const out: Record<string, PluginRuntimeConfig> = {};
    for (const plugin of this.plugins.values()) {
      out[plugin.id] = {
        enabled: true,
        priority: 1,
        confidenceMultiplier: 1,
        thresholds: { ...plugin.defaultThresholds },
        params: { ...plugin.defaultParams },
      };
    }
    return out;
  }

  evaluateAll(ctx: MarketContext, strategyConfig: StrategyConfig): FeatureOutput[] {
    const outputs: FeatureOutput[] = [];
    for (const plugin of this.plugins.values()) {
      const runtimeCfg: PluginRuntimeConfig = strategyConfig.algorithms[plugin.id] ?? {
        enabled: true,
        priority: 1,
        confidenceMultiplier: 1,
        thresholds: { ...plugin.defaultThresholds },
        params: { ...plugin.defaultParams },
      };
      if (!runtimeCfg.enabled) continue;
      const mergedParams = { ...plugin.defaultParams, ...runtimeCfg.params };
      outputs.push(plugin.evaluate(ctx, mergedParams, runtimeCfg));
    }
    return outputs;
  }
}
