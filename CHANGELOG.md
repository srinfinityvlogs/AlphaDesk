# CHANGELOG

All notable changes to the Personal Indian Equity Market Intelligence Platform are recorded here.

## [0.8.0] — 2026-12-28 (Phase 7: Watchlist, Journal, Data Health Ops, Telegram alerts, Backups & Security)

### Added — Data Engine (`engine/`)
- **`ops_v1.0` package `engine/alphadesk/ops/`:**
  - `health.py` — `evaluate_health` reads stored pipeline state and returns a structured report with severity (`ok`/`warn`/`critical`), issues list, stable SHA-256 fingerprint and metrics. Checks: (1) freshness statuses `Update Failed` (critical) and `Pending Update`/`Delayed`/`Unavailable` (warn), excluding `ops_*`; (2) expected NSE EOD session vs stored `daily_prices` using `market_calendar` and `eod_expected_after_ist` 19:00 IST (critical `eod_missing`) plus stale indicators / breadth / FII-DII cash (warn); (3) `FAILED` and `PARTIAL`/`MISSING_SOURCE` ingestion runs within `failed_run_lookback_hours` 24; (4) new unverified price-jump anomalies in the last 7 days (warn); (5) Postgres DB size vs the 1,024 MB Neon free tier — warn at `db_alert_pct` 80%, critical at `db_critical_pct` 90%; (6) local backup age from `ops_backups` — missing or older than `backup_max_age_days` 8; (7) informational watchlist/journal counts. `format_telegram_digest` (plain text, trimmed to `telegram_max_chars` 3,500, optional `APP_BASE_URL` link), `run_health_alert` (sends only when the issue fingerprint is new/changed; one-time recovery message when a previously-alerted problem clears; deduped otherwise; delivery failures recorded in `last_alert_error` and retried next run; logs a `health_alert` run; writes `ops_health` and keeps `ops_backups` status honest), `test_telegram`.
  - `backup.py` — portable gzipped JSON Lines backup (`alphadesk-jsonl-v1`): header with table/column order, one `{"t": table, "r": [...]}` line per row in FK-safe order, footer with per-table counts, total rows, SHA-256 and bytes. `backup_database` writes `data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz`, prunes to the last `backup_keep` 7 archives, logs a `backup` run and upserts `ops_backups` freshness. `restore_backup` validates the header, streams rows back in one transaction (additive `ON CONFLICT DO NOTHING` by default; `--replace` clears archive tables first, children before parents) and resets Postgres serial sequences.
- **New models/tables:** `Watchlist` → `watchlists` (`watchlist_id` PK, `symbol` UNIQUE, `note`, `created_at`); `JournalEntry` → `journal_entries` (`entry_id` PK, `symbol`, `direction` `LONG`/`SHORT`, `entry_date`, `entry_price`, `quantity`, `exit_date`, `exit_price`, `stop_price`, `target_price`, `setup`, `notes`, `created_at`, `updated_at`; indexes on `symbol`, `entry_date`). **No `screener_presets` table was created.**
- **Config / registry:** `OpsConfig` + `Settings.ops` (formula version `ops_v1.0`, thresholds above); source **`522 ALPHADESK_OPS`** (class E, `internal://alphadesk/ops`); freshness keys **`ops_health`** and **`ops_backups`**.
- **CLI:** `alphadesk alert-health [--dry-run] [--force] [--no-telegram]`, `alphadesk test-telegram [--message TEXT]`, `alphadesk backup [--out DIR] [--keep N] [--tables a,b]`, `alphadesk restore FILE [--replace] [--yes]` (requires `--yes`). `alphadesk health` now counts `research_studies`, `theme_baskets`, `watchlists`, `journal_entries`.
- **Tests:** new `tests/test_phase7_ops.py` — **12 tests** (tables/models/source, clean state OK, failures/freshness/anomalies, missing EOD + stale derivatives, backup age/missing, digest trimming, alert dedupe/force/recovery + run log, delivery failure retry, dry-run + unconfigured Telegram, `test_telegram`, backup/restore round trip, retention + table subset + corrupt archive). Source-count test updated to 23 sources. **Suite total 108 passed.**

### Added — Web App (`web/`)
- **Watchlist (`/watchlist`, `force-dynamic`):** `WatchlistWorkspace` with 4 stat tiles (tracked symbols, advancing today, average 1-day move, stale/unpriced), add form (symbol + optional note ≤ 280 chars), table of tracked stocks with latest stored EOD close, 1-day change, RSI-14, stage badge and session date (LATERAL joins to `daily_prices` / `stock_indicators_daily`), inline note edit, “Log a trade” link, remove confirmation and empty state. **Stock detail** gains a star `WatchlistToggle` (Add to watchlist / In watchlist, `aria-pressed`, persisted) and a “Log a trade” link to `/journal?symbol=X&new=1`.
- **Personal Trading Journal (`/journal`, `force-dynamic`, optional & fully manual):** `JournalWorkspace` with optional-journal callout, stat tiles (entries open/closed, realized P&L, unrealized P&L, win rate, average R), create/edit form (symbol, Long/Short segmented control, setup suggestions, entry date/price, quantity, stop, target, exit date/price, notes), status filter (`ALL`/`OPEN`/`CLOSED`), symbol search, trade log table with close badge and **calculated on read** P&L, return %, R-multiple and planned R:R (`computeJournalMetrics`, `summarizeJournal` in pure `web/src/lib/journal.ts`). Open trades are marked at the latest stored EOD close (unrealized, never live). `?symbol=X&new=1` prefills the form without filtering the log. Exiting a trade sets the close badge.
- **APIs (`force-dynamic`):** `GET/POST /api/watchlist` (201 created; 200 `created:false` for an existing symbol, note updated only if `note` supplied; 400 invalid/unknown symbol or bad JSON; 409 100-symbol cap; 503 DB), `PATCH/DELETE /api/watchlist/[symbol]`, `GET/POST /api/journal` (201 created; 400 validation), `PATCH/DELETE /api/journal/[id]`. Journal validation: direction LONG/SHORT, dates `YYYY-MM-DD` with no future dates (IST), exit date and price both-or-neither, exit ≥ entry, prices > 0 ≤ 1,000,000, integer quantity 1–100,000,000, setup ≤ 80 chars, notes ≤ 2,000 chars, symbol validated against `stocks`.
- **Data Health Ops panel:** new **Operations · ops_v1.0** section “Health alerts, backups & personal workspace” — digest status/severity, checked time, issue count and issue list from the last digest, Telegram health alerts state, backup archive card (file, created, age, size, rows, tables, SHA-256, retention, remote sync off, restore command), personal workspace counts with links to `/watchlist` and `/journal`, and a “What triggers a Telegram alert” callout. Freshness matrix notes for `ops_health`/`ops_backups`; payload stats add `watchlists` and `journal_entries`.
- **Optional passcode gate (`APP_ACCESS_PIN`):** `web/src/lib/access.ts` (pure Web Crypto), `web/src/middleware.ts`, `/login` page + `LoginForm`, `POST /api/auth/login`, `POST /api/auth/logout`, conditional footer `LockButton`. Gate is completely off when the env var is unset. When set: pages redirect to `/login?next=…`, APIs return `401 {"error":"AlphaDesk is locked…"}`, `/login` and `/api/auth/*` stay public; PIN checked via SHA-256 + constant-time compare with a 350 ms delay on failure; cookie `alphadesk_access` = `<expiry>.<HMAC-SHA256>` keyed with `alphadesk-access-v1:<pin>`, HttpOnly, SameSite=Lax, Secure on HTTPS, 30 days; `next` limited to same-origin absolute paths; valid cookie on `/login` → 307 to target; `/login` shows an honest “Access gate is off” explainer when disabled.
- **Security headers (`web/next.config.ts`):** `poweredByHeader: false`; Content-Security-Policy (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, inline styles/scripts allowed for Tailwind/Next hydration, no third-party origins, `unsafe-eval` + `ws:` in dev only); `X-Content-Type-Options: nosniff`; `X-Frame-Options: DENY`; `Referrer-Policy: strict-origin-when-cross-origin`; `Permissions-Policy` (camera/microphone/geolocation/payment/usb off); `Cross-Origin-Opener-Policy: same-origin`; `Strict-Transport-Security` only when `VERCEL === "1"`.
- **Navigation/footer:** nav adds **Watchlist** and **Journal** after Stocks (13 items); footer adds both links, `ops_v1.0` badge, “Personal workspace · watchlist + journal” tag and the conditional Lock button; layout metadata description updated.

### Fixed
- **`npm audit` now 0 vulnerabilities:** the user's `overrides.next.postcss: ^8.5.23` in `web/package.json` was being ignored because `web/package-lock.json` still pinned Next's nested `postcss@8.4.31`. Regenerated the lockfile (`rm -rf node_modules package-lock.json && npm install`): `postcss@8.5.35` dedupes under both Next 15.5.31 and Tailwind, all 154 lock entries keep integrity hashes, **`npm audit` reports 0 vulnerabilities**.
- **Journal log filter:** `JournalWorkspace` no longer seeds the trade-log symbol search from `?symbol=` — the query param only prefills the new-entry form, so an existing log is never hidden behind the filter.

### Data (live Neon, 2026-12-28 IST)
- **26 `public` tables** (adds `watchlists`, `journal_entries`; both empty after QA cleanup), **23 sources** (adds 522 `ALPHADESK_OPS`), **17 freshness keys** (adds `ops_health`, `ops_backups`), **437 ingestion runs** (429 SUCCESS, 3 FAILED, 3 SKIPPED_HOLIDAY, 1 PARTIAL, 1 MISSING_SOURCE), DB **435 MB** of 1,024 MB (**42.5%**).
- **Phase 7 runs:** 434 `health_alert` SUCCESS (1 issue — pre-backup warning digest sent), 435 `health_alert` SUCCESS (unchanged fingerprint deduped), 436 `backup` SUCCESS (1,388,223 rows), 437 `health_alert` SUCCESS (0 issues — `OK` + recovery sent).
- **First live backup:** `data/backups/alphadesk-backup-20261228-100802.jsonl.gz` — 62.23 MB gzip, 1,388,223 rows, 26 tables, SHA-256 `71da66972c6324c34a123eb877b539c6…`, retained 1 of 7, `remote_sync: off` (git-ignored, local only).
- `ops_health` freshness: **Current**, `severity ok`, `status_label OK`, checked 2026-12-28 10:09 IST, 0 issues, `datasets_tracked 15`, `datasets_current 6`, latest EOD/indicators/breadth/flows session 2026-12-24, `unverified_anomalies_total 18` / new 0, `db_size_mb 435.0` / 42.5%, `backup_age_days 0.0`, `telegram_configured true`, `last_alert_status OK`.
- `ops_backups` freshness: **Current**, `latest_backup_at` 2026-12-28 10:08 IST, 62.23 MB, 1,388,223 rows, 26 tables, per-table `row_counts`, `restore_command`, `retention_keep 7`.

