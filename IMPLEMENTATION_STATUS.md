# IMPLEMENTATION STATUS

> **Current Phase:** Phase 6 — Market Data Intelligence (`study_v1.0`: 20-year Parquet/DuckDB studies, Daily Data Points, Multibaggers, Comebacks, Thematic Growth Baskets)
> **Phase Status:** **PHASES 1–6 BUILT & VERIFIED — DEPLOYMENT (GITHUB + VERCEL) AND PHASE 7 AWAIT EXPLICIT USER APPROVAL**
> **Last Updated:** 2026-12-27 (IST) — Phase 6 completed and verified against live Neon Postgres 18.7

---

## Phase Progress Tracker

| Phase | Description | Status | Started | Completed | Notes |
|---|---|---|---|---|---|
| **Phase 0** | Discovery, Reference Teardown & Architecture | **Done** | 2026-12-21 | 2026-12-21 | 16 reference URLs inspected; 10 architecture docs created. |
| **Phase 1** | Foundation + Data Engine + Dashboard + Market Breadth (+ minimal Data Health, Data Sources, Methodology) | **Done** | 2026-12-21 | 2026-12-24 | Neon Postgres 18.7 (project `dry-surf-96033740`, branch `br-bitter-heart-bijlfpz1`); all routes QA'd. |
| **Phase 2** | Sector Intelligence (Overview, Sectoral Shift, RRG, NSE Indices Valuation) | **Done** | 2026-12-24 | 2026-12-25 | `sector_v1.0` engine + `/sectors` 4-tab workspace + `/api/sectors` + `/api/sectors/rrg`. |
| **Phase 3** | Stock Intelligence (Screeners, Swing Setups, Stock Detail, Earnings, Sector Revenue & Profit) | **Done** | 2026-12-25 | 2026-12-25 | `ind_v1.1` + `fund_v1.0` engines, manual CSV/XLSX import, Yahoo Finance fallback, `/screeners`, `/stocks`, `/earnings`, 5th `/sectors` tab, 4 APIs. |
| **Phase 4** | Institutional Flows (FII/DII daily cash & NSDL FPI by sector) | **Done** | 2026-12-25 | 2026-12-26 | `flow_v1.0` engine, NSE cash + optional Upstox `NSE_CASH` + 112 NSDL fortnights, `/flows` 2-tab workspace, `/api/flows`. |
| **Phase 5** | Automated Reports (08:30 Pre-Market, 16:15 Preliminary, 20:00 Final, archive, reader, APIs) | **Done** | 2026-12-26 | 2026-12-26 | `report_v1.0` deterministic engine, immutable `reports` table (5 rows = 3 live editions + 2 superseded revisions), `/reports` + `/reports/[id]`, `/api/reports` + `/api/reports/[id]`, optional Telegram, `.github/workflows/reports.yml`, `DEPLOYMENT.md`. |
| **Phase 6** | Market Data Intelligence (20Y archive, Data Points, Multibaggers, Comebacks, Thematic Baskets) | **Done — verified** | 2026-12-27 | 2026-12-27 | `study_v1.0` + DuckDB 2.0.1 runner, 130.9 MB ZSTD Parquet archive, `/market-data` 4-tab workspace, custom theme APIs, `/data-health`, `/data-sources`, `/methodology` updates. **96 engine tests pass; 18 desktop + 18 mobile browser checks clean; live custom-theme pending → computed → removed round-trip verified.** Details below. |
| **Phase 7** | Final Integration, Watchlists, Data Health & Polish | Not Started | — | — | Locked until explicit user approval. |

---

## Decisions Applied (Phases 1–6)

