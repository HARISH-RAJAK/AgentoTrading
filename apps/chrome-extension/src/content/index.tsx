import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssistantPanel } from '../panel/AssistantPanel';
import { ChartOverlayCanvas } from '../overlay/ChartOverlayCanvas';
import { detectChartContextFromDocument } from './detectors';
import { useTradingStore } from '../store/useTradingStore';
import cssText from '../styles/index.css?inline';

const queryClient = new QueryClient();

const ContentApp: React.FC = () => {
  const setContext = useTradingStore((s) => s.setContext);
  const chartRect = useTradingStore((s) => s.context.chartRect);

  useEffect(() => {
    const sync = () => {
      const detected = detectChartContextFromDocument(document, window.location);
      setContext(detected);
    };
    sync();
    const timer = window.setInterval(sync, 2000);
    window.addEventListener('resize', sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', sync);
    };
  }, [setContext]);

  return (
    <>
      {chartRect && (
        <ChartOverlayCanvas
          top={chartRect.top}
          left={chartRect.left}
          width={chartRect.width}
          height={chartRect.height}
        />
      )}
      <AssistantPanel />
    </>
  );
};

function mountExtension() {
  const hostId = 'apex-ai-trading-extension-root';
  if (document.getElementById(hostId)) return;

  const host = document.createElement('div');
  host.id = hostId;
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = cssText;
  shadow.appendChild(style);

  const appRoot = document.createElement('div');
  shadow.appendChild(appRoot);

  createRoot(appRoot).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ContentApp />
      </QueryClientProvider>
    </React.StrictMode>,
  );
}

mountExtension();