### Verified
- `pytest`: **108 passed** (12 new). `npm run lint` (tsc) clean; `npm run build` clean (all routes incl. `/watchlist`, `/journal`, `/login`, 5 API route groups, middleware 34.7 kB); `npm audit` → 0 vulnerabilities.
- Engine live on Neon: `init-db` → 23 sources; `test-telegram` → delivered (HTTP 200); `alert-health` → warning sent → deduped → post-backup `OK` + recovery sent; `backup` → archive + metadata above.
- API QA: watchlist add 201 → duplicate 200 `created:false` → unknown/invalid symbol 400 → bad JSON 400 → PATCH note 200 → missing note 400 → PATCH untracked 404 → DELETE 200 → 404; journal create 201 → missing symbol / exit date without price / exit before entry / future date / non-integer qty / bad direction 400 → PATCH close 200 → invalid id 400 → missing id 404 → DELETE 200. All QA rows removed.
- Access-gate E2E (temporary PIN): page 307 → `/login` (with `next`), API 401 JSON, login page 200, wrong PIN 401, correct PIN sets HttpOnly `alphadesk_access` cookie, cookie → page/API 200, tampered cookie 401, `/login?next=…` with cookie → 307 to safe target (external/`//evil` → `/`), logout → 401 again, static asset public, Lock button only when gated, gate-off login route 400.
- Browser QA (headless Chrome CDP): desktop 1440×950 + mobile 390×844 — full watchlist add / duplicate / inline note edit / star toggle on stock detail / journal create → close → second open short / filters / Data Health Ops panel / login-off explainer / UI cleanup; **0 console errors, 0 horizontal overflow**; light theme checked; all 17 pages + 5 APIs HTTP 200 regression smoke.

### Known Limitations
- **Deferred optional items (not built, no dead controls):** broker-API Intraday Breadth (needs live broker WebSocket/session + intraday storage); saved `screener_presets`.
- **Journal is manual:** no broker sync/orders; P&L/R-multiple/win-rate calculated on read from user-entered numbers; open trades marked at latest stored EOD close (never live); no brokerage, taxes, slippage or dividends.
- **Watchlist is a single flat list:** max 100 symbols, note ≤ 280 chars, no multiple lists, no TradingView export.
- **Health alerts are Telegram-only and run only when scheduled** (`alphadesk alert-health`, designed for a local Mac cron); Data Health reads stored digest state, never live checks. A new issue fingerprint triggers a message; unchanged issues are deduped; recovery sends one message.
- **Backups are local-only portable gzip JSONL** (not `pg_dump`; local pg_dump v17 cannot dump Neon PG 18.7), retention 7, no off-site copy; `restore` tested on SQLite only, never run against live Neon.
- **Access gate is a single shared PIN, off by default**, activated only by `APP_ACCESS_PIN` (set in Vercel + `web/.env.local` then redeploy); no multi-user accounts, CSRF tokens beyond SameSite=Lax, or rate limiting beyond a 350 ms delay; CSP keeps `'unsafe-inline'` for Next/Tailwind.
- Carried from Phases 1–6: survivorship bias in 20Y studies, local-only Parquet archive/`run-studies` (no GHA workflow), partial Yahoo fundamentals (22.04% latest-quarter coverage, `filed_at` NULL), NSE Akamai blocks cloud IPs (Mac cron for `daily`/`sync-flows`), 12-of-23-sector FPI backtest, 80 unverified price anomalies, no 7Y P/E bands, RRG open approximation, reports EOD-only/non-AI.

## [0.7.1] — 2026-12-28 (Vercel deploy unblocked: Next.js security update)

### Fixed
- **Vercel deployment blocked by CVE-2025-66478** (“Vulnerable version of Next.js detected”): `web/package.json` pinned Next.js `15.5.0`. Upgraded to **Next.js `15.5.31`** (latest 15.5 backport) and ran `npm audit fix`, which also bumped the optional `sharp` image dependency `0.34.5 → 0.35.6` (patched libvips/libheif/librsvg advisories). `web/package-lock.json` updated. No application code changed.
- ~~Known residual audit note: Next.js 15.5.31 pins its internal build-time `postcss@8.4.31`…~~ **Resolved in `[0.8.0]`** below: the `overrides.next.postcss` entry added in `d880278` took effect after regenerating `web/package-lock.json` (`postcss@8.5.35` deduped, `npm audit` 0 vulnerabilities) — no Next.js 16 upgrade was needed.

### Verified
- `npm run lint` (tsc) clean; `npm run build` clean on Next.js 15.5.31 — same 33 routes.
- Local production smoke against live Neon: `/`, `/market-data`, `/flows`, `/reports`, `/data-health`, `/data-sources`, `/methodology`, `/api/health` all HTTP 200 (DB connected).
- `IMPLEMENTATION_STATUS.md` and `DEPLOYMENT.md` updated with deployment status and CVE troubleshooting.

## [0.7.0] — 2026-12-27 (Phase 6: Market Data Intelligence + Upstox ₹ crore fix)

### Added — Data Engine (`engine/`)
- **20-year ZSTD Parquet archive (`study_v1.0`)** in new package `alphadesk/research/`:
  - `archive.py` — one-time backfill via `alphadesk backfill-history`: official Nifty Indices 20Y OHLC for 33 core indices (`index_history_20y.parquet`, 160,744 rows, 2006-12-27 → 2026-12-24, 2,734,714 bytes) and Yahoo Finance daily history via `yfinance` for the current active NSE mainboard universe (`equity_prices_20y.parquet`, 2,659 of 2,659 symbols, 6,948,878 rows, 0 missing, 45 batches, 134,556,200 bytes; `Close` split/bonus-adjusted, `Adj Close` as `adj_close`), plus `research_manifest.json` (bytes, SHA-256, row/symbol counts, source notes, built_at). Raw batch cache under `data/raw/yahoo_history/`; `data/parquet/` is git-ignored. Total archive **130.9 MB**. Equity universe = currently active stocks only → survivorship-biased.
  - `multibaggers.py` — `MULTIBAGGER` study: base = first trading-day close of each month; exit = close on/before base + 5 years; multiple = exit/base; peak = max close in window/base; **non-overlapping episodes per stock**; baseline = all monthly 5-year windows; thresholds 5× / 10×. Live: 217,304 windows, 31,318 ≥5× windows (base rate 14.41%), 11,081 ≥10× (5.10%), 1,569 non-overlapping 5× episodes (93 at 10×), 1,219 unique stocks, median 5.64×, median peak 6.49×, median 4.48 years to 5×, median worst drawdown −58.7%; 9-row trait table vs baseline, sector mix (610 classified / 959 unclassified), start-year wave, top-250 rows, Nifty 500 context.
  - `comebacks.py` — `COMEBACK` study: running-peak drawdown ≤ −90%, future high ≥ 5× trough close, Stage 2 reclaim after trough (close > 50-DMA, close > 200-DMA, 200-DMA above its level 20 sessions earlier), first reclaim day, base weeks, old-peak reclaim status; one best row per stock. Live: 600 stocks with a ≥90% fall, 524 comebacks (87.3%), 244 reclaimed the old peak (46.6%), median fall −95.4%, median rise 25.66× in 4.94 years, median base 23.2 weeks; 6 case cards with sampled price/marker series, 120 stored rows.
  - `data_points.py` — `DATA_POINTS` study: rule-generated chart cards (built only when inputs exist) — Nifty 50 drawdown map, Nifty 50 YTD leaders & laggards, Monthly seasonality, Nifty 500 vs 200-day average, Smallcap vs largecap relative strength, Nifty 50 calendar-year returns, Sectoral indices YTD price return. Latest **10 sessions stored** (2026-12-11 → 2026-12-24), **7 cards per session**; no LLM text or forecasts.
  - `themes.py` — equal-weight thematic baskets: 6 editorial presets seeded into `theme_baskets` (Defence & Aerospace 8 symbols, Power & Transmission 10, IT & Digital Services 10, EV & Mobility 12, Pharma & Healthcare 10, Consumer & Retail 10), plus custom-theme seed/CRUD helpers; `compute_theme_payloads` returns YTD / 1Y / 3Y / 5Y equal-weight price returns with coverage, leaders/laggards and per-holding rows (missing symbols carry a reason).
  - `runner.py` — `run_studies`: DuckDB **2.0.1** views `equities` / `indices`; persists compact snapshots in `research_studies` keyed `study_key` (`multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>`, `theme:<slug>`) with `summary_json`, `rows_json`, `caveats_text`, `content_hash`, `methodology_version`; removes stale Data Point sessions and snapshots for removed themes; logs `generate_studies` under `ALPHADESK_RESEARCH_ENGINE`; updates freshness `research_studies` (`Current` if archive end ≤ 10 days else `Historical`; `warning_count = 1` for survivorship bias; `Update Failed` on exception without erasing snapshots).
- **Config / models / sources:** `ResearchConfig` + `Settings.research` (`formula_version study_v1.0`, 20Y, 5×/10×, 90% drawdown, 10 Data Point sessions, 60-symbol Yahoo batches); new tables `research_studies` and `theme_baskets` (see `DATABASE_SCHEMA.md`); new sources `388 YAHOO_FINANCE_HISTORY` (B), `389 ALPHADESK_RESEARCH_ENGINE` (E); new freshness key `research_studies`.
- **CLI:** `alphadesk backfill-history [--years 20] [--end YYYY-MM-DD] [--limit N] [--batch-size N] [--refresh] [--skip-indices] [--skip-equities]` and `alphadesk run-studies [--as-of YYYY-MM-DD] [--dp-days N] [--skip-multibaggers] [--skip-comebacks] [--skip-data-points] [--skip-themes]`.
- **Tests:** new `tests/test_research.py` — **12 tests** (Yahoo wide parse, cached batch disk reuse, multibaggers episodes/traits/empty, comebacks deep-fall/Stage 2/case cards/shallow ignored, 7 Data Points + omissions, theme payload + seed/CRUD helpers, `run_studies` end-to-end on SQLite + temp Parquet incl. second-run stale cleanup and failure → `Update Failed`). Suite total **96 passed** (4.54 s).
- **Upstox fix (`calcs/flows.py`):** Upstox Market Information API returns amounts **directly in ₹ crore**; `parse_upstox_activity` no longer divides by `1e7` (which had stored near-zero values). Live `alphadesk sync-flows` stored **60 real `NSE_CASH` rows** (30 sessions × FII/DII, 2026-11-12 → 2026-12-24; source `UPSTOX_FII_DII`), stored separately from the combined `CASH_PROVISIONAL` series (still 2 rows, 2026-12-24). `institutional_flows_daily` now holds **62 rows**.

