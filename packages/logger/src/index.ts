import pino from 'pino';
import { Registry, collectDefaultMetrics, Counter, Histogram } from 'prom-client';

export function createLogger(service: string, level = process.env.LOG_LEVEL ?? 'info') {
  return pino({
    name: service,
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export type AppLogger = ReturnType<typeof createLogger>;

export interface ServiceMetrics {
  registry: Registry;
  eventsProcessed: Counter<'service' | 'event'>;
  latencyHistogram: Histogram<'service' | 'operation'>;
}

export function createServiceMetrics(service: string): ServiceMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });

  const eventsProcessed = new Counter({
    name: 'trading_agent_events_total',
    help: 'Total events processed by the service',
    labelNames: ['service', 'event'] as const,
    registers: [registry],
  });

  const latencyHistogram = new Histogram({
    name: 'trading_agent_operation_duration_ms',
    help: 'Operation latency in milliseconds',
    labelNames: ['service', 'operation'] as const,
    buckets: [1, 5, 15, 50, 100, 250, 500, 1000, 2500],
    registers: [registry],
  });

  return { registry, eventsProcessed, latencyHistogram };
}
