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
