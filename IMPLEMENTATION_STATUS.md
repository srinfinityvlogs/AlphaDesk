# IMPLEMENTATION STATUS

> **Current Phase:** Phase 7 — Final Integration, Watchlists, Data Health Ops, Security & Polish
> **Phase Status:** **PHASES 1–7 BUILT, TESTED & VERIFIED — DEPLOYED ON VERCEL; TELEGRAM CONFIGURED**
> **Last Updated:** 2026-12-28 (IST) — Phase 7 completed and verified against live Neon Postgres 18.7

---

## Phase Progress Tracker

| Phase | Description | Status | Started | Completed | Notes |
|---|---|---|---|---|---|
| **Phase 0** | Discovery, Reference Teardown & Architecture | **Done** | 2026-12-21 | 2026-12-21 | 16 reference URLs inspected; architecture docs created. |
| **Phase 1** | Foundation + Data Engine + Dashboard + Market Breadth (+ minimal Data Health, Data Sources, Methodology) | **Done** | 2026-12-21 | 2026-12-24 | Neon Postgres 18.7 (project `dry-surf-96033740`, branch `br-bitter-heart-bijlfpz1`); all routes QA'd. |
| **Phase 2** | Sector Intelligence (Overview, Sectoral Shift, RRG, NSE Indices Valuation) | **Done** | 2026-12-24 | 2026-12-25 | `sector_v1.0` engine + `/sectors` 4-tab workspace + `/api/sectors` + `/api/sectors/rrg`. |
| **Phase 3** | Stock Intelligence (Screeners, Swing Setups, Stock Detail, Earnings, Sector Revenue & Profit) | **Done** | 2026-12-25 | 2026-12-25 | `ind_v1.1` + `fund_v1.0` engines, manual CSV/XLSX import, Yahoo Finance fallback, `/screeners`, `/stocks`, `/earnings`, 5th `/sectors` tab, 4 APIs. |
| **Phase 4** | Institutional Flows (FII/DII daily cash & NSDL FPI by sector) | **Done** | 2026-12-25 | 2026-12-26 | `flow_v1.0` engine, NSE cash + optional Upstox `NSE_CASH` + 112 NSDL fortnights, `/flows` 2-tab workspace, `/api/flows`. |
| **Phase 5** | Automated Reports (08:30 Pre-Market, 16:15 Preliminary, 20:00 Final, archive, reader, APIs) | **Done** | 2026-12-26 | 2026-12-26 | `report_v1.0` deterministic engine, immutable `reports` table (5 rows = 3 live editions + 2 superseded revisions), `/reports` + `/reports/[id]`, `/api/reports` + `/api/reports/[id]`, Telegram, `.github/workflows/reports.yml`, `DEPLOYMENT.md`. |
| **Phase 6** | Market Data Intelligence (20Y archive, Data Points, Multibaggers, Comebacks, Thematic Baskets) | **Done** | 2026-12-27 | 2026-12-27 | `study_v1.0` + DuckDB 2.0.1 runner, 130.9 MB ZSTD Parquet archive, `/market-data` 4-tab workspace, theme APIs, supporting-page updates. |
| **Phase 7** | Final Integration, Watchlists, Data Health Ops, Security & Polish | **Done — verified** | 2026-12-28 | 2026-12-28 | `ops_v1.0` (`alert-health`, `test-telegram`, `backup`, `restore`), `/watchlist`, `/journal`, stock-detail star + “Log a trade”, Data Health Ops panel, Telegram health alerts (live), local backup archive, optional `APP_ACCESS_PIN` gate, security headers, zero-vulnerability audit. Deferred honestly: broker-API Intraday Breadth and saved screener presets. Details below. |

---

## Decisions Applied (Phases 1–7)