| Decision | Choice |
|---|---|
| Brand name | **AlphaDesk** |
| Database | **Neon Postgres (free 1 GB)** — project `dry-surf-96033740` (`alphadesk`), org `org-silent-silence-69355449`, branch `br-bitter-heart-bijlfpz1` (`production`), `aws-ap-southeast-1`, PostgreSQL 18.7. Local PostgreSQL 17 kept as rollback snapshot |
| Neon connector | Neon MCP server `https://mcp.neon.tech/mcp` authorized via OAuth (project-scoped) |
| Initial backfill | **18 months** of stock EOD; **6 years** of Nifty Indices OHLC for 33 core indices; **Phase 6 one-time 20-year archive** (see below) |
| NSE access | Official NSE / Nifty Indices public endpoints, scraped from a residential IP, throttled, raw files cached under `data/raw/` |
| Broker API | User has **Upstox**; `UPSTOX_ANALYTICS_TOKEN` is now configured in the local `.env` (not in GitHub/Vercel). Upstox API returns amounts **directly in ₹ crore** — `parse_upstox_activity` was fixed to stop dividing by `1e7`. `sync-flows` stores 60 real `NSE_CASH` rows (30 sessions × FII/DII, 2026-11-12 → 2026-12-24; source 108) separately; the combined `CASH_PROVISIONAL` series is still 2 rows (2026-12-24 only) |
| Sector formula | **`sector_v1.0`** — equal-weight stock-sector composites (price-based), open RRG approximation (not proprietary RRG®) |
| Stock indicator formula | **`ind_v1.1`** — additive over `ind_v1.0` (10 DMA, 10D return, gap %, 20D volume ratio, range %, loaded-history high distance, daily + weekly swing setups, weekly inside bar) |
| Fundamentals formula | **`fund_v1.0`** — OPM, sales/profit YoY, loss/turnaround flags, post-result move (needs `filed_at`), rule-based earnings verdict, sector revenue/profit medians + blended percentile rank |
| Quarterly fundamentals source *(user decision 2026-12-25)* | No free official bulk source exists. **Manual CSV / Excel upload** (`MANUAL_FINANCIALS_UPLOAD`, class C) plus **Yahoo Finance quarterly fallback** (`YAHOO_FINANCE_QUARTERLY`, class B, `yfinance` 1.9.0, personal use), labelled **Partial / Latest Available**. No BSE XBRL parser was built |
| Stock chart | Dependency-free **SVG candlestick** component (`PriceChart.tsx`) with 20/50/200 DMA overlays, volume, crosshair readout and 3M/6M/1Y/2Y/All ranges — no new charting library added |
| Watchlist star | Deferred to **Phase 7** (not shown as a dead control) |
| FII/DII daily cash source | Official NSE **`https://www.nseindia.com/api/fiidiiTradeReact`** with cookie bootstrap (latest session only, ignores date ranges), segment `CASH_PROVISIONAL`; optional **Upstox Market Information API** (`/v2/market/fii`, `/dii`, latest ~30 trading days, NSE cash only) in separate segment `NSE_CASH` — never merged with the combined provisional series. **Upstox amounts are ₹ crore** (no unit conversion) |
| NSDL FPI sector source | Official NSDL fortnightly report pages (selector page with 348 options; static HTML tables; UTF-16 decoded), **23-sector NSDL/BSE taxonomy from 30 Apr 2022** onward. Legacy pre-2022 8-sector pages rejected, not mapped. Manual fallback: `import-fpi-sectors` accepts tidy CSV / XLSX or saved NSDL HTML |
| Flow separation | `institutional_flows_daily` (exchange-reported daily FII/DII cash, segments `CASH_PROVISIONAL` and `NSE_CASH`) and `fpi_sector_flows` (custodian-settled NSDL FPI net investment + AUC by sector) are **separate tables**, never added together in any figure or chart; a permanent amber callout says so on `/flows` |
| Flow formula (`flow_v1.0`) | Cash streak = consecutive same-sign non-zero net sessions ending latest. FPI equity streak per sector = consecutive same-sign non-zero net-equity fortnights (zero resets). `cum_6m_net_equity_cr` = trailing 12-fortnight sum only when the full window is stored, else NULL. Turnarounds = sign flip versus the immediately preceding stored fortnight. Heatmap = up to 12 stored fortnights × 23 sectors only (excludes Others / Grand Total). Backtest = 12 NSDL sectors mapped to official Nifty sectoral indices, threshold ±₹1,000 cr, SAME vs NEXT stored fortnight, benchmark = equal-weight average of mapped sectors' index returns — labelled **correlation, not causation**; the unmapped 11 sectors are excluded honestly |
| Report engine formula (`report_v1.0`) | Deterministic, holiday-gated (`market_calendar`, `Asia/Kolkata`) assembly from validated SQL rows plus clearly labelled external snapshots (Yahoo global/preliminary closes, RSS titles/links). **No LLM is used** — “Our read” callouts are deterministic calculated text. 10 sections per edition |
| Report editions | `MORNING` 08:30 IST Pre-Market (report date = upcoming trading day, `reference_session` = prior session), `PRELIM` 16:15 IST Preliminary (`PRELIMINARY`), `FINAL` 20:00 IST Final (`FINAL_VERIFIED` when no final-required input is missing, else `FINAL_PARTIAL` “Final Edition — Inputs Pending”). Weekend/holiday → `SKIPPED_HOLIDAY`, no row |
| Report immutability | Every `reports` row is an immutable snapshot with SHA-256 `content_hash` over content excluding volatile `fetched_at`/`generated_at`; identical regeneration returns `NO_CHANGE`, changed content inserts `revision + 1` and flips `is_latest` on older rows |
| **Phase 6 archive** | Local-only **ZSTD Parquet under `data/parquet/`** (git-ignored): `index_history_20y.parquet` = official Nifty Indices 20Y OHLC for 33 core indices (160,744 rows, 2006-12-27 → 2026-12-24, 2.7 MB) + `equity_prices_20y.parquet` = Yahoo Finance daily history (`Close` split/bonus-adjusted, `Adj Close` dividend-adjusted) for the current active NSE mainboard universe (2,659 of 2,659 symbols, 6,948,878 rows, 0 missing, 45 batches, 134,556,200 bytes) + `research_manifest.json`. Raw Yahoo batch cache under `data/raw/yahoo_history/`. Total 130.9 MB. **Equity archive = currently active stocks only → survivorship-biased, disclosed everywhere** |
| **Phase 6 study runner (`study_v1.0`)** | DuckDB 2.0.1 reads the Parquet archive through `equities` and `indices` views and writes compact snapshots into Postgres `research_studies` keyed by `study_key`: `multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>`, `theme:<slug>`. `summary_json` holds aggregates (+ `case_cards` for comebacks), `rows_json` holds rows/cards/holdings, plus `caveats_text`, `content_hash`, `methodology_version`, `as_of_date`, `generated_at`. `theme_baskets` stores 6 editorial presets + custom baskets |
| **Multibaggers (`study_v1.0`)** | Base = first trading-day close of each calendar month; exit = close on or before base + 5 years; multiple = exit/base; peak = max close in window/base; **episodes are non-overlapping per stock**; baseline = all monthly 5-year windows (overlapping included). Thresholds **5×** and **10×**. Traits compare episodes vs baseline. Descriptive only |
| **Comebacks (`study_v1.0`)** | Running-peak drawdown **≤ −90%**; future high **≥ 5×** trough close; **Stage 2 reclaim** after the trough = close > 50-DMA, close > 200-DMA and 200-DMA above its level 20 sessions earlier; reclaim = first Stage 2 day after trough; one row per stock (highest rise multiple; ties → earlier trough); 6 case cards with 110-point downsampled price markers |
| **Data Points (`study_v1.0`)** | Rule-generated chart stories per session (up to 7 cards; only built when inputs exist): Nifty 50 drawdown map; Nifty 50 YTD leaders & laggards; Monthly seasonality · Nifty 50; Nifty 500 vs 200-day average; Smallcap vs largecap relative strength; Nifty 50 calendar-year returns; Sectoral indices · YTD price return. **No LLM narration, no forecasts.** Latest 10 trading sessions stored |
| **Themes (`study_v1.0`)** | 6 editorial presets seeded into `theme_baskets`: Defence & Aerospace (8 symbols), Power & Transmission (10), IT & Digital Services (10), EV & Mobility (12), Pharma & Healthcare (10), Consumer & Retail (10). Equal-weight, no rebalancing, split/bonus-adjusted **price returns** for YTD / 1Y / 3Y / 5Y from the archive, with coverage counts and per-holding base dates. **Custom baskets are saved immediately to `theme_baskets` via the web API** (2–30 valid active NSE symbols, name 3–60 chars) and honestly show **Pending Update** until the Mac runs `alphadesk run-studies`; replacing/removing a custom basket deletes its old snapshot. Presets cannot be replaced or deleted through the API |
| **Research freshness** | `dataset_freshness.research_studies`: **Current** when archive end ≤ 10 days old, else **Historical**; `warning_count = 1` always (survivorship bias); `details_json` holds archive bytes/hashes/rows/DuckDB version, counts by study type, data point dates, theme count. A failed run marks `Update Failed` without erasing existing snapshots |
| **Client/server boundary** | Client components never import `@/lib/queries`, `@/lib/stocks-server`, `@/lib/reports-server` or `@/lib/research-server`; they import types/formatters only from pure `@/lib/research.ts` (and other client-safe modules). Server components/API routes use `research-server.ts` |