### Added — Market Data in the Web App (`web/`)
- **`/market-data` (`force-dynamic`)** — four-tab Market Data Intelligence workspace (`?tab=points|multibaggers|comebacks|themes`, default `points`): header “Market Data · study_v1.0” / “Research from twenty years of prices”, `research_studies` freshness badge + computed timestamp, archive strip (130.9 MB · 6,948,878 rows · 2,659 stocks, DuckDB 2.0.1, dates), survivorship callout, setup callout when the archive/studies have not been generated, failed-run callout, invalid tab/theme fallbacks.
- **Data Points tab:** 10 session chips (`?date=YYYY-MM-DD`), KPI chips, deterministic cards rendered by dependency-free SVG `DataPointChart` (5 kinds: `drawdown_zone`, `hbar`, `column`, `dma_line`, `ratio_line`), Sourced/Calculated labels, explanatory callout, empty state.
- **Multibaggers tab:** six headline stats, survivorship callout, start-year wave chart, sector-mix bars, 9-row trait table (baseline / 5–10× / 10×+), 5×/10×+ episode filter, sortable episode table with 25-row default, Show all and stored-truncation notice (“top 250 of 1,569 episodes kept in Postgres”).
- **Comebacks tab:** headline stats (524 / 600 / 87.3% / 244), survivorship callout, rise distribution & sector mix, six “second act” case cards (CASE 01–06) with marker charts, 120-row sortable table (25 default → Show all).
- **Themes tab:** basket chips (6 presets + custom), selected-basket header, YTD / 1Y / 3Y / 5Y equal-weight return tiles with coverage, holdings table (sorted by 1Y, base-date tooltips, missing symbols shown unavailable), preset-basket caveat, **custom theme form** (name 3–60 chars, optional description, 2–30 distinct valid active NSE symbols) with inline validation; saved custom baskets show Pending Update until computed; replace/remove custom baskets; delete redirects via `window.location.assign("/market-data?tab=themes")` so the server-rendered list refreshes.
- **New modules:** `web/src/lib/research.ts` (client-safe types/formatters only), `web/src/lib/research-server.ts` (server-only queries + theme writes; never imported by client components), `web/src/components/research/{DataPointChart,DataPointsPanel,MultibaggersView,ComebacksView,ThemesView}.tsx`.
- **APIs (`force-dynamic`):** `POST /api/research/themes` (create 201 / replace 200; 400 validation — name length, 2–30 valid active symbols, unknown symbols; 409 preset slug; 503 DB unreachable) and `DELETE /api/research/themes/[slug]` (200, 400 preset, 404 missing, 503 DB).
- **Supporting pages & chrome:** nav marks Market Data live; footer “Live now · Phases 1–6” + `study_v1.0` badge; `/data-health` adds the archive & studies panel (archive rows/bytes, DuckDB version, snapshot counts, theme count, `research_studies` freshness); `/data-sources` lists all 22 sources (adds `YAHOO_FINANCE_HISTORY`, `ALPHADESK_RESEARCH_ENGINE`) and the local-only archive terms note; `/methodology` adds the `study_v1.0` badge and 7-rule panel.

### Data
- **Phase 6 runs:** 426 `sync_nse_fii_dii` SUCCESS (2), 427 `sync_upstox_cash` SUCCESS (60), 428 `generate_studies` SUCCESS (130), 429 `generate_studies` FAILED (interrupted during setup; superseded by run 430, no freshness impact), 430 SUCCESS (370), 431 SUCCESS (250), 432 SUCCESS (63), 433 SUCCESS (60). Earlier 422–425 verified sync + recompute.
- `research_studies`: **18 snapshots** = `MULTIBAGGER` 1 (250 stored rows), `COMEBACK` 1 (120 stored rows + 6 case cards), `DATA_POINTS` 10 (7 cards each), `THEME_BASKET` 6 (60 holdings total). `theme_baskets`: **6 preset rows**, no custom rows after QA cleanup.
- `institutional_flows_daily`: **62 rows** = 2 `CASH_PROVISIONAL` + 60 `NSE_CASH`; freshness `institutional_flows` Current, row_count 62, `upstox_configured: true`, segments + last sync details.
- Freshness `research_studies`: **Current**, latest_data_date 2026-12-24, row_count 18, warning_count 1, `last_success_at` 2026-12-27 07:24 IST; details archive (bytes, hashes, DuckDB 2.0.1, survivorship_bias true), counts, theme_count 6, formula_version `study_v1.0`.
- Neon database: **24 `public` tables**, **22 sources**, **15 freshness keys**, **433 ingestion runs** (425 SUCCESS, 3 FAILED, 3 SKIPPED_HOLIDAY, 1 PARTIAL, 1 MISSING_SOURCE), **434.8 MB** of 1 GB (42.5%).

### Fixed
- **Upstox cash values scaled wrongly:** `parse_upstox_activity` divided ₹ crore payloads by `1e7`, storing near-zero amounts; now stored as received. Verified live: 60 `NSE_CASH` rows, 2026-11-12 → 2026-12-24; 24 Dec FII −₹1,855.15 Cr / DII +₹2,211.20 Cr. Combined provisional segment remains separate and untouched.
- **Themes delete refresh:** after a successful `DELETE`, the client now navigates with `window.location.assign("/market-data?tab=themes")` instead of `router.push` + `router.refresh`, which previously left a stale deleted theme chip on screen.
- **`/flows` cash tab** shows a segment selector when both `CASH_PROVISIONAL` and `NSE_CASH` exist, with separate streak/chart/history-accumulating states per segment (never blended).
- **Report source-seeding test** updated from 20 → 22 sources; `/data-health`, `/data-sources`, `/methodology`, nav and footer updated for Phase 6.

### Verified
- `pytest`: **96 passed** (12 new). `npm run lint` (tsc) clean; `npm run build` clean — 33 routes, `/market-data` 17.5 kB / 240 kB first load.
- Headless Chrome CDP QA: **desktop 1600×1000 — 18/18 checks; mobile 390×844 — 18/18 checks; 0 failures, 0 failed loads, 0 console errors, 0 horizontal overflow.**
- API matrix: too few symbols 400, unknown symbol 400, empty name 400, create 201, replace 200, preset delete 400, missing delete 404, delete 200 → 404.
- Live pending → computed → removed round-trip: POST `QA Roundtrip Basket` (HAL, BEL, TCS) → Pending Update; `run-studies` (themes only) → `theme:qa-roundtrip-basket` computed (`Calculated · study_v1.0`, YTD +3.26%, 3 of 3 symbols with history, 1Y +2.03%); DELETE 200 → snapshot removed; themes-only rerun restored 6 preset snapshots and `theme_count = 6`; no QA rows remain.
- UI spot checks: 10 Data Point chips (7 cards, SVG), Multibaggers 10×+ filter (93 stored rows kept, 25 shown of 1,569 total; Show all 250), Comebacks 6 case cards + 25 → Show all 120, Themes preset switch (IT & Digital Services: 10 holdings, YTD −12.17%), `/data-sources` 22 sources, `/data-health` research panel, `/methodology` Phase 6 rules, regressions `/reports`, `/reports/5`, `/flows`, home.
- Screenshots reviewed desktop + mobile (Data Points, Multibaggers, Comebacks, Themes, data health, methodology).

### Known Limitations
- **Survivorship bias is structural:** 20Y equity archive = current 2,659 active NSE mainboard stocks only (delisted/merged/renamed absent); disclosed on every study, `warning_count = 1`, stored caveats. Comebacks is the most affected.
- **Local-Mac only:** Parquet archive (130.9 MB, git-ignored) and `backfill-history` / `run-studies` are not in GitHub Actions; web reads persisted snapshots. Custom themes show Pending Update until `alphadesk run-studies` runs on the Mac. Only top 250 multibagger rows and 120 comeback rows are stored in Postgres (full aggregates in summary_json); only latest 10 Data Point sessions are kept.
- **Yahoo history:** third-party, personal use, split/bonus-adjusted close (dividends excluded), uneven coverage for young listings (1,933 of 2,659 have ≥3Y). Data Points stock cards use current Nifty 50 membership.
- **Upstox:** `NSE_CASH` covers only the latest ~30 sessions per sync (no deep history from the API); token is configured only in local `.env`; combined `CASH_PROVISIONAL` still has 1 session (NSE latest-only).
- **Deployment still pending:** GitHub repo, Actions secrets and Vercel import await the user (`DEPLOYMENT.md` §2). `sync-flows` remains outside the shipped `launchd` template.
- Carried from Phases 1–5: partial Yahoo fundamentals (22.04% latest-quarter coverage, no `filed_at`), 12-of-23-sector FPI backtest mapping, 80 unverified price anomalies, no 7Y P/E bands, RRG open approximation, report feeds EOD-only/non-AI, watchlist deferred to Phase 7.

## [0.6.0] — 2026-12-26 (Phase 5: Automated Reports)