| Decision | Choice |
|---|---|
| Brand name | **AlphaDesk** |
| Database | **Neon Postgres (free 1 GB)** — project `dry-surf-96033740` (`alphadesk`), org `org-silent-silence-69355449`, branch `br-bitter-heart-bijlfpz1` (`production`), `aws-ap-southeast-1`, PostgreSQL 18.7. Local PostgreSQL 17 kept as rollback snapshot |
| Initial backfill | **18 months** of stock EOD; **6 years** of Nifty Indices OHLC for 33 core indices; **Phase 6 one-time 20-year archive** (local) |
| NSE access | Official NSE / Nifty Indices public endpoints, scraped from a residential IP, throttled, raw files cached under `data/raw/` |
| Broker API | User has **Upstox**; `UPSTOX_ANALYTICS_TOKEN` is configured in the local `.env` (not in GitHub/Vercel). Upstox API returns amounts **directly in ₹ crore**; `sync-flows` stores 60 real `NSE_CASH` rows (30 sessions × FII/DII, 2026-11-12 → 2026-12-24; source 108) separately; the combined `CASH_PROVISIONAL` series is 2 rows (2026-12-24 only). **Broker-API Intraday Breadth was not built** (Phase 7 optional item, deferred — see limitations) |
| Sector formula | **`sector_v1.0`** — equal-weight stock-sector composites (price-based), open RRG approximation (not proprietary RRG®) |
| Stock indicator formula | **`ind_v1.1`** — additive over `ind_v1.0` (10 DMA, 10D return, gap %, 20D volume ratio, range %, loaded-history high distance, daily + weekly swing setups, weekly inside bar) |
| Fundamentals formula | **`fund_v1.0`** — OPM, sales/profit YoY, loss/turnaround flags, post-result move (needs `filed_at`), rule-based earnings verdict, sector revenue/profit medians + blended percentile rank |
| Quarterly fundamentals source *(user decision 2026-12-25)* | No free official bulk source exists. **Manual CSV / Excel upload** (`MANUAL_FINANCIALS_UPLOAD`, class C) plus **Yahoo Finance quarterly fallback** (`YAHOO_FINANCE_QUARTERLY`, class B, `yfinance` 1.9.0, personal use), labelled **Partial / Latest Available**. No BSE XBRL parser was built |
| Stock chart | Dependency-free **SVG candlestick** component (`PriceChart.tsx`) with 20/50/200 DMA overlays, volume, crosshair readout and 3M/6M/1Y/2Y/All ranges — no new charting library added |
| FII/DII daily cash source | Official NSE **`https://www.nseindia.com/api/fiidiiTradeReact`** with cookie bootstrap (latest session only), segment `CASH_PROVISIONAL`; optional **Upstox Market Information API** (`/v2/market/fii`, `/dii`, latest ~30 trading days, NSE cash only) in separate segment `NSE_CASH` — never merged. **Upstox amounts are ₹ crore** (no unit conversion) |
| NSDL FPI sector source | Official NSDL fortnightly report pages (UTF-16 decoded, 23-sector taxonomy from 30 Apr 2022), manual fallback `import-fpi-sectors` (CSV / XLSX / saved HTML) |
| Flow separation | `institutional_flows_daily` and `fpi_sector_flows` are **separate tables**, never added together in any figure or chart; permanent amber callout on `/flows` |
| Flow formula (`flow_v1.0`) | Cash streak, FPI equity streak, trailing 12-fortnight cumulative (only with full window), turnarounds, 23×12 heatmap (excludes Others / Grand Total), 12-of-23-sector empirical backtest labelled **correlation, not causation** |
| Report engine formula (`report_v1.0`) | Deterministic, holiday-gated (`market_calendar`, `Asia/Kolkata`), no LLM. `MORNING` 08:30, `PRELIM` 16:15 (`PRELIMINARY`), `FINAL` 20:00 (`FINAL_VERIFIED` / `FINAL_PARTIAL`), 10 sections per edition, immutable revisions via SHA-256 `content_hash` (`NO_CHANGE` when identical) |
| Phase 6 archive & studies (`study_v1.0`) | Local-only ZSTD Parquet (`data/parquet/`, 130.9 MB, git-ignored) read by DuckDB 2.0.1 via `alphadesk run-studies`; compact snapshots in `research_studies` / `theme_baskets`; **survivorship-biased** (current active universe only), disclosed everywhere; 7 deterministic Data Point cards; custom themes show Pending Update until computed |
| **Phase 7 watchlist (`watchlists`)** | One flat personal list (max 100 symbols, one row per symbol, unique). A symbol must exist in `stocks`; optional note ≤ 280 chars. Star toggle on stock detail; full workspace at `/watchlist` with latest stored EOD close + `ind_v1.1` indicators joined by LATERAL subqueries. Idempotent add (existing symbol returns 200 `created:false`, updates note only when `note` is supplied). No multiple lists, no TradingView export |
| **Phase 7 journal (`journal_entries`)** | Optional, fully manual trade log at `/journal` (no broker sync, no orders). `LONG`/`SHORT`, dates `YYYY-MM-DD` (no future dates, IST), exit date + exit price both-or-neither, exit ≥ entry; price > 0 ≤ 1,000,000; integer quantity 1–100,000,000; setup ≤ 80 chars, notes ≤ 2,000 chars. **P&L, return %, R-multiple, planned R:R and win rate are calculated on read** from the user's own entry/exit/stop/target; open trades are marked at the **latest stored EOD close** (never live) and labelled unrealized. No brokerage, taxes or slippage modelled |
| **Phase 7 ops (`ops_v1.0`)** | New package `engine/alphadesk/ops/` (`health.py`, `backup.py`), source `522 ALPHADESK_OPS` (E), freshness keys `ops_health` and `ops_backups`. `alphadesk alert-health` evaluates freshness statuses, expected EOD session vs stored prices (after 19:00 IST on a trading day), stale indicators/breadth/flows, failed/partial/missing-source runs in the last 24 h, new unverified anomalies (<7 days), DB size vs 1,024 MB (warn 80% / critical 90%) and backup age (>8 days) or absence, then sends a **Telegram digest only when the issue fingerprint is new/changed** (plus a one-time recovery message when an alerted problem clears). State stored in `dataset_freshness.ops_health.details_json`; `--dry-run`, `--force`, `--no-telegram`; `ingestion_runs` jobs `health_alert` |
| **Phase 7 backups** | `alphadesk backup` streams every table in FK-safe order into a single gzip JSON Lines archive `data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz` (header with table/column order, one line per row, footer with row counts + SHA-256), keeps the last 7 (`OpsConfig.backup_keep`), logs a `backup` run and writes `ops_backups`. `alphadesk restore <file> [--replace --yes]` restores inside one transaction (default additive `ON CONFLICT DO NOTHING`; `--replace` clears archive tables first) and resets Postgres sequences. Chosen because local `pg_dump` v17 cannot dump Neon Postgres 18.7 and the archive is portable. `data/backups/` is git-ignored; local-only (no off-site copy) |
| **Phase 7 access gate** | Optional single-PIN gate in `web/src/middleware.ts` + `web/src/lib/access.ts`. **Off unless `APP_ACCESS_PIN` is set** (then every page redirects to `/login?next=…`, every API returns `401 {"error": "AlphaDesk is locked…"}`, static assets and `/login` + `/api/auth/*` stay public). PIN verified with SHA-256 + constant-time compare (350 ms delay on wrong PIN); cookie `alphadesk_access` = `<expiryUnixSeconds>.<HMAC-SHA256(hex)>` keyed with `alphadesk-access-v1:<pin>`, HttpOnly, SameSite=Lax, Secure on HTTPS, 30 days. `next` restricted to same-origin absolute paths. Footer shows a **Lock app** button only when the gate is enabled. Single shared PIN — no user accounts (out of scope) |
| **Phase 7 security headers** | `web/next.config.ts`: `poweredByHeader: false`; CSP `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, inline styles/scripts allowed for Tailwind/Next hydration (no third-party origins; `unsafe-eval` + `ws:` only in dev), `img-src 'self' data: blob:`, `worker-src 'self' blob:`; plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/mic/geo/payment/usb off), `Cross-Origin-Opener-Policy: same-origin`; HSTS only when `VERCEL === "1"` |
| **Dependency hygiene** | `next@15.5.31`, `sharp@0.35.6` (Vercel CVE gate). The user's `web/package.json` override pins Next's internal `postcss` to `^8.5.23`; `web/package-lock.json` was regenerated from scratch so the override resolves and dedupes (`postcss@8.5.35`, no nested `next/node_modules/postcss`). **`npm audit` (all deps) reports 0 vulnerabilities** |
| Explicitly deferred (Phase 7 optional items) | **Broker-API Intraday Breadth** (needs a live broker WebSocket/session token and intraday storage; not built, no dead control shown) and **saved screener presets** (`screener_presets` table not created; not built). Everything else in Phase 7 scope was delivered |
| Client/server boundary | Client components never import runtime code from `@/lib/queries`, `@/lib/stocks-server`, `@/lib/reports-server`, `@/lib/research-server`, `@/lib/watchlist-server` or `@/lib/journal-server`; they import types/formatters only from pure modules (`@/lib/watchlist.ts`, `@/lib/journal.ts`, `@/lib/access.ts`, `@/lib/format.ts`, …) |

---

## Phase 7 — What Was Built

### 1. Data Engine (`engine/`, Python 3.12)

- **New package `alphadesk/ops/`:**
  - `health.py` — `evaluate_health` (7 check groups: unhealthy freshness statuses — excludes `ops_*`; EOD session gap vs `market_calendar` using `OpsConfig.eod_expected_after_ist` = 19:00 IST; stale indicators / breadth / flows; failed, partial or missing-source runs in `failed_run_lookback_hours` = 24; new unverified price anomalies < 7 days; DB size vs 1,024 MB with 80% / 90% thresholds; backup missing or older than 8 days; informational watchlist/journal counts), stable issue fingerprint, severity mapping (`ok` → `Current`, `warn` → `Delayed`, `critical` → `Update Failed`), `format_telegram_digest` (plain text, trimmed to 3,500 chars, optional `APP_BASE_URL` link), `run_health_alert` (dedupe by fingerprint, recovery message when a previously-alerted issue clears, delivery-failure tracking that retries next run, logs `health_alert` run, writes `ops_health` row and keeps `ops_backups` status honest), `test_telegram`.
  - `backup.py` — `backup_database` (gzip JSONL v1 streaming, FK-safe table order, header + footer with per-table row counts and SHA-256, retention prune, `backup` run, `ops_backups` freshness row) and `restore_backup` (single transaction, additive or `--replace`, type conversion via table columns, resets Postgres serial sequences).
- **Models:** `Watchlist` (`watchlists`: `watchlist_id`, `symbol` UNIQUE, `note`, `created_at`, index on `created_at`); `JournalEntry` (`journal_entries`: `entry_id`, `symbol`, `direction`, `entry_date`, `entry_price`, `quantity`, `exit_date`, `exit_price`, `stop_price`, `target_price`, `setup`, `notes`, `created_at`, `updated_at`; indexes on `symbol`, `entry_date`). No `screener_presets` table.
- **Config / registry:** `OpsConfig` + `Settings.ops` (`ops_v1.0`, `db_alert_pct 80`, `db_critical_pct 90`, `failed_run_lookback_hours 24`, `eod_expected_after_ist 19:00`, `backup_max_age_days 8`, `backup_keep 7`, `telegram_max_chars 3500`); source `522 ALPHADESK_OPS` (E, `internal://alphadesk/ops`); freshness keys `ops_health` and `ops_backups`.
- **CLI:**
  - `alphadesk alert-health [--dry-run] [--force] [--no-telegram]`
  - `alphadesk test-telegram [--message TEXT]`
  - `alphadesk backup [--out DIR] [--keep N] [--tables a,b]`
  - `alphadesk restore FILE [--replace] [--yes]`
  - `alphadesk health` now also counts `research_studies`, `theme_baskets`, `watchlists`, `journal_entries`.