---

## Phase 6 — What Was Built

### 1. Data Engine (`engine/`, Python 3.12, SQLAlchemy 2 + psycopg 3, DuckDB 2.0.1, pyarrow)

- **New modules (`alphadesk/research/`):**
  - `archive.py` — one-time 20Y backfill: official Nifty Indices OHLC for 33 core indices (paginated API with raw cache) and Yahoo Finance daily history for active NSE mainboard symbols via `yfinance` in 60-symbol batches (`Close` split-adjusted, `Adj Close` stored separately as `adj_close`; wide-frame parsing, cached batch reuse under `data/raw/yahoo_history/`), ZSTD Parquet writer, manifest with byte sizes + SHA-256, `archive_ready` / `load_manifest` helpers.
  - `multibaggers.py` — `compute_multibaggers`: rolling 5-year window engine, suffix/peak helpers, non-overlapping episode selection, 10× detection, 9-row trait table (baseline vs 5–10× vs 10×+), sector mix, start-year wave, top-250 rows, explicit survivorship caveat; empty-archive honest result.
  - `comebacks.py` — `compute_comebacks`: running-peak deep-fall candidates, suffix-max future high, Stage 2 reclaim search, base weeks, old-peak reclaim status, one row per stock, 6 case cards with sampled price/peak/trough/reclaim/high markers, 120-row display cap, caveat text.
  - `data_points.py` — `build_data_points_for_dates` / `latest_trading_dates`: seven deterministic card builders (`drawdown_zone`, `ytd_movers`, `seasonality`, `dma_regime`, `ratio_small_large`, `calendar_year_returns`, `sector_ytd`), each returning `None` when inputs are missing; every card carries `origin` (`Sourced` / `Calculated`), series, labels and caption.
  - `themes.py` — `PRESET_THEMES`, `seed_preset_themes`, `list_theme_baskets`, `add_custom_theme`, `remove_custom_theme`, `compute_theme_payloads` (equal-weight period returns, coverage, leaders/laggards, per-holding rows with missing-symbol reasons).
  - `runner.py` — `run_studies`: requires the local archive, calls `init_schema`, seeds sources + presets, opens DuckDB views (`equities`, `indices`), computes all four outputs, upserts snapshots, deletes stale Data Points and removed-theme snapshots, logs `generate_studies` under `ALPHADESK_RESEARCH_ENGINE`, refreshes `research_studies` freshness (`Current` / `Historical`; `Update Failed` on exception preserving snapshots), returns counts + archive info.
- **Config / models / pipeline:** `ResearchConfig` + `Settings.research` (`formula_version = study_v1.0`, `history_years = 20`, thresholds 5× / 10×, drawdown 90%, 10 Data Point days, batch size 60); models `ResearchStudy` (`research_studies`) and `ThemeBasket` (`theme_baskets`); sources `388 YAHOO_FINANCE_HISTORY` (B) and `389 ALPHADESK_RESEARCH_ENGINE` (E); freshness key `research_studies`.
- **CLI:**
  - `alphadesk backfill-history [--years 20] [--end YYYY-MM-DD] [--limit N] [--batch-size N] [--refresh] [--skip-indices] [--skip-equities]` — one-time/local archive builder.
  - `alphadesk run-studies [--as-of YYYY-MM-DD] [--dp-days N] [--skip-multibaggers] [--skip-comebacks] [--skip-data-points] [--skip-themes]` — DuckDB study runner + snapshot persistence.
- **Tests:** new `tests/test_research.py` — **12 tests** (Yahoo wide-frame parsing, cached batch reuse, multibagger episodes/traits/empty archive, comeback deep-fall/Stage 2/case cards/shallow ignored, 7 Data Point cards + omissions, theme equal-weight payload + seed/CRUD helpers, `run_studies` end-to-end on SQLite + temp Parquet including second-run stale-snapshot cleanup and failure → `Update Failed`). `tests/test_reports.py::test_report_sources_seeded` updated to 22 sources; `tests/test_flows.py` Upstox expectations updated for ₹ crore parsing. **Suite total 96 passed (4.54 s).**

### 2. Web App (`web/`, Next.js 15 App Router, React 19, TypeScript, Tailwind v4)

