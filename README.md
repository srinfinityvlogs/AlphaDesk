# AlphaDesk — Personal Indian Equity Market Intelligence

AlphaDesk is a personal, single-user research terminal for the Indian equity market, built in phases with one rule: **no invented numbers**. Every dataset names its source and freshness; every calculated metric shows its formula version; unavailable data is shown as unavailable, not faked.

**Phases 1–8 are built and verified** — data engine, Dashboard, Market Breadth, Sector Intelligence (Overview, Sectoral Shift, RRG, NSE Indices valuation table, Revenue & Profit), Stock Intelligence (21 preset screeners, custom screener with **saved presets**, daily/weekly swing setups, Stock Detail with candlestick chart + watchlist star, Earnings), Institutional Flows (FII/DII daily cash + optional Upstox NSE-only history + NSDL FPI by sector, streaks, 23×12 heatmap, empirical backtest), Automated Reports (deterministic `report_v1.0` editions at 08:30, 16:15 and 20:00 IST with archive, reader and JSON APIs), Market Data Intelligence (`study_v1.0`: 20-year Parquet/DuckDB archive, Daily Data Points, Multibaggers, Comebacks, thematic baskets with custom curation), **Phase 7** personal workspace (**Watchlist** `/watchlist`, optional manual **Trading Journal** `/journal`) and operations (**`ops_v1.0`** Telegram health alerts, local backups, Data Health Operations panel, optional `APP_ACCESS_PIN` access gate, security headers), **Phase 8** optional **broker-API Intraday Breadth** (`intraday_v1.0`, Upstox Market Quote v3, 09:15–15:30 IST 5-minute aggregate samples) and **saved screener presets** (`screener_presets` + CRUD APIs + UI), and the supporting Data Sources, Data Health and Methodology pages.

The site is **deployed on Vercel** (repo `https://github.com/srinfinityvlogs/AlphaDesk`, root `web`) against Neon Postgres 18.7, and Telegram is configured for report pushes and health alerts. The Phase 8 intraday breadth job is **optional and not scheduled by default**: until you run `alphadesk intraday-breadth` (or install the optional local cron line), `/breadth` shows an honest “No intraday samples stored yet” panel with setup instructions. All other breadth stays official EOD.

---

## Repository layout

```
Alpha Project/
├── engine/                      Python 3.12 data engine (SQLAlchemy 2 + psycopg 3)
│   ├── alphadesk/
│   │   ├── cli.py               `alphadesk` CLI
│   │   ├── pipeline.py          ingest / backfill / recompute orchestration
│   │   ├── collectors/          NSE bhavcopy, indices, corporate actions, master, AMFI, Yahoo Finance quarterly statements, NSE/Upstox FII-DII cash, NSDL FPI sector HTML, report feeds (Yahoo global snapshot & preliminary index quotes, RSS headlines), Phase 8 Upstox Market Quote v3 intraday quotes (`upstox_intraday.py`)
│   │   ├── calcs/               indicators (ind_v1.1), breadth (breadth_v1.0), sectors (sector_v1.0), fundamentals (fund_v1.0), flows (flow_v1.0), reports (report_v1.0 helpers)
│   │   ├── report_core.py       report context, data collection, constants, formatters
│   │   ├── report_builders.py   morning & post-market section builders (10 sections each)
│   │   ├── report_engine.py     scheduling gate, immutable revisions, freshness, Telegram
│   │   ├── research/            Phase 6 study layer (study_v1.0): 20Y Parquet archive (`archive.py`), DuckDB runner (`runner.py`), multibaggers, comebacks, data points, theme baskets
│   │   ├── ops/                 Phase 7 operations (ops_v1.0): health checks + Telegram digest (`health.py`), portable gzip JSONL backup/restore (`backup.py`)
│   │   ├── intraday.py          Phase 8 optional intraday breadth (`intraday_v1.0`): slot guards, coverage/warm-up checks, idempotent aggregate upsert
│   │   └── calendar_seed.py     NSE trading calendar (2025–2026 + verified one-offs)
│   ├── scripts/                 launchd automation template
│   └── tests/                   pytest suite (122 tests)
├── web/                         Next.js 15.5.31 App Router + React 19 + Tailwind v4 + Recharts
│   └── src/middleware.ts        Optional APP_ACCESS_PIN passcode gate (off when unset)
├── .github/workflows/reports.yml  report editions (workflow_dispatch; dispatched by the Cloudflare Worker)
├── workers/report-scheduler/      Cloudflare Worker cron (08:30 / 16:15 / 20:00 IST) → GitHub workflow_dispatch
├── data/parquet/                local 20Y ZSTD Parquet archive (git-ignored): 33 index histories (160,744 rows) + 2,659 active stocks (6,948,878 rows) + manifest
├── data/backups/                local Phase 7 backup archives (`alphadesk-backup-*.jsonl.gz`, git-ignored, last 7 kept, unencrypted)
├── data/raw/                    polite raw-file cache (git-ignored, incl. Yahoo history batches)
├── data/templates/              manual upload templates (quarterly results, FPI sector CSV) + column guide
├── DEPLOYMENT.md                GitHub Actions + Vercel + Neon deployment, cron, Telegram alerts & backup guide
├── *.md                         architecture, data sources, schema, roadmap and status docs
├── IMPLEMENTATION_STATUS.md     current phase state and what is verified
└── CHANGELOG.md                 dated change history
```

## Live pages (Phases 1–9 + feature waves)