- **Tests:** new `engine/tests/test_phase7_ops.py` — **12 tests** (models/source seeding, clean state OK, failures/freshness/anomalies, missing EOD + stale derivatives, backup age/missing, digest trimming, dedupe + force + recovery + run logging, delivery failure retry, dry-run + unconfigured Telegram, `test_telegram`, backup/restore round trip, retention + partial tables + corrupt archive). `test_reports.py` source-count test updated to **23 sources**. **Suite total 108 passed (~10 s).**

### 2. Web App (`web/`, Next.js 15.5.31 App Router, React 19, Tailwind v4)

- **New pure modules:** `web/src/lib/watchlist.ts` (`WATCHLIST_NOTE_MAX 280`, `WATCHLIST_MAX_SYMBOLS 100`, symbol validation, types, helpers), `web/src/lib/journal.ts` (`computeJournalMetrics`, `summarizeJournal`, `JOURNAL_SETUP_SUGGESTIONS`, validation limits, formatters), `web/src/lib/access.ts` (pure Web Crypto gate helpers, cookie name/TTL, `safeNextPath`), `web/src/components/ui/form.ts` (shared input/button class constants).
- **New server modules:** `web/src/lib/watchlist-server.ts` (`WatchlistError`, `getWatchlist` with LATERAL joins to latest `daily_prices` + `stock_indicators_daily`, `getWatchlistSymbolSet`, `addWatchlistSymbol` — validates regex `^[A-Z0-9][A-Z0-9&-]{0,23}$` and existence in `stocks`, idempotent insert, 100-symbol cap → 409, `updateWatchlistNote`, `removeWatchlistSymbol`), `web/src/lib/journal-server.ts` (`JournalError`, `listJournalEntries`, `getJournalEntry`, `createJournalEntry`, `updateJournalEntry`, `deleteJournalEntry`; `todayIst()` future-date guard; symbol checked against `stocks`).
- **New APIs (`force-dynamic`):**
  - `GET/POST /api/watchlist` (POST: 201 created, 200 `created:false` for existing symbol with optional note update; 400 validation/bad JSON; 409 cap; 503 DB).
  - `PATCH/DELETE /api/watchlist/[symbol]` (note update / remove; 404 when untracked).
  - `GET/POST /api/journal` (list with computed metrics / create → 201; 400 validation incl. exit-date-without-price, exit < entry, future dates, non-integer quantity, bad direction).
  - `PATCH/DELETE /api/journal/[id]` (edit/close a trade / delete; 400 invalid id, 404 missing).
  - `POST /api/auth/login` (gate off → 400; missing PIN → 400; wrong PIN → 401 after 350 ms; success → `{ok:true, next}` + HttpOnly cookie) and `POST /api/auth/logout` (clears cookie).