- **New modules:**
  - `web/src/lib/research.ts` — pure types/formatters (`RESEARCH_TABS`, `isResearchTab`, archive/freshness types, Data Point / Multibagger / Comeback / Theme payload types, `fmtMultiple`, `fmtMb`, `fmtInrPrice`, `traitLabel`, `signedTone`). Client-safe.
  - `web/src/lib/research-server.ts` — server-only queries (`getDataPointDays`, `getMultibaggers`, `getComebacks`, `getThemes`) plus custom-theme writes (`slugifyTheme`, `parseThemeSymbols`, `addCustomTheme`, `removeCustomTheme`, `ThemeError`).
  - `web/src/components/research/DataPointChart.tsx` — dependency-free SVG renderer for the five card kinds (`drawdown_zone`, `hbar`, `column`, `dma_line`, `ratio_line`) with labelled axes, zones, legends and sourced/calculated caption.
  - `web/src/components/research/DataPointsPanel.tsx` — 10 session chips (`?tab=points&date=YYYY-MM-DD`), KPI chips, card stack, “What is a Data Point?” callout, empty state.
  - `web/src/components/research/MultibaggersView.tsx` — 6 top stats, survivorship callout, start-year wave chart, sector mix bars, 9-row trait table (baseline / 5–10× / 10×+), 5×/10×+ filter, sortable episode table (25-row default, Show all, top 250 stored of 1,569 episodes).
  - `web/src/components/research/ComebacksView.tsx` — top stats (524 comebacks from 600 deep fallers, 87.3%, 244 reclaimed old peak, medians), survivorship callout, rise distribution & sector mix, 6 case cards (“CASE 01–06”) with marker charts, 120-row table (25 → Show all).
  - `web/src/components/research/ThemesView.tsx` — basket chips, selected-basket header/period tiles (YTD / 1Y / 3Y / 5Y with coverage), holdings table (default sort by 1Y, base-date tooltips), preset caveat, custom-theme form (name, description, symbols; validation alerts), replace/remove actions, pending-compute panel for uncomputed baskets; after delete uses `window.location.assign("/market-data?tab=themes")`.
- **`/market-data` page (`force-dynamic`):** header “Market Data · study_v1.0” / “Research from twenty years of prices”, freshness badge + computed timestamp, archive strip (130.9 MB · 6,948,878 rows · 2,659 stocks, DuckDB 2.0.1, archive dates), survivorship callout, 4 tabs with counts (`?tab=points|multibaggers|comebacks|themes`), failed-run callout, missing-archive setup callout (`.venv/bin/alphadesk backfill-history` then `run-studies`), invalid tab/theme fallbacks.
- **APIs (`force-dynamic`):** `POST /api/research/themes` (201 create / 200 replace; 400 validation, 409 preset slug, 503 DB unreachable, 500 unexpected) and `DELETE /api/research/themes/[slug]` (200 removed, 400 preset, 404 missing).
- **Supporting pages & chrome:** `/market-data` is now active in nav, footer says “Live now · Phases 1–6” with `study_v1.0`; `/data-health` adds archive/studies panel (rows, bytes, DuckDB version, counts, theme count, `research_studies` freshness); `/data-sources` shows 22 sources incl. `388 YAHOO_FINANCE_HISTORY`, `389 ALPHADESK_RESEARCH_ENGINE` and the local-only archive terms note; `/methodology` adds the `study_v1.0` badge and 7-rule panel (rolling 5Y definition, episode non-overlap, return basis, Stage 2 definition, Data Points determinism, theme equal-weight, survivorship).

### 3. Verification Performed (Phase 6)

- **Engine tests:** `cd engine && .venv/bin/pytest -q` → **96 passed in 4.54s** (12 new Phase 6 tests).
- **Web build & typecheck:** `npm run lint` (tsc `--noEmit`) clean; `npm run build` clean — 33 routes, `/market-data` 17.5 kB / 240 kB first load.
- **Desktop browser QA (headless Chrome via CDP, 1600×1000): 18 checks, 0 failures, 0 failed loads, 0 console errors, 0 horizontal overflow.**
- **Mobile browser QA (390×844): 18 checks, 0 failures, 0 failed loads, 0 console errors, 0 horizontal overflow.**
- **API validation matrix:** too few symbols → 400; unknown symbol → 400; empty name → 400; create → 201; replace → 200; preset delete → 400; missing delete → 404; delete → 200 then 404.
- **Study UI checks:** Data Points — 10 session chips, 7 cards, 5 chart kinds, `Calculated` / `Sourced` badges, recharts/SVG render; Multibaggers — 1,569 episodes, 1,219 stocks, 14.41% base rate, 93 10× episodes, 9-row trait table, 10×+ filter → “Showing 25 of 93 stored rows · top 250 of 1,569 episodes kept in Postgres”, Show all → 250 rows; Comebacks — 524 comebacks, 87.3% of 600 deep fallers, 6 case cards (CASE 01–06), table 25 → Show all 120; Themes — 6 preset chips, IT & Digital Services switch (10 holdings, YTD −12.17%), period tiles; invalid tab/theme fall back safely.
- **Custom theme round-trip verified live:** `POST /api/research/themes` (`QA Roundtrip Basket`: HAL, BEL, TCS) → 201, `/market-data?tab=themes&theme=qa-roundtrip-basket` shows **Pending Update** + “Waiting for the next study run on the Mac”; `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` → snapshot `theme:qa-roundtrip-basket` computed (`Calculated · study_v1.0`, YTD +3.26%, 1Y +2.03%, 3 of 3 symbols with history); `DELETE` → 200 and snapshot removed; themes-only rerun restored 6 preset snapshots and freshness `theme_count = 6`. **Database left clean: `theme_baskets` 6 preset rows, `research_studies` 18 rows (no QA theme).**
- **Supporting pages:** `/data-sources` shows “22 sources” + Yahoo history / research engine rows + archive terms; `/data-health` research panel shows 6,948,878 archive rows, DuckDB 2.0.1, 18 stored snapshots, 6 themes, `research_studies Current`; `/methodology` Phase 6 panel (7 rules); regressions `/reports`, `/reports/5`, `/flows`, home nav/footer clean.
- **Screenshots reviewed:** Data Points, Multibaggers, Comebacks, Themes (desktop + mobile), `/data-health`, `/methodology`; mobile layouts clean.

