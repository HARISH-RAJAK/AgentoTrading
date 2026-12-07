import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bot,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GripHorizontal,
  Info,
  Layers,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type {
  MarketType,
  ScoringDimension,
  SupportedExchange,
  Timeframe,
} from '@trading-agent/shared-types';
import { useTradingStore } from '../store/useTradingStore';
import {
  askReasoningChat,
  fetchAnalysis,
  fetchGraphConfig,
  fetchStrategyConfig,
  ingestRagDocument,
  runBacktest,
  updateAlgorithmConfig,
  updateCategoryWeights,
  updateGraphConfig,
  updateGraphNode,
} from '../api/client';

export interface AssistantPanelProps {
  mode?: 'popup' | 'floating';
}

export const AssistantPanel: React.FC<AssistantPanelProps> = ({ mode = 'floating' }) => {
  const isPopup = mode === 'popup';
  const {
    apiUrl,
    wsUrl,
    authToken,
    context,
    analysis,
    strategyConfig,
    graphConfig,
    panelOpen,
    panelCollapsed,
    overlaysEnabled,
    layers,
    layerColors,
    activeTab,
    wsStatus,
    setContext,
    setAnalysis,
    setStrategyConfig,
    setGraphConfig,
    setPanelOpen,
    setPanelCollapsed,
    toggleOverlays,
    toggleLayer,
    setLayerColor,
    setActiveTab,
    setWsStatus,
    setEndpoints,
  } = useTradingStore();

  const [pos, setPos] = useState({ x: 24, y: 24 });
  const dragRef = useRef<{ dragging: boolean; startX: number; startY: number; origX: number; origY: number }>({
    dragging: false,
    startX: 0,
    startY: 0,
    origX: 24,
    origY: 24,
  });

  const [featureSearch, setFeatureSearch] = useState('');
  const [featureFilter, setFeatureFilter] = useState<'active' | 'all' | 'bullish' | 'bearish' | 'idle'>('active');
  const [expandedInfoId, setExpandedInfoId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatLog, setChatLog] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [ragTitle, setRagTitle] = useState('');
  const [ragContent, setRagContent] = useState('');
  const [draftApiUrl, setDraftApiUrl] = useState(apiUrl);
  const [draftWsUrl, setDraftWsUrl] = useState(wsUrl);

  const analysisQuery = useQuery({
    queryKey: ['analysis', context.exchange, context.marketType, context.symbol, context.timeframe],
    queryFn: () => fetchAnalysis(apiUrl, context, authToken),
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (analysisQuery.data) setAnalysis(analysisQuery.data);
  }, [analysisQuery.data, setAnalysis]);

  const configQuery = useQuery({
    queryKey: ['strategy-config'],
    queryFn: () => fetchStrategyConfig(apiUrl),
  });

  useEffect(() => {
    if (configQuery.data?.config) setStrategyConfig(configQuery.data.config);
  }, [configQuery.data, setStrategyConfig]);

  const graphConfigQuery = useQuery({
    queryKey: ['graph-config'],
    queryFn: () => fetchGraphConfig(apiUrl),
  });

  useEffect(() => {
    if (graphConfigQuery.data?.graphConfig) setGraphConfig(graphConfigQuery.data.graphConfig);
  }, [graphConfigQuery.data, setGraphConfig]);

  // WebSocket live subscription
  useEffect(() => {
    let ws: WebSocket | null = null;
    let alive = true;
    try {
      setWsStatus('connecting');
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        if (!alive) return;
        setWsStatus('connected');
        ws?.send(
          JSON.stringify({
            type: 'subscribe',
            exchange: context.exchange,
            marketType: context.marketType,
            symbol: context.symbol,
            timeframe: context.timeframe,
          }),
        );
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { event: string; data?: unknown };
          if (msg.event === 'analysis_update' && msg.data) {
            setAnalysis(msg.data as typeof analysis & object);
          } else if (msg.event === 'config_updated' && msg.data) {
            setStrategyConfig(msg.data as typeof strategyConfig & object);
          } else if (msg.event === 'graph_config_updated' && msg.data) {
            setGraphConfig(msg.data as typeof graphConfig & object);
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (alive) setWsStatus('disconnected');
      };
      ws.onerror = () => {
        if (alive) setWsStatus('disconnected');
      };
    } catch {
      setWsStatus('disconnected');
    }
    return () => {
      alive = false;
      ws?.close();
    };
  }, [wsUrl, context.exchange, context.marketType, context.symbol, context.timeframe, setAnalysis, setStrategyConfig, setWsStatus]);

  // Keyboard shortcuts (Alt+A toggle panel, Alt+O toggle overlays, Alt+R refresh)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'a') setPanelOpen(!panelOpen);
      if (e.altKey && e.key.toLowerCase() === 'o') toggleOverlays();
      if (e.altKey && e.key.toLowerCase() === 'r') void analysisQuery.refetch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelOpen, setPanelOpen, toggleOverlays, analysisQuery]);

  const weightsMutation = useMutation({
    mutationFn: (w: Record<ScoringDimension, number>) => updateCategoryWeights(apiUrl, w),
    onSuccess: (res) => setStrategyConfig(res.config),
  });

  const algoMutation = useMutation({
    mutationFn: (vars: { id: string; enabled: boolean }) =>
      updateAlgorithmConfig(apiUrl, vars.id, { enabled: vars.enabled }),
    onSuccess: () => void configQuery.refetch(),
  });

  const chatMutation = useMutation({
    mutationFn: (q: string) => askReasoningChat(apiUrl, q, analysis),
    onSuccess: (res) => {
      setChatLog((prev) => [...prev, { role: 'assistant', text: `${res.reply} (${res.provider})` }]);
    },
  });

  const backtestMutation = useMutation({
    mutationFn: () => runBacktest(apiUrl, context),
  });

  const graphNodeMutation = useMutation({
    mutationFn: (vars: { nodeId: string; enabled?: boolean; verbose?: boolean }) =>
      updateGraphNode(apiUrl, vars.nodeId, {
        enabled: vars.enabled,
        profile: vars.verbose !== undefined ? { verbose: vars.verbose } : undefined,
      }),
    onSuccess: (res) => setGraphConfig(res.graphConfig),
  });

  const graphConfigMutation = useMutation({
    mutationFn: (patch: Parameters<typeof updateGraphConfig>[1]) =>
      updateGraphConfig(apiUrl, patch),
    onSuccess: (res) => setGraphConfig(res.graphConfig),
  });

  const ragMutation = useMutation({
    mutationFn: () =>
      ingestRagDocument(apiUrl, {
        domain: 'custom',
        title: ragTitle.trim(),
        tags: ['custom', context.symbol.toLowerCase()],
        content: ragContent.trim(),
      }),
    onSuccess: () => {
      setRagTitle('');
      setRagContent('');
    },
  });

  const filteredFeatures = useMemo(() => {
    const list = analysis?.features ?? [];
    const byState = list.filter((f) => {
      const state = f.signalState ?? 'active';
      if (featureFilter === 'active') return state === 'active';
      if (featureFilter === 'bullish') return state === 'active' && f.bias === 'bullish';
      if (featureFilter === 'bearish') return state === 'active' && f.bias === 'bearish';
      if (featureFilter === 'idle') return state !== 'active';
      return true;
    });
    if (!featureSearch.trim()) return byState;
    const q = featureSearch.toLowerCase();
    return byState.filter(
      (f) => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q),
    );
  }, [analysis?.features, featureSearch, featureFilter]);

  const activeFeatureCount = useMemo(
    () => (analysis?.features ?? []).filter((f) => (f.signalState ?? 'active') === 'active').length,
    [analysis?.features],
  );

  const toggleInfo = (id: string) => {
    setExpandedInfoId((prev) => (prev === id ? null : id));
  };

  if (!isPopup && !panelOpen) {
    return (
      <button
        onClick={() => setPanelOpen(true)}
        className="fixed bottom-5 right-5 z-[2147483647] flex items-center gap-2 rounded-full border border-emerald-500/40 bg-slate-950/95 px-4 py-2 text-xs font-semibold text-emerald-400 shadow-2xl backdrop-blur"
      >
        <Bot className="h-4 w-4" /> ApexAI ({context.symbol})
      </button>
    );
  }

  const action = analysis?.probability.action ?? 'NEUTRAL';
  const actionColor = action.includes('BUY')
    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    : action.includes('SELL')
      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
      : 'bg-slate-800 text-slate-300 border-slate-700';

  const containerStyle = isPopup
    ? undefined
    : { position: 'fixed' as const, top: pos.y, right: pos.x, zIndex: 2147483647 };

  const containerClass = isPopup
    ? 'flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100'
    : 'flex w-[min(420px,calc(100vw-24px))] max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/95 text-slate-100 shadow-2xl backdrop-blur-xl';

  return (
    <motion.div
      initial={{ opacity: 0, scale: isPopup ? 1 : 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      style={containerStyle}
      className={containerClass}
    >
      {/* Header */}
      <div
        onMouseDown={(e) => {
          if (isPopup) return;
          dragRef.current = {
            dragging: true,
            startX: e.clientX,
            startY: e.clientY,
            origX: pos.x,
            origY: pos.y,
          };
          const onMove = (ev: MouseEvent) => {
            if (!dragRef.current.dragging) return;
            const maxRight = Math.max(8, window.innerWidth - 436);
            const maxTop = Math.max(8, window.innerHeight - 120);
            setPos({
              x: Math.min(maxRight, Math.max(8, dragRef.current.origX - (ev.clientX - dragRef.current.startX))),
              y: Math.min(maxTop, Math.max(8, dragRef.current.origY + (ev.clientY - dragRef.current.startY))),
            });
          };
          const onUp = () => {
            dragRef.current.dragging = false;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        }}
        className={`flex shrink-0 items-center justify-between border-b border-slate-800/80 px-3.5 py-2.5 ${
          isPopup ? '' : 'cursor-move'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {!isPopup && <GripHorizontal className="h-4 w-4 shrink-0 text-slate-500" />}
          <Bot className="h-4 w-4 shrink-0 text-emerald-400" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 truncate text-xs font-bold tracking-wide">
              <span>APEX AI</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-sky-400">
                {context.exchange}
              </span>
              <span className="truncate text-slate-300">
                {context.symbol} · {context.timeframe}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  wsStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>{wsStatus === 'connected' ? 'Live WS' : 'REST'}</span>
              <span>· {activeFeatureCount}/{analysis?.features.length ?? 0} Active</span>
              {analysis?.dataSource && (
                <span
                  className={`rounded px-1 py-0.2 text-[9px] font-semibold uppercase ${
                    analysis.dataSource === 'live_exchange'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {analysis.dataSource === 'live_exchange' ? 'Live Data' : 'Fallback'}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isPopup && (
            <button
              onClick={toggleOverlays}
              title="Toggle Chart Overlays (Alt+O)"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              {overlaysEnabled ? <Eye className="h-4 w-4 text-sky-400" /> : <EyeOff className="h-4 w-4" />}
            </button>
          )}
          <button
            onClick={() => void analysisQuery.refetch()}
            title="Refresh Analysis (Alt+R)"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${analysisQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
          {!isPopup && (
            <button
              onClick={() => setPanelCollapsed(!panelCollapsed)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              {panelCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {isPopup && (
        <div className="grid shrink-0 grid-cols-4 gap-1.5 border-b border-slate-800/80 bg-slate-900/50 px-3 py-2 text-[11px]">
          <select
            value={context.exchange}
            onChange={(e) => setContext({ exchange: e.target.value as SupportedExchange })}
            className="rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="binance">Binance</option>
            <option value="bybit">Bybit</option>
            <option value="okx">OKX</option>
            <option value="tradingview">TradingView</option>
          </select>
          <select
            value={context.marketType}
            onChange={(e) => setContext({ marketType: e.target.value as MarketType })}
            className="rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="futures">Futures</option>
            <option value="spot">Spot</option>
          </select>
          <input
            value={context.symbol}
            onChange={(e) => setContext({ symbol: e.target.value.toUpperCase() })}
            placeholder="BTCUSDT"
            className="rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-slate-200 uppercase outline-none focus:border-sky-500"
          />
          <select
            value={context.timeframe}
            onChange={(e) => setContext({ timeframe: e.target.value as Timeframe })}
            className="rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="1m">1m</option>
            <option value="5m">5m</option>
            <option value="15m">15m</option>
            <option value="1h">1h</option>
            <option value="4h">4h</option>
            <option value="1d">1d</option>
          </select>
        </div>
      )}

      {(isPopup || !panelCollapsed) && (
        <>
          {/* Navigation Tabs */}
          <div className="grid shrink-0 grid-cols-5 gap-1 border-b border-slate-800/80 px-2 py-1.5 text-[11px] font-medium">
            {[
              { id: 'overview', label: 'Setup', icon: TrendingUp },
              { id: 'features', label: 'Features', icon: Layers },
              { id: 'agents', label: 'Agents', icon: Activity },
              { id: 'studio', label: 'Studio', icon: Settings2 },
              { id: 'backtest', label: 'Backtest', icon: BarChart3 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                    active
                      ? 'bg-slate-800 text-emerald-400 shadow-inner'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
            {activeTab === 'overview' && !analysis && (
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center">
                {analysisQuery.isLoading ? (
                  <>
                    <RefreshCw className="mx-auto h-5 w-5 animate-spin text-emerald-400" />
                    <div className="text-xs font-medium text-slate-200">
                      Running LangGraph Multi-Agent Analysis ({context.symbol} · {context.timeframe})...
                    </div>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="mx-auto h-5 w-5 text-amber-400" />
                    <div className="text-xs font-semibold text-slate-200">
                      Backend API unreachable at <code className="text-sky-400">{apiUrl}</code>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Start the backend stack (<code className="text-slate-300">docker compose up</code>) or update the API URL in the Studio tab.
                    </p>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => void analysisQuery.refetch()}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        Retry Connection
                      </button>
                      <button
                        onClick={() =>
                          setAnalysis({
                            id: 'demo-preview',
                            exchange: context.exchange,
                            marketType: context.marketType,
                            symbol: context.symbol,
                            timeframe: context.timeframe,
                            currentPrice: 92450,
                            timestamp: Date.now(),
                            probability: {
                              overallConfidence: 84.6,
                              action: 'BUY',
                              bias: 'bullish',
                              categoryScores: {
                                trend: 92,
                                market_structure: 85,
                                liquidity: 70,
                                volume: 88,
                                momentum: 65,
                                order_flow: 91,
                                risk: 80,
                                news: 55,
                              },
                              featureImportance: [
                                { featureId: 'trend.ema_ribbon', name: 'EMA Ribbon (20/50/100/200)', score: 90, contribution: 34.2 },
                                { featureId: 'smc.bos', name: 'Break of Structure (BOS)', score: 88, contribution: 31.8 },
                                { featureId: 'order_flow.fvg', name: 'Fair Value Gap (FVG)', score: 85, contribution: 28.4 },
                              ],
                            },
                            riskPlan: {
                              suggestedEntry: 92450,
                              stopLoss: 91520,
                              takeProfits: [
                                { level: 1, price: 93845, rr: 1.5, allocationPct: 40 },
                                { level: 2, price: 94775, rr: 2.5, allocationPct: 40 },
                                { level: 3, price: 95984, rr: 3.8, allocationPct: 20 },
                              ],
                              riskRewardRatio: 2.5,
                              positionSizeUnits: 0.1075,
                              positionSizeUsd: 9938,
                              kellyFractionPct: 2.4,
                              fixedFractionalPct: 1,
                              atrStopDistance: 930,
                              trailingStopActivationPrice: 93566,
                              breakEvenTriggerPrice: 93380,
                              maxDrawdownWarning: false,
                            },
                            features: [
                              {
                                featureId: 'trend.ema_ribbon',
                                name: 'EMA Ribbon (20/50/100/200)',
                                category: 'trend',
                                rawValue: { bullPairs: 4 },
                                score: 90,
                                bias: 'bullish',
                                confidence: 0.9,
                                weightMultiplier: 1,
                                summary: 'EMA stack 4/4 bullish',
                              },
                              {
                                featureId: 'smc.bos',
                                name: 'Break of Structure (BOS)',
                                category: 'smc',
                                rawValue: { detected: true },
                                score: 88,
                                bias: 'bullish',
                                confidence: 0.9,
                                weightMultiplier: 1,
                                summary: 'bullish BOS confirmed',
                              },
                              {
                                featureId: 'order_flow.fvg',
                                name: 'Fair Value Gap (FVG)',
                                category: 'order_flow',
                                rawValue: { bullCount: 2 },
                                score: 85,
                                bias: 'bullish',
                                confidence: 0.85,
                                weightMultiplier: 1,
                                summary: '2 active bullish FVGs',
                              },
                            ],
                            overlays: [],
                            agentStatuses: [
                              { agentName: 'TrendAgent', status: 'completed', latencyMs: 1.2, signalCount: 11, lastRunAt: Date.now() },
                              { agentName: 'MarketStructureAgent', status: 'completed', latencyMs: 1.5, signalCount: 14, lastRunAt: Date.now() },
                              { agentName: 'CriticAgent', status: 'completed', latencyMs: 0.4, signalCount: 0, lastRunAt: Date.now() },
                            ],
                            reasoning: {
                              summary: `${context.symbol} (${context.timeframe}) preview: BUY bias at 84.6% weighted confidence aligned with bullish BOS and 4/4 EMA stack.`,
                              bullCase: ['EMA stack 4/4 bullish', 'Bullish BOS + active FVG support'],
                              bearCase: ['Overhead BSL liquidity cluster'],
                              invalidation: 'Invalidates on candle close below 91520.',
                              provider: 'preview',
                              model: 'offline-demo',
                              disclaimer: 'Offline preview data — start backend for live exchange feeds.',
                            },
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-slate-700"
                      >
                        Preview Offline Demo
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            {activeTab === 'overview' && analysis && (
              <>
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <span>Weighted Probability</span>
                        <button
                          onClick={() => toggleInfo('setup-prob')}
                          title="What is Weighted Probability?"
                          className="rounded-full p-0.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-0.5 text-2xl font-extrabold text-white">
                        {analysis.probability.overallConfidence.toFixed(1)}%
                      </div>
                    </div>
                    <div className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${actionColor}`}>
                      {action.replace('_', ' ')}
                    </div>
                  </div>
                  {expandedInfoId === 'setup-prob' && (
                    <div className="rounded-lg border border-sky-500/30 bg-slate-950/80 p-2 text-[10.5px] leading-relaxed text-slate-300">
                      Combines only <strong>active</strong> indicators &amp; triggered SMC/ICT signals across your Studio category weights. Untriggered pattern detectors (50) and unavailable feeds are excluded so they never dilute real market scores.
                    </div>
                  )}
                </div>

                {/* Risk Plan Grid */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
                    <div className="text-[10px] text-slate-400">Entry</div>
                    <div className="font-semibold text-sky-300">{analysis.riskPlan.suggestedEntry}</div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
                    <div className="text-[10px] text-slate-400">Stop Loss</div>
                    <div className="font-semibold text-rose-400">{analysis.riskPlan.stopLoss}</div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
                    <div className="text-[10px] text-slate-400">R:R Ratio</div>
                    <div className="font-semibold text-emerald-400">{analysis.riskPlan.riskRewardRatio}:1</div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {analysis.riskPlan.takeProfits.map((tp) => (
                    <div key={tp.level} className="rounded-lg border border-slate-800/80 bg-slate-900/40 p-2">
                      <div className="text-[10px] text-slate-400">TP{tp.level} ({tp.rr}R)</div>
                      <div className="font-medium text-emerald-300">{tp.price}</div>
                    </div>
                  ))}
                </div>

                {/* Category Scores */}
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                    <span>Category Scores</span>
                    <button
                      onClick={() => toggleInfo('setup-cats')}
                      title="How Category Scores work"
                      className="rounded-full p-0.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {expandedInfoId === 'setup-cats' && (
                    <div className="rounded-lg border border-sky-500/30 bg-slate-950/80 p-2 text-[10px] leading-relaxed text-slate-300">
                      Each category scores 0–100 from active deterministic algorithms (&gt;60 bullish, &lt;40 bearish). Categories with no live feed (e.g. News when disconnected) are automatically re-weighted out of the final confidence.
                    </div>
                  )}
                  {Object.entries(analysis.probability.categoryScores).map(([k, v]) => (
                    <div key={k} className="flex items-center gap-2 text-[11px]">
                      <span className="w-28 capitalize text-slate-400">{k.replace('_', ' ')}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full ${v >= 60 ? 'bg-emerald-500' : v <= 40 ? 'bg-rose-500' : 'bg-sky-500'}`}
                          style={{ width: `${v}%` }}
                        />
                      </div>
                      <span className="w-8 text-right font-mono text-slate-200">{v.toFixed(0)}</span>
                    </div>
                  ))}
                </div>

                {/* Futures Snapshot */}
                {analysis.futures && (
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-900/50 p-2.5 text-[11px]">
                    <div>
                      <span className="text-slate-400">Funding:</span>{' '}
                      <span className="font-mono text-amber-300">
                        {(analysis.futures.fundingRate * 100).toFixed(4)}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">OI:</span>{' '}
                      <span className="font-mono text-slate-200">{analysis.futures.openInterest.toFixed(0)}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">L/S:</span>{' '}
                      <span className="font-mono text-sky-300">{analysis.futures.longShortRatio.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {/* Natural Language AI Reasoning */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-400">
                    <span>Chief Reasoning Agent</span>
                    <span className="text-[10px] text-slate-500">{analysis.reasoning.provider}</span>
                  </div>
                  <p className="leading-relaxed text-slate-200">{analysis.reasoning.summary}</p>
                  <div className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 p-2 text-[10px] text-amber-300">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{analysis.reasoning.disclaimer}</span>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'features' && (
              <div className="space-y-2">
                <input
                  value={featureSearch}
                  onChange={(e) => setFeatureSearch(e.target.value)}
                  placeholder="Filter 140+ features (RSI, FVG, OBV, BOS...)"
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {(
                    [
                      { id: 'active', label: `Active (${activeFeatureCount})` },
                      { id: 'bullish', label: 'Bullish' },
                      { id: 'bearish', label: 'Bearish' },
                      { id: 'all', label: `All (${analysis?.features.length ?? 0})` },
                      { id: 'idle', label: 'Idle / N/A' },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      onClick={() => setFeatureFilter(pill.id)}
                      className={`rounded-md px-2 py-1 font-medium transition ${
                        featureFilter === pill.id
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5">
                  {filteredFeatures.map((f) => {
                    const state = f.signalState ?? 'active';
                    const isOpen = expandedInfoId === f.featureId;
                    return (
                      <div
                        key={f.featureId}
                        className="rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-slate-200">{f.name}</span>
                              {state !== 'active' && (
                                <span className="rounded bg-slate-800 px-1 py-0.2 text-[9px] uppercase text-slate-400">
                                  {state === 'unavailable' ? 'N/A' : 'Idle'}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[10px] text-slate-400">{f.summary}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              onClick={() => toggleInfo(f.featureId)}
                              title="What does this indicator do?"
                              className={`rounded-full p-1 transition ${
                                isOpen
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'text-slate-400 hover:bg-slate-800 hover:text-sky-300'
                              }`}
                            >
                              <Info className="h-3.5 w-3.5" />
                            </button>
                            <span
                              className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                                state !== 'active'
                                  ? 'bg-slate-800/80 text-slate-500'
                                  : f.score >= 60
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : f.score <= 40
                                      ? 'bg-rose-500/15 text-rose-400'
                                      : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {state === 'unavailable' ? '—' : f.score.toFixed(0)}
                            </span>
                          </div>
                        </div>
                        {isOpen && (
                          <div className="mt-2 rounded-md border border-sky-500/25 bg-slate-950/90 p-2 text-[10.5px] leading-relaxed text-slate-300">
                            <div>
                              <strong className="text-sky-300">Kya karta hai:</strong>{' '}
                              {f.description ?? 'Deterministic market feature extractor.'}
                            </div>
                            <div className="mt-1 text-[10px] text-slate-400">
                              Category: <span className="uppercase">{f.category}</span> · Status:{' '}
                              {state === 'active'
                                ? 'Active (included in weighted score)'
                                : state === 'idle'
                                  ? 'Idle — pattern/event not detected on current bar (excluded from score so it does not dilute real signals)'
                                  : 'Unavailable — external feed not connected (excluded from score)'}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'agents' && (
              <div className="space-y-3">
                {analysis?.graphTrace && (
                  <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-emerald-400">
                        LangGraph Trace ({analysis.graphTrace.totalDurationMs}ms)
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-amber-300">
                        Critic: {analysis.graphTrace.criticVerdict} (R{analysis.graphTrace.reflectionCount})
                      </span>
                    </div>
                    {analysis.graphTrace.ragCitations.length > 0 && (
                      <div className="text-[10px] text-sky-300">
                        RAG: {analysis.graphTrace.ragCitations.map((c) => c.title).join(' · ')}
                      </div>
                    )}
                    <div className="max-h-36 space-y-1 overflow-y-auto pt-1">
                      {analysis.graphTrace.nodes.map((n, idx) => (
                        <div
                          key={`${n.nodeId}-${idx}`}
                          className="rounded border border-slate-800/80 bg-slate-950/60 px-2 py-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-slate-200">{n.nodeId}</span>
                            <span
                              className={`text-[10px] ${
                                n.status === 'skipped'
                                  ? 'text-slate-500'
                                  : n.status === 'failed'
                                    ? 'text-rose-400'
                                    : 'text-emerald-400'
                              }`}
                            >
                              {n.status} · {n.durationMs}ms
                            </span>
                          </div>
                          {n.verboseLogs[0] && (
                            <div className="truncate text-[10px] text-slate-400">{n.verboseLogs[0]}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  {(analysis?.agentStatuses ?? []).map((a) => (
                    <div
                      key={a.agentName}
                      className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium text-slate-200">{a.agentName}</span>
                      <span className="text-slate-400">
                        {a.signalCount} sig · {a.latencyMs}ms
                      </span>
                    </div>
                  ))}
                </div>
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
                  <div className="text-[11px] font-semibold text-sky-400">Ask Chief Reasoning Agent</div>
                  <div className="max-h-32 space-y-1.5 overflow-y-auto text-[11px]">
                    {chatLog.map((m, idx) => (
                      <div
                        key={idx}
                        className={`rounded-lg p-2 ${
                          m.role === 'user' ? 'bg-sky-500/15 text-sky-200' : 'bg-slate-800 text-slate-200'
                        }`}
                      >
                        {m.text}
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Why is confidence 84%? Where is liquidity?"
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                    />
                    <button
                      onClick={() => {
                        if (!chatInput.trim()) return;
                        const q = chatInput.trim();
                        setChatLog((prev) => [...prev, { role: 'user', text: q }]);
                        setChatInput('');
                        chatMutation.mutate(q);
                      }}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-white hover:bg-emerald-500"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'studio' && (
              <div className="space-y-3">
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="text-[11px] font-semibold text-slate-300">Backend Endpoints</div>
                  <div className="space-y-1.5 text-[11px]">
                    <input
                      value={draftApiUrl}
                      onChange={(e) => setDraftApiUrl(e.target.value)}
                      placeholder="http://localhost:4000"
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono outline-none focus:border-sky-500"
                    />
                    <input
                      value={draftWsUrl}
                      onChange={(e) => setDraftWsUrl(e.target.value)}
                      placeholder="ws://localhost:4001/ws"
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono outline-none focus:border-sky-500"
                    />
                    <button
                      onClick={() => {
                        setEndpoints(draftApiUrl.trim(), draftWsUrl.trim());
                        void analysisQuery.refetch();
                        void configQuery.refetch();
                        void graphConfigQuery.refetch();
                      }}
                      className="w-full rounded-lg bg-slate-800 py-1 font-semibold text-sky-300 hover:bg-slate-700"
                    >
                      Apply &amp; Reconnect
                    </button>
                  </div>
                </div>
                {graphConfig && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-amber-400">
                        LangGraph Agents &amp; Routing
                      </span>
                      <label className="flex items-center gap-1 text-[10px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={graphConfig.fastTickSkipLlm}
                          onChange={(e) =>
                            graphConfigMutation.mutate({ fastTickSkipLlm: e.target.checked })
                          }
                          className="accent-amber-500"
                        />
                        <span>Fast Tick Mode</span>
                      </label>
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      {Object.entries(graphConfig.nodes).map(([nodeId, node]) => (
                        <div
                          key={nodeId}
                          className="flex items-center justify-between rounded px-1.5 py-1 text-[11px] hover:bg-slate-800/70"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate font-medium text-slate-200">{node.profile.name}</div>
                            <div className="truncate text-[9.5px] text-slate-400">{node.profile.role}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() =>
                                graphNodeMutation.mutate({
                                  nodeId,
                                  verbose: !node.profile.verbose,
                                })
                              }
                              className={`rounded px-1.5 py-0.5 text-[9.5px] ${
                                node.profile.verbose
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-slate-800 text-slate-500'
                              }`}
                            >
                              verbose
                            </button>
                            <input
                              type="checkbox"
                              checked={node.enabled}
                              onChange={(e) =>
                                graphNodeMutation.mutate({ nodeId, enabled: e.target.checked })
                              }
                              className="accent-emerald-500"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1 border-t border-slate-800 pt-2">
                      <div className="text-[10px] font-semibold text-slate-400">Conditional Routing Rules</div>
                      {graphConfig.rules.map((rule, rIdx) => (
                        <label
                          key={rule.id}
                          className="flex items-center justify-between text-[10.5px] text-slate-300"
                        >
                          <span className="truncate pr-2">{rule.name}</span>
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={(e) => {
                              const nextRules = graphConfig.rules.map((r, idx) =>
                                idx === rIdx ? { ...r, enabled: e.target.checked } : r,
                              );
                              graphConfigMutation.mutate({ rules: nextRules });
                            }}
                            className="accent-amber-500"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="text-[11px] font-semibold text-sky-400">
                    Add RAG Strategy Playbook
                  </div>
                  <input
                    value={ragTitle}
                    onChange={(e) => setRagTitle(e.target.value)}
                    placeholder="Playbook title (e.g. London Killzone Sweep)"
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] outline-none focus:border-sky-500"
                  />
                  <textarea
                    rows={2}
                    value={ragContent}
                    onChange={(e) => setRagContent(e.target.value)}
                    placeholder="Strategy rules for ChiefReasoningAgent RAG..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={() => {
                      if (ragTitle.trim().length >= 2 && ragContent.trim().length >= 10) {
                        ragMutation.mutate();
                      }
                    }}
                    className="w-full rounded-lg bg-sky-600 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                  >
                    {ragMutation.isPending ? 'Indexing...' : 'Save to RAG Knowledge'}
                  </button>
                </div>

                {strategyConfig && (
                  <>
                    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                      <div className="text-[11px] font-semibold text-emerald-400">
                        Live Scoring Weights (Zero-Restart)
                      </div>
                      {(Object.keys(strategyConfig.weights) as ScoringDimension[]).map((dim) => (
                        <div key={dim} className="flex items-center gap-2 text-[11px]">
                          <span className="w-28 capitalize text-slate-300">{dim.replace('_', ' ')}</span>
                          <input
                            type="range"
                            min={0}
                            max={50}
                            value={strategyConfig.weights[dim]}
                            onChange={(e) => {
                              const next = {
                                ...strategyConfig.weights,
                                [dim]: Number(e.target.value),
                              };
                              setStrategyConfig({ ...strategyConfig, weights: next });
                              weightsMutation.mutate(next);
                            }}
                            className="flex-1 accent-emerald-500"
                          />
                          <span className="w-8 text-right font-mono">{strategyConfig.weights[dim]}%</span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                      <div className="text-[11px] font-semibold text-slate-300">Algorithm Toggles</div>
                      <div className="max-h-36 space-y-1 overflow-y-auto">
                        {(configQuery.data?.plugins ?? []).slice(0, 30).map((p) => {
                          const enabled = strategyConfig.algorithms[p.id]?.enabled ?? true;
                          return (
                            <label
                              key={p.id}
                              className="flex items-center justify-between rounded px-1.5 py-1 text-[11px] hover:bg-slate-800/70"
                            >
                              <span className="truncate pr-2">{p.name}</span>
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={(e) =>
                                  algoMutation.mutate({ id: p.id, enabled: e.target.checked })
                                }
                                className="accent-emerald-500"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                  <div className="text-[11px] font-semibold text-sky-400">Overlay Layers &amp; Colors</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(Object.keys(layers) as Array<keyof typeof layers>).map((k) => (
                      <label key={k} className="flex items-center gap-1.5 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={layers[k]}
                          onChange={() => toggleLayer(k)}
                          className="accent-sky-500"
                        />
                        <span className="capitalize">{k}</span>
                      </label>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {(Object.keys(layerColors) as Array<keyof typeof layerColors>).map((c) => (
                      <label key={c} className="flex flex-col items-center gap-1 text-[10px] capitalize">
                        <input
                          type="color"
                          value={layerColors[c]}
                          onChange={(e) => setLayerColor(c, e.target.value)}
                          className="h-6 w-8 cursor-pointer rounded bg-transparent"
                        />
                        <span>{c}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'backtest' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => backtestMutation.mutate()}
                    disabled={backtestMutation.isPending}
                    className="flex-1 rounded-xl bg-emerald-600 py-2 font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {backtestMutation.isPending
                      ? 'Simulating 600 Historical Bars...'
                      : `Run Backtest (${context.symbol} · ${context.timeframe})`}
                  </button>
                  <button
                    onClick={() => toggleInfo('backtest-info')}
                    title="How Backtesting works"
                    className="rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 hover:text-sky-300"
                  >
                    <Info className="h-4 w-4" />
                  </button>
                </div>
                {expandedInfoId === 'backtest-info' && (
                  <div className="rounded-lg border border-sky-500/30 bg-slate-900/80 p-2.5 text-[10.5px] leading-relaxed text-slate-300">
                    Replays up to 600 real historical exchange candles bar-by-bar through the deterministic LangGraph + Probability Engine (with 200-bar warm-up) and simulates Stop-Loss / Take-Profit exits without lookahead bias.
                  </div>
                )}
                {backtestMutation.data && (
                  <>
                    <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-[10.5px]">
                      <span className="text-slate-400">
                        Source:{' '}
                        <strong
                          className={
                            backtestMutation.data.dataSource === 'live_exchange'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }
                        >
                          {backtestMutation.data.dataSource === 'live_exchange'
                            ? 'Live Exchange History'
                            : 'Fallback History'}
                        </strong>
                      </span>
                      <span className="text-slate-400">
                        {backtestMutation.data.candleCount ?? 0} candles
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(backtestMutation.data.metrics).map(([k, v]) => (
                        <div key={k} className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
                          <div className="text-[10px] capitalize text-slate-400">
                            {k.replace(/([A-Z])/g, ' $1')}
                          </div>
                          <div className="font-mono text-sm font-bold text-emerald-300">{String(v)}</div>
                        </div>
                      ))}
                    </div>
                    {backtestMutation.data.trades && backtestMutation.data.trades.length > 0 && (
                      <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
                        <div className="text-[11px] font-semibold text-slate-300">
                          Recent Simulated Trades ({backtestMutation.data.trades.length})
                        </div>
                        <div className="max-h-36 space-y-1 overflow-y-auto text-[10.5px]">
                          {backtestMutation.data.trades
                            .slice()
                            .reverse()
                            .map((t, idx) => (
                              <div
                                key={idx}
                                className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1"
                              >
                                <span
                                  className={`font-bold uppercase ${
                                    t.side === 'long' ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {t.side}
                                </span>
                                <span className="font-mono text-slate-300">
                                  {t.entryPrice} → {t.exitPrice}
                                </span>
                                <span
                                  className={`font-mono font-bold ${
                                    t.outcome === 'win' ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {t.pnlPct >= 0 ? '+' : ''}
                                  {t.pnlPct}%
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </motion.div>
  );
};