### Added — Data Engine (`engine/`)
- **`report_v1.0`** in new modules `alphadesk/report_core.py`, `report_builders.py`, `report_engine.py` and `calcs/reports.py`: deterministic, holiday-aware (`market_calendar`, `Asia/Kolkata`) editions — `MORNING` (`08:30 IST Pre-Market`, report date = upcoming trading day, `reference_session` = prior trading session, 10 sections), `PRELIM` (`16:15 IST Preliminary`, session date, status `PRELIMINARY`, 10 sections) and `FINAL` (`20:00 IST Final`, session date, status `FINAL_VERIFIED` when no final-required input is missing else `FINAL_PARTIAL` “Final Edition — Inputs Pending”, 10 sections). **No LLM narrative**; every block is built from stored SQL rows or clearly labelled external snapshots.
- **Immutable snapshots & revisions:** SHA-256 `content_hash` over content excluding volatile `fetched_at`/`generated_at`; identical regeneration returns `NO_CHANGE` (no row), changed content inserts `revision + 1` and flips `is_latest` on older rows. Missing inputs are never estimated: `missing_inputs_json` records key/label/status (`Pending Update` / `Unavailable`)/detail/sections/`required_for_final`. By-design unavailable today: final/prelim 2 (`corporate_deals_structured`, `corporate_calendar`); morning 5 (`gift_nifty`, `nifty_intraday`, `results_filed_today`, `corporate_deals`, `corporate_calendar`).
- **Report feeds collector** (`collectors/report_feeds.py`): `fetch_global_snapshot` (9 global indices + 6 commodities/FX via `yfinance`; failed live fetch reuses latest stored snapshot up to 4 days, marked fallback), `fetch_prelim_index_quotes` (Nifty 50, Nifty Bank, India VIX, Nifty 500; only rows dated exactly the report date; used only when official NSE EOD is absent for the 16:15 prelim), `parse_rss_bytes` / `fetch_rss_items` (9 public feeds: RBI, SEBI, Business Standard ×3, Mint ×3, CNBC; ≤8 items/feed; title/link/publisher/timestamp only; per-feed failures isolated), `send_telegram_message`; explicit `certifi` CA bundle.
- **New model/table `reports`** (PK `report_id`, `report_type`, `report_date`, `revision`, `is_latest`, `status`, `slot_label`, `title`, `subtitle`, `reference_session`, `generated_at`, `sections_json`, `missing_inputs_json`, `cover_json`, `global_snapshot_json`, `news_json`, `word_count`, `reading_minutes`, `content_hash`, `formula_version`, `created_at`; UNIQUE `(report_type, report_date, revision)`; indexes `(report_type, report_date)` and `(is_latest, report_date)`).
- **New sources (3):** `163 YAHOO_FINANCE_GLOBAL` (B), `164 NEWS_RSS_FEEDS` (B), `165 ALPHADESK_REPORT_ENGINE` (E). **New freshness key:** `reports` (`Current` when no pending and no required-for-final gaps, else `Latest Available`; rich `details_json`).
- **CLI:** `generate-report --type {morning,prelim,final} [--date YYYY-MM-DD] [--no-global] [--no-rss] [--no-prelim] [--no-telegram]`. Logs `ingestion_runs` as `REPORT_MORNING` / `REPORT_PRELIM` / `REPORT_FINAL`; weekends/holidays log `SKIPPED_HOLIDAY` with no report row and no freshness write.
- **Tests:** `tests/test_reports.py` — **23 tests** (formatters, content hash order independence, RSS/Atom link-out-only parsing, feed failure isolation, holiday/weekend skip, missing-calendar honest failure, final content, `NO_CHANGE` → new-revision flow, final partial without invented data, prelim Yahoo quotes vs official EOD, morning prior-session/unavailable list, global fallback freshness, stale snapshot not reused, RSS failure, Telegram only on new revision, seeded sources). Engine suite total **84 passed**.

### Added — Reports in the Web App (`web/`)
- **`/reports` archive:** masthead “AlphaDesk · Automated Reports · report_v1.0” with edition cadence line, latest-edition hero (slot label, status, cover metric grid, reading time, missing-input chips), recent edition cards, chronological archive rows, edition filter chips (`?type=MORNING|PRELIM|FINAL`, client-side navigation), “How reports work” 3-panel explainer, empty state; `force-dynamic`.
- **`/reports/[id]` reader:** sticky toolbar (back to Reports, slot label, status chip, White/Black reader theme toggle, `A−`/`A+` scale persisted in localStorage, Print), mobile `<details>` + desktop sticky aside table of contents, Missing inputs panel (`#missing-inputs`), masthead, sections rendered by `ReportBlocks` (7 block types: paragraph, bullets, table, KPI tiles, callout, sparkline, key-value), revisions list, colophon (no-LLM statement, formula version, content hash), adjacent newer/older navigation.
- **New helper modules:** `web/src/lib/reports-server.ts` (server-only report queries, ordering `report_date DESC, FINAL/PRELIM/MORNING, generated_at DESC, report_id DESC`), `web/src/lib/reports.ts` (pure metadata/date formatters), `web/src/components/reports/ReportBlocks.tsx`, `web/src/components/reports/ReportReaderControls.tsx`.
- **APIs:** `GET /api/reports` (`?type=`, `?limit=`, `?id=`; 400 on invalid type, 404 missing id; list omits full sections) and `GET /api/reports/[id]` (400 non-positive int, 404 missing), both `force-dynamic`; API list order `[5, 3, 4]`.
- **Supporting pages:** `/` gains the “Latest editions” panel (3 latest live report cards); `SiteHeader`/`SiteFooter` are `no-print`; footer says “Live now · Phase 1–5” with `report_v1.0` chip; `/reports` removed from the planned-phase map; `/data-health` adds the “Report editions & missing inputs” Phase 5 panel and 14-dataset matrix; `/data-sources` lists all 20 sources with Phase 5 notes; `/methodology` adds the `report_v1.0` badge and 10-rule table; custom not-found lists Reports/Flows links.

### Added — Deployment & Scheduling
- **`.github/workflows/reports.yml`:** weekday UTC crons `0 3 * * 1-5` (08:30 IST morning), `45 10 * * 1-5` (16:15 IST prelim) and `30 14 * * 1-5` (20:00 IST final), plus `workflow_dispatch` inputs `report_type` (`auto`/`morning`/`prelim`/`final`; `auto` resolves from the IST clock: <12:00 morning, <18:15 prelim, else final), `report_date`, `send_telegram`; `concurrency` group, `timeout-minutes: 25`, Python 3.12 setup, `pip install -e ./engine`.
- **`DEPLOYMENT.md`:** GitHub init/push + secrets (`DATABASE_URL` required; `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN` optional; `APP_BASE_URL` variable), workflow verification, Vercel Hobby deploy with root `web` + `DATABASE_URL` (Cloudflare/OpenNext alternative), local Mac cron for NSE EOD (`19:30 daily`, `19:45 sync-flows`) because NSE Akamai blocks cloud IPs, environment reference, shell-safe Upstox token paste recipe (`printf` + `read -rs`, then Python upsert into `.env`), Telegram setup, post-deploy checklist, troubleshooting, security checklist.
- **`.env.example`** documents all variables; **`.gitignore`** covers `.env`, `web/.env.local`, `web/.vercel/`, `.wrangler/`, `web/.open-next/`, etc. (Git repo not initialized yet — user must init/push per `DEPLOYMENT.md` §2.1.)

### Data
- `reports`: **5 rows = 3 live editions + 2 superseded revisions** — id 1 FINAL 2026-12-24 r1, id 2 FINAL 2026-12-24 r2 (superseded); **id 3** FINAL 2026-12-24 r3 (`FINAL_VERIFIED`, 10 sections, 3,010 words, 14 min, latest), **id 4** PRELIM 2026-12-24 r1 (`PRELIMINARY`, 10 sections, 3,018 words, 14 min, latest), **id 5** MORNING 2026-12-28 r1 (`MORNING`, ref 2026-12-24, 10 sections, 2,342 words, 11 min, latest); all `report_v1.0`.
- `dataset_freshness.reports`: **Current**, `latest_data_date` 2026-12-28, row_count 3, warnings 0, `last_success_at` 2026-12-26 03:28 UTC, details: latest_report_id 5, latest_report_type MORNING, generation_outcome `NO_CHANGE`, pending_inputs 0, unavailable_inputs 5, required_for_final_missing 0, sections 10, word_count 2342, live_reports 3.
- `ingestion_runs`: **421 runs** = 414 SUCCESS, 3 SKIPPED_HOLIDAY, 2 FAILED, 1 PARTIAL, 1 MISSING_SOURCE. Report runs 415–421: three FINAL generations (revisions 1–3), PRELIM generation (id 4), MORNING generation (id 5), a weekend `REPORT_MORNING SKIPPED_HOLIDAY` (Sat 2026-12-26), and a MORNING re-run returning `NO_CHANGE`.
- Neon database: **22 `public` tables**, **20 sources**, **14 freshness keys**, **434.1 MB** of 1 GB (42.4%).

### Fixed
- Report list ordering: `listLatestReports` sorts by `report_date DESC`, edition priority `FINAL` → `PRELIM` → `MORNING`, then `generated_at DESC`, `report_id DESC` — API/archive order is `[5, 3, 4]` (MORNING 28 Dec, FINAL 24 Dec, PRELIM 24 Dec).
- Reader font scale default: missing localStorage key now resolves to 100% (not 0), so the article opens at normal size.
- Archive/hero/cover labels: `slot_label` now carries time + edition; archive rows/list/reader no longer duplicate status/type labels, and the cover grid renders the “Breadth · Regime” cell only when breadth/regime labels exist (legacy morning id 5 has 5 cells).
- Morning cover builder now includes `breadth_label`/`regime_label` when the breadth session matches the reference session (new morning editions get 6 cover cells; existing id 5 unchanged because its content hash is unchanged → `NO_CHANGE`).
- Print styles: light token overrides, hide `.no-print` chrome/site header/footer/toolbar, reset main widths, `@page` margins, un-clip `overflow-x-auto` so wide tables print, `break-inside-avoid` on blocks.
- `DEPLOYMENT.md` §5 token recipe made zsh-compatible (`printf` + `read -rs`; the earlier `read -s -p` is bash-only and fails on macOS zsh).
- Report feed TLS uses `certifi` explicitly (host `SSL_CERT_FILE` may be stale).

