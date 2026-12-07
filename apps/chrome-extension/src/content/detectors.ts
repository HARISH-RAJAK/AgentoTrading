import type { MarketType, SupportedExchange, Timeframe } from '@trading-agent/shared-types';
import type { DetectedChartContext } from '../store/useTradingStore';

const TIMEFRAME_MAP: Record<string, Timeframe> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '6h': '6h',
  '12h': '12h',
  '1d': '1d',
  '1w': '1w',
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '120': '2h',
  '240': '4h',
  'D': '1d',
  'W': '1w',
};

function normalizeTimeframe(raw: string | null | undefined): Timeframe {
  if (!raw) return '15m';
  const cleaned = raw.trim().toLowerCase();
  return TIMEFRAME_MAP[cleaned] ?? TIMEFRAME_MAP[raw.trim().toUpperCase()] ?? '15m';
}

export function detectExchangeFromHost(hostname: string): SupportedExchange {
  if (hostname.includes('bybit.com')) return 'bybit';
  if (hostname.includes('okx.com')) return 'okx';
  if (hostname.includes('tradingview.com')) return 'tradingview';
  return 'binance';
}

export function detectChartContextFromDocument(doc: Document, loc: Location): DetectedChartContext {
  const exchange = detectExchangeFromHost(loc.hostname);
  const path = loc.pathname;
  const search = new URLSearchParams(loc.search);

  let marketType: MarketType =
    path.includes('futures') || path.includes('usdt') || path.includes('swap') ? 'futures' : 'spot';
  let symbol = 'BTCUSDT';
  let timeframe: Timeframe = '15m';

  if (exchange === 'binance') {
    const match = path.match(/\/(?:trade|futures)\/([A-Za-z0-9_-]+)/);
    if (match?.[1]) {
      symbol = match[1].replace('_', '').toUpperCase();
    }
    const activeTf = doc.querySelector('[class*="active"][data-testid*="interval"], [aria-checked="true"]');
    timeframe = normalizeTimeframe(activeTf?.textContent);
  } else if (exchange === 'bybit') {
    const match = path.match(/\/trade\/(?:usdt|spot)\/([A-Za-z0-9]+)/i);
    if (match?.[1]) symbol = match[1].toUpperCase();
    marketType = path.includes('/spot/') ? 'spot' : 'futures';
  } else if (exchange === 'okx') {
    const match = path.match(/\/trade-(?:spot|swap|futures)\/([A-Za-z0-9-]+)/i);
    if (match?.[1]) symbol = match[1].toUpperCase().replace(/-SWAP$/, '').replace('-', '');
    marketType = path.includes('trade-spot') ? 'spot' : 'futures';
  } else if (exchange === 'tradingview') {
    const tvSymbol = search.get('symbol');
    if (tvSymbol) {
      symbol = tvSymbol.split(':').pop()?.replace(/\.P$/i, '').toUpperCase() ?? 'BTCUSDT';
    } else {
      const btn = doc.querySelector('#header-toolbar-symbol-search');
      if (btn?.textContent) {
        symbol = btn.textContent.trim().replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'BTCUSDT';
      }
    }
    const tfBtn = doc.querySelector('#header-toolbar-intervals [aria-checked="true"], [data-name="legend-series-item"]');
    timeframe = normalizeTimeframe(tfBtn?.textContent ?? search.get('interval'));
  }

  // Locate primary chart canvas bounding rectangle for transparent overlay alignment
  const canvases = Array.from(doc.querySelectorAll('canvas'));
  let bestRect: DetectedChartContext['chartRect'] = null;
  let maxArea = 0;
  for (const canvas of canvases) {
    const r = canvas.getBoundingClientRect();
    const area = r.width * r.height;
    if (r.width > 300 && r.height > 200 && area > maxArea) {
      maxArea = area;
      bestRect = { top: r.top, left: r.left, width: r.width, height: r.height };
    }
  }

  return { exchange, marketType, symbol, timeframe, chartRect: bestRect };
}