### 4. Database Snapshot (Neon Postgres 18.7, `dry-surf-96033740` / `br-bitter-heart-bijlfpz1`)

As of 2026-12-27 (IST); latest completed stock session **24 Dec 2026** (25 Dec holiday; 26–27 Dec weekend); latest combined NSE FII/DII cash session **24 Dec 2026**; latest Upstox `NSE_CASH` session **24 Dec 2026**; latest NSDL FPI fortnight **01–15 Dec 2026**; archive ends **24 Dec 2026**. Database size **434.8 MB** of the 1 GB free limit (**42.5%**); **24 `public` tables** (`neon_auth` untouched); **22 registered sources**; **15 freshness keys**; **433 ingestion runs**.

| Table | Rows / state |
|---|---|
| `stocks` / `sectors` / `indices` | 3,159 (2,659 active mainboard; 747 sector-mapped) / 22 / 169 |
| `index_constituents` / `market_calendar` | 1,791 / 1,095 |
| `daily_prices` | 874,013 (2,643 rows on 2026-12-24) |
| `corporate_actions` | 226 (146 verified, 80 unverified `ANOMALY_REVIEW`) |
| `index_daily` | 49,617 |
| `market_breadth_daily` | 375 sessions, latest 2026-12-24 |
| `stock_indicators_daily` | 327,925 |
| `sector_metrics_daily` / `index_rrg_daily` | 50,050 / 72,830 |
| `financial_results` / `corporate_events` | 3,187 (597 stocks, 7 quarters, all Yahoo `CONSOLIDATED`, `filed_at` NULL) / 240 upcoming `EARNINGS` |
| `sector_fundamentals_quarterly` | 154 = 7 quarters × 22 sectors; 19 ranked in Q2 FY27 & Q1 FY27 |
| **`institutional_flows_daily`** | **62 rows** = NSE `CASH_PROVISIONAL` **2** (FII −₹1,855.15 Cr, DII +₹2,211.20 Cr on 2026-12-24, provisional, source 107) + Upstox `NSE_CASH` **60** (30 sessions × FII/DII, 2026-11-12 → 2026-12-24, source 108, e.g. 24 Dec FII −₹1,855.15 Cr / DII +₹2,211.20 Cr). Segments never blended |
| `fpi_sector_flows` / `fpi_sector_backtest` | 2,800 = 112 fortnights × 25 rows (2022-04-30 → 2026-12-15) / 4 rows (`flow_v1.0`, ±₹1,000 cr, 12 mapped sectors) |
| **`research_studies`** | **18 snapshots** — `MULTIBAGGER` 1 (summary + 250 stored of 1,569 episodes), `COMEBACK` 1 (summary + 6 case cards + 120 stored of 524 comebacks), `DATA_POINTS` 10 (7 cards each, 2026-12-11 → 2026-12-24), `THEME_BASKET` 6 (60 holdings total), all `study_v1.0` |
| **`theme_baskets`** | **6 preset editorial baskets** (no custom rows): defence-aerospace (8), power-transmission (10), it-digital (10), ev-mobility (12), pharma-healthcare (10), consumer-retail (10) |
| `reports` | 5 = 3 live editions (id 5 MORNING 2026-12-28 r1, id 3 FINAL 2026-12-24 r3 `FINAL_VERIFIED`, id 4 PRELIM 2026-12-24 r1) + superseded ids 1–2; all `report_v1.0` |
| `data_sources` / `dataset_freshness` / `ingestion_runs` | **22** sources (adds 388 Yahoo history, 389 research engine) / **15** keys (adds `research_studies`) / **433** runs = 425 SUCCESS, 3 FAILED, 3 SKIPPED_HOLIDAY, 1 PARTIAL, 1 MISSING_SOURCE |

**Phase 6 snapshots in detail:**

- **Multibaggers:** 2,659 archive stocks, 1,730 with a 5-year window, 217,304 5-year windows; 31,318 windows ≥5× (base rate 14.41%), 11,081 ≥10× (5.10%); 1,569 non-overlapping 5× episodes (93 at 10×), 1,219 unique stocks with 5× (93 with 10×); median multiple 5.64×, median peak 6.49×, median years to 5× 4.48, median worst drawdown −58.7%, median Nifty 500 benchmark over episode windows +105.45% (Nifty 500 trailing: 1Y −0.78%, 3Y +24.19%, 5Y +61.37%); sector classified 610 (28.1%), unclassified 959; top sector Capital Goods (118 episodes); 250 rows stored, 9-row trait table.
- **Comebacks:** 600 stocks with a ≥90% fall; 524 comebacks (≥5× from trough with a Stage 2 reclaim) = 87.3% of deep fallers; 244 reclaimed the old peak (46.6% of comeback stocks); median fall −95.4%; median rise 25.66× in 4.94 years; median base 23.2 weeks; 120 rows stored, 6 case cards.
- **Data Points (10 sessions, 7 cards each):** `drawdown_zone`, `ytd_movers`, `seasonality`, `dma_regime`, `ratio_small_large`, `calendar_year_returns`, `sector_ytd`.
- **Themes (6 presets):** coverage 8/8, 10/10, 10/10, 12/12, 10/10, 10/10 holdings with archive history as of 2026-12-24.

**Report ingestion runs (unchanged from Phase 5):** 415–417 `REPORT_FINAL` SUCCESS (revisions 1–3), 418 `REPORT_PRELIM` SUCCESS, 419 `REPORT_MORNING` SUCCESS, 420 `REPORT_MORNING` SKIPPED_HOLIDAY (Sat 2026-12-26), 421 `REPORT_MORNING` SUCCESS (`NO_CHANGE`).