### Verified
- `pytest`: **84 passed** (23 new report tests). `npx tsc --noEmit` clean; `npm run build` succeeds; production server restarted on port 3100.
- Headless Chrome CDP QA after final build: **desktop 1600×1000 — 18/18 checks, mobile 390×844 — 21/21 checks, 0 failures, 0 console errors, 0 horizontal overflow.**
- API spot checks: `/api/reports` count 3, counts `{ALL:3, MORNING:1, PRELIM:1, FINAL:1}`, freshness Current, ids `[5,3,4]`; `?type=FINAL` 1 row `FINAL_VERIFIED`; `?limit=2`; `?id=4` 10 sections, revision count 1, 64-char hash, newer id 3; `/api/reports/3` revisions `[3,2,1]`, missing 2; invalid type → 400, missing → 404; bad id → 400.
- Reader QA: `/reports/5`, `/reports/3`, `/reports/4`, `/reports/1` render 10 sections/tables, ToC jumps, missing panels (5 morning / 2 final & prelim), 22/48 external links with 0 malformed, sparkline on morning only, theme toggle persisted (`alphadesk-theme`), font scale 100% → 110% → 136% persisted, plus disabled at max, print emulation (white background, hidden site chrome, toolbar hidden, 14 px article, table overflow visible), archive filter chip click → `/reports?type=FINAL` (1 row), `/data-health` reports panel (latest link `/reports/5`, 5 unavailable, 0 required), `/data-sources` 20 sources, `/methodology` 10 rules, not-found for `/reports/99999` and `/reports/abc` with “Nothing lives here” + `noindex` (HTTP 200 due to Next streaming, API returns proper 4xx), mobile `<details>` ToC opens/jumps, 7 wide tables scroll internally, regressions on `/`, `/breadth`, `/sectors`, `/earnings`, `/stocks?symbol=RELIANCE`, `/screeners`, `/flows`.
- Screenshots reviewed (desktop + mobile archive, filtered final, reader, ToC jump, data health, methodology).

### Known Limitations
- **NSE cloud-IP block:** reports cannot ingest NSE data from GitHub Actions; a clean 20:00 `FINAL_VERIFIED` requires the Mac to have run `daily` (~19:30 IST) and `sync-flows` (~19:45 IST) that evening. Otherwise the final is `FINAL_PARTIAL` (“Final Edition — Inputs Pending”) with `Pending Update` inputs listed.
- **EOD-only, non-AI:** no GIFT Nifty, Nifty 50 intraday chart, confirmed filing-timestamped results, structured corporate deals or corporate calendars (all shown `Unavailable` by design). RSS stores titles/links/publisher/timestamp only (≤8 items/feed, 9 feeds); no article text or summaries. Preliminary Yahoo quotes (prelim only) are third-party and may be delayed/revised.
- **Global snapshot fallback:** a failed Yahoo global fetch reuses the latest stored snapshot for at most 4 days, clearly marked; stale snapshots are not reused. RSS failures mark affected sections `Unavailable`.
- **Scheduling/deployment not yet live:** GitHub Actions workflow and Vercel deploy are built but untested live until the user initializes/pushes the repo and adds secrets (`DEPLOYMENT.md` §2). `sync-flows` is still not in the shipped `launchd` template (cron documented instead).
- **Telegram/Upstox optional and not configured:** Telegram secrets absent; `UPSTOX_ANALYTICS_TOKEN` absent (flows cash remains 1 stored session until synced daily).
- **Reader streaming not-found:** `/reports/<invalid>` returns HTTP 200 with the custom not-found UI and `noindex` (Next.js streaming after `notFound()`), while `/api/reports/<invalid>` returns 400/404 JSON.
- Carried from Phases 1–4: partial Yahoo fundamentals (22.04% latest-quarter coverage, no `filed_at`), 1-session FII/DII cash history, 12-of-23-sector backtest mapping, 80 unverified price anomalies, no 7Y P/E bands, RRG open approximation, watchlist deferred to Phase 7.

## [0.5.0] — 2026-12-26 (Phase 4: Institutional Flows)

### Added — Data Engine (`engine/`)
- **`flow_v1.0`** in new `alphadesk/calcs/flows.py`: per-sector FPI equity streak (`equity_streak_len` / `equity_streak_dir`, zero resets), trailing 12-fortnight cumulative net equity (`cum_6m_net_equity_cr`, NULL until a full window exists) and the 4-row empirical backtest (`compute_fpi_backtest`: 12 NSDL sectors mapped to official Nifty sectoral indices, equal-weight mapped-sector benchmark, ±₹1,000 cr threshold, `SAME`/`NEXT` horizons, BUY hit = sector > benchmark, SELL hit = sector < benchmark).
- **NSE / Upstox collector** (`collectors/nse_fii_dii.py`): cookie-bootstrapped `fetch_nse_fii_dii` from `https://www.nseindia.com/api/fiidiiTradeReact` (latest session only, combined provisional cash, Indian-number/date parsing, strict FII + DII validation); optional `fetch_upstox_cash` (`/v2/market/{fii|dii}`, latest 30 trading days, NSE-only `NSE_CASH` segment, INR → ₹ cr) used only when `UPSTOX_ANALYTICS_TOKEN` is set.
- **NSDL FPI collector** (`collectors/nsdl_fpi.py`): selector-page fortnight options (`fetch_fortnight_options`), default sync window `period_end ≥ 2022-04-30` (`fortnights_to_sync`), HTML download + UTF-16 decoding, header-driven table parser handling 42-column (2023) and 98-column (2026) layouts (`parse_fpi_sector_html` → 23 sectors + Others + Grand Total), WAF/challenge and legacy pre-2022 taxonomy rejection, and the manual reader `read_fpi_upload_file` (tidy CSV / XLSX records or a saved NSDL HTML page).
- **Pipeline** (`pipeline.py`): `run_sync_fii_dii` (source `NSE_FII_DII_CASH`, optional `UPSTOX_FII_DII`), `run_sync_nsdl_fpi` (per-fortnight error isolation, raw HTML cache under `data/raw/nsdl/fpi_sector_flows/`, abort on WAF), `run_manual_fpi_import` (source `MANUAL_FPI_UPLOAD`, keeps the stored `period_start` on re-import, recomputes derivatives + freshness), `recompute_flow_derivatives` (source `ALPHADESK_FLOWS_ENGINE`), and freshness builders `_refresh_institutional_flows_freshness` / `_refresh_fpi_sector_freshness` with rich `details_json`.
- **New tables:** `institutional_flows_daily` (PK `(trade_date, category, segment)`, `is_provisional`, separate segments `CASH_PROVISIONAL` / `NSE_CASH`), `fpi_sector_flows` (PK `(period_end, sector_name)`, `row_type` SECTOR/OTHER/TOTAL, net equity/debt/hybrid/total, AUC equity/debt/hybrid/total, streak + 6M derivatives), `fpi_sector_backtest` (PK `(signal, horizon)`). **Separate tables so FII cash and NSDL FPI are never double-counted.**
- **New sources:** `107 NSE_FII_DII_CASH` (B), `108 UPSTOX_FII_DII` (B, optional), `109 NSDL_FPI_SECTOR` (A), `110 MANUAL_FPI_UPLOAD` (C), `111 ALPHADESK_FLOWS_ENGINE` (E). **New freshness keys:** `institutional_flows`, `fpi_sector_flows`.
- **CLI:** `sync-flows [--since --limit --refresh-nsdl --refresh-nse --skip-fii --skip-fpi]`, `backfill-fpi-sectors [--since --limit --refresh]`, `sync-fii-dii [--refresh --no-upstox]`, `import-fpi-sectors <file>`, `recompute-flows`. (`daily` and `recompute` do not call flows; run `sync-flows` separately.)
- **Tests:** `tests/test_flows.py` — 16 tests (parsers, fixtures, WAF/legacy rejection, UTF-16, manual CSV/XLSX/HTML upload, streaks/cumulative, backtest, SQLite end-to-end, idempotency, offline `sync_fii_dii`, seeded sources & mapping). Engine suite at **61 passed**.

### Added — Flows in the Web App (`/flows`)
- **`/flows`** activated (removed from planned-phase map, nav + footer links live, `flow_v1.0` chip, footer “Live now · Phase 1–4”):
  - **FII / DII daily cash tab** (`?tab=fpi` switches): FII & DII streak cards, latest-session Buy/Sell/Net table with calculated same-session FII+DII combined row and Provisional flag, Recharts bar chart with Daily/Monthly + 1M/3M/6M + FII/DII/FII+DII toggles, honest “history is still accumulating” callout with CLI command while <15 sessions are stored, recent sessions table, empty state.
  - **NSDL FPI by sector tab** (`?tab=fpi&period=YYYY-MM-DD`): fortnight selector (112 periods) + Older/Latest/Newer links via the client router; four stat tiles (Total FPI AUC in ₹ lakh Cr, net equity, net total, Others net equity); 23-sector diverging bars sorted by net equity with streak badges and tooltips; Others/Grand Total footer; 6-month most bought / most sold / turned around / longest current runs panels (honest warm-up messages on early periods); 23 × 12 heatmap with 95th-percentile |value| colour scaling and hover tooltips; empirical backtest table with mapping, 11-sector exclusion list, method notes and “correlation, not causation” caveat; full sourced Net/AUC detail table.
  - Permanent amber callout that NSE cash and NSDL FPI measure different things and are **never added together**.
- **`/api/flows`** (GET, optional `?period=`): returns `{ db, payload }` with cash + FPI payloads and freshness.
- **New libs:** `web/src/lib/flows.ts` (client-safe types + pure helpers), `web/src/lib/flows-server.ts` (server-only queries/payload builder), `components/flows/FlowsView.tsx`, `CashFlowsPanel.tsx`, `FpiSectorsPanel.tsx`.
- **Supporting pages:** `/data-health` (3 flow datasets in the matrix, notes, new “FII / DII cash & NSDL FPI coverage” panel with counts, coverage bar, latest totals and backtest summary), `/data-sources` (17 sources, NSDL/Upstox/manual/flow-engine entries, Phase 4 limitations), `/methodology` (`flow_v1.0` badge/chip, Sourced vs Calculated bullets, 9-rule “Institutional flows” section, updated limitations). `/sectors` overview now links to `/flows`; `/reports` placeholder copy references Phase 1–4 tables.