- **New UI:**
  - `/watchlist` (`force-dynamic`) — `WatchlistWorkspace`: 4 stat tiles (tracked symbols, advancing today, average 1-day move, stale/unpriced), add-symbol form with note, table of tracked stocks with latest stored EOD close, 1-day move, RSI-14, stage badge, trade date, inline note edit (textarea + Save/Cancel), “Log a trade” link to `/journal?symbol=…&new=1`, remove with confirm; empty state; freshness badge.
  - `/journal` (`force-dynamic`) — `JournalWorkspace`: optional-journal callout, stat tiles (entries open/closed, realized P&L, unrealized P&L, win rate, average R), create/edit form (symbol, direction Long/Short segmented control, setup suggestions, entry date/price, quantity, stop, target, exit date/price, notes), status filter (`ALL`/`OPEN`/`CLOSED`), symbol search, trade log table with close badge, computed P&L/return/R-multiple/planned R:R, edit/delete; `?symbol=X&new=1` prefills the form but leaves the trade log unfiltered.
  - Stock detail (`/stocks?symbol=…`): `WatchlistToggle` star pill (“Add to watchlist” / “In watchlist”, `aria-pressed`, optimistic state) and a “Log a trade” link to `/journal?symbol=X&new=1`.
  - `/login` (`force-dynamic`) — honest “Access gate is off” explainer when `APP_ACCESS_PIN` is unset; PIN form when enabled; already-unlocked visitors are redirected by middleware to the safe `next` target.
  - Footer/nav: nav adds **Watchlist** and **Journal** after Stocks (13 items, scrolls); footer adds Watchlist/Journal links, `ops_v1.0` badge, “Personal workspace · watchlist + journal” tag and conditional `LockButton`; layout metadata updated.
  - `/data-health`: new **Operations · ops_v1.0** panel — “Health alerts, backups & personal workspace”: digest status, issue count, Telegram configured/on, latest backup age; issue list from the last digest; backup archive details (file, created, size, rows, tables, SHA-256, retention, remote sync off, restore command); personal workspace counts with links; “What triggers a Telegram alert” callout; freshness-matrix notes for `ops_health` / `ops_backups`; payload stats add `watchlists` and `journal_entries`.
- **Gate & headers:** `web/src/middleware.ts` (34.7 kB bundle) skips everything when `APP_ACCESS_PIN` is unset; `web/next.config.ts` sets the security headers above.
- **Dependency fix:** `web/package-lock.json` regenerated so the existing `overrides.next.postcss ^8.5.23` is honoured (`postcss@8.5.35` deduped); `npm audit` clean; `next@15.5.31`, `react@19.3.1`, `pg@8.23.1`, `recharts@2.15.4`, `tailwindcss@4.3.5`.

### 3. Verification Performed (Phase 7)