**Phase 6 ingestion runs:** 422 `sync_nse_fii_dii` SUCCESS (2), 423 `sync_upstox_cash` SUCCESS (60), 424 `sync_nsdl_fpi_sector` SUCCESS (0 new), 425 `recompute_flow_derivatives` SUCCESS (112 / 2,800); 426 `sync_nse_fii_dii` SUCCESS (2), 427 `sync_upstox_cash` SUCCESS (60); 428 `generate_studies` SUCCESS (130), **429 `generate_studies` FAILED** (interrupted before completion during Phase 6 setup, superseded by run 430, no freshness impact), 430 `generate_studies` SUCCESS (370), 431 SUCCESS (250), 432 SUCCESS (63), 433 SUCCESS (60). Runs 426–433 verify the ₹ crore Upstox fix and the study runner.

**Dataset freshness currently reported (15 keys, `last_success_at` in IST):**

| Dataset | Status | Latest data | Rows | Warnings | Last success (IST) |
|---|---|---|---|---|---|
| `equity_master` | Current | 2026-12-23 | 2,659 | 0 | 2026-12-23 21:44 |
| `index_constituents` | Current | 2026-12-23 | 1,791 | 0 | 2026-12-23 21:44 |
| `corporate_actions` | Current | 2026-12-24 | 146 | 80 | 2026-12-26 08:16 |
| `daily_prices` | Latest Available | 2026-12-24 | 874,013 | 80 | 2026-12-26 08:21 |
| `index_daily` | Latest Available | 2026-12-24 | 49,617 | 0 | 2026-12-26 08:21 |
| `index_history` | Historical | 2026-12-24 | 48,997 | 0 | 2026-12-25 09:15 |
| `market_breadth` | Latest Available | 2026-12-24 | 375 | 80 | 2026-12-26 08:21 |
| `sector_metrics` | Latest Available | 2026-12-24 | 122,880 | 3 | 2026-12-26 08:22 |
| `financial_results` | Latest Available | 2026-09-30 | 3,187 | 2 | 2026-12-26 08:22 |
| `corporate_events` | Latest Available | 2027-01-07 | 240 | 0 | 2026-12-26 08:22 |
| `sector_fundamentals` | Latest Available | 2026-09-30 | 154 | 3 | 2026-12-26 08:22 |
| `institutional_flows` | Current | 2026-12-24 | 62 | 0 | 2026-12-27 06:49 |
| `fpi_sector_flows` | Latest Available | 2026-12-15 | 2,800 | 0 | 2026-12-27 06:46 |
| `reports` | Current | 2026-12-28 | 3 live editions | 0 | 2026-12-26 08:58 |
| **`research_studies`** | **Current** | **2026-12-24** | **18 snapshots** | **1** (survivorship bias) | **2026-12-27 07:24** |

- `institutional_flows` freshness `details_json`: `primary_segment` `CASH_PROVISIONAL`, `segments` `NSE_CASH` 60 rows (2026-11-12 → 2026-12-24) and `CASH_PROVISIONAL` 2 rows (2026-12-24), latest FII/DII values, `upstox_configured = true`, `formula_version = flow_v1.0`.
- `research_studies` freshness `details_json`: archive (equity 6,948,878 rows, 2,659 symbols, 134,556,200 bytes; index 160,744 rows, 2,734,714 bytes; start 2006-12-27, end 2026-12-24; SHA-256 hashes; DuckDB 2.0.1; `survivorship_bias = true`), counts `{MULTIBAGGER: 1, COMEBACK: 1, DATA_POINTS: 10, THEME_BASKET: 6}`, `theme_count = 6`, `formula_version = study_v1.0`.

---

## Known Limitations (as built)

### Phase 6 — Market Data Intelligence

- **Survivorship bias is structural.** The 20Y equity archive holds only the **current 2,659 active NSE mainboard stocks** (from Yahoo Finance); delisted, merged and renamed symbols are absent. Every study page carries a survivorship callout, `research_studies` freshness carries `warning_count = 1`, and every snapshot stores a `caveats_text`. Comebacks is the most biased study (companies that never recovered or delisted are missing). All studies are descriptive history, not investable advice.
- **Archive and study runner are local-Mac only.** The ZSTD Parquet archive (130.9 MB) lives under git-ignored `data/parquet/`; `backfill-history` and `run-studies` are not in GitHub Actions. Neon/Vercel read only the persisted `research_studies` snapshots. **Custom themes saved in the web UI show Pending Update until `cd engine && .venv/bin/alphadesk run-studies` (or the themes-only flags) runs on the Mac.** No Phase 6 workflow exists; manually re-run `backfill-history` + `run-studies` when refreshing the archive.
- **Yahoo Finance history is third-party personal-use data.** Split/bonus-adjusted `Close` is used for returns (dividends excluded; `Adj Close` stored separately as `adj_close`). Coverage is uneven for young listings (median 2,373 sessions per symbol; 1,933 of 2,659 symbols have ≥3 years). Indices use official Nifty Indices price OHLC (no total-return series); 33 core indices only.
- **Multibaggers is a rolling 5-year window study, not a lifetime high-to-low study.** Windows start on the first trading day of each month; baseline includes overlapping windows while episodes are non-overlapping (so base rates and episode counts answer different questions). Sector labels exist for 610 of 1,569 episodes (28.1%; 959 unclassified). Only the top 250 rows are stored in Postgres (`rows_truncated = true`); all 1,569 episode aggregates are in `summary_json`. Costs, taxes, dividends and liquidity are not modelled.
- **Comebacks is one row per stock (its best recovery).** Fall is measured on split-adjusted closing prices from a running peak (not intraday); reclaim requires close > 50-DMA, close > 200-DMA and 200-DMA above its level 20 sessions earlier; 524 of 600 deep fallers (87.3%) qualify; only 120 rows are stored (`rows_truncated = true`); 6 case cards are selected from the stored rows. Median base is 23.2 weeks from trough to first Stage 2 reclaim.
- **Data Points are rule-generated charts, not commentary or forecasts.** Seven cards exist in the latest snapshot; a card is omitted when inputs are missing (the UI says so). Stock-based cards (YTD movers, seasonality, relative strength) use **current** Nifty 50 membership → survivorship applies. No LLM text, no news scraping. Only the latest 10 trading sessions are stored per run; older `data_points:<date>` rows are deleted when outside the window.
- **Themes are equal-weight price-return baskets.** No rebalancing, dividends, costs, taxes or liquidity adjustments; returns use last close on or before each target date (YTD base = 31 Dec prior year); partial coverage is shown honestly per basket and per holding. Preset baskets are editorial groupings, not recommendations. Custom themes accept 2–30 valid active NSE symbols and a 3–60 character name; presets cannot be replaced or deleted through the API. Replacing or deleting a custom theme removes its snapshot until recomputed. Custom symbols with no archive history are shown as unavailable with a reason.
- **Upstox `NSE_CASH` depth is limited to the latest ~30 trading days per sync.** The Upstox API returns the most recent ~30 sessions (NSE cash only); the live DB holds 60 rows = 30 sessions × FII/DII, 2026-11-12 → 2026-12-24, stored separately from the combined `CASH_PROVISIONAL` segment (still 1 session, 2026-12-24). NSE's free `fiidiiTradeReact` endpoint still serves only the latest session, so the combined provisional series keeps its “history is accumulating” callout on `/flows`; the Upstox segment selector shows its 30-session NSE-only history. `UPSTOX_ANALYTICS_TOKEN` is configured only in the local `.env` — add it to GitHub Actions only if desired. `sync-flows` is still not in the shipped `launchd` template (cron lines in `DEPLOYMENT.md` §3).
- **Deployment is in progress (Vercel CVE block fixed).** The repo is now on GitHub (`srinfinityvlogs/AlphaDesk`, `main`) and imported on Vercel with root `web`. The first Vercel build succeeded but deploy was blocked because **Next.js 15.5.0** was flagged by Vercel's dependency security block for **CVE-2025-66478**; fixed on 2026-12-28 by upgrading to **Next.js 15.5.31** + `sharp` 0.35.6 (`npm audit fix`), verified locally (lint, build, 8-route smoke). The fix commit is pushed for Vercel to redeploy. `.github/workflows/reports.yml` still awaits its first manual dispatch once `DATABASE_URL` is set in Actions secrets; Phase 6 studies remain local.