### Data
- `institutional_flows_daily`: **2 rows** for **2026-12-24** (`CASH_PROVISIONAL`, source `NSE_FII_DII_CASH`, provisional): FII buy 7,177.25 / sell 9,032.40 / net **−1,855.15**; DII buy 14,492.91 / sell 12,281.71 / net **+2,211.20** (₹ crore). Upstox not configured; no cash backfill.
- `fpi_sector_flows`: **2,800 rows = 112 fortnights × 25** (2,576 SECTOR + 112 OTHER + 112 TOTAL), **2022-04-30 → 2026-12-15**, all source `NSDL_FPI_SECTOR`; 2,323 sector rows carry `cum_6m_net_equity_cr` (first 2022-10-15). Backfill: 348 selector options, 110 target fortnights imported (0 failed) after the 2 latest fortnights, raw cache `data/raw/nsdl/fpi_sector_flows/`, log `data/fpi_backfill.log`. First period `period_start` 2022-04-16. Latest fortnight (01–15 Dec 2026): Grand Total net equity **+22,001**, net total **+15,639**, AUC total **81,67,803** (₹81.68 lakh Cr); sectors sum +20,628; Others +1,372 / +1,300 / 3,13,712.
- `fpi_sector_backtest`: **4 rows** (`flow_v1.0`, as of 2026-12-15, threshold ±₹1,000 cr, 12 mapped sectors): BUY SAME 91F / 266 obs / +2.49% vs +1.52% / excess +0.96% / hit 65.0%; BUY NEXT 90F / 261 / +0.68% vs +0.54% / +0.14% / 51.3%; SELL SAME 97F / 370 / −1.39% vs −0.55% / −0.84% / 63.0%; SELL NEXT 96F / 367 / +0.36% vs +0.36% / +0.003% / 52.3%.
- Freshness: `institutional_flows` **Current** (2026-12-24, 2 rows); `fpi_sector_flows` **Latest Available** (2026-12-15, 2,800 rows). `data_sources` 17 rows; `dataset_freshness` 13 keys; `ingestion_runs` 407 (402 SUCCESS, 1 PARTIAL, 2 FAILED, 1 MISSING_SOURCE, 1 SKIPPED_HOLIDAY; runs 403–407 are Phase 4).
- Neon database: **21 `public` tables**, **399.6 MB** of 1 GB (39.0%).

### Fixed
- Backtest excess returns below 0.005% no longer render as “+0.00%” — `fmtExcess` shows 3 decimals (SELL NEXT now `+0.003%`).
- FPI net-total stat tile subtitle no longer implies a debt/hybrid breakdown that equity-only rows do not show.
- Flow freshness builders previously hard-coded `succeeded=False`; now mark success when data exists without error, so `last_success_at` is a real timestamp.
- `run_manual_fpi_import` now preserves the stored `period_start` when re-importing an existing fortnight and refreshes both flow freshness rows.
- `sync-flows` now recomputes `flow_v1.0` derivatives after either feed syncs (previously skipped when `--skip-fpi` or `--skip-fii` was used).
- Stale “Fund flows remain Phase 4” copy on `/sectors` and the old `/reports` placeholder wording.

### Verified
- `pytest`: **61 passed** (16 new flow tests). `npx tsc --noEmit` clean, `npm run lint` clean, `npm run build` succeeds (`/flows` ≈ 230 kB first load, `/api/flows` ≈ 102 kB); production server restarted on 3100.
- Routes/APIs return 200: `/flows`, `/flows?tab=fpi`, `/flows?tab=fpi&period=2022-04-30`, `/flows?tab=fpi&period=2024-06-30`, `/api/flows`, `/data-health`, `/data-sources`, `/methodology`, plus regression routes (`/`, `/sectors`, `/earnings`, `/stocks?symbol=RELIANCE`, `/screeners`, `/reports`).
- `/api/flows` spot check: `cash.primary = CASH_PROVISIONAL`, 1 cash day, 112 periods, selected 2026-12-15, 23 sectors, 4 backtest rows, heatmap 23 × 12, freshness keys for both datasets.
- Headless Chrome QA at 1600×1000 and 390×844 (14 checks per viewport, re-run after the final rebuild): **14/14 passed on both, zero console errors, zero horizontal overflow**. Verified values (24/12/2026, FII −₹1,855.15 Cr, DII +₹2,211.20 Cr, combined +₹356.05 Cr, ₹81.68 lakh Cr AUC, +₹22,001 Cr net equity, 23×12 heatmap, backtest 65.0/51.3/63.0/52.3%), toggles (Monthly, 3M, DII), tab click → `/flows?tab=fpi`, period select → `/flows?tab=fpi&period=2026-12-15` via client router, early period (`2022-04-30`: 23 cells, “Needs a complete 12-fortnight window”, “Only 1 stored fortnight”), mid period (`2024-06-30`: 276 cells, 4 populated 6M panels), data-health 13 rows + flows coverage panel, data-sources, methodology. Desktop and mobile screenshots reviewed.

### Known Limitations
- NSE free FII/DII endpoint serves only the latest session → live cash history is **1 session** (2 rows); charts stay in the honest “history accumulating” state until 15 sessions. No backfill without the optional `UPSTOX_ANALYTICS_TOKEN` (NSE-only, separate `NSE_CASH` segment). NSE cash totals are provisional and may be revised.
- NSDL 23-sector taxonomy starts 30 Apr 2022; pre-2022 legacy pages rejected. 112 fortnights stored (2,800 rows). NSDL data is custodian-settled, lagged and revised; never added to NSE cash. Freshness is Latest Available.
- Backtest maps 12 of 23 sectors; the other 11 are excluded rather than proxied. SAME-fortnight is contemporaneous, not tradeable; no costs/taxes/slippage; correlation, not causation, not investment advice.
- `sync-flows` is not yet scheduled in `launchd` and is not part of `daily`/`recompute`.
- Carried from Phases 1–3: partial Yahoo fundamentals (22.04% latest-quarter coverage, no `filed_at`), loaded-history high ≠ ATH, thin weekly/200-DMA warm-ups, 80 unverified anomalies, no 7Y P/E bands, RRG open approximation, watchlist deferred to Phase 7.

## [0.4.0] — 2026-12-25 (Phase 3: Stock Intelligence)

### Added — Data Engine (`engine/`)
- **`ind_v1.1`** additions in `alphadesk/calcs/indicators.py`: `sma_10`, `ret_10d`, `gap_pct`, `vol_ratio_20`, `pct_from_ath` (expanding high over loaded history since 23 Jun 2025 — explicitly **not** a lifetime ATH), `is_nh_3m`, `is_nh_52w`, `range_10d_pct`, `range_30d_pct`, `range_60d_pct`, `setup_flags`, `weekly_setup_flags`, `is_weekly_inside`. All 327,638 rows recomputed.
- **Daily swing setups** (`setup_flags`; trend gate `close > SMA50 > SMA200`): Tight base (10D range ≤ 8%, 30D ≤ 15%, within 8% of 52W high), Pullback 10 EMA, Pullback 20 EMA (low ≤ 1.01×EMA, close ≥ 0.985×EMA, within 15% / 20% of 52W high), Breakout (stage Breakout + `vol_ratio_20 ≥ 1.5`), Episodic pivot (gap ≥ 4% or 1D return ≥ 7%, `vol_ratio_20 ≥ 2.0`, close in top 40% of range, close > SMA50).
- **Weekly swing setups** (`weekly_setup_flags`; Friday-anchored W-FRI weekly bars including the current partial week, gate `close > 30W SMA` and `10W SMA > 30W SMA`): 6-week Tight base, Pullback 10/20 EMA (weekly), Breakout (close ≥ prior 12W high, volume ≥ 1.3× prior 10W avg), Episodic pivot (week ≥ +10%, volume ≥ 1.8× prior 10W avg), plus **weekly inside bar** (`is_weekly_inside`). Flags attach to the week-ending session, forward-fill within the week and store JSON `null` when empty.
- **`fund_v1.0`** in new `alphadesk/calcs/fundamentals.py`: `fy_label`, `opm_pct`, `sales_yoy_pct`, `profit_yoy_pct`, `profit_turn_flag` (`TURNAROUND` / `SWING_TO_LOSS` / `LOSS_NARROWED` / `LOSS_WIDENED`), `post_move_pct` only when `filed_at` is known (≤ 15:30 IST → same session, else next session), rule-based earnings verdict (Loss → Turnaround → Strong ≥ +20% → Steady 0–20% → Weak < 0).
- **Manual quarterly results reader** (`import-results <file>`): `.csv` / `.xlsx` in ₹ crore, any column optional, optional `filed_at`; a manual row replaces the Yahoo row for the same `(stock, period_end, basis)`. Template at `data/templates/financial_results_template.csv` + `data/templates/README.md`.
- **Yahoo Finance fallback collector** (`import-results-yahoo [--limit] [--min-at20] [--symbols] [--pause] [--skip-existing]`, `yfinance==1.9.0`): maps Total Revenue / Operating Income / Net Income (÷ 10⁷ → ₹ cr) / EPS, never sets `filed_at` (stores date-only `filed_date` when 3–80 days after quarter end), and writes upcoming expected earnings dates to `corporate_events` (`EARNINGS`).
- **Sector aggregation** (`recompute-fundamentals` → `sector_fundamentals_quarterly`): per-company CONSOLIDATED preferred; `reported_count` / `total_members`, equal-company-weight medians (sales YoY, profit YoY, OPM), simple ₹ cr totals, profit-up/down counts; blended score = 40% median profit YoY percentile (clipped ±200%) + 30% median sales YoY percentile (clipped ±200%) + 30% profit-up share percentile, weights renormalised when a component is missing; ranked only with `reported_count ≥ 2` and at least one comparable metric (rank 1 = strongest).
- New models/tables: `financial_results` (+ `filed_date`, `updated_at`), `corporate_events` (unique `(stock_id, event_date, event_type)`), `sector_fundamentals_quarterly` (PK `(sector_id, period_end, basis)`). New sources: `MANUAL_FINANCIALS_UPLOAD` (C), `YAHOO_FINANCE_QUARTERLY` (B), `ALPHADESK_FUNDAMENTALS_ENGINE` (E). New freshness keys: `financial_results`, `corporate_events`, `sector_fundamentals`.
- CLI: `import-results`, `import-results-yahoo`, `recompute-fundamentals`; `recompute` and `daily` refresh fundamentals too. `_log_run_end` truncates `error_message` at 4,000 chars.
- `tests/test_stock_intelligence.py` (11 tests) — engine suite at **34 tests**.