- **Engine tests:** `cd engine && .venv/bin/pytest -q` → **108 passed in 10.01 s** (12 new).
- **Web checks:** `npm run lint` (tsc) clean; `npm run build` clean (all routes incl. `/watchlist`, `/journal`, `/login`, 5 API route groups, middleware); `npm audit` → **found 0 vulnerabilities**; `npm ls postcss` → `8.5.35` deduped under both Next and Tailwind.
- **Live engine verification on Neon:** `init-db` seeds 23 sources; `test-telegram` → HTTP 200 message delivered; `alert-health` → `WARNING` digest sent then deduped on re-run (`unchanged since last alert`); `backup` → `data/backups/alphadesk-backup-20261228-100802.jsonl.gz` (62.23 MB gzip, 1,388,223 rows, 26 tables, SHA-256 `71da66972c6324c34a123eb877b539c6…`); follow-up `alert-health` → `OK` with recovery message sent; state rows `ops_health` and `ops_backups` both **Current**.
- **Live API QA (gate off):** watchlist add RELIANCE 201 (joined close 1228.8, 1D −0.502%, RSI 29.51, stage Downtrend, trade date 2026-12-24) → duplicate 200 `created:false` → unknown symbol 400 → invalid symbol 400 → bad JSON 400 → PATCH note 200 → missing note 400 → PATCH untracked 404 → DELETE 200 → second DELETE 404. Journal: create open 201 → missing symbol 400 → exit date without price 400 → exit before entry 400 → future entry date 400 → non-integer qty 400 → bad direction 400 → PATCH close 200 → GET 200 → invalid id 400 → missing id 404 → DELETE 200 → list empty. All QA rows were deleted (`watchlists` 0, `journal_entries` 0).
- **Access-gate end-to-end (server started with a temporary `APP_ACCESS_PIN`):** page without cookie → `307 /login` (with `?next=` for non-root paths); API without cookie → `401 {"error":"AlphaDesk is locked…"}`; `/login` 200 with form; wrong PIN → 401 after ~350 ms; correct PIN → `{ok:true}` + `alphadesk_access` HttpOnly cookie (30-day expiry, tampered token rejected 401); with cookie page/API 200 and `/login?next=…` → 307 to the validated target (`https://evil.example` and `//evil` fall back to `/`); logout → API 401 again; static icon stays public; footer shows **Lock app** only on the gated server; login route with gate off returns honest 400.
- **Browser QA (headless Chrome via CDP):** desktop 1440×950 and mobile 390×844 — watchlist empty → add RELIANCE + TCS → duplicate add updates note and stays 2 rows → inline note edit → stock detail star toggles INFY to “In watchlist” (`aria-pressed=true`) and persists after reload → “Log a trade” link prefills INFY on `/journal?new=1` → journal create open (unrealized −₹4,165 at latest stored EOD close) → edit to closed 1580 on 2026-12-26 → realized +₹800.00, +5.33%, +1.60R, RR 3.00× planned, win rate 100% → add RELIANCE short (open +₹6.00 / +0.04R) → filters Closed=1 / All=2 / symbol search INFY → Data Health Ops panel shows Digest OK, Telegram configured, backup file + 0.0 days old, counts 3 / 2, restore command → `/login` shows “Access gate is off” → cleanup deletes entries and watchlist rows through the UI (final API counts 0/0). **0 console errors, 0 horizontal overflow on desktop and mobile; light theme checked.** Regression smoke of all 17 pages + 5 APIs returned 200 after the rebuild.

### 4. Database Snapshot (Neon Postgres 18.7, `dry-surf-96033740` / `br-bitter-heart-bijlfpz1`)

As of 2026-12-28 (IST); latest completed stock session **24 Dec 2026** (25 Dec holiday; 26–28 Dec weekend); database size **435 MB** of the 1 GB free limit (**42.5%**); **26 `public` tables** (`neon_auth` untouched); **23 registered sources**; **17 freshness keys**; **437 ingestion runs** (429 SUCCESS, 3 FAILED, 3 SKIPPED_HOLIDAY, 1 PARTIAL, 1 MISSING_SOURCE).

| Table | Rows / state |
|---|---|
| `stocks` / `sectors` / `indices` | 3,159 (2,659 active mainboard; 747 sector-mapped) / 22 / 169 |
| `index_constituents` / `market_calendar` | 1,791 / 1,095 |
| `daily_prices` | 874,013 (2,643 rows on 2026-12-24) |
| `corporate_actions` | 226 (146 verified, 80 unverified `ANOMALY_REVIEW`; 18 active) |
| `index_daily` | 49,617 |
| `market_breadth_daily` | 375 sessions, latest 2026-12-24 |
| `stock_indicators_daily` | 327,925 |
| `sector_metrics_daily` / `index_rrg_daily` | 50,050 / 72,830 |
| `financial_results` / `corporate_events` | 3,187 (597 stocks, 7 quarters, Yahoo `CONSOLIDATED`, `filed_at` NULL) / 240 upcoming `EARNINGS` |
| `sector_fundamentals_quarterly` | 154 = 7 quarters × 22 sectors; 19 ranked in Q2 FY27 & Q1 FY27 |
| `institutional_flows_daily` | 62 = `CASH_PROVISIONAL` 2 (FII −₹1,855.15 Cr, DII +₹2,211.20 Cr on 2026-12-24) + Upstox `NSE_CASH` 60 (2026-11-12 → 2026-12-24) |
| `fpi_sector_flows` / `fpi_sector_backtest` | 2,800 = 112 fortnights × 25 rows (2022-04-30 → 2026-12-15) / 4 rows |
| `research_studies` / `theme_baskets` | 18 snapshots (1 Multibagger, 1 Comeback, 10 Data Points, 6 Themes) / 6 preset baskets |
| `reports` | 5 = 3 live editions (id 5 MORNING 2026-12-28 r1, id 3 FINAL 2026-12-24 r3 `FINAL_VERIFIED`, id 4 PRELIM 2026-12-24 r1) + superseded ids 1–2 |
| **`watchlists`** | **0 rows** (QA rows removed; max 100 symbols) |
| **`journal_entries`** | **0 rows** (QA rows removed) |
| `data_sources` / `dataset_freshness` / `ingestion_runs` | **23** sources (adds `522 ALPHADESK_OPS`) / **17** keys (adds `ops_health`, `ops_backups`) / **437** runs |