### Phase 5 — Automated Reports

- **Reports are EOD-only and non-AI.** No LLM narrative layer exists; “Our read” callouts are deterministic calculated text. No GIFT Nifty, Nifty 50 intraday chart, confirmed filing-timestamped results filed today, structured corporate deals, or corporate calendar/dividend/buyback/IPO/board-meeting feeds are ingested — they are listed `Unavailable` by design (5 in the morning edition, 2 in prelim/final) and never estimated.
- **NSE Akamai blocks cloud IPs.** GitHub Actions cannot ingest NSE data, so it runs the three report editions by reading Neon plus Yahoo/RSS only. A clean 20:00 `FINAL_VERIFIED` requires the Mac to have run `daily` (~19:30 IST) and `sync-flows` (~19:45 IST) that evening; otherwise the edition honestly shows `Pending Update` inputs and stays `FINAL_PARTIAL` (“Final Edition — Inputs Pending”).
- **16:15 preliminary quotes are third-party.** Yahoo preliminary quotes cover only Nifty 50, Nifty Bank, India VIX and Nifty 500 and are tried only while official NSE EOD for the session is not stored; they may be delayed/revised and are labelled preliminary. If NSE EOD is already stored, the prelim skips Yahoo quotes and uses official values.
- **External feed degradation.** A failed Yahoo global snapshot fetch reuses the latest stored snapshot for at most 4 days (clearly marked fallback); older or absent snapshots mark those inputs `Unavailable`. Failed RSS feeds mark affected headline sections `Unavailable`. RSS stores only title, link, publisher and timestamp (≤8 items per feed across 9 feeds) — no article text, reproduction or summaries.
- **Scheduling/deployment newly live.** GitHub repo + Vercel import exist; Vercel deploy was blocked at the platform gate for Next.js 15.5.0 (`CVE-2025-66478`) and unblocked with Next.js **15.5.31** on 2026-12-28. `.github/workflows/reports.yml` still needs its first manual dispatch once the Actions secret `DATABASE_URL` is set (optional `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN`; optional `APP_BASE_URL` variable). Instructions: `DEPLOYMENT.md` §2.
- **Optional Telegram token is not configured.** Telegram push is sent only when a new revision is created (`--no-telegram` suppresses it).
- **Reader invalid-URL HTTP status.** `/reports/<invalid>` returns HTTP 200 with the custom “Nothing lives here” UI + `noindex` (Next.js streaming after `notFound()`); `/api/reports/<invalid>` returns 400/404 JSON.
- **Legacy live morning report (id 5)** has 5 cover cells (no breadth/regime labels) because its content hash matched on the builder patch → `NO_CHANGE`; new morning editions generated with matching breadth session data include 6 cover cells.

### Carried over from Phases 1–4