| Route | What it is |
|---|---|
| `/` | Dashboard: benchmark index cards with 60-session trend and valuations, 125-session breadth map, breadth regime gauge, latest-session stats, 52-week highs vs lows, sector movers, freshness strip and the **Latest editions** panel (three live report cards). |
| `/breadth` | Market Breadth: identification & regime gauge, **optional intraday breadth** (`intraday_v1.0` — 09:15–15:30 IST near-high/near-low/advancing chart + recent 5-minute aggregate samples, or an honest empty/setup panel until the optional Upstox job runs), 20/50/200-DMA participation (1M/3M/6M/1Y range + table), sharp moves and thrusts, new highs/lows with net-highs chart, 5-stage trend structure, 10-check trade regime, cap-tier breadth, sector breadth, session heatmap, last 15 sessions log. |
| `/sectors` | Sector Intelligence (`sector_v1.0` + `fund_v1.0` + Phase 9 depth): **Overview** (22 equal-weight stock-sector strength cards vs 5 Nifty benchmarks, each linking to `/sectors?name=…`), **Sectoral Shift** (7/15/30-session rank rotation, climber/faller tiles, full ranked table, **Strong themes upcoming**, **My view** date comparison), **RRG** (interactive open RRG approximation — 22 stock sectors, 18 Nifty sectoral indices or 15 broad indices vs 5 benchmarks, daily/weekly, tail scrubber, Play, zoom/pan, search, isolate, tooltip), **Indices** (168-row NSE index table with levels, P/E, P/B, dividend yield, 1Y/3Y/5Y returns, per-row dates, sortable **7Y P/E band** and links to `/indices/<slug>`), **Revenue & Profit** (`?tab=revenue` — quarter selector, sort pills, KPI tiles, 22 sector cards with coverage, medians, totals and blended rank). `?name=<sector>` opens a sector detail page (stat tiles, 7/15/30 rank trail, linked Nifty index with valuation band, quarterly fundamentals, top results, top 60 members, upcoming events). |
| `/indices/<slug>` | Index Detail (`index_val_v1.0`, `force-dynamic`): level + 1D, 1Y / 3Y CAGR / 5Y CAGR price returns, P/E / P/B / dividend yield with 7Y percentile band, 52W closing high/low and % from high, weekly P/E history chart (`IndexPeChart`) with 20th/50th/80th percentile thresholds, linked stock sectors, stored constituents table (6 broad indices only; honest panel otherwise), freshness badges for `index_daily`, `index_history`, `index_valuations`; unknown slug → not-found. |
| `/stocks?symbol=…` | Stock Detail (`ind_v1.1` + `fund_v1.0`): SVG candlestick chart with 20/50/200 DMA and volume (3M/6M/1Y/2Y/All), 8 stat tiles, technical panel (returns, gap, ranges, setups), sector context, up to 8 stored quarters with earnings verdicts, top sector peers, **watchlist star** (“Add to watchlist” / “In watchlist”, persisted) and a **“Log a trade”** link to `/journal?symbol=…&new=1`. Landing lists the 24 most liquid stocks; unknown symbols show an honest not-found state. |
| `/watchlist` | Personal **Watchlist** (`force-dynamic`): 4 stat tiles (tracked symbols, advancing today, average 1-day move, stale/unpriced), add-symbol form with optional note (≤ 280 chars, max 100 symbols), table of tracked stocks with latest stored EOD close, 1-day move, RSI-14, stage badge and session date, inline note edit, remove (confirm), “Log a trade” link, empty state. |
| `/journal` | Optional, fully manual **Trading Journal** (`force-dynamic`): optional-journal callout, stat tiles (open/closed entries, realized P&L, unrealized P&L, win rate, average R), create/edit form (symbol, Long/Short, setup suggestions, entry date/price, quantity, stop, target, exit date/price, notes), status filter (`All`/`Open`/`Closed`), symbol search, trade log with **calculated-on-read** P&L, return %, R-multiple and planned R:R. Open trades are marked at the latest stored EOD close (unrealized, never live). `?symbol=X&new=1` prefills the form only. |
| `/screeners` | Stock screeners (`ind_v1.1`): 21 **preset screeners** in 5 groups (union, table or sparkline cards, CSV / TradingView copy), **custom** builder with 10 AND filters + **saved presets** (save current filters under a name, Apply, inline rename, delete; presets strip on the Presets tab), **swing setups** view with daily/weekly timeline, setup chips, sector-grouped tables and a rule table. |
| `/earnings` | Earnings (`fund_v1.0`): quarter selector (7 stored quarters), rule-based verdict chips (Strong / Steady / Weak / Turnaround / Loss / No verdict), sort, search, upcoming expected earnings from `corporate_events`, verdict legend. |
| `/flows` | Institutional Flows (`flow_v1.0`): **FII / DII cash** tab (segment selector when both `CASH_PROVISIONAL` and Upstox `NSE_CASH` exist — separate streak cards, latest-session Buy/Sell/Net table with calculated FII+DII same-session sum, Daily/Monthly chart with 1M/3M/6M and FII/DII/FII+DII toggles, per-segment history-accumulating callout, recent sessions) and **NSDL FPI by sector** tab (`?tab=fpi&period=YYYY-MM-DD` — 112-fortnight selector, AUC/net tiles, 23-sector diverging bars with streak badges, 6-month leaders/turnarounds/runs, 23×12 heatmap, 4-row empirical backtest, Net/AUC detail table). The two datasets are kept separate and never added together. |
| `/reports` | Automated Reports archive (`report_v1.0`): masthead with edition times (08:30 · 16:15 · 20:00 IST), latest-edition hero with cover metrics and missing-input chips, recent edition cards, chronological archive rows, edition filter chips (`?type=MORNING\|PRELIM\|FINAL`), “How reports work” notes and an empty state. |
| `/reports/[id]` | Report reader (`report_v1.0`): sticky toolbar with back link, slot/status badges, White/Black reader theme, A−/A+ font scale (persisted) and Print; mobile `<details>` + desktop aside table of contents, Missing inputs panel, typed blocks (paragraphs, bullets, tables, KPI tiles, callouts, sparkline), revisions list, colophon with content hash, newer/older navigation. Print CSS switches to light tokens and hides site chrome. |
| `/market-data` | Market Data Intelligence (`study_v1.0`): four tabs — **Data Points** (`?tab=points&date=YYYY-MM-DD` — 10 session chips, 7 rule-generated chart cards: Nifty 50 drawdown map, YTD leaders/laggards, monthly seasonality, Nifty 500 vs 200-DMA, smallcap vs largecap relative strength, calendar-year returns, sectoral YTD), **Multibaggers** (`?tab=multibaggers` — 1,569 non-overlapping 5-year 5× episodes, 93 at 10×, 9-row trait table vs 217,304-window baseline, start-year wave, sector mix, 5×/10×+ filter, sortable episode table), **Comebacks** (`?tab=comebacks` — 524 recoveries from 600 ≥90% fallers, six case cards with marker charts, 120-row table), **Themes** (`?tab=themes&theme=slug` — 6 equal-weight preset baskets with YTD/1Y/3Y/5Y price returns and holdings, plus custom theme creation/validation/replace/remove; custom baskets show Pending Update until the Mac runs `run-studies`). Survivorship-bias callouts on every study. |
| `/data-sources` | Every registered source (**25**, including `ALPHADESK_OPS`, `UPSTOX_MARKET_QUOTES` and `ALPHADESK_INTRADAY_ENGINE`) with access method, classification (A–E) and terms, plus per-dataset freshness. |
| `/data-health` | Freshness matrix (**18 datasets**, incl. `ops_health`, `ops_backups` and `index_valuations`; `intraday_breadth` appears only after the optional job runs), ingestion runs, exceptions, unverified price anomalies, FII/DII cash & NSDL FPI coverage panel, **Report editions & missing inputs** panel, **Market Data archive & studies** panel, **Operations · ops_v1.0** panel (digest status, Telegram, latest backup file/SHA-256/restore command), **Personal workspace** tiles (watchlist, journal, **saved screener presets**, **intraday breadth samples**), and database size against the free 1 GB Postgres ceiling. |
| `/methodology` | Formulas, universe rules, index sources, corporate-action handling, freshness labels, `flow_v1.0` rules, `report_v1.0` rules, `study_v1.0` rules (rolling 5Y windows, episode non-overlap, Stage 2 reclaim, Data Point determinism, equal-weight themes, survivorship), **`intraday_v1.0` definitions**, saved-preset rules, limitations and warm-up. |
| `/login` | Optional passcode gate page. When `APP_ACCESS_PIN` is unset it explains honestly that the access gate is off; when set it shows the PIN form (and an already-unlocked browser is redirected straight to the requested page). |

All navigation entries are live; there are no dead links or planned-only routes.

APIs: `/api/dashboard`, `/api/breadth`, `/api/sectors`, `/api/sectors/rrg?mode=sector_indices|broad_indices|stock_sectors&benchmark=…&timeframe=daily|weekly&days=…`, `/api/sectors/revenue?q=`, `/api/stocks?symbol=`, `/api/screeners?view=presets|custom&…` (swing: `/api/screeners?scan=swing&timeframe=daily|weekly&setup=…`), `/api/earnings?q=&sort=&verdict=`, `/api/flows?period=YYYY-MM-DD`, `/api/reports?type=&limit=&id=`, `/api/reports/<id>`, `POST /api/research/themes`, `DELETE /api/research/themes/<slug>`, `/api/watchlist` (`GET`/`POST`), `/api/watchlist/<symbol>` (`PATCH`/`DELETE`), `/api/journal` (`GET`/`POST`), `/api/journal/<id>` (`PATCH`/`DELETE`), `/api/screener-presets` (`GET`/`POST`), `/api/screener-presets/<id>` (`PATCH`/`DELETE`), `POST /api/auth/login`, `POST /api/auth/logout` (only meaningful when `APP_ACCESS_PIN` is set), `/api/health`, `/api/market-status`, `/api/search`.

## Prerequisites