**Phase 7 ingestion runs:** 434 `health_alert` SUCCESS (1 issue — pre-backup warning digest sent), 435 `health_alert` SUCCESS (same fingerprint deduped), 436 `backup` SUCCESS (1,388,223 rows), 437 `health_alert` SUCCESS (0 issues — `OK` + recovery sent).

**Dataset freshness currently reported (17 keys; `ops_*` added in Phase 7):**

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
| `research_studies` | Current | 2026-12-24 | 18 snapshots | 1 (survivorship) | 2026-12-27 07:24 |
| **`ops_health`** | **Current** | **2026-12-28** | **1** | **0** | **2026-12-28 10:09** |
| **`ops_backups`** | **Current** | **2026-12-28** | **1,388,223** | **0** | **2026-12-28 10:09** |

- `ops_health` `details_json`: `formula_version ops_v1.0`, `severity ok`, `status_label OK`, `checked_at`, `fingerprint 4f53cda1…`, `issue_count 0`, `issues []`, `metrics {datasets_tracked 15, datasets_current 6, expected_session 2026-12-24, latest_eod_session 2026-12-24, latest_indicators_session 2026-12-24, latest_breadth_session 2026-12-24, latest_flows_session 2026-12-24, failed_runs_lookback 0, partial_runs_lookback 0, unverified_anomalies_total 18, unverified_anomalies_new_7d 0, db_size_mb 435.0, db_size_pct 42.5, backup_age_days 0.0, backup_file alphadesk-backup-20261228-100802.jsonl.gz, watchlist_symbols 0, journal_entries 0}`, `telegram_configured true`, `last_alert_at 2026-12-28 10:09 IST`, `last_alert_status OK`, `last_alert_error null`.
- `ops_backups` `details_json`: `latest_backup_at`, `file alphadesk-backup-20261228-100802.jsonl.gz`, `size_mb 62.23`, `total_rows 1,388,223`, `table_count 26`, `sha256 71da66972c6324c34a123eb877b539c6…`, `restore_command alphadesk restore data/backups/<file> --replace --yes`, `kept_archives 1`, `retention_keep 7`, `remote_sync off`, per-table `row_counts`, `note`.

---

## Known Limitations (as built)

### Phase 7 — Final Integration, Watchlists, Data Health Ops & Polish

- **Broker-API Intraday Breadth was not built.** The optional 09:15–15:30 intraday breadth chart would need a live broker WebSocket/session (Upstox token refresh) plus intraday storage; it is deferred and no placeholder control is shown. All breadth remains official EOD.
- **Saved screener presets were not built.** `screener_presets` was not created; the 21 presets + custom AND filters remain stateless URL-free screens. No dead “Save preset” control is shown.
- **The journal is manual and personal.** No broker sync, order placement or contract notes; P&L, return %, R-multiple, planned R:R and win rate are **calculated on read** from the user's own numbers; open trades are marked at the **latest stored EOD close** (never live) and labelled unrealized; brokerage, taxes, slippage, dividends and partial fills are not modelled. It is a record-keeping tool, not advice.
- **Watchlist is a single flat list.** One row per symbol (max 100, note ≤ 280 chars) with latest stored EOD close and `ind_v1.1` metrics; no multiple named watchlists and no TradingView export.
- **Health alerts are Telegram-only and depend on the local Mac running `alert-health`.** It is not in GitHub Actions (backup is local-only by design; Telegram secrets already exist in Actions for reports). An unchanged issue fingerprint is not re-sent; a cleared issue sends one recovery message; a Telegram delivery failure is recorded in `ops_health.last_alert_error` and retried on the next run. Anomaly alerts only count **new** unverified anomalies in the last 7 days — the 18 long-standing active anomalies remain listed on Data Health for manual review.
- **Backups are local-only portable gzip JSONL.** One archive per run in `data/backups/` (git-ignored), last 7 kept; no off-site sync (state says `remote_sync: off`). They are logical snapshots, not `pg_dump` (local `pg_dump` v17 is incompatible with Neon Postgres 18.7). `restore` was exercised in the SQLite test suite only — it has **not** been run against live Neon; the archive is 62.23 MB gzip. The Mac can lose local backups if its disk fails — copy archives off-machine if that matters.
- **Access gate is a single shared PIN, off by default.** It is only active when `APP_ACCESS_PIN` is set in `web/.env.local` locally and in Vercel (then redeploy). It is not multi-user auth; there is no account recovery beyond changing the env var (which invalidates existing cookies), no rate limiting beyond a 350 ms wrong-PIN delay, and the cookie is HttpOnly + SameSite=Lax with Secure only on HTTPS. Keep the PIN long and private; the gate only protects the app, not Neon credentials.
- **CSP allows inline styles and scripts.** Tailwind/Recharts style attributes and Next.js's hydration bootstrap + theme-init snippet require `'unsafe-inline'` in `style-src`/`script-src`; no nonce-based CSP was implemented. No third-party origins are allowed. HSTS is sent only on Vercel (`VERCEL=1`).
- **Health monitoring runs when scheduled.** `ops_health` shows the last digest and the Data Health panel reads stored state only — it never runs checks live on page render.
- **Deployment is live.** Vercel deploy succeeded (user confirmed) with `DATABASE_URL`; Telegram keys are configured in root `.env` (and Actions). The GitHub Actions workflow still awaits its first manual dispatch once the Actions `DATABASE_URL` secret is set. NSE ingestion and `sync-flows` remain local-Mac only (Akamai blocks cloud IPs); `alert-health` and `backup` are designed to run on the Mac.
- **PostCSS override lives in `web/package.json`.** The `overrides.next.postcss` entry was committed by the user; the Phase 7 lockfile regeneration made it take effect (`postcss@8.5.35` deduped, audit 0). Re-run `npm install` only with the override present; `npm audit fix --force` would jump to Next 16 and must not be used.

