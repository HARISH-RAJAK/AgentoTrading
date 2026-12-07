import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { OverlayPrimitive } from '@trading-agent/shared-types';
import { useTradingStore } from '../store/useTradingStore';

interface ChartOverlayProps {
  width: number;
  height: number;
  top?: number;
  left?: number;
}

export const ChartOverlayCanvas: React.FC<ChartOverlayProps> = ({
  width,
  height,
  top = 0,
  left = 0,
}) => {
  const analysis = useTradingStore((s) => s.analysis);
  const overlaysEnabled = useTradingStore((s) => s.overlaysEnabled);
  const layers = useTradingStore((s) => s.layers);
  const layerColors = useTradingStore((s) => s.layerColors);

  const activeOverlays = useMemo(() => {
    if (!analysis || !overlaysEnabled) return [];
    return analysis.overlays.filter((o) => {
      if (o.invalidated) return false;
      if (o.kind === 'trendline' && !layers.trendlines) return false;
      if (o.kind === 'zone' && !layers.zones) return false;
      if (o.kind === 'horizontal_line' && !layers.liquidity) return false;
      if ((o.kind === 'marker' || o.kind === 'label' || o.kind === 'arrow') && !layers.markers)
        return false;
      if (o.kind === 'trade_setup' && !layers.tradeSetup) return false;
      return true;
    });
  }, [analysis, overlaysEnabled, layers]);

  const bounds = useMemo(() => {
    if (!analysis) return { minP: 0, maxP: 100, minT: 0, maxT: 1 };
    const prices: number[] = [analysis.currentPrice];
    const times: number[] = [analysis.timestamp];
    for (const o of activeOverlays) {
      if (o.kind === 'horizontal_line') prices.push(o.price);
      if (o.kind === 'zone') {
        prices.push(o.topPrice, o.bottomPrice);
        times.push(o.startTime, o.endTime);
      }
      if (o.kind === 'trendline') {
        prices.push(o.startPrice, o.endPrice);
        times.push(o.startTime, o.endTime);
      }
      if (o.kind === 'trade_setup') {
        prices.push(o.entryPrice, o.stopLossPrice, ...o.takeProfitPrices);
      }
      if (o.kind === 'marker' || o.kind === 'label' || o.kind === 'arrow') {
        prices.push(o.price);
        times.push(o.time);
      }
    }
    const rawMinP = Math.min(...prices);
    const rawMaxP = Math.max(...prices);
    const padP = Math.max((rawMaxP - rawMinP) * 0.12, analysis.currentPrice * 0.005);
    const rawMinT = Math.min(...times);
    const rawMaxT = Math.max(...times);
    return {
      minP: rawMinP - padP,
      maxP: rawMaxP + padP,
      minT: rawMinT,
      maxT: rawMaxT === rawMinT ? rawMinT + 60_000 : rawMaxT,
    };
  }, [analysis, activeOverlays]);

  if (!analysis || !overlaysEnabled || width <= 0 || height <= 0) return null;

  const mapY = (price: number) => {
    const ratio = (price - bounds.minP) / Math.max(1e-9, bounds.maxP - bounds.minP);
    return height - ratio * (height - 40) - 20;
  };

  const mapX = (time: number) => {
    const ratio = (time - bounds.minT) / Math.max(1, bounds.maxT - bounds.minT);
    return 40 + ratio * (width - 140);
  };

  const resolveColor = (o: OverlayPrimitive) => {
    if (o.kind === 'zone' && o.zoneType === 'fvg') return layerColors.fvg;
    if (o.kind === 'horizontal_line') return layerColors.liquidity;
    if (o.color === '#10b981' || o.color === '#22c55e') return layerColors.bullish;
    if (o.color === '#ef4444' || o.color === '#f43f5e') return layerColors.bearish;
    return o.color;
  };

  return (
    <div
      style={{
        position: 'fixed',
        top,
        left,
        width,
        height,
        pointerEvents: 'none',
        zIndex: 2147483640,
      }}
    >
      <svg width={width} height={height} className="overflow-visible">
        <AnimatePresence>
          {activeOverlays.map((o) => {
            const color = resolveColor(o);
            if (o.kind === 'zone') {
              const x1 = mapX(o.startTime);
              const x2 = Math.max(x1 + 30, mapX(o.endTime));
              const y1 = mapY(o.topPrice);
              const y2 = Math.max(y1 + 6, mapY(o.bottomPrice));
              return (
                <motion.g
                  key={o.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25 }}
                >
                  <rect
                    x={x1}
                    y={y1}
                    width={x2 - x1}
                    height={y2 - y1}
                    fill={color}
                    fillOpacity={o.opacity ?? 0.18}
                    stroke={color}
                    strokeWidth={1}
                    strokeOpacity={0.7}
                    rx={2}
                  />
                  {o.label && (
                    <text x={x1 + 4} y={y1 + 11} fill={color} fontSize={10} fontWeight={600}>
                      {o.label}
                    </text>
                  )}
                </motion.g>
              );
            }

            if (o.kind === 'trendline') {
              return (
                <motion.line
                  key={o.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: o.opacity ?? 0.85 }}
                  exit={{ opacity: 0 }}
                  x1={mapX(o.startTime)}
                  y1={mapY(o.startPrice)}
                  x2={mapX(o.endTime)}
                  y2={mapY(o.endPrice)}
                  stroke={color}
                  strokeWidth={1.8}
                  strokeDasharray={o.dashed ? '5 4' : undefined}
                />
              );
            }

            if (o.kind === 'horizontal_line') {
              const y = mapY(o.price);
              return (
                <g key={o.id}>
                  <line
                    x1={20}
                    y1={y}
                    x2={width - 80}
                    y2={y}
                    stroke={color}
                    strokeWidth={1.2}
                    strokeDasharray={o.dashed ? '6 4' : undefined}
                    strokeOpacity={o.opacity ?? 0.75}
                  />
                  {o.label && (
                    <text x={24} y={y - 4} fill={color} fontSize={10} fontWeight={600}>
                      {o.label} ({o.price.toFixed(2)})
                    </text>
                  )}
                </g>
              );
            }

            if (o.kind === 'trade_setup') {
              const yEntry = mapY(o.entryPrice);
              const ySl = mapY(o.stopLossPrice);
              return (
                <g key={o.id}>
                  <line x1={width * 0.45} y1={yEntry} x2={width - 70} y2={yEntry} stroke="#38bdf8" strokeWidth={1.5} />
                  <text x={width - 175} y={yEntry - 4} fill="#38bdf8" fontSize={10} fontWeight={700}>
                    ENTRY {o.entryPrice}
                  </text>
                  <line x1={width * 0.45} y1={ySl} x2={width - 70} y2={ySl} stroke="#ef4444" strokeWidth={1.5} strokeDasharray="4 3" />
                  <text x={width - 175} y={ySl - 4} fill="#ef4444" fontSize={10} fontWeight={700}>
                    SL {o.stopLossPrice}
                  </text>
                  {o.takeProfitPrices.map((tp, idx) => {
                    const yTp = mapY(tp);
                    return (
                      <g key={`${o.id}-tp-${idx}`}>
                        <line x1={width * 0.45} y1={yTp} x2={width - 70} y2={yTp} stroke="#10b981" strokeWidth={1.3} strokeDasharray="4 3" />
                        <text x={width - 175} y={yTp - 4} fill="#10b981" fontSize={10} fontWeight={700}>
                          TP{idx + 1} {tp}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            }

            if (o.kind === 'marker' || o.kind === 'label' || o.kind === 'arrow') {
              const x = mapX(o.time);
              const y = mapY(o.price);
              const text = o.kind === 'arrow' ? (o.direction === 'up' ? '▲ BUY' : '▼ SELL') : o.text;
              return (
                <g key={o.id} transform={`translate(${x}, ${y})`}>
                  <rect x={-26} y={-10} width={52} height={16} rx={4} fill="#0f172a" fillOpacity={0.85} stroke={color} strokeWidth={1} />
                  <text x={0} y={2} textAnchor="middle" fill={color} fontSize={9.5} fontWeight={700}>
                    {text}
                  </text>
                </g>
              );
            }

            return null;
          })}
        </AnimatePresence>
      </svg>
    </div>
  );
};
