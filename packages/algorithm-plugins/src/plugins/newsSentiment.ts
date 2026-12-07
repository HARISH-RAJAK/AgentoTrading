import type { AlgorithmPlugin } from '@trading-agent/shared-types';
import { clamp } from '@trading-agent/math-core';
import { definePlugin, makeFeature } from '../helpers.js';

export const newsSentimentPlugins: AlgorithmPlugin[] = [
  definePlugin({
    id: 'news.fear_greed',
    name: 'Crypto Fear & Greed Index',
    category: 'news_sentiment',
    description: 'Market-wide sentiment regime index (0–100).',
    evaluate(ctx, _params, cfg, meta) {
      const fg = ctx.sentiment?.fearGreedIndex ?? 50;
      const bias = fg > 58 ? 'bullish' : fg < 42 ? 'bearish' : 'neutral';
      return makeFeature(meta, { fearGreedIndex: fg }, clamp(fg, 5, 95), bias, ctx.sentiment ? 0.8 : 0.35, cfg, `Fear & Greed=${fg}`);
    },
  }),
  definePlugin({
    id: 'news.economic_calendar',
    name: 'Economic Calendar Event Guard',
    category: 'news_sentiment',
    description: 'Flags high-impact macro releases (CPI, FOMC, NFP).',
    evaluate(ctx, _params, cfg, meta) {
      const riskEvent = ctx.sentiment?.upcomingHighImpactEvent ?? false;
      return makeFeature(meta, { upcomingHighImpactEvent: riskEvent }, riskEvent ? 25 : 75, 'neutral', 0.85, cfg, riskEvent ? 'High-impact macro event imminent' : 'Macro calendar clear');
    },
  }),
  definePlugin({
    id: 'news.headlines_sentiment',
    name: 'News Headlines Sentiment',
    category: 'news_sentiment',
    description: 'Aggregates NLP/lexicon polarity from financial news.',
    evaluate(ctx, _params, cfg, meta) {
      const s = ctx.sentiment?.newsScore ?? 50;
      const bias = s > 56 ? 'bullish' : s < 44 ? 'bearish' : 'neutral';
      return makeFeature(meta, { newsScore: s }, s, bias, ctx.sentiment ? 0.75 : 0.35, cfg, `News sentiment=${s.toFixed(0)}/100`);
    },
  }),
  definePlugin({
    id: 'news.social_sentiment',
    name: 'Social Media Sentiment',
    category: 'news_sentiment',
    description: 'Measures social velocity and bullish/bearish chatter.',
    evaluate(ctx, _params, cfg, meta) {
      const s = ctx.sentiment?.socialScore ?? 50;
      const bias = s > 58 ? 'bullish' : s < 42 ? 'bearish' : 'neutral';
      return makeFeature(meta, { socialScore: s }, s, bias, ctx.sentiment ? 0.68 : 0.3, cfg, `Social sentiment=${s.toFixed(0)}/100`);
    },
  }),
  definePlugin({
    id: 'news.whale_transactions',
    name: 'Whale Transactions Flow',
    category: 'news_sentiment',
    description: 'Tracks large on-chain accumulation vs distribution.',
    evaluate(ctx, _params, cfg, meta) {
      const net = ctx.sentiment?.whaleNetFlowUsd ?? 0;
      const score = clamp(50 + (net / 50_000_000) * 30, 15, 85);
      const bias = net > 5_000_000 ? 'bullish' : net < -5_000_000 ? 'bearish' : 'neutral';
      return makeFeature(meta, { whaleNetFlowUsd: net }, score, bias, ctx.sentiment ? 0.72 : 0.3, cfg, `Whale net $${(net / 1e6).toFixed(1)}M`);
    },
  }),
  definePlugin({
    id: 'news.exchange_flow',
    name: 'Exchange Inflow / Outflow',
    category: 'news_sentiment',
    description: 'Exchange outflows indicate accumulation; inflows signal sell supply.',
    evaluate(ctx, _params, cfg, meta) {
      const inflow = ctx.sentiment?.exchangeNetInflowUsd ?? 0;
      const score = clamp(50 - (inflow / 40_000_000) * 30, 15, 85);
      const bias = inflow < -5_000_000 ? 'bullish' : inflow > 5_000_000 ? 'bearish' : 'neutral';
      return makeFeature(meta, { exchangeNetInflowUsd: inflow }, score, bias, ctx.sentiment ? 0.74 : 0.3, cfg, `Exchange flow $${(inflow / 1e6).toFixed(1)}M`);
    },
  }),
  definePlugin({
    id: 'news.stablecoin_flow',
    name: 'Stablecoin Mint / Exchange Flow',
    category: 'news_sentiment',
    description: 'Tracks incoming dry-powder stablecoin liquidity.',
    evaluate(ctx, _params, cfg, meta) {
      const flow = ctx.sentiment?.stablecoinNetFlowUsd ?? 0;
      const score = clamp(50 + (flow / 50_000_000) * 30, 20, 85);
      const bias = flow > 5_000_000 ? 'bullish' : flow < -5_000_000 ? 'bearish' : 'neutral';
      return makeFeature(meta, { stablecoinNetFlowUsd: flow }, score, bias, ctx.sentiment ? 0.72 : 0.3, cfg, `Stablecoin flow $${(flow / 1e6).toFixed(1)}M`);
    },
  }),
];