- macOS or Linux, Python 3.11–3.13 (3.12 used here), Node 20+, npm
- PostgreSQL 17 (local) or a free Neon Postgres database (1 GB) — the current setup uses **Neon Postgres 18** (project `alphadesk`), with the local PostgreSQL 17 copy kept as a backup
- Internet access from a residential IP for NSE endpoints (NSE's CDN blocks most cloud IPs)

## Run it

### 1. Configure

```bash
cp .env.example .env
cp .env.example web/.env.local
```

Edit both files and set `DATABASE_URL`.

- **Neon Postgres (free 1 GB) — current setup.** `.env` and `web/.env.local` already point at the `alphadesk` Neon project (org `org-silent-silence-69355449`), branch `br-bitter-heart-bijlfpz1` (`production`), region `aws-ap-southeast-1`, PostgreSQL 18.7 (`neondb` database, direct non-pooled host). The URL includes `sslmode=require&channel_binding=require`; the engine maps `postgresql://` to the psycopg 3 driver automatically and the web app reads it as-is. The connection string lives only in those two owner-only files (never commit them).

  To move to a fresh Neon branch/project, dump local and restore:

  ```bash
  export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
  pg_dump -d alphadesk --no-owner --no-privileges | gzip -c > data/alphadesk_local.sql.gz
  gzip -dc data/alphadesk_local.sql.gz | psql "$NEON_DIRECT_URL" -v ON_ERROR_STOP=1 --single-transaction
  ```

  Then put `$NEON_DIRECT_URL` in `.env` and `web/.env.local` (use the host without `-pooler` for the engine/bulk restore; the pooled host is optional for serverless web hosting) and restart the web server.

- **Local Postgres 17 (backup copy, still populated)**

  ```bash
  brew services start postgresql@17      # macOS Homebrew
  createdb alphadesk
  # DATABASE_URL=postgresql://<your-mac-user>@localhost:5432/alphadesk
  ```

  The local database holds the 337 MB pre-migration snapshot from 24 Dec 2026. New data written while `.env` points at Neon lands only on Neon; switch both env files back to the local URL if you want to work offline. Local Postgres stays free of the Neon `neon_auth` schema (9 tables) that came with the project; AlphaDesk's tables live in `public` (the 24-Dec local snapshot predates the Phase 7/8 tables; run `alphadesk init-db` against it if you switch back) and were not affected by it (the local snapshot predates Phase 2, which was computed on Neon).

Never commit `.env` or `web/.env.local`.

`.env.example` documents every variable: `APP_NAME`, `APP_TIMEZONE`, `DATABASE_URL`, optional `UPSTOX_ANALYTICS_TOKEN`, optional `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`, `APP_BASE_URL`, optional `APP_ACCESS_PIN` (web only — single-PIN access gate, off when unset), optional LLM con-call summary keys (`GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `LLM_API_KEY` + `LLM_MODEL`, off when unset), optional `REPORT_EMAIL_*` / SMTP delivery keys, `DATA_DIR`, `INITIAL_BACKFILL_MONTHS`. Hosted deployment (GitHub Actions + Vercel + Neon), cron schedules, Telegram health alerts, backups and troubleshooting are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

### 2. Data engine

```bash
cd engine
python3.12 -m venv .venv
.venv/bin/python -m pip install -e ".[dev]"

.venv/bin/alphadesk init-db                 # create tables, seed sources + NSE calendar
.venv/bin/alphadesk seed-master             # EQUITY_L.csv + Nifty index constituents
.venv/bin/alphadesk backfill --months 18    # ~18 months of EOD data, corporate actions, index history, recompute
.venv/bin/alphadesk backfill-indices --years 6  # 6Y official Nifty Indices OHLC for 33 core indices
.venv/bin/alphadesk recompute-sectors       # sector composites, ranks & RRG (sector_v1.0)
.venv/bin/alphadesk import-results-yahoo --limit 600 --min-at20 5   # partial quarterly results from Yahoo Finance (personal-use fallback)
.venv/bin/alphadesk recompute-fundamentals  # YoY, OPM, verdicts, post-result moves & sector revenue/profit aggregates (fund_v1.0)
.venv/bin/alphadesk sync-flows               # NSE FII/DII latest session + new NSDL FPI fortnights + flow_v1.0 derivatives (run daily)
.venv/bin/alphadesk backfill-fpi-sectors     # one-time NSDL FPI sector history since 30 Apr 2022 (then run recompute-flows)
.venv/bin/alphadesk generate-report --type morning   # 08:30 IST pre-market edition (morning | prelim | final; --date YYYY-MM-DD optional)
.venv/bin/alphadesk backfill-history         # Phase 6 one-time 20Y archive → data/parquet/ (ZSTD Parquet; local only)
.venv/bin/alphadesk run-studies              # Phase 6 DuckDB 2.0.1 studies → research_studies snapshots
.venv/bin/alphadesk test-telegram            # Phase 7: verify Telegram bot/chat
.venv/bin/alphadesk alert-health --dry-run   # Phase 7: preview health checks without sending/saving
.venv/bin/alphadesk backup                   # Phase 7: gzip JSONL backup → data/backups/ (keep last 7)
.venv/bin/alphadesk intraday-breadth         # Phase 8 (optional): one 5-minute aggregate intraday breadth sample (guards apply; --dry-run / --force / --loop)
.venv/bin/alphadesk health                  # row counts and dataset freshness
```

`backfill` is polite (throttled requests, raw files cached under `data/raw/`) and takes a while — roughly 370 trading sessions plus index history. It is safe to re-run: every write is an idempotent upsert and already-present sessions are skipped. `recompute-sectors` takes about a minute on Neon and is also run automatically by `recompute` and `daily`.

**Quarterly fundamentals.** There is no free official bulk source for Indian quarterly results. Use either:

- **Manual CSV / Excel upload** — start from `data/templates/financial_results_template.csv` (see `data/templates/README.md` for columns; amounts in ₹ crore; `filed_at` as an ISO timestamp unlocks the post-result move): `.venv/bin/alphadesk import-results path/to/results.xlsx`. A manual upload replaces the Yahoo row for the same `(stock, period_end, basis)`.
- **Yahoo Finance fallback** — `alphadesk import-results-yahoo --limit 600 --min-at20 5 --pause 0.25` fetches quarterly statements for the most liquid tickers from `yfinance` (personal use, partial coverage, no `filed_at`). It is polite and idempotent (`--skip-existing` to resume).

**Institutional flows (Phase 4).** Two feeds in separate tables that are never added together:

- **FII / DII daily cash (NSE, provisional)** — `alphadesk sync-fii-dii` (or `sync-flows`) fetches the latest session from NSE's `fiidiiTradeReact` JSON with a cookie bootstrap (residential IP, raw cache under `data/raw/nse/fii_dii/`) and stores it as segment `CASH_PROVISIONAL`. The free NSE endpoint serves the **latest session only**, so history accumulates one session per sync (the live DB holds 2 rows = 1 session, 24 Dec 2026). `UPSTOX_ANALYTICS_TOKEN` is configured in the local `.env`; on every sync the latest ~30 trading days of **NSE-only** cash are fetched from the Upstox Market Information API and stored as the separate segment `NSE_CASH` (live: 60 rows = 30 sessions × FII/DII, 2026-11-12 → 2026-12-24, amounts already in ₹ crore; never merged with the combined provisional series). `institutional_flows_daily` therefore holds 62 rows in total.
- **NSDL FPI by sector (fortnightly)** — `alphadesk backfill-fpi-sectors` downloads the official NSDL fortnightly HTML pages (23-sector taxonomy from 30 Apr 2022; legacy pre-2022 pages are rejected) into `data/raw/nsdl/fpi_sector_flows/`; the live DB holds 112 fortnights (2,800 rows, 2022-04-30 → 2026-12-15). `alphadesk recompute-flows` rebuilds the `flow_v1.0` derivatives (equity streaks, trailing 6M cumulative, 4-row empirical backtest). If NSDL changes its pages, `alphadesk import-fpi-sectors <file>` accepts a tidy CSV/XLSX (`period_end`, `sector_name`, `net_equity_cr`, …; start from `data/templates/fpi_sector_template.csv`, columns explained in `data/templates/README.md`) or a saved NSDL HTML page.

`sync-flows` is not part of `daily` or `recompute`; run it separately (evening, after NSE publishes).

**Automated reports (Phase 5, `report_v1.0`).** Deterministic editions from stored data plus optional Yahoo/RSS snapshots — no LLM narrative:

```bash
.venv/bin/alphadesk generate-report --type 8am        # 08:30 IST pre-market (reference = prior trading session; alias: morning)
.venv/bin/alphadesk generate-report --type prelim     # 16:15 IST preliminary (Yahoo prelim quotes if NSE EOD absent)
.venv/bin/alphadesk generate-report --type full-day   # 20:00 IST Full Day (Verified only when EOD + flows are stored; alias: final)
.venv/bin/alphadesk generate-report --type weekly     # Weekly wrap (run Saturday; keys on Friday's session)
.venv/bin/alphadesk deliver-report --type 8am --channel both   # Telegram + SMTP email (PDF attached), logged
.venv/bin/alphadesk export-report-pdf --type weekly   # write the edition as a PDF file
```

- Flags: `--date YYYY-MM-DD` (default today IST), `--no-global` (skip Yahoo global snapshot), `--no-rss` (skip RSS headlines), `--no-prelim` (skip Yahoo preliminary index quotes), `--no-telegram`.
- Weekends and NSE holidays return `SKIPPED_HOLIDAY` with no row written. Regenerating the same edition with identical content returns `NO_CHANGE`; changed content inserts `revision + 1` and marks older rows superseded.
- Missing inputs are never estimated: they are listed in `missing_inputs_json` and render as `Unavailable` or `Pending Update`. A live edition's status is `FINAL_PARTIAL` (“Final Edition — Inputs Pending”) when any final-required input is missing.
- Optional Telegram push (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`) is sent only when a **new revision** is created.

On GitHub, `.github/workflows/reports.yml` generates these three editions via `workflow_dispatch` (`report_type` = auto/morning/prelim/final, `report_date`, `send_telegram`). The clock is the free Cloudflare Worker in `workers/report-scheduler/`: its weekday Cron Trigger (`*/15 * * * 1-5` UTC, a single trigger within the Workers Free 5-trigger account limit) dispatches `morning` at 08:30 IST, `prelim` at 16:15 IST and `final` at 20:00 IST with the IST report date taken from the scheduled trigger time. GitHub's native `schedule:` is intentionally not used — in December 2026 scheduled runs consistently arrived 6–10 hours late (the 20:00 final after midnight, mis-dating the report). GitHub Actions datacenter IPs are blocked by NSE's Akamai edge, so NSE EOD ingestion (`daily`) and `sync-flows` must still run on your Mac (`~19:30` and `~19:45` IST) — the reports read Neon and will honestly show `Pending Update` / `Final Edition — Inputs Pending` if that hasn't happened. Full setup (GitHub repo, secrets, Cloudflare Worker, Vercel root `web`, local cron) is in [`DEPLOYMENT.md`](DEPLOYMENT.md).

**Market Data Intelligence (Phase 6, `study_v1.0`, local-Mac only).** The 20-year ZSTD Parquet archive lives under git-ignored `data/parquet/` (130.9 MB: official Nifty Indices OHLC for 33 core indices, 160,744 rows, 2006-12-27 → 2026-12-24, plus Yahoo Finance daily history for the 2,659 currently active NSE mainboard stocks, 6,948,878 rows) with `research_manifest.json` (bytes + sha256). Raw Yahoo batches are cached under `data/raw/yahoo_history/`.

```bash
.venv/bin/alphadesk backfill-history                        # one-time 20Y archive (indices + equities; cached, resumable)
.venv/bin/alphadesk run-studies                              # all four studies → research_studies snapshots
.venv/bin/alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points   # themes only (after editing a custom theme)
```

- `backfill-history` flags: `--years 20`, `--end YYYY-MM-DD`, `--limit N`, `--batch-size N` (60), `--refresh`, `--skip-indices`, `--skip-equities`.
- `run-studies` opens DuckDB 2.0.1 views over the Parquet archive (`equities`, `indices`), computes **Multibaggers** (rolling 5-year 5×/10× episodes, non-overlapping per stock; live 1,569 episodes from 93 10×, 1,219 unique stocks, base rate 14.41% over 217,304 monthly windows; top 250 rows stored), **Comebacks** (running-peak fall ≥ 90% then ≥ 5× rise with a Stage 2 reclaim: close > 50-DMA, close > 200-DMA, 200-DMA above its level 20 sessions earlier; live 524 of 600 deep fallers = 87.3%, 244 reclaimed the old peak; 120 rows + 6 case cards stored), **Data Points** (7 deterministic chart cards per session, latest 10 sessions stored) and **Themes** (equal-weight YTD/1Y/3Y/5Y price returns for the 6 preset baskets in `theme_baskets` + any custom baskets).
- Snapshots are stored compactly in `research_studies` (`study_key` = `multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>`, `theme:<slug>`) with `summary_json`, `rows_json`, `caveats_text`, `content_hash`, `methodology_version`. Stale Data Point sessions and removed-theme snapshots are deleted on the next run; a failed run marks freshness `Update Failed` without erasing existing snapshots.
- **Custom themes:** save from `/market-data?tab=themes` (`POST /api/research/themes`, 2–30 valid active NSE symbols, name 3–60 characters; replacing reuses the name's slug). They store a `theme_baskets` row and show **Pending Update** until `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` runs on the Mac. Deleting a custom theme removes its snapshot.
- **Survivorship bias is structural:** the equity archive contains only today's 2,659 active mainboard stocks (delisted, merged and renamed symbols are absent). Every study page carries a callout, `research_studies` freshness carries `warning_count = 1`, and the caveat is stored in each snapshot. Studies are descriptive, not investable advice.
- The archive and runner are **not** in GitHub Actions (the Parquet archive is local-only; Neon/Vercel read only the persisted snapshots). Re-run `backfill-history` then `run-studies` when you want newer sessions in the archive.

**Phase 7 operations (`ops_v1.0`, local Mac).** Health alerts and backups are local-Mac commands; their state appears on `/data-health` → **Operations · ops_v1.0**.

```bash
.venv/bin/alphadesk test-telegram                   # one-off Telegram message to confirm the bot/chat work
.venv/bin/alphadesk alert-health --dry-run          # evaluate health + print digest; no send, no state
.venv/bin/alphadesk alert-health                    # evaluate, save ops_health, Telegram only on new/changed issues
.venv/bin/alphadesk alert-health --force            # re-send even when the issue fingerprint is unchanged
.venv/bin/alphadesk alert-health --no-telegram      # evaluate + save state without sending
.venv/bin/alphadesk backup                          # data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz (keep 7)
.venv/bin/alphadesk restore ../data/backups/<file>.jsonl.gz --replace --yes   # restore (tested on SQLite; prefer a fresh Neon branch)
```

- **What `alert-health` checks (`ops_v1.0`):** unhealthy freshness statuses (`Update Failed` critical, `Pending Update`/`Delayed`/`Unavailable` warning); expected NSE EOD session missing from `daily_prices` after 19:00 IST on a trading day (critical) plus stale indicators / breadth / FII-DII cash; `FAILED` and `PARTIAL`/`MISSING_SOURCE` runs in the last 24 h; new unverified price-jump anomalies in the last 7 days; Postgres size vs 1,024 MB (warn 80% / critical 90%); backup missing or older than 8 days; informational watchlist/journal counts.
- **Dedupe & recovery:** the issue list is fingerprinted (SHA-256). Telegram receives a plain-text digest **only when issues are new or changed**; when a previously alerted problem clears, one recovery message is sent. A failed delivery is recorded in `ops_health.last_alert_error` and retried next run. Each run logs a `health_alert` row in `ingestion_runs` under `ALPHADESK_OPS` (522); `--dry-run` writes nothing.
- **Backups:** a portable gzip JSON Lines snapshot (`alphadesk-jsonl-v1`: header, one line per row in FK-safe order, footer with row counts + SHA-256) of every `public` table — 26 tables when the first live archive was taken on 28 Dec 2026 (28 after Phase 8; 29 after Phase 9 added `index_valuation_history`), 1,388,223 rows (`data/backups/alphadesk-backup-20261228-100802.jsonl.gz`, 62.23 MB). Chosen because local `pg_dump` v17 cannot dump Neon Postgres 18.7. Keeps the last `backup_keep` 7 archives in `data/backups/` (git-ignored, **unencrypted**, local-only, no off-site sync). `restore` runs in one transaction (additive `ON CONFLICT DO NOTHING`, or `--replace` clears archive tables first) and resets Postgres sequences; it has been exercised on SQLite in tests only, **never against live Neon**.

**Phase 8 optional items (intraday breadth & saved screener presets).**

```bash
.venv/bin/alphadesk intraday-breadth --dry-run   # fetch real Upstox quotes and report what would be stored; writes nothing
.venv/bin/alphadesk intraday-breadth             # one sample for the current 5-min slot (09:15–15:30 IST, Mon–Fri trading days)
.venv/bin/alphadesk intraday-breadth --force     # after 15:35 IST: store final quotes in the 15:30 slot of today's session
.venv/bin/alphadesk intraday-breadth --loop --interval 5   # optional foreground loop (local cron is the recommended schedule)
```

- **Intraday breadth (`intraday_v1.0`, optional):** reads **Upstox Market Quote v3** (`GET https://api.upstox.com/v3/market-quote/quotes`, `Authorization: Bearer $UPSTOX_ANALYTICS_TOKEN`, batches of 500 `NSE_EQ|ISIN` keys → 6 batches for the 2,659-stock `NSE_MAIN` universe: active mainboard non-ETF/REIT stocks in series `EQ`/`BE`/`BZ` with an ISIN). One aggregate row per 5-minute slot is upserted into `intraday_breadth_snapshots` — **never per-stock ticks** (~75 rows/day, ~18,750 rows/yr ≈ a few MB). Advances/declines compare LTP with `prev_close_price`; ranged stocks have `high > low > 0`; `range_pos = clamp((LTP − low) ÷ (high − low), 0, 1)`; near high ≥ 0.80, near low ≤ 0.20. Guards: non-trading day / before 09:15 / at or after 15:35 (without `--force`) → clean skip with **no DB writes, no run row, no freshness change**; missing token → freshness `Unavailable` with note and no run row; fetch error / zero coverage → `FAILED` + `Update Failed`; coverage < 80% → `PARTIAL` sample rejected + `Update Failed`; < 100 ranged stocks → `SKIPPED_WARMUP`; success → idempotent upsert, run `SUCCESS`, freshness `Current` (key `intraday_breadth`, created only once the job runs). Sources: `776 UPSTOX_MARKET_QUOTES` (class B, personal-use only) and `777 ALPHADESK_INTRADAY_ENGINE` (class E). The token is already configured in the local `.env`; the job is **not scheduled by default** — see the optional cron line below.
- **Saved screener presets:** `/screeners` → **Custom** tab lets you save the current 10-filter set under a name (≤ 80 chars, max 50 presets, 1–10 active AND filters, case-insensitively unique), apply it (reopens the Custom screen via URL params and recomputes from the latest stored EOD data — results are never stored), rename inline, or delete with confirmation; saved presets also appear as a strip on the **Presets** tab. APIs: `GET/POST /api/screener-presets`, `PATCH/DELETE /api/screener-presets/<id>`. If the additive `screener_presets` table is missing, the UI/API show an honest unavailable/503 state telling you to run `alphadesk init-db`.

### 3. Web app

```bash
cd web
npm install
npm run build
npm run start -- -p 3100
```

Open <http://localhost:3100>. For development use `npm run dev` instead of `build` + `start`. For a hosted URL, import the repo on Vercel with root directory `web` and `DATABASE_URL` set (see [`DEPLOYMENT.md`](DEPLOYMENT.md) §2.4).

**Optional passcode gate (`APP_ACCESS_PIN`):** completely off when the variable is unset (local default; `/login` then explains that the gate is off). Set a long private PIN in Vercel (then redeploy) and optionally in `web/.env.local` to require it: pages redirect to `/login?next=…`, APIs return `401 {"error":"AlphaDesk is locked. Unlock at /login first."}`, and a successful login sets the `alphadesk_access` HttpOnly cookie (HMAC-SHA256 signed, 30 days, SameSite=Lax, Secure on HTTPS). `/login`, `/api/auth/login`, `/api/auth/logout` and static assets stay public; the footer shows a **Lock app** button only when the gate is on. Security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP; HSTS on Vercel only) come from `web/next.config.ts`.

### 4. Daily refresh

Manual:

```bash
cd engine && .venv/bin/alphadesk daily --days 7
cd engine && .venv/bin/alphadesk sync-flows      # FII/DII latest session + new NSDL FPI fortnights + flow_v1.0
```

`daily` walks back seven calendar days, skips holidays and already-present sessions, fetches the NSE index snapshot for recent days and recomputes indicators, breadth, sector intelligence and fundamentals once anything new was ingested. Running it in the morning before ~18:00 IST is safe: today's session is deferred until after the NSE publish window. `sync-flows` is separate: it picks up the latest NSE FII/DII cash session, any newly published NSDL fortnight, and recomputes the `flow_v1.0` derivatives. Report editions are scheduled by GitHub Actions (`.github/workflows/reports.yml`); locally you can also run `generate-report` manually.

Recommended local Mac cron lines (macOS timezone must be `Asia/Kolkata`; `crontab -e`):

```cron
30 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk daily >> ../data/daily_cron.log 2>&1
45 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk sync-flows >> ../data/flows_cron.log 2>&1
50 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk alert-health >> ../data/health_cron.log 2>&1
0 10 * * 6 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk backup >> ../data/backup_cron.log 2>&1
0 9 1 * * cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk prune-db --vacuum >> ../data/prune_cron.log 2>&1
# Optional Phase 8 intraday breadth (not installed by default):
# */5 9-15 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk intraday-breadth >> ../data/intraday_cron.log 2>&1
```

> **Remove these cron entries when local Mac runs are no longer needed.** They keep writing to Neon, calling Telegram, creating backups and pruning/vacuuming the database on the Mac until deleted (`crontab -e`, or `crontab -l | grep -v alphadesk | crontab -`). The monthly `prune-db --vacuum` line runs at 09:00 IST on the 1st (retention prune of derived history + `VACUUM (ANALYZE)`; run `prune-db --dry-run` first to preview). If you loaded the `launchd` job instead, unload and remove `~/Library/LaunchAgents/com.alphadesk.eod.plist`. The optional `intraday-breadth` line is **not installed**; add it only if you want intraday samples, and remove it with the others when local runs stop. Full details, optional Phase 6 weekly refresh line and a security checklist are in [`DEPLOYMENT.md`](DEPLOYMENT.md) §3 / §3B / §3C.

Automatic (macOS `launchd`), from the project root:

```bash
mkdir -p data
sed "s#/ABSOLUTE/PATH/TO/Alpha Project#$(pwd)#g" \
  engine/scripts/com.alphadesk.eod.plist.template \
  > ~/Library/LaunchAgents/com.alphadesk.eod.plist
launchctl load ~/Library/LaunchAgents/com.alphadesk.eod.plist
```

The job runs Monday–Friday at **19:00 local time**, so the Mac's timezone should be Asia/Kolkata. `StartCalendarInterval` follows system time, not `APP_TIMEZONE`. Logs go to `data/eod_launchd.out.log` and `data/eod_launchd.err.log`. A missed evening is caught up automatically the next time the job runs because `daily --days 7` re-checks the past week.

### 5. Maintenance commands

```bash
.venv/bin/alphadesk recompute                                   # incremental rebuild (last-N sessions) of indicators, breadth, sector intelligence & fundamentals
.venv/bin/alphadesk recompute --full                            # full rebuild: load all history, rewrite hot window (use after manual corporate-action verification or formula changes)
.venv/bin/alphadesk recompute-sectors --no-init                 # sector metrics, ranks & RRG only (incremental; --full for full rebuild)
.venv/bin/alphadesk import-results path/to/results.csv|xlsx     # manual quarterly results upload (₹ cr, optional filed_at)
.venv/bin/alphadesk import-results-yahoo --limit 600 --min-at20 5 --skip-existing   # resume Yahoo fallback
.venv/bin/alphadesk recompute-fundamentals                      # fundamentals derivatives & sector revenue/profit only
.venv/bin/alphadesk sync-flows                                  # NSE FII/DII latest session + new NSDL FPI fortnights + flow_v1.0
.venv/bin/alphadesk sync-fii-dii --no-upstox                   # NSE FII/DII cash only (latest session)
.venv/bin/alphadesk backfill-fpi-sectors                        # NSDL FPI sector history since 30 Apr 2022 (then recompute-flows)
.venv/bin/alphadesk import-fpi-sectors path/to/fpi.csv|xlsx|html  # manual fallback for one or more NSDL fortnights
.venv/bin/alphadesk recompute-flows                             # flow_v1.0 streaks, trailing 6M cumulative & backtest only
.venv/bin/alphadesk generate-report --type 8am|prelim|full-day|weekly # generate/refresh an edition (no-op when unchanged)
.venv/bin/alphadesk deliver-report --type 8am|full-day|weekly --channel telegram|email|both # deliver + log
.venv/bin/alphadesk generate-report --type final --no-global --no-rss --no-telegram   # offline/local run without external feeds or push
.venv/bin/alphadesk backfill-indices --years 6                  # refresh 6Y Nifty Indices OHLC history (33 core indices)
.venv/bin/alphadesk backfill-history --years 20                 # refresh local 20Y Parquet archive (indices + Yahoo equities; cached, resumable)
.venv/bin/alphadesk run-studies                                 # recompute all study_v1.0 snapshots (Multibaggers, Comebacks, Data Points, Themes)
.venv/bin/alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points   # themes only (after saving/removing custom themes)
.venv/bin/alphadesk test-telegram                                # verify Telegram bot/chat works
.venv/bin/alphadesk alert-health                                 # Phase 7 health checks → Telegram only on new/changed issues
.venv/bin/alphadesk alert-health --dry-run                       # evaluate + print digest; no state, no Telegram
.venv/bin/alphadesk backup --keep 7                              # gzip JSONL backup to data/backups/ (prune to 7)
.venv/bin/alphadesk restore ../data/backups/<file>.jsonl.gz --replace --yes   # restore (prefer a fresh Neon branch; tested on SQLite only)
.venv/bin/alphadesk import-amfi path/to/amfi-mcap.xlsx --as-of 2026-06-30   # replace proxy cap tiers with official AMFI categories
.venv/bin/alphadesk health
```

## Verification

```bash
cd engine && .venv/bin/python -m pytest -q        # 122 tests
cd web && npm run lint && npm run build           # TypeScript check + production build
cd web && npm audit                               # 0 vulnerabilities (postcss deduped at 8.5.35)
```

## Data notes & known limitations

- **Sourced vs calculated.** Index closes, valuation ratios, stock prices, NSE FII/DII provisional cash, NSDL FPI sector net flows and AUC are sourced from NSE / Nifty Indices / NSDL; breadth, moving-average participation, regime checks and indicators are calculated by AlphaDesk and labelled `breadth_v1.0` / `ind_v1.1`; sector composites, ranks, shift and RRG are calculated and labelled `sector_v1.0` (an open approximation, not proprietary RRG®); quarterly-result derivatives, earnings verdicts and sector revenue/profit aggregates are calculated and labelled `fund_v1.0`; streaks, trailing 6M cumulative, turnarounds, the 23×12 heatmap and the FPI sector backtest are calculated and labelled `flow_v1.0`. Report editions (`report_v1.0`) are deterministic assemblies of these stored datasets plus clearly labelled external snapshots (Yahoo global closes/preliminary quotes, RSS titles/links) — every input is marked Sourced/Calculated and no LLM is used. Market Data studies (`study_v1.0`) are calculated from the local 20-year archive (official Nifty Indices OHLC + Yahoo Finance split-adjusted closes): Multibaggers, Comebacks, Data Points (rule-generated chart cards, no narration), and equal-weight thematic basket price returns — descriptive history, never advice.
- **Institutional flows are two separate datasets and are never added together.** NSE's daily FII/DII cash figure is exchange-reported, provisional, combined NSE+BSE+MSEI cash turnover; NSDL's fortnightly FPI table is custodian-settled net investment (equity, debt, hybrid) and AUC by 23 sectors, published with a lag. The free NSE `fiidiiTradeReact` endpoint serves the **latest session only**, so the live DB holds 1 combined `CASH_PROVISIONAL` session (2 rows, 24 Dec 2026: FII net −₹1,855.15 Cr, DII net +₹2,211.20 Cr); the combined series chart shows a “history is still accumulating” callout until 15 sessions exist. The optional Upstox Analytics token **is configured** in the local `.env`, adding the latest ~30 trading days of NSE-only cash as a separate `NSE_CASH` segment (live: 60 rows, 2026-11-12 → 2026-12-24); `/flows` offers a segment selector and never blends the two segments. NSDL FPI history covers **112 fortnights (2,800 rows, 2022-04-30 → 2026-12-15)** under the 23-sector taxonomy that starts 30 Apr 2022 (pre-2022 pages are rejected); latest fortnight (01–15 Dec 2026) Grand Total net equity +₹22,001 Cr, AUC ₹81.68 lakh Cr. The empirical backtest maps **12 of 23 sectors** to official Nifty sectoral indices (the other 11 are excluded, not proxied), uses a ±₹1,000 Cr threshold and an equal-weight benchmark of the mapped sectors, and compares the same fortnight (contemporaneous, not tradeable) with the next stored fortnight — live hit rates 65.0% / 51.3% / 63.0% / 52.3%. It is a transparent correlation check, not causation, a strategy or advice. Flows are refreshed with `alphadesk sync-flows` (not yet scheduled in launchd, not part of `daily`).
- **Market Data studies are local-Mac only and survivorship-biased.** The 20Y archive (`data/parquet/`, 130.9 MB, git-ignored) is built by `alphadesk backfill-history` and read by `alphadesk run-studies` through DuckDB 2.0.1; neither command is in GitHub Actions. The equity archive is **only the current 2,659 active NSE mainboard stocks** from Yahoo Finance (split/bonus-adjusted `Close`, dividends excluded; median 2,373 sessions per symbol; 1,933 symbols have ≥3 years) — delisted, merged and renamed symbols are absent, so every study is survivorship-biased (Comebacks most of all). Indices use official Nifty Indices price OHLC for 33 core indices. Only compact snapshots are persisted to Neon: `research_studies` holds 18 rows (1 Multibaggers snapshot with 250 stored rows of 1,569 episodes; 1 Comebacks snapshot with 120 stored rows of 524 + 6 case cards; 10 Data Point sessions × 7 cards; 6 theme snapshots). Custom themes persist to `theme_baskets` immediately but show **Pending Update** until `alphadesk run-studies` (or the themes-only flags) runs on the Mac.
- **Automated reports are deterministic snapshots, not live feeds or AI commentary.** `report_v1.0` produces three weekday editions in IST: `08:30 IST Pre-Market` (`MORNING`), `16:15 IST Preliminary` (`PRELIM`) and `20:00 IST Final` (`FINAL`), gated by `market_calendar` (weekends/holidays → `SKIPPED_HOLIDAY`, no row). Each row in `reports` is immutable: identical regeneration is a no-op (`NO_CHANGE`); changed content inserts `revision + 1` and supersedes the older row (`is_latest = false`). Live rows: id 5 `MORNING` 2026-12-28 r1 (reference session 2026-12-24, 10 sections, 2,342 words, 5 unavailable inputs), id 3 `FINAL` 2026-12-24 r3 (`FINAL_VERIFIED`, 10 sections, 3,010 words, 2 unavailable by-design inputs), id 4 `PRELIM` 2026-12-24 r1 (`PRELIMINARY`, 10 sections, 3,018 words, 2 unavailable by-design inputs); revisions 1 and 2 of the 24 Dec final are kept but superseded. Morning by-design unavailable inputs: GIFT Nifty, Nifty 50 intraday chart, confirmed results filed today, corporate announcements/deals/orders & promoter buys, dividends/buybacks/IPOs/board meetings. Prelim/final by-design unavailable inputs: structured corporate deals data, dividends/buybacks/IPOs/board meetings. If session EOD (index/breadth) or FII/DII cash is not in Neon yet, they are marked `Pending Update` and the final stays `FINAL_PARTIAL` (“Final Edition — Inputs Pending”); a final with all required inputs is `FINAL_VERIFIED`. The 16:15 prelim uses Yahoo preliminary quotes for four indices (marked preliminary) only while official EOD is absent. A failed Yahoo global fetch reuses the latest stored snapshot for up to 4 days (clearly marked) or marks the inputs unavailable; RSS failures mark headline sections unavailable. RSS is title + link + publisher + timestamp only (up to 8 items per feed; 9 feeds: RBI, SEBI, Business Standard markets/companies/economy, Mint markets/companies/economy, CNBC). Reports are EOD-only and non-AI; “Our read” lines are deterministic calculated callouts, not commentary from an LLM. Scheduling: the Cloudflare Worker `workers/report-scheduler` (weekday `*/15 * * * 1-5` UTC Cron Trigger, no-op outside the slots) calls GitHub's `workflow_dispatch` for `.github/workflows/reports.yml` at 08:30 / 16:15 / 20:00 IST with the explicit IST report date; GitHub's native `schedule:` is disabled because it ran 6–10 h late in Dec 2026. Because NSE blocks cloud IPs, `daily` (~19:30 IST) and `sync-flows` (~19:45 IST) must run on the Mac for a verified final. Vercel deployment is live (`DEPLOYMENT.md`). Telegram push sends only when a new revision is created.
- **Earnings con-calls (`concalls`) are NSE filings, summarised two ways.** `alphadesk sync-concalls` merges NSE call intimations, transcripts, investor presentations and recordings into one row per call (**1,892 calls, 295 transcripts, 295 LLM summaries** as of 31 Dec 2026; transcript PDFs cached in `data/raw/concalls/`). **Extractive** summaries (`method: "extractive"`) are verbatim keyword-matched quotes from the PDF — deterministic, no AI. With an optional OpenAI-compatible LLM configured in `.env` (`GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `LLM_API_KEY` + `LLM_MODEL`; optional `LLM_PROVIDER=gemini|groq` when several keys are stored), `sync-concalls` / `alphadesk summarize-concalls` generate **AI summaries** (`method: "llm"`, `llm_v1`) and label them **AI summary** in the web app; transcript text is sent to that provider, the prompt forbids inventing facts, any failure falls back to extractive, and an existing extractive summary is replaced only on a successful LLM result. No key = extractive only, no external call. Treat AI summaries as unverified and check the linked transcript; nothing here is advice. (All 295 transcripts currently have LLM summaries; 290 were generated with Gemini `gemini-3.5-flash-lite` and 5 with Groq `openai/gpt-oss-120b` during provider testing. Notice-only PDFs have empty sections and key points only.)
- **Quarterly fundamentals are partial and third-party.** All **7,714** stored `financial_results` rows (**1,473 stocks**, 7 quarters Q4 FY25 → Q2 FY27, all CONSOLIDATED) come from the Yahoo Finance fallback, expanded in Phase 9 (`import-results-yahoo --min-at20 1 --limit 3000 --skip-existing`). Latest quarter Q2 FY27 covers **1,443 of 2,659 active mainboard stocks (54.3%**, up from 586 / 22.04%; Q1 FY27 1,453; Q4 FY26 1,378). Yahoo gives no filing timestamp, so `filed_at` is NULL everywhere and post-result moves show “—”; banks/NBFCs often lack revenue or operating profit (shown as “—”); sector blended ranks now exist for **20 of 22 sectors in Q2 FY27 and Q1 FY27** (Diversified and Forest Materials have 1 reported member each) and 3 in Q4 FY26. Manual CSV/Excel uploads with `filed_at` replace Yahoo rows and unlock post-result moves.
- **Loaded-history high ≠ lifetime ATH.** `pct_from_ath` and “loaded-history high” labels use the expanding high since 23 Jun 2025 (price history start); presets that reference highs say which basis they use.
- **Swing setups & screeners.** Daily setups are gated by `close > 50 DMA > 200 DMA`; weekly setups use Friday-anchored bars including the current partial week, gated by `close > 30W SMA` and `10W SMA > 30W SMA`, plus a weekly inside bar. The swing scanner scans the AT20 ≥ ₹5 cr universe (985 stocks) — latest session 176 daily / 355 weekly flags. Presets default to the AT20 ≥ ₹1 cr universe (1,478 of 2,647 priced active stocks); custom filters are AND-only; size tiers use the NSE index proxy for 497 stocks; sector labels exist for 747 stocks. “Cup with handle” is a price-only proxy. Stock Detail carries the watchlist star and a “Log a trade” link (Phase 7). Saved custom-screener presets store filters only (max 50; name ≤ 80 chars; 1–10 active AND filters; sector must exist) and recompute results from the latest stored EOD data on apply (Phase 8). **Intraday breadth (`intraday_v1.0`)** is an optional 5-minute REST snapshot from Upstox Market Quote v3, not a tick/WebSocket stream; near high/low means the top/bottom 20% of each stock's day range (`high > low > 0`); flat/no-range stocks count in advances/declines but are excluded from range measures. A sample needs ≥ 80% of the 2,659-stock mainboard universe covered and ≥ 100 ranged stocks; missed slots are absent (never interpolated), and `/breadth` shows an honest setup/empty state until the optional job runs. `UPSTOX_MARKET_QUOTES` is personal-use only — data is not for redistribution, and there is no fallback source if the token is missing, expired or rate-limited.
- **Index history vs valuations.** Historical OHLC for 33 core indices comes from the Nifty Indices API (OHLC only; bulk history rows 2020-12-24 → 2026-12-18, 48,964 rows), while the NSE `ind_close_all` snapshot adds recent daily closes plus P/E, P/B and dividend yield (653 snapshot rows, 4 sessions stored: 2026-12-21 → 2026-12-24; `index_daily` 49,617 rows total). The Indices table shows both the level date and the valuation date per row.
- **Sector composites & coverage.** 22 equal-weight stock-sector composites are built from 747 mapped active mainboard stocks (28.1% of the 2,659 active universe; the rest carry no NSE industry sector code and are excluded). Sectors with fewer than 5 members are flagged THIN (currently DIVERSIFIED, FOREST_MATERIALS, UTILITIES). Composites are price-only; revenue and profit come from quarterly fundamentals (Phase 3). Unverified `ANOMALY_REVIEW` stock-days are excluded, never silently adjusted.
- **RRG approximation.** Stock sectors (22), Nifty sectoral indices (18) and broad-market indices (15; India VIX excluded) are rotated against 5 benchmarks. Daily uses a 50-session SMA + 15-session EMA; weekly uses a 10-week SMA + 3-week EMA on the last trading day of each W-FRI week. Index closes are filtered to the stock trading calendar before RRG so dates line up. `NIFTY_LARGEMIDCAP_250` is snapshot-only and stays listed as "No trail yet".
- **Indices valuation table.** 168 indices (India VIX excluded); 147 have at least one valuation field, 146 have P/E; 32 have long enough history for 1Y/3Y/5Y price returns (3Y/5Y annualised). **7-year P/E bands (`index_val_v1.0`)** use weekly NSE archive samples in `index_valuation_history` (40,238 rows, 2020-01-03 → 2026-12-24); **111 of 169 indices have ≥104 weekly samples** for a band (58 show “—”; Cheap ≤20 / Below usual 20–40 / Usual 40–60 / Above usual 60–80 / Expensive >80). Bands are relative to each index's own history, not a forecast; P/B and yield history are not stored. `/indices/<slug>` shows the P/E chart, returns, 52W closing range and constituents (6 broad indices only).
- **Sectoral Shift & detail (Phase 9).** 7 / 15 / 30-session rank changes are computed from daily `sector_metrics_daily` history (first stored session 2025-06-23; blank during warm-up). “Strong themes upcoming” = sectors outside the top 5 with a 30-session rank gain ≥ 2; “My view” compares the latest rank with the nearest stored session on or before a chosen date (`/api/sectors/shift`). Only the **22 stored NSE industry sectors** are ranked — no 69-group sub-industry taxonomy is stored, and none is fabricated. `/sectors?name=…` shows one sector's rank trail, linked Nifty sectoral index (11 of 22), quarterly fundamentals, top results, up to 60 members by 20D turnover and upcoming events.
- **Universe.** Equal-weight breadth covers active NSE mainboard scrips in the EQ / BE / BZ series, excluding ETFs and REITs.
- **Warm-up.** With an 18-month initial stock backfill, 50/200-DMA participation, 52-week highs/lows and regime checks fill in as sufficient trailing history accumulates. RRG daily coordinates are valid from 2025-09-22 and weekly from 2025-09-12. Stock EOD starts Jun 2025, so the weekly 30-week gate and the loaded-history weekly high (26 weeks) only become valid in 2026, and chart ranges show stored sessions only (no 3Y/5Y returns on stock detail). The pages state which sessions are warm-up sessions instead of showing zeros.
- **Corporate actions.** Verified NSE splits and bonuses drive adjusted closes. A one-day move of ±35% without a verified action is not silently adjusted; it is flagged `ANOMALY_REVIEW` and listed on Data Health for manual review (demergers, schemes of arrangement, rights entitlements, etc.).
- **Cap tiers** use Nifty 100 / Midcap 150 / Smallcap 250 membership as a proxy (labelled "proxy") until an official AMFI half-yearly market-cap file is imported.
- **Calendar.** NSE trading holidays for 2025–2026 are seeded, plus verified one-off circular events: 15 Jan 2026 (Maharashtra municipal election holiday) and 1 Feb 2026 (Union Budget special Sunday session). A weekday bhavcopy `404` is recorded as `MISSING_SOURCE`, never as a holiday.
- **Postgres target.** The live database is **Neon Postgres 18.7** — project `dry-surf-96033740` (`alphadesk`), organization `org-silent-silence-69355449` (SR, free plan), branch `br-bitter-heart-bijlfpz1` (`production`, primary/default), region `aws-ap-southeast-1` (Singapore), database `neondb`. It holds **29 `public` tables** after Phase 9 (adds `index_valuation_history`) (`daily_prices` 874,013; `stock_indicators_daily` 327,925; `sector_metrics_daily` 50,050; `index_rrg_daily` 72,830; `index_daily` 49,617; `financial_results` 3,187; `corporate_events` 240; `sector_fundamentals_quarterly` 154; `institutional_flows_daily` 62 — 2 combined provisional + 60 Upstox NSE-only; `fpi_sector_flows` 2,800; `fpi_sector_backtest` 4; `reports` 9 rows — 3 live editions; `research_studies` 18; `theme_baskets` 6; **`watchlists` 0 and `journal_entries` 0** (Phase 7 personal tables); **`screener_presets` 0 and `intraday_breadth_snapshots` 0** (Phase 8 personal/optional tables); `stocks` 3,159; `indices` 169; `ingestion_runs` 441; 25 sources; 17 freshness keys) and uses **435 MB** of the 1 GB free limit (42.5%). The local PostgreSQL 17 database is kept untouched as a pre-migration backup snapshot. Neon's free compute scales to zero when idle, so the first request after a pause may take about a second.
- **Personal workspace & operations (Phase 7).** Watchlist and journal rows live only in your Neon database — no accounts, no sharing. **Watchlist** is one flat list (max 100 symbols; symbol must exist in `stocks`; note ≤ 280 chars); every quote/indicator shown is the latest stored NSE EOD value, never a live tick, and a symbol without a stored close is shown stale/unpriced (“—”). **Journal** is optional and fully manual (no broker sync or orders): `LONG`/`SHORT`, dates `YYYY-MM-DD` (no future dates IST), exit date + exit price both-or-neither and exit ≥ entry, price > 0 ≤ 1,000,000, integer quantity 1–100,000,000, setup ≤ 80 chars, notes ≤ 2,000 chars. P&L, return %, R-multiple, planned R:R and win rate are **calculated on read** from your own numbers; open trades are marked at the latest stored EOD close and labelled unrealized; brokerage, taxes, slippage and dividends are not modelled. **Health alerts** are Telegram-only and fire only when `alphadesk alert-health` runs (local-Mac cron; not in GitHub Actions, not run on page render). **Backups** are portable gzip JSONL snapshots in `data/backups/` (retention 7, local-only, unencrypted, no off-site sync); `restore` was tested on SQLite only and never run against live Neon. The **access gate** is off unless `APP_ACCESS_PIN` is set (single shared PIN, HMAC-signed HttpOnly cookie, 30 days; no multi-user accounts; CSP keeps `'unsafe-inline'` for Tailwind/Next). **Phase 8:** saved screener presets and the optional intraday breadth tables live in the same database; the intraday job is not scheduled, so no `intraday_breadth` freshness row exists until you run it.
- **Upstox** `UPSTOX_ANALYTICS_TOKEN` is configured in the local `.env` (not committed; not in GitHub/Vercel). `sync-fii-dii` / `sync-flows` stores the latest ~30 trading days of NSE-only FII/DII cash activity under the separate segment `NSE_CASH` (never merged with NSE's combined `CASH_PROVISIONAL` series). Phase 8's optional `intraday-breadth` job uses the same token read-only against Upstox Market Quote v3 (no order placement). Upstox amounts arrive directly in ₹ crore (the collector stores them as received). `sync-flows --no-upstox` skips the Upstox step.

See `DATA_SOURCES.md`, `DATA_AVAILABILITY.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `DATA_PIPELINE.md`, `DEVELOPMENT_ROADMAP.md`, `IMPLEMENTATION_STATUS.md` and `CHANGELOG.md` for full detail.
