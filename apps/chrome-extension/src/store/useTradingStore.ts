import { create } from 'zustand';
import type {
  AnalysisSnapshot,
  GraphRoutingConfig,
  MarketType,
  StrategyConfig,
  SupportedExchange,
  Timeframe,
} from '@trading-agent/shared-types';

export type OverlayLayerVisibility = {
  trendlines: boolean;
  zones: boolean;
  liquidity: boolean;
  markers: boolean;
  tradeSetup: boolean;
};

export interface DetectedChartContext {
  exchange: SupportedExchange;
  marketType: MarketType;
  symbol: string;
  timeframe: Timeframe;
  chartRect: { top: number; left: number; width: number; height: number } | null;
}

interface TradingState {
  apiUrl: string;
  wsUrl: string;
  authToken: string | null;
  context: DetectedChartContext;
  analysis: AnalysisSnapshot | null;
  strategyConfig: StrategyConfig | null;
  graphConfig: GraphRoutingConfig | null;
  panelOpen: boolean;
  panelCollapsed: boolean;
  overlaysEnabled: boolean;
  layers: OverlayLayerVisibility;
  layerColors: {
    bullish: string;
    bearish: string;
    fvg: string;
    liquidity: string;
  };
  activeTab: 'overview' | 'features' | 'agents' | 'studio' | 'backtest';
  wsStatus: 'connecting' | 'connected' | 'disconnected';
  setContext: (ctx: Partial<DetectedChartContext>) => void;
  setAnalysis: (snap: AnalysisSnapshot) => void;
  setStrategyConfig: (cfg: StrategyConfig) => void;
  setGraphConfig: (cfg: GraphRoutingConfig) => void;
  setPanelOpen: (open: boolean) => void;
  setPanelCollapsed: (collapsed: boolean) => void;
  toggleOverlays: () => void;
  toggleLayer: (layer: keyof OverlayLayerVisibility) => void;
  setLayerColor: (key: keyof TradingState['layerColors'], color: string) => void;
  setActiveTab: (tab: TradingState['activeTab']) => void;
  setWsStatus: (status: TradingState['wsStatus']) => void;
  setAuthToken: (token: string | null) => void;
  setEndpoints: (apiUrl: string, wsUrl: string) => void;
}

export const useTradingStore = create<TradingState>((set) => ({
  apiUrl: 'http://localhost:4000',
  wsUrl: 'ws://localhost:4001/ws',
  authToken: null,
  context: {
    exchange: 'binance',
    marketType: 'futures',
    symbol: 'BTCUSDT',
    timeframe: '15m',
    chartRect: null,
  },
  analysis: null,
  strategyConfig: null,
  graphConfig: null,
  panelOpen: true,
  panelCollapsed: false,
  overlaysEnabled: true,
  layers: {
    trendlines: true,
    zones: true,
    liquidity: true,
    markers: true,
    tradeSetup: true,
  },
  layerColors: {
    bullish: '#10b981',
    bearish: '#ef4444',
    fvg: '#38bdf8',
    liquidity: '#eab308',
  },
  activeTab: 'overview',
  wsStatus: 'disconnected',
  setContext: (ctx) => set((s) => ({ context: { ...s.context, ...ctx } })),
  setAnalysis: (analysis) => set({ analysis }),
  setStrategyConfig: (strategyConfig) => set({ strategyConfig }),
  setGraphConfig: (graphConfig) => set({ graphConfig }),
  setPanelOpen: (panelOpen) => set({ panelOpen }),
  setPanelCollapsed: (panelCollapsed) => set({ panelCollapsed }),
  toggleOverlays: () => set((s) => ({ overlaysEnabled: !s.overlaysEnabled })),
  toggleLayer: (layer) =>
    set((s) => ({ layers: { ...s.layers, [layer]: !s.layers[layer] } })),
  setLayerColor: (key, color) =>
    set((s) => ({ layerColors: { ...s.layerColors, [key]: color } })),
  setActiveTab: (activeTab) => set({ activeTab }),
  setWsStatus: (wsStatus) => set({ wsStatus }),
  setAuthToken: (authToken) => set({ authToken }),
  setEndpoints: (apiUrl, wsUrl) => set({ apiUrl, wsUrl }),
}));