### Phase 6 — Market Data Intelligence

- **Survivorship bias is structural.** The 20Y equity archive holds only the **current 2,659 active NSE mainboard stocks** (from Yahoo Finance); delisted, merged and renamed symbols are absent. Every study page carries a survivorship callout, `research_studies` freshness carries `warning_count = 1`, and every snapshot stores a `caveats_text`. Comebacks is the most biased study. All studies are descriptive history, not investable advice.
- **Archive and study runner are local-Mac only.** The ZSTD Parquet archive (130.9 MB) lives under git-ignored `data/parquet/`; `backfill-history` and `run-studies` are not in GitHub Actions. Custom themes saved in the UI show **Pending Update** until `alphadesk run-studies` (or the themes-only flags) runs on the Mac. No Phase 6 workflow exists.
- **Yahoo Finance history is third-party personal-use data.** Split/bonus-adjusted `Close` for returns (dividends excluded; `Adj Close` stored separately). Coverage is uneven for young listings (1,933 of 2,659 symbols have ≥3 years). Indices use official Nifty Indices price OHLC (no total-return series); 33 core indices only.
- **Multibaggers is a rolling 5-year window study, not lifetime high-to-low.** Overlapping baseline vs non-overlapping episodes; sector labels exist for 610 of 1,569 episodes; only top 250 rows stored in Postgres (`rows_truncated = true`); costs, taxes, dividends and liquidity not modelled.
- **Comebacks is one row per stock (its best recovery).** Fall measured on split-adjusted closes from a running peak; reclaim requires close > 50-DMA, close > 200-DMA and 200-DMA above its level 20 sessions earlier; 524 of 600 deep fallers qualify; 120 rows stored + 6 case cards.
- **Data Points are rule-generated charts, not commentary or forecasts.** Seven cards exist; a card is omitted when inputs are missing; stock-based cards use current Nifty 50 membership; only the latest 10 trading sessions are stored.
- **Themes are equal-weight price-return baskets.** No rebalancing, dividends, costs, taxes or liquidity adjustments; custom themes accept 2–30 valid active NSE symbols and a 3–60 character name; presets cannot be replaced/deleted via API; a deleted custom theme's snapshot is removed.

### Phase 5 — Automated Reports

- **Reports are EOD-only and non-AI.** No LLM narrative layer; “Our read” callouts are deterministic calculated text. GIFT Nifty, Nifty 50 intraday chart, confirmed filing-timestamped results filed today, structured corporate deals and corporate calendars are listed `Unavailable` by design and never estimated.
- **NSE Akamai blocks cloud IPs.** GitHub Actions runs the three report editions by reading Neon plus Yahoo/RSS only. A clean 20:00 `FINAL_VERIFIED` requires the Mac to have run `daily` (~19:30 IST) and `sync-flows` (~19:45 IST) that evening; otherwise the edition honestly shows `Pending Update` inputs and stays `FINAL_PARTIAL`.
- **16:15 preliminary quotes are third-party.** Yahoo preliminary quotes cover only Nifty 50, Nifty Bank, India VIX and Nifty 500 while official NSE EOD is absent; labelled preliminary.
- **External feed degradation.** A failed Yahoo global snapshot fetch reuses the latest stored snapshot for at most 4 days (marked fallback). Failed RSS feeds mark affected sections `Unavailable`. RSS stores only title, link, publisher and timestamp (≤8 items/feed across 9 feeds).
- **Legacy live morning report (id 5)** has 5 cover cells because its content hash matched on the builder patch → `NO_CHANGE`; new morning editions include 6 cover cells.

### Carried over from Phases 1–4

- **Quarterly fundamentals coverage is partial and third-party:** 3,187 Yahoo Finance fallback rows, 597 stocks (22.4% of active mainboard), all CONSOLIDATED; Q2 FY27 586 companies = 22.04% of active mainboard (59.5% of the 985-stock AT20 ≥ ₹5 cr universe). `filed_at` is NULL everywhere → post-result moves “—”; banks/NBFCs often lack revenue/operating profit; sector blended ranks exist only for Q2 FY27 / Q1 FY27 (19 each) and Q4 FY26 (2); Diversified and Forest Materials await results. No BSE XBRL parser.
- **Loaded-history high ≠ lifetime ATH** (stock history starts 23 Jun 2025); no 3Y/5Y returns on stock detail; swing scanner tables are long (176 daily / 355 weekly flagged at the last session); screeners are AND-only, size tiers use NSE index proxies (497 stocks), sector labels exist for 747 stocks.
- **Institutional flows:** combined NSE provisional cash still holds only 1 session (24 Dec 2026) because NSE serves latest only; the separate Upstox `NSE_CASH` segment holds 30 NSE-only sessions and is never merged; NSDL FPI covers 112 fortnights (23-sector taxonomy); backtest maps 12 of 23 sectors (±₹1,000 cr threshold, SAME-fortnight contemporaneous, correlation not causation); flows are outside `daily`/`recompute` and refreshed with `sync-flows`.
- **Carried from Phases 1–2:** 80 unverified price anomalies (18 active + 62 inactive/rights); 3 thin sectors (DIVERSIFIED, FOREST_MATERIALS, UTILITIES); RRG is an open approximation; no 7Y P/E bands (only 4 valuation sessions stored); sector index proxies for 11 of 22 sectors; index coverage nuance (daily snapshot through 24 Dec vs 33-index history, 147 of 169 indices with valuation); index history is price return; NSE endpoints need a residential IP; Neon free compute cold-start latency; harmless `pg-connection-string` SSL-mode notice in the web log; `neon_auth` schema (9 tables) unused.

