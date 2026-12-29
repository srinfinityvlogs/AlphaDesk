# DATABASE ARCHITECTURE & STORAGE BUDGET

> **Design Principles:** Normalized, reusable, zero unnecessary tables, portable SQL (SQLite in Phase 1 dev → **Neon Serverless Postgres Free 1 GB** for cloud/production), paired with **local ZSTD Parquet** for 20-year raw history.

---

## 1. Storage Size Math (Why Hybrid Hot/Cold Matters)

Estimated sizes for **~2,500 active NSE mainboard equities** (~248 trading days/yr = **620,000 stock-day rows/yr**):

| Dataset | Rows / Year | Postgres Size (incl. PK index) | Parquet ZSTD Size |
|---|---|---|---|
| `daily_prices` (2,500 stocks × 248d) | ~620,000 | **~90–100 MB / yr** | **~8–12 MB / yr** |
| `stock_indicators_daily` (compact pre-computed features) | ~620,000 | **~85–110 MB / yr** *(store latest 1Y or compute on fly!)* | ~10 MB / yr |
| `index_daily` (~150 indices × 248d) | ~37,200 | **~5 MB / yr** (~100 MB for 20Y) | ~0.6 MB / yr |
| `market_breadth_daily` (1 row/day × ~30 cols) | 248 | < 0.1 MB / yr | < 0.05 MB / yr |
| `institutional_flows_daily` + `fpi_sector_flows` | ~1,300 | < 0.3 MB / yr | < 0.1 MB / yr |
| `financial_results` (~2,500 × 4 qtrs) | ~10,000 | ~3 MB / yr | ~0.5 MB / yr |
| `reports` (immutable editions: JSON sections + metadata) | ~500 | ~15–25 MB / yr | — |
| `intraday_breadth_snapshots` (one aggregate row per 5-min slot, optional) | ~18,750 | ~2–5 MB / yr | — |
| `ingestion_runs` + logs (pruned >90d detailed) | ~3,000 | ~2 MB / yr | — |