### Added — Stock Intelligence in the Web App
- **`/screeners`**: **Preset screeners** (21 presets in 5 groups; union; table or sparkline cards; CSV + “Copy for TradingView”; 100-row default cap with “Show all”), **Custom screen** (`?view=custom`; 10 AND filters with active-filter pills, 100-row cap) and **Swing setups** (`?view=swing&timeframe=daily|weekly`; setup chips with counts, sector-grouped tables, per-row setup badges, weekly inside-bar badge, rule table). Universe 2,647 priced active stocks; presets baseline AT20 ≥ ₹1 cr (1,478), swing scanner AT20 ≥ ₹5 cr (985).
- **`/stocks?symbol=…`** real Stock Detail page: landing with search + top-24 liquid stocks, honest not-found state, header with freshness, 8 stat tiles, dependency-free **SVG candlestick `PriceChart`** (20/50/200 DMA overlays, volume, crosshair readout, 3M/6M/1Y/2Y/All ranges), technical panel, sector context, up to 8 stored quarterly results with verdicts, top-8 sector peers, coverage callout.
- **`/earnings`**: quarter selector (7 stored quarters with company counts), verdict filter chips (All / Strong / Steady / Weak / Turnaround / Loss / No verdict), sort, search, 120-row cap with “Show all”, upcoming expected earnings table (240 rows), verdict legend and honesty callout.
- **`/sectors` 5th tab “Revenue & Profit”** (`/sectors?tab=revenue`, SSR initial tab + `/api/sectors/revenue?q=` quarter switch): quarter selector, sort pills (Profit growth / Sales growth / Profits up / Results in), KPI tiles (Best blended, Weakest blended, Most results in), awaiting-sectors chips, 22 sector cards (blended rank badge, coverage progress, medians, totals, up/down, top-2 companies linking to `/stocks`). Tab strip auto-scrolls the active tab into view on narrow screens.
- APIs: `GET /api/screeners` (`view=presets` default | `view=custom` | `scan=swing&timeframe=daily|weekly&setup=`), `GET /api/stocks?symbol=`, `GET /api/earnings`, `GET /api/sectors/revenue?q=`.
- `/methodology` (two Phase 3 panels, `ind_v1.1` + `fund_v1.0` badges, updated warm-up/limitations), `/data-sources` (quarterly fundamentals bullets), `/data-health` (quarterly results coverage panel: coverage bar, sector aggregates, awaiting sectors, upcoming earnings; dataset-matrix notes). Nav/footer: Stocks, Screeners, Earnings live; Phase 3 removed from planned-phase map; footer tags `ind_v1.1`, `sector_v1.0`, `fund_v1.0`, “Live now · Phase 1–3”.

### Data
- `stock_indicators_daily`: 327,638 rows recomputed with `ind_v1.1` (latest 2026-12-23).
- **Yahoo fallback import** (`import-results-yahoo --limit 600 --min-at20 5 --pause 0.25 --skip-existing`, runs 400 failed/interrupted at 525/596 on a Neon endpoint blip, run 401 PARTIAL completed the remaining 52 symbols, 3 no-data): **`financial_results` 3,187 rows · 597 stocks · 7 quarters (2025-03-31 → 2026-09-30) · all CONSOLIDATED · all `YAHOO_FINANCE_QUARTERLY` · 0 with `filed_at`**; **`corporate_events` 240** upcoming EARNINGS dates (earliest 2027-01-07); **`sector_fundamentals_quarterly` 154** = 7 quarters × 22 sectors (ranked: Q2 FY27 19, Q1 FY27 19, Q4 FY26 2; Diversified & Forest Materials await any stored result).
- Latest-quarter coverage: **586 of 2,659 active mainboard stocks = 22.04%** (Q2 FY27: revenue 546, op profit 522, net profit 579, EPS 585; sales YoY 546, profit YoY 279, OPM 516). Freshness: `financial_results`, `corporate_events`, `sector_fundamentals` all **Latest Available**. `data_sources` 12 rows; `dataset_freshness` 11 keys.
- Neon database size: **398.3 MB** of 1 GB (18 `public` tables).

### Fixed (found during Phase 3 QA)
- `getScreenerMeta()` counted every indicator date (reported “194,646 stocks of 327,638”); now filters to the latest trade date (1,478 liquid / 2,647 priced / 497 cap-mapped).
- Weekly swing scanner chip counts double-counted daily setups; now tallies only the active timeframe.
- Data Health exceptions table rendered a 1.9 MB driver error from run 394, making the page 338,525 px tall; messages are now capped at 4,000 chars in SQL, clamped in the UI with an expandable full message, and truncated in `_log_run_end` (page now ~5,964 px); DB cleanup trimmed run 394 and marked stale `RUNNING` run 400 `FAILED` (resumed by run 401).
- Removed a non-existent `is_nh_1m` column from the stock snapshot query (`is_nh_3m` / `is_nh_52w` are the stored flags).
- `PriceChart` SVG sizing (`block h-auto w-full`), unseen `selected` null errors in `RevenueProfit.tsx`, method/tab copy that still said Phase 1/2.
- Sector tab-strip auto-scroll measured the tab with `offsetLeft` from the page root instead of from the scroller, leaving the first tab partly clipped on mobile; now uses bounding rects relative to the tab strip (verified at 390 px: active tab fully visible for deep link, Overview and Indices).

### Verified
- `pytest`: 34 passed. `npm run lint` (`tsc --noEmit`) clean, `npm run build` succeeds. All 30 backend routes/APIs return 200; `/api/stocks` without symbol → 400, unknown symbol → 404; unknown `/stocks?symbol=NOPE123` → honest not-found UI.
- Headless Chrome QA at 1600×1000 and 390×844: 22/22 route + interaction checks passed per viewport, 0 console errors, 0 px horizontal overflow (re-run after the final tab-scroll fix); screenshots reviewed across home, screeners (presets, union table/charts, all, custom, swing daily/weekly + rules), earnings, stocks landing + RELIANCE detail/chart, TCS financials, not-found, sectors revenue (+ quarter switch + tab click URL sync), data health, methodology, data sources, breadth.
- API spot checks: swing daily 176 flagged (Pullback 10 EMA 149, Pullback 20 EMA 116, Tight base 35, Breakout 9, Episodic pivot 6); swing weekly 355 flagged (inside bar 197, Pullback 10 EMA 160, Pullback 20 EMA 97, Tight base 44, Breakout 6, Episodic pivot 5); earnings Q2 FY27 586 (Strong 172, Steady 39, Weak 68, Turnaround 14, Loss 27, No verdict 266); sectors revenue Q2 FY27 22 cards, 19 ranked, awaiting Diversified + Forest Materials; Q1 FY27 switch works.

### Known Limitations
- Quarterly fundamentals coverage is partial (22.04% of active mainboard, 59.5% of the liquid ₹5 cr universe), all from the unofficial Yahoo Finance fallback, all CONSOLIDATED. No free official bulk source; **no BSE XBRL parser built** (user approved manual CSV/Excel + Yahoo fallback, deferred revisiting the source after all phases).
- `filed_at` is NULL for every row → post-result moves show “—” until a manual upload supplies filing timestamps; `filed_date` shows date-only.
- Older quarters lack prior-year comparatives (Q2 FY26 net profit for 313/556, Q1 FY26 revenue for 47/327), so YoY and blended sector ranks exist mainly for Q2 FY27 / Q1 FY27 (19 sectors each). Banks/NBFCs often lack revenue/operating profit. Medians are equal-company-weight.
- `pct_from_ath` / “loaded-history high” is the high since 23 Jun 2025, not a lifetime ATH. 3Y/5Y returns are not shown on stock detail (history too short).
- Swing scanner views list all flagged stocks by sector with no per-sector collapse (long pages).
- Watchlist star deferred to Phase 7. Preset/custom screeners are AND-only, 100-row default cap; size tiers are the NSE index proxy for 497 stocks; 747 stocks have sector labels, the rest group as “Unmapped / other”.
- Carried from Phase 1–2: 80 unverified anomalies, 3 thin sectors, RRG open approximation, no 7Y P/E bands, sector index proxies, session-date mismatch between index history and stock session, residential IP required for NSE.

## [0.3.0] — 2026-12-25 (Phase 2: Sector Intelligence)

### Added — Data Engine (`engine/`)
- `sector_v1.0` calculations in `alphadesk/calcs/sectors.py`: equal-weight stock-sector composites (22 NSE industry sectors from 747 mapped active mainboard stocks, split/bonus-adjusted closes, suspended stock-days carried at last price, unverified `ANOMALY_REVIEW` stock-days excluded from composites/breadth/strongest pick), 1D/4W returns, % above 50 DMA, A/D counts, members, strongest stock, thin-sector flag (<5 members).
- Open RRG approximation (not proprietary RRG®): `RS = 100 × entity/benchmark`, `RS-Ratio = EMA(100 × RS / SMA(RS))`, `RS-Momentum = EMA(ratio change)`; daily 50-session SMA + 15-session EMA, weekly 10-week SMA + 3-week EMA; Leading / Weakening / Lagging / Improving quadrants; 5 benchmarks (`NIFTY_TOTAL_MARKET`, `NIFTY_500`, `NIFTY_50`, `NIFTY_MIDCAP_150`, `NIFTY_SMALLCAP_250`); daily/weekly rank positions and 15-session rank change.
- New models/tables: `sector_metrics_daily`, `index_rrg_daily`, and `sectors.linked_index_id` (11 exact official Nifty sectoral index proxies).
- New CLI commands: `recompute-sectors [--no-init]` and `backfill-indices [--years 6]`; `recompute` and `daily` now refresh sector intelligence too.
- `tests/test_sectors.py` (5 tests) — engine suite at 23 tests.

### Added — Sector Intelligence in the Web App (`/sectors`)
- 4-tab `/sectors` workspace: **Overview** (22 sector strength cards vs 5 benchmarks, sort options, breadth, strongest stock, THIN badge, coverage disclosure), **Sectoral Shift** (15-session rank climbers/fallers, diverging bars, before → after ranks), **RRG** (interactive SVG with universe/benchmark/timeframe selectors, tail and step scrubbers, Play/Pause, labels toggle, zoom/pan/reset, hover tooltip, searchable ranked entity table, click-to-isolate + Clear isolate, eye visibility toggles) and **Indices** (168-row NSE index valuation table with category pills, search, sort, 1Y/3Y/5Y returns, level vs valuation dates, Snapshot + History freshness badges).
- APIs: `GET /api/sectors` and `GET /api/sectors/rrg` (validated params, 400/503 handling).
- `/methodology`, `/data-sources`, `/data-health` updated for `sector_v1.0`, composite universe, RRG universe, thin sectors, storage and limitations; nav/footer marks Sectors as live.

