import type { RAGDocumentChunk } from '@trading-agent/shared-types';

export const BUILTIN_TRADING_KNOWLEDGE: RAGDocumentChunk[] = [
  {
    id: 'smc-liquidity-sweep',
    domain: 'smc',
    title: 'SMC Liquidity Sweeps (BSL / SSL) & Inducement',
    tags: ['smc', 'liquidity', 'bsl', 'ssl', 'sweep', 'eqh', 'eql'],
    content:
      'Smart Money accumulates positions by engineering stop runs above Equal Highs (BSL) or below Equal Lows (SSL). A valid liquidity sweep pierces the pool with a wick and closes back inside the range, signaling trapped breakout traders and high-probability reversal toward opposing liquidity.',
  },
  {
    id: 'smc-bos-choch',
    domain: 'smc',
    title: 'Market Structure: BOS vs CHOCH vs MSS',
    tags: ['smc', 'bos', 'choch', 'mss', 'market_structure', 'hh', 'hl', 'lh', 'll'],
    content:
      'Break of Structure (BOS) confirms trend continuation when a candle closes beyond a prior structural swing in the trend direction. Change of Character (CHOCH) / Market Structure Shift (MSS) marks the first structural break against the prior trend, especially after sweeping HTF liquidity.',
  },
  {
    id: 'ict-order-blocks-fvg',
    domain: 'ict',
    title: 'ICT Order Blocks, Breaker Blocks & Fair Value Gaps (FVG)',
    tags: ['ict', 'order_block', 'fvg', 'ifvg', 'bpr', 'order_flow', 'imbalance'],
    content:
      'An Order Block is the last opposing candle prior to strong institutional displacement that creates a Fair Value Gap (three-candle imbalance). Unmitigated OBs overlapping an FVG in Discount (<50%) for longs or Premium (>50%) for shorts provide institutional entry zones. If an OB fails and price closes through it, it flips into a Breaker Block.',
  },
  {
    id: 'wyckoff-accumulation-distribution',
    domain: 'wyckoff',
    title: 'Wyckoff Springs, Upthrusts & Cause-Effect',
    tags: ['wyckoff', 'spring', 'utad', 'accumulation', 'distribution', 'volume'],
    content:
      'Wyckoff Accumulation concludes with a Spring (false breakdown below support on expanding volume followed by rapid reclaim) before Sign of Strength (SOS) markup. Distribution concludes with an Upthrust After Distribution (UTAD) trapping buyers before markdown.',
  },
  {
    id: 'dow-theory-volume',
    domain: 'dow_theory',
    title: 'Dow Theory: Trend Confirmation & Volume Expansion',
    tags: ['dow', 'trend', 'volume', 'obv', 'mtf', 'confirmation'],
    content:
      'Dow Theory states that primary trends persist until clear structural reversal occurs across multiple timeframes, and volume must expand in the direction of the primary trend while contracting during counter-trend pullbacks.',
  },
  {
    id: 'risk-management-kelly',
    domain: 'risk_management',
    title: 'Institutional Risk Management, ATR Stops & Half-Kelly Sizing',
    tags: ['risk', 'kelly', 'atr', 'stop_loss', 'rr', 'drawdown', 'position_size'],
    content:
      'Never risk more than a fixed fraction (0.5%–2.0%) per trade. Place stop losses beyond structural invalidation plus ATR noise buffer (1.5x ATR) and require minimum 1.5:1 Reward-to-Risk. Move stop to break-even at +1R and scale out across TP1–TP3.',
  },
];