### Free-Tier Verdict
- **Naive 20Y all-NSE in Postgres:** `~2.0 GB+` → **Blows past Supabase (500 MB) AND Neon (1 GB)!**
- **Recommended Hybrid Design (Comfortably < 550 MB in Neon 1 GB Free!):**
  - **Neon Postgres Hot Tier (`~450–550 MB` steady state):**
    - Rolling **3 years** of `daily_prices` (~285 MB) — enough for 200 DMA, 52W highs, 1Y RS, 3Y charts!
    - Rolling **1 year** (or **latest snapshot + 125D**) of `stock_indicators_daily` (~40–90 MB) — instant screener & breadth queries!
    - Full **10–20 years** of `index_daily` (~80–100 MB) — powers 7Y P/E bands, seasonality, drawdown charts!
    - Full history of breadth, sector metrics, flows, financials, reports, watchlists, health logs (~60 MB).
  - **Local ZSTD Parquet Cold Tier (`~160–240 MB` for 20 years):**
    - Holds `2005–present` full raw + adjusted `daily_prices` partitioned by year (`year=2026/part.parquet`).
    - Queried by **DuckDB** in <1s for Phase 6 Multibagger & Comeback research runs; summary outputs written back to `research_studies` table in Neon (< 10 MB).

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    SECTORS ||--o{ STOCKS : classifies
    STOCKS ||--o{ DAILY_PRICES : trades
    STOCKS ||--o{ CORPORATE_ACTIONS : adjusts
    STOCKS ||--o{ STOCK_INDICATORS_DAILY : computes
    STOCKS ||--o{ FINANCIAL_RESULTS : reports
    STOCKS ||--o{ CORPORATE_EVENTS : announces
    INDICES ||--o{ INDEX_DAILY : records
    INDICES ||--o{ INDEX_CONSTITUENTS : contains
    STOCKS ||--o{ INDEX_CONSTITUENTS : belongs_to
    SECTORS ||--o{ SECTOR_METRICS_DAILY : aggregates
    SECTORS ||--o{ SECTOR_FUNDAMENTALS_QUARTERLY : aggregates
    SECTORS ||--o{ FPI_SECTOR_FLOWS : receives
    SECTORS }o--o| INDICES : linked_index
    INDICES ||--o{ INDEX_RRG_DAILY : rotates
    INDICES ||--o{ SECTOR_METRICS_DAILY : benchmark
    DATA_SOURCES ||--o{ INGESTION_RUNS : logs
    DATA_SOURCES ||--|| DATASET_FRESHNESS : tracks
    STOCKS ||--o| WATCHLISTS : logically_starred
    STOCKS ||--o{ JOURNAL_ENTRIES : logically_logged
```

*(`watchlists.symbol` and `journal_entries.symbol` hold the NSE symbol text and are validated against `stocks` in the app layer — there is no hard FK. A single flat watchlist replaces the planned `watchlist_items` table. `screener_presets` and `intraday_breadth_snapshots` are standalone tables with no foreign keys.)*

---

## 3. Core Tables Specification (19 Focused Tables Across All Phases + Phase 2 Companion `index_rrg_daily`)

> **As built (2026-12-29, after Phase 9):** **29 `public` tables** exist — Groups 1–3 (including `index_rrg_daily`), the Phase 3 fundamentals tables `financial_results`, `corporate_events` and `sector_fundamentals_quarterly`, the Phase 4 flow tables `institutional_flows_daily`, `fpi_sector_flows` and `fpi_sector_backtest`, the Phase 5 `reports` archive, the Phase 6 `research_studies` and `theme_baskets` tables, the Phase 7 personal tables `watchlists` and `journal_entries`, the Phase 8 tables `screener_presets` and `intraday_breadth_snapshots`, **Phase 9 adds `index_valuation_history` (40,238 weekly rows)**, plus `data_sources`, `ingestion_runs` and `dataset_freshness`. Live Neon database size is **435 MB** of the 1 GB free limit (**42.5%**) at the Phase 8 snapshot (Phase 9 adds a few MB) including the `neon_auth` schema (9 unused tables), the Phase 6 snapshots (18 `research_studies` rows, 6 `theme_baskets` rows) and the Phase 7/8 personal tables (all empty).

### Group 1 — Master & Reference Tables *(Phase 1)*
1. **`stocks`**
   - `stock_id` (INT PK), `symbol` (VARCHAR UNIQUE), `isin` (CHAR(12) UNIQUE), `company_name` (TEXT), `series` (VARCHAR(4) — `EQ`/`BE`/`BZ`/`SM`), `listing_date` (DATE), `is_active` (BOOL), `is_etf_or_reit` (BOOL), `amfi_category` (VARCHAR — `Large`/`Mid`/`Small`/`Micro`/`NULL`), `amfi_as_of` (DATE), `sector_id` (INT FK → `sectors`), `sector_source` (VARCHAR — `NSE_INDEX`/`MANUAL`), `updated_at` (TIMESTAMPTZ).
2. **`sectors`**
   - `sector_id` (INT PK), `code` (VARCHAR UNIQUE), `name` (VARCHAR UNIQUE), `linked_index_id` (INT NULL FK → `indices`, set by `sector_v1.0` only where an exact official Nifty sectoral index exists — 11 of 22 sectors), `display_order` (INT).
3. **`indices`**
   - `index_id` (INT PK), `symbol` (VARCHAR UNIQUE), `name` (VARCHAR), `category` (VARCHAR — `BROAD`/`SECTORAL`/`THEMATIC`/`STRATEGY`/`GLOBAL`/`COMMODITY`/`FX`), `is_total_return` (BOOL), `is_primary_benchmark` (BOOL).
4. **`index_constituents`**
   - PK `(index_id, stock_id, effective_from)`, `effective_to` (DATE NULL), `weight_pct` (REAL NULL). *(SCD Type 2 preserves historical constituent membership!)*
5. **`market_calendar`**
   - `cal_date` (DATE PK), `exchange` (VARCHAR — `NSE`), `is_trading_day` (BOOL), `session_type` (VARCHAR — `NORMAL`/`HOLIDAY`/`WEEKEND`/`MUHURAT`), `description` (TEXT NULL).

### Group 2 — Core Time-Series Market Data *(Phase 1)*
6. **`daily_prices`** *(Hot 3Y in Postgres; 20Y in Parquet)*
   - PK `(stock_id, trade_date)` — clustered/indexed cleanly for fast stock & cross-section reads.
   - `open`, `high`, `low`, `close`, `prev_close` (REAL / NUMERIC(12,2)), `volume` (BIGINT), `traded_value_cr` (REAL), `trades_count` (INT NULL), `delivery_qty` (BIGINT NULL), `delivery_pct` (REAL NULL), `adj_factor` (DOUBLE DEFAULT 1.0), `source_id` (INT FK).
   - Secondary index: `(trade_date)` for daily cross-sectional breadth & screener pulls.
7. **`corporate_actions`**
   - `action_id` (BIGSERIAL PK), `stock_id` (INT FK), `ex_date` (DATE), `action_type` (VARCHAR — `SPLIT`/`BONUS`/`DIVIDEND`/`RIGHTS`), `ratio_num` (REAL), `ratio_den` (REAL), `adj_multiplier` (DOUBLE), `notes` (TEXT), `verified` (BOOL), `source_id` (INT FK).
   - UNIQUE `(stock_id, ex_date, action_type)`.
8. **`index_daily`** *(Full 10–20Y in Postgres)*
   - PK `(index_id, trade_date)`.
   - `open`, `high`, `low`, `close`, `prev_close` (DOUBLE), `volume` (BIGINT NULL), `turnover_cr` (REAL NULL), `pe_ratio` (REAL NULL), `pb_ratio` (REAL NULL), `div_yield` (REAL NULL), `source_id` (INT FK).

### Group 3 — Derived Breadth & Indicator Tables *(Phase 1–3)*
9. **`market_breadth_daily`** *(Phase 1)*
   - PK `(trade_date, universe)` — e.g. `universe = 'NSE_MAIN'` (or `'LIQUID_5CR'`).
   - `advances`, `declines`, `unchanged`, `total_stocks`, `ad_ratio`, `pct_above_20dma`, `pct_above_50dma`, `pct_above_200dma`, `up_4p5_pct`, `down_4p5_pct`, `up_20pct_5d`, `down_20pct_5d`, `up_20pct_10d`, `down_20pct_10d`, `nh_1m`, `nl_1m`, `nh_3m`, `nl_3m`, `nh_6m`, `nl_6m`, `nh_52w`, `nl_52w`, `stage_breakout`, `stage_uptrend`, `stage_pullback`, `stage_sideways`, `stage_downtrend`, `regime_score`, `regime_label`, `size_scores_json` (JSONB), `formula_version` (VARCHAR).
10. **`stock_indicators_daily`** *(Phase 1 slim → expanded in Phase 3 to **`ind_v1.1`**)*
    - PK `(stock_id, trade_date)`. Trailing 130 sessions stored (**327,925 rows**, 2026-06-19 → 2026-12-24; latest session 2,639 stocks).
    - Phase 1 columns: `adj_close`, `ret_1d`, `ret_1w`, `ret_1m`, `ret_3m`, `ret_6m`, `ret_12m`, `sma_20`, `sma_50`, `sma_200`, `ema_10`, `ema_20`, `ema_21`, `ema_50`, `rsi_14`, `rs_rank`, `at20_cr`, `pct_from_52wh`, `stage`, `formula_version`.
    - Phase 3 (`ind_v1.1`) additive columns: `sma_10`, `ret_10d`, `vol_ratio_20` (`volume / SMA_20(volume)`), `pct_from_ath` (expanding high over **loaded history since 2025-06-23** — not a lifetime ATH), `gap_pct` (open vs prior close), `is_nh_3m`, `is_nh_52w`, `range_10d_pct`, `range_30d_pct`, `range_60d_pct`, `setup_flags` (`json` — daily swing setups, JSON `null` when empty), `weekly_setup_flags` (`json` — Friday-anchored weekly setups incl. current partial week, forward-filled within the week, JSON `null` when empty), `is_weekly_inside` (BOOL).
    - Index: `(trade_date, rs_rank)`, `(trade_date, stage)`.
11. **`sector_metrics_daily`** *(Phase 2 — built)*
    - PK `(sector_id, trade_date, benchmark_index_id, timeframe)`; `timeframe` = `daily` | `weekly`; 5 benchmarks × 2 timeframes.
    - `rs`, `rs_ratio`, `rs_momentum` (DOUBLE), `quadrant` (VARCHAR — `Leading`/`Weakening`/`Lagging`/`Improving`, NULL during warm-up), `rank_pos` (INT — 1 = strongest by RS-Ratio within the same date/benchmark/timeframe), `rank_change_15d` (INT — rank 15 daily sessions ago minus now; NULL on weekly rows), `ret_1d`, `ret_4w` (DOUBLE %; 4W = 20 sessions), `pct_above_50dma` (DOUBLE %), `advances`, `declines`, `unchanged`, `eligible_50dma`, `members` (INT), `strongest_symbol` (VARCHAR), `strongest_ret_1d` (DOUBLE), `formula_version` (`sector_v1.0`).
    - **Live rows:** 50,050 = daily 41,250 (375 dates × 22 sectors × 5 benchmarks, 2025-06-23 → 2026-12-24) + weekly 8,800 (80 week-end dates × 22 × 5, 2025-06-27 → 2026-12-24). Warm-up complete 2025-09-22 (daily) / 2025-09-12 (weekly).
    - **`index_rrg_daily`** *(Phase 2 — companion table for official indices)*
    - PK `(index_id, trade_date, benchmark_index_id, timeframe)`; `rs`, `rs_ratio`, `rs_momentum` (DOUBLE), `quadrant` (VARCHAR), `formula_version` (`sector_v1.0`).
    - **Live rows:** 72,830 = daily 60,020 + weekly 12,810, 2025-06-23 → 2026-12-24 (375 daily dates, 80 weekly dates). 33 entities = 18 Nifty sectoral + 15 broad-market indices (India VIX excluded). 32 have long OHLC history; `NIFTY_LARGEMIDCAP_250` is snapshot-only and stays in warm-up (NULL coordinates, shown as “No trail yet”). Index closes come from `index_daily` filtered to the stock trading calendar, so index and stock-sector RRG dates line up.

### Group 4 — Fundamentals, Events & Flows *(Phase 3 fundamentals & Phase 4 flows built)*
12. **`financial_results`** *(Phase 3 — built, `fund_v1.0`)*
    - `result_id` (BIGSERIAL PK), `stock_id` (INT FK → `stocks`), `period_end` (DATE), `fy_label` (VARCHAR — `Q1` Jun, `Q2` Sep, `Q3` Dec, `Q4` Mar; FY = year+1 when month ≥ 4, e.g. `Q2 FY27`), `basis` (VARCHAR — `CONSOLIDATED`/`STANDALONE`, NOT NULL), `revenue_cr`, `op_profit_cr`, `opm_pct`, `net_profit_cr`, `eps`, `sales_yoy_pct`, `profit_yoy_pct`, `profit_turn_flag` (VARCHAR NULL — `TURNAROUND` / `SWING_TO_LOSS` / `LOSS_NARROWED` / `LOSS_WIDENED`), `filed_date` (DATE NULL — date-only release from Yahoo earnings dates when 3–80 days after quarter end), `filed_at` (TIMESTAMPTZ NULL — only from manual uploads; required for `post_move_pct`), `post_move_pct` (DOUBLE NULL), `source_id` (INT FK → `data_sources`), `updated_at` (TIMESTAMPTZ).
    - Constraints/indexes: UNIQUE `(stock_id, period_end, basis)`; index on `period_end`.
    - **Live rows (after Phase 9 expansion):** 7,714 rows · 1,473 stocks · 7 quarters (2025-03-31 → 2026-09-30) · all `CONSOLIDATED` · all source `YAHOO_FINANCE_QUARTERLY` · `filed_at` NULL for every row; Q2 FY27 covers 1,443 stocks (54.3% of the 2,659 active mainboard). A manual upload (`MANUAL_FINANCIALS_UPLOAD`) replaces the Yahoo row for the same `(stock, period_end, basis)`.
13. **`corporate_events`** *(Phase 3 — built; reused by Phase 5)*
    - `event_id` (BIGSERIAL PK), `stock_id` (INT NULL FK), `event_date` (DATE), `event_type` (VARCHAR — currently `EARNINGS`; planned `DIVIDEND`/`BUYBACK`/`BOARD_MEETING`/`DEAL`/`IPO`/`NEWS_LINK`), `title` (TEXT), `url` (TEXT NULL), `value_cr` (DOUBLE NULL), `source_id` (INT FK), `updated_at` (TIMESTAMPTZ).
    - UNIQUE `(stock_id, event_date, event_type)`; index on `event_date`.
    - **Live rows:** 240 upcoming `EARNINGS` dates (Yahoo estimates; earliest 2027-01-07).
13b. **`sector_fundamentals_quarterly`** *(Phase 3 — built, `fund_v1.0`)*
    - PK `(sector_id, period_end, basis)`; `fy_label` (VARCHAR), `reported_count` (INT — companies in the sector with a stored result), `total_members` (INT — active mapped mainboard members, 747 across 22 sectors), `median_sales_yoy_pct`, `median_profit_yoy_pct`, `total_revenue_cr`, `total_net_profit_cr`, `median_opm_pct`, `profit_up_count`, `profit_down_count`, `blended_score` (DOUBLE NULL), `blended_rank` (INT NULL — 1 = strongest), `profit_growth_rank`, `sales_growth_rank` (INT NULL), `formula_version` (`fund_v1.0`).
    - Aggregates: equal-company-weight medians, simple ₹ cr totals (not market-cap weighted); per company CONSOLIDATED preferred over STANDALONE. Blended score = 40% median profit YoY percentile (clipped ±200%) + 30% median sales YoY percentile (clipped ±200%) + 30% profit-up share percentile, missing components dropped and weights renormalised; rank requires `reported_count ≥ 2` and at least one comparable metric.
    - **Live rows:** 154 = 7 quarters × 22 sectors; ranked: Q2 FY27 19, Q1 FY27 19, Q4 FY26 2, earlier 0; **Diversified** and **Forest Materials** await any stored result.
14. **`institutional_flows_daily`** *(Phase 4 — built, `flow_v1.0`; daily FII/DII cash)*
    - PK `(trade_date, category, segment)`; `category` `FII` / `DII`; `segment` `CASH_PROVISIONAL` (NSE combined NSE+BSE+MSEI, `is_provisional = true`) or `NSE_CASH` (optional Upstox NSE-only series, separate and never merged); `buy_cr`, `sell_cr`, `net_cr` (DOUBLE, ₹ crore), `is_provisional` (BOOL), `source_id` (INT FK → `data_sources`), `updated_at` (TIMESTAMPTZ). Index `(segment, trade_date)`.
    - **Live rows:** **62 rows = 30 sessions × 2 categories × 2 segments** — segment `CASH_PROVISIONAL` (NSE combined NSE+BSE+MSEI, source `NSE_FII_DII_CASH` 107): **2 rows, 2026-12-24 only** — FII 7,177.25 / 9,032.40 / **−1,855.15**; DII 14,492.91 / 12,281.71 / **+2,211.20**. Segment `NSE_CASH` (Upstox Market Information API NSE-only, source `UPSTOX_FII_DII` 108): **60 rows = 30 sessions × FII/DII, 2026-11-12 → 2026-12-24** (amounts already ₹ crore, stored as received; e.g. 24 Dec FII −1,855.15 / DII +2,211.20). The NSE free endpoint serves the latest session only; Upstox covers the latest ~30 sessions per sync. The two segments are never merged. The same-session FII+DII combined sum (+356.05 on 24 Dec) is calculated on read, not stored.
15. **`fpi_sector_flows`** *(Phase 4 — built, `flow_v1.0`; NSDL fortnightly FPI by sector — explicitly separate from table #14)*
    - PK `(period_end, sector_name)`; `period_start` (DATE — prior `period_end` + 1 day, first period 2022-04-16), `row_type` (VARCHAR — `SECTOR` / `OTHER` / `TOTAL`), `display_order` (INT), `net_equity_cr`, `net_debt_cr`, `net_hybrid_cr`, `net_total_cr`, `auc_equity_cr`, `auc_debt_cr`, `auc_hybrid_cr`, `auc_total_cr` (DOUBLE, ₹ crore), `equity_streak_len` (INT), `equity_streak_dir` (INT — +1 buying / −1 selling / NULL), `cum_6m_net_equity_cr` (DOUBLE NULL — trailing 12-fortnight sum only when the full window exists), `source_id`, `updated_at`. Index on `period_end`.
    - **Rows per fortnight:** 25 = 23 NSDL/BSE sectors + `Others` + `Grand Total`. Taxonomy starts **2022-04-30**; legacy pre-2022 pages are rejected rather than mapped.
    - **Live rows:** **2,800 = 112 fortnights × 25** (2,576 SECTOR, 112 OTHER, 112 TOTAL), 2022-04-30 → 2026-12-15, all source `NSDL_FPI_SECTOR`. 2,323 sector rows carry `cum_6m_net_equity_cr` (first populated 2022-10-15; NULL before). Fortnights by year: 2022: 17, 2023: 24, 2024: 24, 2025: 24, 2026: 23.
15b. **`fpi_sector_backtest`** *(Phase 4 — built, `flow_v1.0`; empirical backtest summary)*
    - PK `(signal, horizon)` — `BUY` / `SELL` × `SAME` / `NEXT`; `as_of_period_end`, `threshold_cr`, `observations`, `fortnights`, `mapped_sectors`, `avg_sector_return_pct`, `avg_benchmark_return_pct`, `avg_excess_return_pct`, `hit_rate_pct`, `formula_version` (`flow_v1.0`), `computed_at`.
    - **Live rows:** **4** (`as_of_period_end = 2026-12-15`, threshold ±₹1,000 cr, 12 mapped sectors): BUY SAME 266 obs / 91F / +2.487% vs +1.524% / +0.963% / 65.04%; BUY NEXT 261 / 90F / +0.676% vs +0.540% / +0.136% / 51.34%; SELL SAME 370 / 97F / −1.390% vs −0.554% / −0.837% / 62.97%; SELL NEXT 367 / 96F / +0.359% vs +0.356% / +0.003% / 52.32%. Rebuilt by `recompute-flows` and `recompute_flow_derivatives`; SAME-horizon rows are contemporaneous and not tradeable.

### Group 5 — Reports, Studies, Personal & Observability *(Phase 1, 5–7)*
16. **`reports`** *(Phase 5 — built, `report_v1.0`; immutable automated edition snapshots)*
    - `report_id` (BIGSERIAL PK), `report_type` (VARCHAR(12) — `MORNING` / `PRELIM` / `FINAL`), `report_date` (DATE — morning covers the upcoming trading day; prelim/final cover the session), `revision` (INT — 1-based per `(report_type, report_date)`), `is_latest` (BOOL — true for the newest revision of each edition), `status` (VARCHAR(24) — `MORNING` / `PRELIMINARY` / `FINAL_VERIFIED` / `FINAL_PARTIAL`), `slot_label` (VARCHAR(48) — `08:30 IST Pre-Market` / `16:15 IST Preliminary` / `20:00 IST Final`), `title` (VARCHAR(220)), `subtitle` (TEXT), `reference_session` (DATE NULL — prior trading session for morning, session for prelim/final), `generated_at` (TIMESTAMPTZ), `sections_json` (JSON — 10 typed sections of blocks), `missing_inputs_json` (JSON — dataset, key, label, status, detail, sections, `required_for_final`), `cover_json` (JSON), `global_snapshot_json` (JSON NULL — Yahoo global closes snapshot), `news_json` (JSON NULL — RSS titles/links only), `word_count` (INT), `reading_minutes` (INT), `content_hash` (VARCHAR(64) — SHA-256 of content excluding volatile timestamps), `formula_version` (VARCHAR(24) — `report_v1.0`), `created_at` (TIMESTAMPTZ).
    - Constraints/indexes: UNIQUE `(report_type, report_date, revision)` (`uq_reports_type_date_rev`); indexes `(report_type, report_date)` and `(is_latest, report_date)`.
    - **Live rows:** **5 rows = 3 live editions (`is_latest`) + 2 superseded revisions.** id 1 FINAL 2026-12-24 r1, id 2 FINAL 2026-12-24 r2 (superseded; kept immutable); **id 3** FINAL 2026-12-24 r3 (`FINAL_VERIFIED`, 10 sections, 3,010 words, 14 min, latest); **id 4** PRELIM 2026-12-24 r1 (`PRELIMINARY`, 10 sections, 3,018 words, 14 min, latest); **id 5** MORNING 2026-12-28 r1 (`MORNING`, `reference_session` 2026-12-24, 10 sections, 2,342 words, 11 min, latest). By-design unavailable inputs: final/prelim 2 (`corporate_deals_structured`, `corporate_calendar`); morning 5 (`gift_nifty`, `nifty_intraday`, `results_filed_today`, `corporate_deals`, `corporate_calendar`). Regenerating identical content returns `NO_CHANGE` (no row); changed content inserts `revision + 1` and flips `is_latest` on older rows. `sections_json` is typed JSON (`paragraph`, `bullets`, `table`, `kpi_tiles`, `callout`, `sparkline`), rendered by `web/src/components/reports/ReportBlocks.tsx`.
17. **`research_studies`** *(Phase 6 — built, `study_v1.0`; compact snapshots from the local Parquet/DuckDB runner)*
    - `study_id` (INT PK autoincrement), `study_type` (VARCHAR(24) — `MULTIBAGGER` / `COMEBACK` / `DATA_POINTS` / `THEME_BASKET`), `study_key` (VARCHAR(64) UNIQUE — `multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>`, `theme:<slug>`), `as_of_date` (DATE — archive end), `methodology_version` (VARCHAR(24) — `study_v1.0`), `summary_json` (JSON — aggregate KPIs; Comebacks adds `case_cards`), `rows_json` (JSON — stored episode/comeback/holding rows or Data Point cards), `caveats_text` (TEXT — survivorship & method caveats), `content_hash` (VARCHAR(64) NULL — SHA-256 of the snapshot), `generated_at` (TIMESTAMPTZ).
    - Index: `(study_type, as_of_date)`. No `row_count` column — row counts come from the freshness record / `jsonb_array_length(rows_json)`.
    - **Live rows:** **18 snapshots** — `MULTIBAGGER` 1 (top 250 stored rows of 1,569 episodes, `rows_truncated = true`), `COMEBACK` 1 (120 stored rows of 524 + 6 case cards), `DATA_POINTS` 10 (7 cards each, 2026-12-11 → 2026-12-24), `THEME_BASKET` 6 (60 holdings total across presets). Runner deletes stale Data Point sessions (older than the latest 10) and removed-theme snapshots on the next run.
17b. **`theme_baskets`** *(Phase 6 — built; 6 editorial presets + user-curated thematic baskets)*
    - `theme_id` (INT PK), `slug` (VARCHAR(64) UNIQUE — derived from name for custom baskets), `name` (VARCHAR(120)), `description` (TEXT NULL), `symbols_json` (JSON — list of uppercase NSE symbols), `is_preset` (BOOL), `created_at`, `updated_at` (TIMESTAMPTZ).
    - **Live rows:** **6 preset editorial baskets, 0 custom rows** — `defence-aerospace` (8 symbols), `power-transmission` (10), `it-digital` (10), `ev-mobility` (12), `pharma-healthcare` (10), `consumer-retail` (10). Presets are seeded idempotently by the runner and cannot be replaced/deleted via the API; custom baskets accept 2–30 valid active NSE symbols and a 3–60 char name, persist immediately from the web UI, and show **Pending Update** until `alphadesk run-studies` computes their `theme:<slug>` snapshot.
18. **`watchlists`** *(Phase 7 — built; single flat personal watchlist)*
    - `watchlist_id` (INT PK autoincrement), `symbol` (VARCHAR(32) UNIQUE — must exist in `stocks`, uppercase NSE symbol, regex `^[A-Z0-9][A-Z0-9&-]{0,23}$`), `note` (TEXT NULL — ≤ 280 chars), `created_at` (TIMESTAMPTZ). Index `ix_watchlists_created_at`.
    - One row per watched symbol (max 100 enforced by the API → 409). Adding an existing symbol is idempotent (`created:false`, updates `note` only when supplied); `PATCH /api/watchlist/[symbol]` updates the note, `DELETE` removes. **Live rows: 0** (QA rows removed).
18b. **`journal_entries`** *(Phase 7 — built; optional manual trading journal)*
    - `entry_id` (INT PK autoincrement), `symbol` (VARCHAR(32)), `direction` (VARCHAR(8) — `LONG` / `SHORT`), `entry_date` (DATE), `entry_price` (DOUBLE), `quantity` (INT — 1..100,000,000), `exit_date` (DATE NULL), `exit_price` (DOUBLE NULL), `stop_price` (DOUBLE NULL), `target_price` (DOUBLE NULL), `setup` (TEXT NULL — ≤ 80 chars), `notes` (TEXT NULL — ≤ 2,000 chars), `created_at`, `updated_at` (TIMESTAMPTZ). Indexes on `symbol` and `entry_date`.
    - No P&L / return / R columns are stored: P&L, return %, R-multiple, planned R:R and win rate are **calculated on read** by `web/src/lib/journal.ts`. Open trades are marked at the latest stored EOD close (unrealized, never live). `exit_date` and `exit_price` are both-or-neither; no future dates (IST). **Live rows: 0** (QA rows removed).
18c. **`screener_presets`** *(Phase 8 — built; saved custom-screener filter sets)*
    - `preset_id` (INT PK autoincrement), `name` (VARCHAR(80) UNIQUE — trimmed; case-insensitive duplicate check in the app layer), `filters_json` (JSON — the custom builder's 10 optional AND filters: `rsMin`, `near52w`, `nearAth`, `sectorId`, `size`, `minAt20`, `minVolume`, `stage`, `rsiMin`, `rsiMax`; at least one active), `created_at`, `updated_at` (TIMESTAMPTZ). Index `ix_screener_presets_updated_at`.
    - Managed by `web/src/lib/screener-presets-server.ts` (`/api/screener-presets`, `/api/screener-presets/[id]`): max 50 presets (409), validation in `web/src/lib/screener-presets.ts`, sector must exist in `sectors`. Applying a preset recomputes results from the latest stored EOD data — results are never stored. **Live rows: 0** (QA rows removed).
18d. **`intraday_breadth_snapshots`** *(Phase 8 — built, optional `intraday_v1.0`; one aggregate row per 5-minute slot)*
    - `snapshot_id` (INT PK autoincrement), `trade_date` (DATE), `snapshot_at` (TIMESTAMPTZ — the IST 5-minute slot, stored in UTC), `quote_ts` (TIMESTAMPTZ NULL — latest quote timestamp from the batch), `universe` (VARCHAR(24) — `NSE_MAIN`), `total_stocks`, `covered_stocks`, `ranged_stocks`, `no_range_stocks`, `advances`, `declines`, `unchanged`, `near_high`, `near_low`, `mid_range` (INT), `pct_near_high`, `pct_near_low`, `pct_advancing`, `avg_range_pos`, `avg_change_pct` (DOUBLE NULL — zero denominators are null), `formula_version` (`intraday_v1.0`).
    - Constraints/indexes: UNIQUE `(trade_date, snapshot_at, universe)` (`uq_intraday_breadth_slot`), index `(trade_date, snapshot_at)`. **Aggregate only — never per-stock ticks** (~75 possible slots/day, ~18,750 rows/yr ≈ a few MB). Upserted idempotently by `alphadesk intraday-breadth`; **live rows: 0** (optional job not yet run during market hours; all QA rows removed).
18e. **`index_valuation_history`** *(Phase 9 — built, `index_val_v1.0`; weekly index valuation archive)*
    - `index_id` (INT FK → `indices`) + `trade_date` (DATE) composite PK, `close` (DOUBLE), `pct_change` (DOUBLE NULL), `pe_ratio` (DOUBLE NULL), `pb_ratio` (DOUBLE NULL), `div_yield` (DOUBLE NULL), `source_id` (INT FK → `data_sources`); index on `trade_date`.
    - Weekly NSE `ind_close_all_DDMMYYYY.csv` archive samples (one per ISO week, Friday or last weekday of a short week; up to 5 weekdays walked back on 404), inserted/updated idempotently by `alphadesk backfill-index-valuations`. **Never modifies `index_daily`.** **Live rows: 40,238** (169 indices, 2020-01-03 → 2026-12-24, 32,581 with P/E; source `NSE_INDICES_ARCHIVE` id 3). Used only for the 7-year P/E percentile/band (needs ≥104 weekly samples per index; 111 of 169 qualify).
19. **`data_sources`, `ingestion_runs`, `dataset_freshness`** *(Phase 1)*
    - `data_sources`: registry (`source_id`, `code`, `name`, `base_url`, `classification`, `expected_schedule`, `terms_note`, `personal_only`). **25 sources** after Phase 8: Phase 4 added `NSE_FII_DII_CASH` (class B, 107), `UPSTOX_FII_DII` (class B, 108), `NSDL_FPI_SECTOR` (class A, 109), `MANUAL_FPI_UPLOAD` (class C, 110), `ALPHADESK_FLOWS_ENGINE` (class E, 111); Phase 5 added `YAHOO_FINANCE_GLOBAL` (class B, 163), `NEWS_RSS_FEEDS` (class B, 164), `ALPHADESK_REPORT_ENGINE` (class E, 165); Phase 6 added `YAHOO_FINANCE_HISTORY` (class B, 388) and `ALPHADESK_RESEARCH_ENGINE` (class E, 389); Phase 7 added `ALPHADESK_OPS` (class E, 522, `internal://alphadesk/ops`); **Phase 8 adds `UPSTOX_MARKET_QUOTES` (class B, 776, `https://api.upstox.com/v3/market-quote/quotes`, personal-only) and `ALPHADESK_INTRADAY_ENGINE` (class E, 777, `internal://alphadesk/intraday`)**.
    - `ingestion_runs`: append-only log (`run_id`, `source_id`, `job_name`, `target_date`, `started_at`, `finished_at`, `status` [`SUCCESS`/`PARTIAL`/`FAILED`/`SKIPPED_HOLIDAY`/`MISSING_SOURCE`], `rows_in`, `rows_upserted`, `rows_rejected`, `error_message`, `duration_ms`). **441 runs** after Phase 8 = **433 SUCCESS, 3 FAILED, 3 SKIPPED_HOLIDAY, 1 PARTIAL, 1 MISSING_SOURCE**. Report generations log as `REPORT_MORNING` / `REPORT_PRELIM` / `REPORT_FINAL` under source 165; Phase 6 logs `generate_studies` under source 389; Phase 7 logs `health_alert` and `backup` under source 522 (runs 434–437); runs 438–441 are report generations (28 Dec morning/prelim/final and 29 Dec editions). The optional Phase 8 job logs `sync_intraday_breadth` under source 777 only when it actually runs (no row exists yet; skipped outside-session runs write nothing).
    - `dataset_freshness`: 1 row per dataset (`dataset_key` PK, `source_id`, `status` [7-label taxonomy], `latest_data_date`, `last_success_at`, `next_expected_at`, `warning_count`, `details_json`). **18 keys** after Phase 9 (17 after Phase 8 + `index_valuations`): Phase 4 added `institutional_flows` and `fpi_sector_flows`; Phase 5 added `reports`; Phase 6 added `research_studies` (**Current**, `latest_data_date` 2026-12-24, 18 snapshots, `warning_count` 1 survivorship, archive sizes/hashes, DuckDB 2.0.1, counts `{MULTIBAGGER: 1, COMEBACK: 1, DATA_POINTS: 10, THEME_BASKET: 6}`, `formula_version: study_v1.0`); **Phase 7 adds**:
      - **`ops_health`** — **Current**, `latest_data_date` 2026-12-28, `warning_count` 0; `details_json` holds `formula_version ops_v1.0`, `severity ok`, `status_label OK`, `checked_at`, `fingerprint`, `issue_count 0`, `issues []`, `metrics {datasets_tracked 15, datasets_current 6, expected_session 2026-12-24, latest_eod_session 2026-12-24, latest_indicators_session 2026-12-24, latest_breadth_session 2026-12-24, latest_flows_session 2026-12-24, failed_runs_lookback 0, partial_runs_lookback 0, unverified_anomalies_total 18, unverified_anomalies_new_7d 0, db_size_mb 435.0, db_size_pct 42.5, backup_age_days 0.0, backup_file …, watchlist_symbols 0, journal_entries 0}`, `telegram_configured true`, `last_alert_fingerprint`, `last_alert_at`, `last_alert_status OK`, `last_alert_error null`. Status label maps severity: `ok` → Current, `warn` → Delayed, `critical` → Update Failed.
      - **`ops_backups`** — **Current**, `latest_data_date` 2026-12-28, `warning_count` 0; `details_json` holds `latest_backup_at`, `file alphadesk-backup-20261228-100802.jsonl.gz`, `size_mb 62.23`, `total_rows 1,388,223`, `table_count 26`, per-table `row_counts`, `sha256`, `restore_command`, `kept_archives 1`, `retention_keep 7`, `remote_sync off`, `note`.
    - `institutional_flows` is **Current, row_count 62** (`primary_segment: CASH_PROVISIONAL`, `NSE_CASH` 60 rows + `CASH_PROVISIONAL` 2 rows, `upstox_configured: true`, `formula_version: flow_v1.0`); `reports` is Latest Available (latest report 2026-12-29; 9 rows, 3 live editions: id 7 MORNING 2026-12-28 r3, id 8 PRELIM 2026-12-29 r1, id 9 FINAL 2026-12-29 r1 `FINAL_PARTIAL`).
    - **Phase 8 freshness key (optional):** `intraday_breadth` — “Intraday Breadth (intraday_v1.0)”, cadence “Trading days every 5 min, 09:15–15:30 IST (optional local cron)”. **No row exists yet** because the optional job has not been run during market hours; the first real run (or a missing-token run) creates it (`Unavailable` when the token is absent, `Update Failed` on failure/rejected sample, `Current` on success). Title/cadence are registered in code on every job run.
    - **Phase 9 freshness key:** **`index_valuations`** — “NSE Index Valuation History (weekly archive)”, status `Historical`, cadence “Weekly samples, one-time 7Y backfill”, source `NSE_INDICES_ARCHIVE` (id 3), `latest_data_date` 2026-12-24; written by `alphadesk backfill-index-valuations` (**18 freshness keys**; no new data sources — registry stays at **25**).

---

## 4. Schema Governance Rules
- **Idempotency:** Every load uses `UPSERT` on natural keys (`(stock_id, trade_date)`, `(index_id, trade_date)`, etc.) — safe to re-run after crashes!
- **No Float Drift on Counts/IDs:** Monetary totals in `₹ cr`, integer share counts in `BIGINT`.
- **Migrations:** Tables are created by `alphadesk init-db` (`Base.metadata.create_all`, additive only) from the SQLAlchemy models in `engine/alphadesk/models.py`; there is no Alembic migration history because no column has been dropped or renamed in place.
- **Backup (Phase 7 — implemented):** `alphadesk backup` writes a single gzip JSON Lines archive (`alphadesk-jsonl-v1`, header + row lines + footer with row counts and SHA-256) to `data/backups/` (git-ignored, unencrypted, local-only), keeping the last 7; `alphadesk restore <file> [--replace --yes]` streams it back in one transaction and resets sequences. It replaces the originally planned `pg_dump` because local `pg_dump` v17 cannot dump the Neon Postgres 18.7 server; the archive is portable across versions.