- **Quarterly fundamentals coverage is partial and third-party:** 3,187 Yahoo Finance fallback rows, 597 stocks (22.4% of active mainboard), all CONSOLIDATED; Q2 FY27 586 companies = 22.04% of active mainboard (59.5% of the 985-stock AT20 ≥ ₹5 cr universe). `filed_at` is NULL everywhere → post-result moves “—”; banks/NBFCs often lack revenue/operating profit; sector blended ranks exist only for Q2 FY27 / Q1 FY27 (19 each) and Q4 FY26 (2); Diversified and Forest Materials await results. No BSE XBRL parser (user-approved manual upload + Yahoo fallback).
- **Loaded-history high ≠ lifetime ATH** (stock history starts 23 Jun 2025); no 3Y/5Y returns on stock detail; swing scanner tables are long (176 daily / 355 weekly flagged at the last session); screeners are AND-only, size tiers use NSE index proxies (497 stocks), sector labels exist for 747 stocks.
- **Institutional flows:** combined NSE provisional cash still holds only 1 session (24 Dec 2026) because NSE serves latest only; the separate Upstox `NSE_CASH` segment holds 30 NSE-only sessions (2026-11-12 → 2026-12-24) and is never merged with the combined series. NSDL FPI covers 112 fortnights (2022-04-30 → 2026-12-15, 23-sector taxonomy); the empirical backtest maps 12 of 23 sectors (±₹1,000 cr threshold; SAME-fortnight figures are contemporaneous, correlation not causation); 11 sectors are excluded, not proxied; flows also remain outside `daily`/`recompute` and are refreshed with `sync-flows`.
- **Watchlist star** not built (deferred to Phase 7); no paper-trade / journal feature yet.
- **Carried from Phases 1–2:** 80 unverified price anomalies (18 active + 62 inactive/rights); 3 thin sectors (DIVERSIFIED, FOREST_MATERIALS, UTILITIES); RRG is an open approximation; no 7Y P/E bands (only 4 valuation sessions stored); sector index proxies for 11 of 22 sectors; index coverage nuance (daily snapshot through 24 Dec vs 33-index history, 147 of 169 indices with valuation); index history is price return; NSE endpoints need a residential IP; Neon free compute cold-start latency; harmless `pg-connection-string` SSL-mode notice in the web log; `neon_auth` schema (9 tables) unused.

---

## Earlier Phases at a Glance

| Phase | Engine | Web | Data |
|---|---|---|---|
| **P1** | `ind_v1.0`, `breadth_v1.0`; NSE Bhavcopy, delivery %, master, indices, corporate actions, AMFI importer | `/`, `/breadth`, `/data-health`, `/data-sources`, `/methodology`, shell & search | 18 months EOD, breadth, indicators, 18 tables before Phase 2 |
| **P2** | `sector_v1.0` — equal-weight 22-sector composites + open RRG approximation | `/sectors` 4-tab workspace, `/api/sectors`, `/api/sectors/rrg` | 6Y index history for 33 indices, `sector_metrics_daily`, `index_rrg_daily` |
| **P3** | `ind_v1.1`, `fund_v1.0` — swing setups, fundamentals, manual import, Yahoo fallback | `/screeners`, `/stocks`, `/earnings`, `/sectors?tab=revenue`, 4 APIs | `financial_results` 3,187, `corporate_events` 240, `sector_fundamentals_quarterly` 154; suite 34 tests |
| **P4** | `flow_v1.0` — NSE FII/DII daily cash + optional Upstox + NSDL FPI 23-sector history, streaks, heatmap, backtest, manual FPI import | `/flows` 2-tab workspace, `/api/flows`, `/data-health` coverage panel, `/methodology` `flow_v1.0` | `institutional_flows_daily` 62 rows (2 combined + 60 Upstox), `fpi_sector_flows` 2,800 rows (112 fortnights), `fpi_sector_backtest` 4 rows; suite 61 tests |
| **P5** | `report_v1.0` — deterministic morning/prelim/final builders, feeds, immutability, freshness, Telegram | `/reports`, `/reports/[id]`, `/api/reports`, `/api/reports/[id]`, home latest-editions panel, data-health panel, methodology rules | `reports` 5 rows (3 live editions), sources 163–165, freshness `reports`; suite 84 tests |
| **P6** | `study_v1.0` — 20Y Parquet backfill, DuckDB 2.0.1 runner, Multibaggers, Comebacks, 7 Data Point cards, equal-weight theme baskets, custom theme curation | `/market-data` 4 tabs, `POST /api/research/themes`, `DELETE /api/research/themes/[slug]`, data-health/sources/methodology panels | archive 130.9 MB (160,744 index rows + 6,948,878 equity rows), `research_studies` 18 snapshots, `theme_baskets` 6 presets, sources 388–389, freshness `research_studies`; suite 96 tests |

Full details of each phase remain in `CHANGELOG.md` (v0.2.0–v0.7.0).

---

## Open Items After Phase 6

1. **Finish deployment (user accounts required):** GitHub repo and Vercel import are done; let the Vercel redeploy of the Next.js 15.5.31 fix complete (was blocked by CVE-2025-66478 on 15.5.0), confirm `DATABASE_URL` is set for Production + Preview, add the Actions secret `DATABASE_URL` (optional `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN`; variable `APP_BASE_URL`), then dispatch the report workflow to verify all three editions.
2. **Schedule NSE EOD + flows on the Mac:** add the cron lines from `DEPLOYMENT.md` §3 (`30 19 * * 1-5` `alphadesk daily`, `45 19 * * 1-5` `alphadesk sync-flows`) or duplicate the launchd plist; without this, the 20:00 final arrives `FINAL_PARTIAL` / “Final Edition — Inputs Pending”.
3. **Refresh Phase 6 studies on the Mac:** after changing the archive or adding/editing a custom theme in the UI, run `cd engine && .venv/bin/alphadesk run-studies` (optionally `--skip-multibaggers --skip-comebacks --skip-data-points` for themes only). When a newer daily session should enter the 20Y archive, run `backfill-history` (incremental cached batches; `--refresh` to refetch) then `run-studies`. Not scheduled in the shipped workflow.
4. **Get explicit approval for Phase 7** (integration polish, watchlist, optional journal, full Data Health, anomaly alerts, backups, perf/security audit). Do not start without sign-off.
5. **Optional Upstox token in Actions** (`UPSTOX_ANALYTICS_TOKEN` secret) if cloud-triggered flows sync is ever wanted; currently only the local `.env` holds it, and `sync-fii-dii --no-upstox` skips the Upstox step.
6. **Optional Telegram push:** set `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` locally/on Actions and `APP_BASE_URL` variable; sent only on new report revisions.
7. **Carried items:** quarterly fundamentals source revisit after all phases (user decision); optional AMFI half-yearly market-cap file to replace proxy cap tiers (497 stocks); 7Y P/E bands need accumulated valuation snapshots; watchlist/journal remain Phase 7.