### Data
- Backfilled 6 years of official Nifty Indices OHLC for 33 core indices: `index_daily` history 48,997 rows (2020-12-24 → 2026-12-24) + 484 NSE snapshot rows (169 indices, 2026-12-21 → 2026-12-23).
- Computed `sector_metrics_daily` 49,830 rows (daily 41,140 + weekly 8,690) and `index_rrg_daily` 72,500 rows (daily 59,855 + weekly 12,645) for 2025-06-23 → 2026-12-23; 22 sectors × 5 benchmarks; 33 index RRG entities (18 sectoral + 15 broad, India VIX excluded).
- `dataset_freshness` gains `sector_metrics` (Latest Available, 122,330 rows, 3 thin-sector warnings); `index_history` updated to Historical 2026-12-24, 48,997 rows.
- Neon database size: **281.7 MB** of 1 GB.

### Verified
- `pytest`: 23 passed. `npm run lint` clean, `npm run build` succeeds. All routes/APIs return 200; invalid RRG params return 400; zero browser console errors; dark + light themes; desktop 816×590 and mobile 390×844 emulation with zero horizontal page overflow.
- Verified RRG interactions (scrub, Play/Pause, search, eye toggle, isolate/clear, labels, zoom/pan/reset, tooltip), Sectoral Shift, Overview counts, and Indices filters/sort/search/no-match.
- Weekly index RRG calendar alignment: index closes filtered to the stock trading calendar, so all 5 benchmarks and both entity groups end 2026-12-23 (79 weekly dates).

### Fixed
- RRG chart grid and axis tick labels now centre on the panned/zoomed view rather than a fixed 100.
- Weekly index RRG was a week behind because an index session one day ahead of Bhavcopy (2026-12-24) became the weekly anchor; aligned to the stock calendar.
- Mobile RRG table entity column width, quadrant badge under entity name, wrapping panel-header actions, Indices table mobile scroll hint; snapshot-only `NIFTY_LARGEMIDCAP_250` shows “No trail yet” instead of a blank/misleading warm-up state and is counted in the RRG caption.
- RRG layout at desktop widths: chart capped at 820 px; chart and entity table stack below 1536 px (full-width table at 1280) and sit side-by-side at ≥1536 px with a 560 px table column so entity names are no longer squeezed to icons/truncated fragments.

### Pending / Not Started
- Phase 3 (Stock Intelligence: Screeners, Swing Setups, Stock Detail, Earnings, Sector Revenue & Profit) — locked until explicit user approval.
- AMFI official market-cap file (proxy cap tiers in use until imported).
- 7-year P/E bands on the Indices tab — requires years of accumulated valuation snapshots (3 sessions stored).
- Upstox token (Phases 4/7).

## [0.2.1] — 2026-12-24 (Neon Postgres connected & data migrated)

### Added
- Neon MCP server `https://mcp.neon.tech/mcp` installed as `neon` in OpenCode global config and authorized via OAuth (project-scoped to `dry-surf-96033740`).
- Neon project `dry-surf-96033740` (`alphadesk`), org `org-silent-silence-69355449`, branch `br-bitter-heart-bijlfpz1` (`production`, primary/default), region `aws-ap-southeast-1`, PostgreSQL 18.7 — connected as the live AlphaDesk database.

### Changed
- `.env` and `web/.env.local` now use the Neon direct (non-pooled) connection URL (`sslmode=require&channel_binding=require`); both files chmod 600. No credentials in code or docs.
- README, `IMPLEMENTATION_STATUS.md` and `PROJECT_OVERVIEW.md` updated for the Neon setup; local PostgreSQL 17 remains as a populated backup snapshot and rollback target.

### Migrated & Verified
- `pg_dump` 17.12 (`--no-owner --no-privileges`) → gzip (47 MB) → `psql --single-transaction` restore into Neon (22 s).
- Row counts match local across all 13 `public` tables (e.g. `daily_prices` 871,370; `stock_indicators_daily` 327,638; `index_daily` 12,727; `market_breadth_daily` 374; `stocks` 3,155; `ingestion_runs` 390), 6 sequences match, `dataset_freshness` statuses unchanged, and the branch's `neon_auth` schema (9 tables) is untouched.
- Database size on Neon: **235.8 MB** of the 1 GB free limit (local snapshot 337.1 MB).
- `alphadesk health` passes against Neon. Web server restarted on port 3100: all pages and APIs return 200, `/api/health` reports `connected: true`, `/data-health` shows 235.8 MB; no server errors. Engine tests remain 18 passed.

## [0.2.0] — 2026-12-24 (Phase 1: Foundation, Data Engine, Dashboard & Market Breadth)

### Added — Data Engine (`engine/`)
- Python 3.12 package `alphadesk` with SQLAlchemy 2 + psycopg 3 models for all Phase 1 tables, `init-db` schema creation, and reference seeding (`data_sources`, NSE 2025–2026 holiday calendar).
- CLI commands: `init-db`, `seed-master`, `backfill --months 18`, `daily --days 7`, `recompute`, `import-amfi`, `health`.
- Collectors for NSE UDiFF Bhavcopy + delivery, NSE equity master, Nifty index constituents, NSE daily indices snapshot (`ind_close_all`), Nifty Indices historical OHLC API (33 core indices), NSE corporate actions (splits/bonuses), and an official AMFI market-cap file importer.
- Politeness layer: throttled HTTP client, raw-file cache under `data/raw/`, source-block / 404 handling (`MISSING_SOURCE` never becomes a holiday).
- Calculations: `ind_v1.0` indicators (moving averages, returns, 52W distance, RS rank proxy, stage, ATR/volatility; 130-session hot retention) and `breadth_v1.0` (equal-weight mainboard breadth, DMA participation, advancers/decliners, sharp moves, thrusts, 52W highs/lows, 5-stage structure, 10-check regime, cap-tier and sector breadth).
- Corporate-action handling: verified splits/bonuses drive adjusted closes; unexplained ≥35% jumps flagged `ANOMALY_REVIEW` and kept as published.
- Verified calendar one-offs: 2026-01-15 holiday (Maharashtra municipal election circular) and 2026-02-01 special Sunday session (Union Budget circular).
- Freshness tracking per dataset (`dataset_freshness`) and run logging (`ingestion_runs`).
- pytest suite with 18 tests, including one-off 2026 session handling.

### Added — Web App (`web/`)
- Next.js 15 App Router app (React 19, TypeScript, Tailwind v4, Recharts, lucide-react) with 9-section navigation: Dashboard, Market Breadth, Sectors (P2), Stocks (P3), Flows (P4), Reports (P5), Market Data (P6), Data Sources, Data Health.
- Dashboard `/` with benchmark cards (60-session sparkline + latest valuations), 125-session breadth heatmap, regime gauge, latest-session stats, highs/lows chart, sector movers, freshness strip.
- Market Breadth `/breadth` with regime gauge, participation panel, 1M/3M/6M/1Y trend chart + table toggle, sharp moves, 52W highs/lows + net highs chart, 5-stage structure, 10-check regime, cap-tier and sector breadth, heatmap, last-15-sessions log.
- Data Sources `/data-sources`, Data Health `/data-health` (freshness matrix, anomalies split active vs inactive/rights, DB size vs 1 GB), Methodology `/methodology`.
- Stock search (`⌘K`) with `/api/search`, `/api/dashboard`, `/api/breadth`, `/api/health`, `/api/market-status`; `/stocks?symbol=…` Phase 1 preview with Phase 3 roadmap notice and honest no-match state.
- Planned-phase placeholder routes for `/sectors`, `/flows`, `/reports`, `/market-data`; custom 404, error and loading states; dark/light theme toggle; mobile-responsive layout.
- `README.md` with setup, run, daily-refresh and maintenance instructions; `engine/scripts/com.alphadesk.eod.plist.template` refreshed for 19:00 local launchd scheduling.

### Verified
- 18 engine tests pass; `tsc --noEmit` clean; `next build` succeeds; every Phase 1 route and API returns 200 (404 for unknown routes); no browser console errors.
- 18-month backfill on local PostgreSQL 17: 374 breadth sessions (23 Jun 2025 → 23 Dec 2026), 871,370 daily price rows, 327,638 indicator rows, 12,727 index rows, 225 corporate actions (145 verified, 80 unverified anomalies — 18 active mainboard + 62 inactive/rights), DB size 337.1 MB of 1 GB.
- Browser QA at 816×590 and 390×844 (true mobile emulation, zero horizontal overflow), dark and light themes, search flow, range/table toggles, theme toggle, planned routes, 404.

### Fixed
- Removed nonexistent `is_active` column from `/data-sources` query/page.
- Duplicate IST suffix in market-status pill; favicon added.
- Breadth JSON blobs trimmed from older rows (breadth pages ~496 KB HTML, `/api/breadth` ~239 KB).
- Freshness consistency: `corporate_actions` warning count synced to unverified anomalies (80); `index_history` freshness now records its own rows/latest bar (12,243 rows, 18 Dec 2026) instead of all `index_daily` rows.
- Chart axis labels and heatmap month label overlap; single-column grids forced to `minmax(0,1fr)` so tables never widen mobile pages.

### Pending / Not Started
- Neon Postgres connection: awaiting user's `DATABASE_URL` (local PostgreSQL 17 in use; same dialect).
- AMFI official market-cap file (proxy cap tiers in use until imported).
- Upstox token (not required for Phase 1).
- Phase 2 (Sector Intelligence) — locked until explicit user approval.

## [0.1.0] — 2026-12-21 (Phase 0: Discovery & Product Architecture)

### Added
- Completed full browser inspection of all 16 requested `https://the8amreport.in/` URLs (plus `/methodology`, `/pricing`, and sample 8 AM & 4 PM report editions).
- Researched current free-tier data sources, exchange terms/Akamai constraints, broker API options (Upstox, Angel One SmartAPI, Fyers, Zerodha), and free hosting/DB ceilings (Neon Postgres 1 GB, Supabase 500 MB, Vercel Hobby, Cloudflare Pages/D1, Render Free, GitHub Actions).
- Created complete Phase 0 documentation suite in `/Users/travelandfood/Desktop/Alpha Project/`:
  - `PROJECT_OVERVIEW.md`
  - `FEATURE_INVENTORY.md`
  - `ARCHITECTURE.md`
  - `DATA_SOURCES.md`
  - `DATA_AVAILABILITY.md`
  - `DATABASE_SCHEMA.md`
  - `DATA_PIPELINE.md`
  - `DEVELOPMENT_ROADMAP.md`
  - `IMPLEMENTATION_STATUS.md`
  - `CHANGELOG.md`
- **No application code, packages, or database tables created** (strict Phase 0 gate respected).
