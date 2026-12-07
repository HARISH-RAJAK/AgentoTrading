-- TimescaleDB optional extension (graceful fallback on vanilla PostgreSQL)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'TimescaleDB extension not installed; continuing with standard PostgreSQL tables.';
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'trader' CHECK (role IN ('admin', 'trader', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS strategy_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  config_json JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ohlcv_candles (
  exchange TEXT NOT NULL,
  market_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  open DOUBLE PRECISION NOT NULL,
  high DOUBLE PRECISION NOT NULL,
  low DOUBLE PRECISION NOT NULL,
  close DOUBLE PRECISION NOT NULL,
  volume DOUBLE PRECISION NOT NULL,
  taker_buy_volume DOUBLE PRECISION,
  PRIMARY KEY (exchange, market_type, symbol, timeframe, ts)
);

CREATE INDEX IF NOT EXISTS idx_ohlcv_lookup
  ON ohlcv_candles (exchange, market_type, symbol, timeframe, ts DESC);

DO $$
BEGIN
  PERFORM create_hypertable('ohlcv_candles', 'ts', if_not_exists => TRUE);
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Skipping hypertable conversion for ohlcv_candles.';
END
$$;

CREATE TABLE IF NOT EXISTS recommendations (
  id UUID PRIMARY KEY,
  exchange TEXT NOT NULL,
  market_type TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  action TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  entry_price DOUBLE PRECISION NOT NULL,
  stop_loss DOUBLE PRECISION NOT NULL,
  take_profits JSONB NOT NULL,
  risk_reward_ratio DOUBLE PRECISION NOT NULL,
  category_scores JSONB NOT NULL,
  feature_vector JSONB NOT NULL,
  reasoning JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recommendations_symbol_time
  ON recommendations (exchange, symbol, timeframe, created_at DESC);

CREATE TABLE IF NOT EXISTS trade_outcomes (
  id UUID PRIMARY KEY,
  recommendation_id UUID REFERENCES recommendations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'tp_hit', 'sl_hit', 'expired', 'closed')),
  realized_rr DOUBLE PRECISION,
  pnl_pct DOUBLE PRECISION,
  mfe_pct DOUBLE PRECISION,
  mae_pct DOUBLE PRECISION,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backtest_runs (
  id UUID PRIMARY KEY,
  exchange TEXT NOT NULL,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  start_ts TIMESTAMPTZ NOT NULL,
  end_ts TIMESTAMPTZ NOT NULL,
  config_snapshot JSONB NOT NULL,
  metrics JSONB NOT NULL,
  trades JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- pgvector optional extension for RAG knowledge & semantic long-term memory
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS vector;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pgvector extension not installed; using JSONB/lexicon RAG fallback.';
END
$$;

CREATE TABLE IF NOT EXISTS graph_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  config_json JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY,
  domain TEXT NOT NULL,
  title TEXT NOT NULL,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  content TEXT NOT NULL,
  embedding_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_domain ON knowledge_chunks (domain);

CREATE TABLE IF NOT EXISTS memory_lessons (
  id UUID PRIMARY KEY,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  regime TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'breakeven')),
  realized_rr DOUBLE PRECISION NOT NULL DEFAULT 0,
  lesson TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_lessons_symbol ON memory_lessons (symbol, timeframe, created_at DESC);

CREATE TABLE IF NOT EXISTS execution_traces (
  run_id UUID PRIMARY KEY,
  thread_id TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  reflection_count INT NOT NULL DEFAULT 0,
  critic_verdict TEXT NOT NULL,
  total_duration_ms DOUBLE PRECISION NOT NULL,
  trace_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_execution_traces_thread ON execution_traces (thread_id, created_at DESC);
