import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssistantPanel } from './panel/AssistantPanel';
import { ChartOverlayCanvas } from './overlay/ChartOverlayCanvas';
import './styles/index.css';

const queryClient = new QueryClient();

const StandaloneApp: React.FC = () => {
  return (
    <div className="relative min-h-screen w-full bg-slate-950 p-4">
      <div className="mb-3 text-xs text-slate-400">
        ApexAI Standalone Preview · Load built <code className="text-sky-400">dist/</code> in Chrome for Binance, Bybit, OKX &amp; TradingView overlay injection.
      </div>
      <ChartOverlayCanvas width={760} height={420} top={48} left={16} />
      <AssistantPanel />
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <StandaloneApp />
    </QueryClientProvider>
  </React.StrictMode>,
);
