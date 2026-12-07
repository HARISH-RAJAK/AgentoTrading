import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssistantPanel } from './panel/AssistantPanel';
import { detectChartContextFromDocument } from './content/detectors';
import { useTradingStore } from './store/useTradingStore';
import './styles/index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

class PopupErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: Error) {
    return { error: err.message || 'Unexpected UI error' };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-950 p-6 text-center text-xs text-rose-300">
          <div className="mb-2 text-sm font-bold text-rose-400">ApexAI UI Error</div>
          <div className="rounded bg-slate-900 p-3 font-mono text-[11px]">{this.state.error}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

const PopupApp: React.FC = () => {
  const setContext = useTradingStore((s) => s.setContext);

  useEffect(() => {
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const rawUrl = tabs?.[0]?.url;
          if (!rawUrl) return;
          try {
            const url = new URL(rawUrl);
            if (
              url.hostname.includes('binance.com') ||
              url.hostname.includes('bybit.com') ||
              url.hostname.includes('okx.com') ||
              url.hostname.includes('tradingview.com')
            ) {
              const detected = detectChartContextFromDocument(document, url as unknown as Location);
              setContext({
                exchange: detected.exchange,
                marketType: detected.marketType,
                symbol: detected.symbol,
                timeframe: detected.timeframe,
              });
            }
          } catch {
            // Ignore non-http URLs
          }
        });
      }
    } catch {
      // Ignore outside extension context
    }
  }, [setContext]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <AssistantPanel mode="popup" />
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PopupErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <PopupApp />
      </QueryClientProvider>
    </PopupErrorBoundary>
  </React.StrictMode>,
);
