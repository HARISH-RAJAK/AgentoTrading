# Implementation Plan: Multi-Agent AI Trading Assistant (Chrome Extension + Microservices Backend)

> **Status:** Draft for User Review & Approval  
> **Source Specification:** [plan.txt](file:///C:/Users/HP/Desktop/Harish/Trading%20With%20Agent/plan.txt)  
> **Scope:** Full architecture, monorepo layout, deterministic 100+ algorithm & feature engine, dynamic probability engine, multi-agent event-driven microservices, Chrome Extension UI & transparent chart overlay engine, historical backtesting/learning pipeline, and phased execution roadmap.

---

## 1. Architectural Principles & Core Design

1. **Strict Separation of Math and Reasoning:**
   - All market calculations (indicators, SMC, ICT, volume, risk, probability) are executed by **deterministic TypeScript/Python algorithms**.
   - The **Chief Reasoning Agent (LLM)** never performs numerical calculations; it receives verified, structured feature vectors, category scores, probability outputs, and risk metrics to synthesize natural-language explanations, trade plans, and interactive Q&A.
2. **Probabilistic, Non-Deterministic-Promise Framing:**
   - The system never claims certainty or guaranteed profits. Every recommendation includes probability confidence (`0–100%`), risk-reward ratio, invalidation levels, and setup-quality filtering.
3. **Event-Driven Microservices (Low Latency):**
   - Services communicate asynchronously via **Redis Streams / Pub-Sub** and **BullMQ** queues rather than blocking synchronous HTTP calls on the hot path.
4. **Dynamic Runtime Configuration & Plugin Extensibility:**
   - Algorithm toggles, indicator parameters, thresholds, confidence multipliers, priorities, and category weights are stored in **PostgreSQL** and hot-cached in **Redis**. Updates from the Admin/Extension UI propagate immediately via Pub/Sub with zero restarts.
   - New algorithms implement a standardized `AlgorithmPlugin` interface and auto-register into the Feature Engine without modifying core agent code.
5. **Zero-Scrape Live Market Data:**
   - Content scripts on **Binance, Bybit, OKX, and TradingView** detect only the active exchange, symbol, market type (`spot`/`futures`), and timeframe from URL/DOM state, while all live candles, order flow, and derivatives data stream over **official exchange WebSocket APIs** through the backend.

---

## 2. High-Level System Architecture

```mermaid
flowchart LR
    subgraph EXT["Chrome Extension (Vite + React + TS)"]
        CS["Exchange Detector\n(Binance/Bybit/OKX/TV)"]
        UI["Floating AI Panel\n(Zustand + React Query + Framer)"]
        OV["Transparent Chart Overlay\n(Canvas / SVG Engine)"]
    end

    subgraph GW["Gateway Layer"]
        API["API Gateway\n(Express + JWT + RBAC)"]
        WS["WebSocket Gateway\n(Live Push + Subscriptions)"]
    end

    subgraph DATA["Data & Queues"]
        MDS["Market Data Service\n(Official WS Connectors)"]
        RED[("Redis\nStreams / PubSub / Cache")]
        PG[("PostgreSQL + TimescaleDB\nOHLCV / Configs / Outcomes")]
        BMQ["BullMQ Workers\n(Backtest / Learning / News)"]
    end

    subgraph AI["Deterministic Multi-Agent & AI Layer"]
        AG["Specialized Agents\n(Structure, SMC, ICT, Volume,\nTrend, Momentum, Risk, MTF...)"]
        FE["Feature Engine\n(100+ Algorithm Plugins)"]
        PE["Probability Engine\n(Dynamic Weighted Scoring)"]
        ML["Optional ML Service\n(XGBoost/LightGBM/LSTM)"]
        LLM["Chief Reasoning Agent\n(OpenAI/Qwen/Llama/DeepSeek)"]
    end

    CS --> UI
    UI <--> API
    UI <--> WS
    WS --> OV

    MDS --> RED
    MDS --> PG
    RED --> AG
    AG --> FE
    FE --> PE
    ML --> PE
    PE --> LLM
    PE --> WS
    LLM --> WS
    API <--> PG
    API <--> RED
    BMQ <--> PG
    BMQ <--> RED
```

---

## 3. Monorepo & Folder Structure

Managed via `pnpm` workspaces + `Turborepo` for fast incremental builds, shared TypeScript types, and unified linting/testing:

```text
trading-with-agent/
├── apps/
│   ├── chrome-extension/              # Vite + React + TS (Manifest V3)
│   │   ├── src/
│   │   │   ├── background/            # Service worker, WS relay, auth token mgmt
│   │   │   ├── content/               # Site detectors (Binance, Bybit, OKX, TradingView)
│   │   │   ├── overlay/               # Transparent chart overlay engine (Canvas/SVG + coordinates)
│   │   │   ├── panel/                 # Floating draggable/collapsible AI assistant UI
│   │   │   ├── store/                 # Zustand stores (market, overlays, weights, UI prefs)
│   │   │   ├── api/                   # React Query hooks & typed API/WS clients
│   │   │   └── styles/                # Tailwind CSS dark trading theme
│   │   └── manifest.json
│   ├── api-gateway/                   # Express REST API, JWT/RBAC, rate-limiting, OpenAPI docs
│   ├── ws-gateway/                    # Real-time WebSocket fan-out & room subscriptions
│   ├── market-data-service/           # Official WS & REST historical ingestion (Binance/Bybit/OKX)
│   ├── ai-orchestrator/               # Deterministic agents, Feature Engine, Probability Engine
│   ├── worker-service/                # BullMQ workers (backtesting, Learning Agent, sentiment)
│   ├── llm-service/                   # Pluggable LLM gateway (OpenAI, Qwen, Llama, DeepSeek)
│   └── ml-service/                    # Optional Python FastAPI service (XGBoost/LightGBM/PyTorch)
├── packages/
│   ├── shared-types/                  # Zod schemas, DTOs, Event contracts, Overlay primitives
│   ├── math-core/                     # Pure deterministic indicator & geometry math primitives
│   ├── algorithm-plugins/             # 100+ modular algorithms across all 15 categories
│   ├── config/                        # Env validation, dynamic Redis/PG config loader
│   ├── logger/                        # Structured Pino logger + OpenTelemetry context
│   └── database/                      # Prisma/Drizzle migrations, TimescaleDB schemas, seeds
├── infra/
│   ├── docker/                        # Dockerfiles per service
│   ├── prometheus/                    # Scrape configs & alert rules
│   ├── grafana/                       # Prebuilt dashboards (latency, agent throughput, PnL)
│   └── otel/                          # OpenTelemetry collector config
├── docker-compose.yml                 # Local & production-ready full stack orchestration
├── turbo.json
├── pnpm-workspace.yaml
└── .github/workflows/                 # CI/CD (lint, typecheck, unit/integration tests, docker build)
```

---

## 4. Chrome Extension Architecture (`apps/chrome-extension`)

### 4.1 Exchange & Chart Context Detection (`content/detectors/`)
- **Adapters per Platform:** `BinanceDetector`, `BybitDetector`, `OKXDetector`, `TradingViewDetector`.
- **Detected Metadata:**
  - `exchange`: `'binance' | 'bybit' | 'okx' | 'tradingview'`
  - `marketType`: `'spot' | 'futures'`
  - `symbol`: normalized pair (e.g., `BTCUSDT`, `ETHUSDT`)
  - `timeframe`: normalized interval (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, etc.)
  - `chartBounds`: DOM bounding box of the active chart canvas (`ResizeObserver` + `MutationObserver`) for accurate overlay alignment.
- Uses URL + lightweight DOM attribute observers only for pair/timeframe/bounds detection—never scrapes prices or indicators.

### 4.2 Transparent Chart Overlay Engine (`overlay/`)
- **Isolation:** Renders inside a `pointer-events: none` Shadow DOM container layered directly over the chart canvas, preserving 100% native chart interaction (zoom, pan, crosshair).
- **Supported Primitives (Driven by `Chart Drawing Agent`):**
  - Trendlines & Channels
  - Support / Resistance & Pivot levels
  - Supply & Demand Zones, Order Blocks (Bullish/Bearish/Breaker/Mitigation), FVGs & Inverse FVGs
  - Liquidity Areas (BSL, SSL, Equal Highs/Lows, Sweeps)
  - Structure Markers (`BOS`, `CHOCH`, `MSS`, `HH/HL/LH/LL`)
  - Trade Setup Drawings: Entry line, Stop-Loss line, TP1/TP2/TP3 zones, Buy/Sell arrows, confidence & R:R badges
- **Lifecycle & Smart Invalidation:**
  - Smooth `requestAnimationFrame` + Framer Motion / Canvas transitions as new candles arrive.
  - Auto-fades or removes mitigated FVGs, broken Order Blocks, or invalidated setups in real time.
  - Coordinate synchronization using time-price mapping + visible chart price/time viewport estimation with manual/auto calibration fallback.

### 4.3 Floating AI Assistant Panel (`panel/`)
- **UX & Controls:** Draggable, collapsible, snap-to-edge dark trading UI (`Tailwind CSS` + `Framer Motion`), keyboard shortcuts (`Alt+A` toggle panel, `Alt+O` toggle overlays, `Alt+R` refresh analysis).
- **Views / Tabs:**
  1. **Overview & Trade Setup:** Overall Weighted Confidence (`0–100%`), Recommendation (`STRONG BUY / BUY / NEUTRAL / SELL / STRONG SELL`), Suggested Entry, Stop Loss, TP1/TP2/TP3, Risk-Reward Ratio, Position Size calculator, and Chief Reasoning Agent natural-language brief.
  2. **Category & Feature Breakdown:** Live scores for all weighted categories, top contributing features (feature importance), and individual outputs across the 100+ algorithms.
  3. **Agents & Reasoning Chain:** Live status/latency of each agent, structured reasoning trace, and interactive AI Chat (powered by LLM + live feature context).
  4. **Settings & Strategy Studio (Real-Time Admin):** Edit category weights, enable/disable individual algorithms, tune thresholds/multipliers/indicator periods, customize overlay colors & visibility, and save presets directly to backend (PostgreSQL + Redis).
  5. **Decision History & Learning Stats:** Past recommendations, live outcome tracking, win rate, Sharpe ratio, max drawdown, precision/recall.

---

## 5. Multi-Agent System & Event Pipeline (`apps/ai-orchestrator`)

Every specialized agent subscribes to market data / derived events on Redis Streams, runs deterministic computations, and emits structured `AgentSignal` events to the **Feature Aggregator**.

| Agent | Responsibility | Primary Outputs |
|---|---|---|
| **Market Data Agent** | Normalizes live WS ticks, multi-TF OHLCV, orderbook/trades, futures metrics | `MarketSnapshotEvent` |
| **Trend Agent** | Evaluates directional bias & trend strength across MAs & trend systems | `trend_score`, direction, regime |
| **Momentum Agent** | Evaluates velocity, overbought/oversold, divergences | `momentum_score`, divergence flags |
| **Volume Analysis Agent** | Analyzes participation, delta, OBV, CMF, Volume Profile (POC/VAH/VAL) | `volume_score`, `volume_confirmation` |
| **Volatility Agent** | Measures expansion/squeeze, ATR regimes, choppiness | `volatility_regime`, `atr_pct` |
| **Market Structure Agent** | Detects swings (`HH/HL/LH/LL`), `BOS`, `CHOCH`, `MSS` | `market_structure_score`, structural breaks |
| **SMC Agent** | Detects Equal Highs/Lows, BSL/SSL, Internal/External liquidity, sweeps, Premium/Discount/Equilibrium | `liquidity_score`, sweep alerts |
| **ICT / Order Flow Agent** | Detects Bullish/Bearish OBs, Breaker/Mitigation blocks, FVG, IFVG, BPR, Rejection blocks | `order_flow_score`, `fvg_strength`, active zones |
| **S/R & Pattern Agent** | Swing S/R, Pivots, Fibonacci, Channels, Chart Patterns, Candlestick patterns | `sr_score`, `pattern_signals` |
| **Multi-Timeframe (MTF) Agent** | Cross-checks HTF bias vs LTF entry alignment & fractal MTF BOS | `mtf_alignment_score` |
| **Futures Data Agent** | Evaluates Open Interest, Funding Rate, L/S ratio, Liquidation levels, Taker ratio, Basis | `futures_score`, crowding risk |
| **Risk Management Agent** | Computes Position Size, Kelly/Fixed Fractional, ATR SL, TP ladder, R:R, Max Drawdown guard | `risk_score`, `sl`, `tp[]`, `position_size` |
| **News & Sentiment / Macro Agent** | Fear & Greed, Economic Calendar, News/Social sentiment, Whale & Stablecoin flows | `news_score`, event risk flags |
| **Backtesting Agent** | Replays historical candles through the exact Feature + Probability pipeline | `BacktestReport` |
| **Learning Agent** | Tracks recommendation outcomes vs actual price path; updates performance metrics & calibration | `win_rate`, `sharpe`, weight suggestions |
| **Chart Drawing Agent** | Converts active zones, levels, entries/SL/TP into overlay primitives + invalidation rules | `OverlayStateDiff` |
| **Execution Agent** | Paper-trading engine & pluggable exchange order execution interface (API key vault, dry-run/guardrails) | `ExecutionResult` |
| **Chief Reasoning Agent (LLM)** | Consumes Feature Vector + Probability Output + Risk Plan to generate human-readable reasoning & answer user questions | `ReasoningReport`, chat responses |

---

## 6. Algorithm Plugin Architecture & All 15 Categories (100+ Features)

### 6.1 Plugin Contract (`packages/algorithm-plugins`)
Every algorithm implements a uniform interface:

```ts
export interface AlgorithmPlugin<TParams = Record<string, number | boolean | string>> {
  id: string;                  // e.g. "trend.ema_ribbon"
  name: string;
  category: AlgorithmCategory; // One of the 15 categories
  defaultParams: TParams;
  evaluate(ctx: MarketContext, params: TParams, config: PluginRuntimeConfig): FeatureOutput;
}

export interface FeatureOutput {
  featureId: string;
  category: AlgorithmCategory;
  rawValue: number | Record<string, number>;
  score: number;               // Normalized 0..100
  bias: 'bullish' | 'bearish' | 'neutral';
  confidence: number;          // 0..1
  weightMultiplier: number;    // From dynamic runtime config
  metadata?: Record<string, unknown>;
}
```

### 6.2 Complete Coverage of the 15 Categories
1. **Trend Detection:** EMA (20, 50, 100, 200), SMA, VWMA, HMA (Hull), WMA, KAMA (Kaufman Adaptive), SuperTrend, ADX, Aroon Indicator, Ichimoku Cloud, Parabolic SAR.
2. **Momentum Analysis:** RSI, Stochastic RSI, MACD, CCI, ROC, Momentum Oscillator, TRIX, Awesome Oscillator, PPO, Detrended Price Oscillator (DPO).
3. **Volume Analysis:** OBV, CMF (Chaikin Money Flow), VWAP, Volume Profile (POC/VAH/VAL), Volume Delta, MFI (Money Flow Index), Ease of Movement (EOM), Accumulation/Distribution, PVT (Price Volume Trend).
4. **Volatility:** ATR, Bollinger Bands, Keltner Channel, Donchian Channel, Standard Deviation, Historical Volatility, Choppiness Index.
5. **Smart Money Concepts (SMC):** Market Structure (`HH`, `HL`, `LH`, `LL`), `BOS`, `CHOCH`, `MSS`, Liquidity Grab, Equal Highs, Equal Lows, Buy-Side Liquidity (BSL), Sell-Side Liquidity (SSL), Internal Liquidity, External Liquidity, Premium Zone, Discount Zone, Equilibrium.
6. **Order Flow / Institutional Concepts:** Bullish Order Block, Bearish Order Block, Breaker Block, Mitigation Block, Fair Value Gap (FVG), Inverse FVG, Imbalance, Balanced Price Range (BPR), Rejection Block, Volume Imbalance.
7. **Support / Resistance:** Swing High, Swing Low, Pivot Points (Standard/Fib/Camarilla), Fibonacci Retracement, Fibonacci Extension, Trendline Detection, Dynamic Support, Dynamic Resistance, Channel Detection.
8. **Candlestick Recognition:** Engulfing, Pin Bar, Hammer, Shooting Star, Doji, Morning Star, Evening Star, Three White Soldiers, Three Black Crows, Harami, Tweezer Top, Tweezer Bottom.
9. **Market Statistics:** ATR %, Daily Range, Weekly Range, Monthly Range, Volatility %, Gap Detection, Candle Body Ratio, Wick Ratio.
10. **Futures Data:** Open Interest, Funding Rate, Long/Short Ratio, Liquidation Heatmap, Taker Buy/Sell Ratio, Basis, Mark Price, Index Price.
11. **Multi-Timeframe Analysis:** Trend Alignment, HTF Confirmation, LTF Entry, Fractal Analysis, Multi-Timeframe BOS.
12. **Pattern Recognition:** Ascending Triangle, Descending Triangle, Symmetrical Triangle, Flag, Pennant, Cup and Handle, Double Top, Double Bottom, Head and Shoulders, Inverse Head and Shoulders, Wedge, Rectangle.
13. **Machine Learning Features (via `ml-service`):** XGBoost, LightGBM, CatBoost, Random Forest, Logistic Regression, Temporal Convolution Networks (TCN), Transformer Time Series Models, LSTM, GRU — used strictly for **probability estimation and feature importance**, integrated alongside deterministic features.
14. **Risk Management:** Position Size, Kelly Criterion, Fixed Fractional, Max Drawdown Guard, Risk-Reward Ratio, Volatility-Based Position Sizing, ATR Stop Loss, Trailing Stop, Break-Even Logic.
15. **News & Sentiment:** Fear & Greed Index, Economic Calendar, News Sentiment, Social Media Sentiment, Whale Transactions, Exchange Inflow/Outflow, Stablecoin Flow.

---

## 7. Feature Engine & Dynamic Probability Engine

### 7.1 Feature Aggregator
- Collects `FeatureOutput[]` from all enabled plugins/agents for a `(exchange, symbol, timeframe)` tick/candle close.
- Computes normalized **Category Scores (`0–100`)** using plugin `priority`, `confidenceMultiplier`, and enable/disable flags.
- Emits a flat, versioned **Feature Vector** (e.g., `trend_strength`, `liquidity_score`, `volume_confirmation`, `fvg_strength`, `risk_score`, etc.) for transparency, ML inference, and backtest logging.

### 7.2 Dynamic Probability Engine
- Combines category scores using **live editable weights** stored in PostgreSQL/Redis (default baseline from `plan.txt`):
  - **Trend:** `20%`
  - **Market Structure:** `20%`
  - **Liquidity:** `15%`
  - **Volume:** `15%`
  - **Momentum:** `10%`
  - **Order Flow:** `10%`
  - **Risk:** `5%`
  - **News & Sentiment:** `5%`
  - *(Extended categories—Volatility, MTF, Futures, Patterns, Market Stats, ML Probability—either feed into their parent scoring dimensions or can be allocated explicit weights from the Admin Dashboard with automatic normalization to 100%.)*
- **Low-Quality Trade Filter:** Suppresses actionable `BUY/SELL` signals when minimum Risk-Reward, Volatility/Choppiness, HTF conflict, or High-Impact News guardrails fail, downgrading to `NEUTRAL / WAIT`.

---

## 8. Database, Storage & Historical Pipeline

### 8.1 PostgreSQL + TimescaleDB (`packages/database`)
- `ohlcv_candles` (Hypertable partitioned by time: multi-year multi-exchange multi-TF data)
- `futures_metrics` (Hypertable: OI, funding rate, L/S ratio, basis, taker ratio)
- `strategy_configs` (Active weights, algorithm toggles, thresholds, formulas/multipliers, presets, versioned audit trail)
- `recommendations` (Snapshot of Feature Vector, Category Scores, Confidence, Entry/SL/TP, LLM reasoning)
- `trade_outcomes` (Evaluated by Learning Agent: MFE/MAE, hit TP/SL, realized R:R, win/loss)
- `backtest_runs` & `backtest_trades` (Sharpe ratio, max drawdown, win rate, precision, recall, equity curve)
- `users`, `roles`, `api_keys` (RBAC: `admin`, `trader`, `viewer`)

### 8.2 Redis Topology
- **Streams:** `stream:market:candles`, `stream:market:futures`, `stream:features:vector`
- **Pub/Sub:** `pubsub:config:updated`, `pubsub:overlay:diff`, `pubsub:signal:ready`
- **Cache:** Hot candles ring-buffer, active strategy weights, rate-limit counters, JWT blacklist
- **BullMQ Queues:** `queue:backtest`, `queue:historical-ingest`, `queue:learning-eval`, `queue:news-sync`

---

## 9. APIs, LLM Providers & Infrastructure

### 9.1 REST (`api-gateway`) & WebSocket (`ws-gateway`)
- **Auth:** `POST /api/v1/auth/register`, `/login`, `/refresh` (JWT + RBAC)
- **Analysis:** `GET /api/v1/analysis/:exchange/:symbol/:timeframe`, `POST /api/v1/ai/chat`
- **Dynamic Config:** `GET/PUT /api/v1/config/weights`, `GET/PUT /api/v1/config/algorithms/:id`, `POST /api/v1/config/presets`
- **Backtesting & Learning:** `POST /api/v1/backtests`, `GET /api/v1/backtests/:id`, `GET /api/v1/learning/metrics`
- **WS Channels:** Subscribe by `exchange:symbol:timeframe` to receive live candle ticks, agent statuses, probability updates, overlay diffs, and streamed LLM reasoning.

### 9.2 Pluggable LLM Service (`apps/llm-service`)
- Unified `LLMProvider` interface with adapters for **OpenAI**, **Qwen**, **Llama** (Ollama/vLLM/Together), and **DeepSeek**, selectable at runtime via environment config or Admin UI.

### 9.3 Docker Compose, Observability & Quality (`infra/`, `.github/`)
- **Docker Compose Services:** `api-gateway`, `ws-gateway`, `market-data-service`, `ai-orchestrator`, `worker-service`, `llm-service`, `ml-service` (profile-enabled), `postgres` (TimescaleDB), `redis`, `prometheus`, `grafana`, `otel-collector`.
- **Testing & Tooling:**
  - `Vitest` for unit/integration tests (deterministic golden-fixture verification for every indicator & SMC/ICT detector)
  - `Playwright` for Chrome Extension UI + overlay rendering E2E tests
  - `ESLint`, `Prettier`, `TypeScript` strict mode, OpenAPI/Swagger spec generation
  - GitHub Actions CI pipeline for lint, typecheck, test suite, and Docker image verification.

---

## 10. Phased Implementation Roadmap

| Phase | Deliverables |
|---|---|
| **Phase 1: Monorepo & Core Infrastructure** | `pnpm`/Turborepo setup, `shared-types`, `database` (TimescaleDB + migrations), `config`, `logger`, `docker-compose.yml` (Postgres, Redis, Prometheus, Grafana, OTel). |
| **Phase 2: Market Data & Historical Pipeline** | `market-data-service` (Binance, Bybit, OKX official WS + historical backfill), Redis Streams publisher, multi-year OHLCV ingestion worker. |
| **Phase 3: Math Core & 100+ Algorithm Plugins** | `math-core` + `algorithm-plugins` covering all 15 categories with deterministic unit test fixtures and dynamic runtime config support. |
| **Phase 4: Multi-Agent Orchestrator & Engines** | Specialized deterministic agents, Feature Aggregator, Dynamic Probability Engine, Chart Drawing Agent, Risk Management Agent, and pluggable `llm-service` (Chief Reasoning Agent). |
| **Phase 5: Gateways, Backtesting & Learning** | `api-gateway` (JWT/RBAC, config CRUD, Swagger), `ws-gateway`, `worker-service` (BullMQ backtesting & Learning Agent metrics), optional `ml-service`. |
| **Phase 6: Chrome Extension & Overlay Engine** | `apps/chrome-extension` (Manifest V3, exchange detectors, floating draggable/collapsible UI, Strategy Studio for live weights/toggles, transparent real-time Canvas/SVG chart overlay engine). |
| **Phase 7: Verification, Hardening & CI/CD** | Full E2E tests, load testing, Grafana dashboards, security audit, GitHub Actions CI/CD, and production README/runbooks. |

---

## Request for Approval

Please review this implementation plan (`implimentation.md`). Once you confirm or share any adjustments you'd like (such as preferred database ORM like Prisma vs. Drizzle, or starting scope for Phases 1–7), I will begin building the project step by step.