---

## Earlier Phases at a Glance

| Phase | Engine | Web | Data |
|---|---|---|---|
| **P1** | `ind_v1.0`, `breadth_v1.0`; NSE Bhavcopy, delivery %, master, indices, corporate actions, AMFI importer | `/`, `/breadth`, `/data-health`, `/data-sources`, `/methodology`, shell & search | 18 months EOD, breadth, indicators, 18 tables before Phase 2 |
| **P2** | `sector_v1.0` — equal-weight 22-sector composites + open RRG approximation | `/sectors` 4-tab workspace, `/api/sectors`, `/api/sectors/rrg` | 6Y index history for 33 indices, `sector_metrics_daily`, `index_rrg_daily` |
| **P3** | `ind_v1.1`, `fund_v1.0` — swing setups, fundamentals, manual import, Yahoo fallback | `/screeners`, `/stocks`, `/earnings`, `/sectors?tab=revenue`, 4 APIs | `financial_results` 3,187, `corporate_events` 240, `sector_fundamentals_quarterly` 154; suite 34 tests |
| **P4** | `flow_v1.0` — NSE FII/DII daily cash + optional Upstox + NSDL FPI 23-sector history, streaks, heatmap, backtest, manual FPI import | `/flows` 2-tab workspace, `/api/flows`, `/data-health` coverage panel, `/methodology` `flow_v1.0` | `institutional_flows_daily` 62 rows (2 combined + 60 Upstox), `fpi_sector_flows` 2,800 rows, `fpi_sector_backtest` 4 rows; suite 61 tests |
| **P5** | `report_v1.0` — deterministic morning/prelim/final builders, feeds, immutability, freshness, Telegram | `/reports`, `/reports/[id]`, `/api/reports`, `/api/reports/[id]`, home latest-editions panel, data-health panel, methodology rules | `reports` 5 rows (3 live editions), sources 163–165, freshness `reports`; suite 84 tests |
| **P6** | `study_v1.0` — 20Y Parquet backfill, DuckDB 2.0.1 runner, Multibaggers, Comebacks, 7 Data Point cards, equal-weight theme baskets, custom theme curation | `/market-data` 4 tabs, `POST /api/research/themes`, `DELETE /api/research/themes/[slug]`, data-health/sources/methodology panels | archive 130.9 MB (160,744 index rows + 6,948,878 equity rows), `research_studies` 18 snapshots, `theme_baskets` 6 presets, sources 388–389, freshness `research_studies`; suite 96 tests |
| **P7** | `ops_v1.0` — `alert-health`, `test-telegram`, `backup`, `restore`; `watchlists` + `journal_entries` tables; source 522 `ALPHADESK_OPS` | `/watchlist`, `/journal`, stock-detail star + “Log a trade”, Data Health Ops panel, passes: `/login`, middleware gate, auth APIs, security headers, footer Lock button | sources **23**, freshness **17** (`ops_health`, `ops_backups`), tables **26**, runs **437**, DB **435 MB** (42.5%); live backup 62.23 MB / 1,388,223 rows; suite 108 tests |

Full details of each phase remain in `CHANGELOG.md` (v0.2.0–v0.8.0).

---

## Open Items After Phase 7

1. **Add and later remove local Mac cron entries** (`DEPLOYMENT.md` §3 and §3B): `daily` at 19:30 IST, `sync-flows` at 19:45 IST, `alert-health` at 19:50 IST (Mon–Fri) and a weekly `backup` (e.g. Sat 10:00). Keep the Mac timezone on `Asia/Kolkata`. **Remove these crontab lines when local runs are no longer needed** so the Mac stops writing to Neon and calling Telegram. GitHub Actions does not run them.
2. **Optional access gate:** set a long `APP_ACCESS_PIN` in Vercel (Production + Preview) and `web/.env.local`, then redeploy; the site is open without it. Locally the gate is off unless set in `web/.env.local`.
3. **First GitHub Actions dispatch:** once the Actions secret `DATABASE_URL` is set (optional `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN`; variable `APP_BASE_URL`), run **Automated reports → Run workflow** and confirm an edition row appears in `/reports`.
4. **Keep the local-only Phase 6 archive fresh:** after saving/editing/deleting a custom theme run `run-studies --skip-multibaggers --skip-comebacks --skip-data-points`; when new sessions should enter the 20Y archive run `backfill-history` then `run-studies` (optionally a local Saturday entry — remove it with the other cron lines when no longer needed).
5. **Backup hygiene:** copy `data/backups/alphadesk-backup-*.jsonl.gz` off the Mac occasionally if the data matters; the retention is 7 archives and remote sync stays off.
6. **Carried items:** quarterly fundamentals source revisit (user decision); optional AMFI half-yearly market-cap file to replace proxy cap tiers (497 stocks); 7Y P/E bands need accumulated valuation snapshots. Deferred by design: broker-API Intraday Breadth, saved screener presets.
