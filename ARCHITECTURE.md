# SYSTEM ARCHITECTURE & TECHNOLOGY RECOMMENDATION

> **Goal:** One cohesive, maintainable, low-friction, **\$0/month recurring cost** architecture built specifically for a single-user Indian equity market intelligence workstation.

---

## 1. Recommended Technology Stack (Single Clear Choice)

| Layer | Recommended Choice | Why This Choice Wins | Rejected Alternative & Why |
|---|---|---|---|
| **Frontend + App Shell** | **Next.js (App Router) + React + TypeScript + Tailwind CSS** | Fast SSR/RSC dashboard loading, clean file-based routing matching our 9 nav sections, easy API route layer, huge chart ecosystem, free deployment on Vercel Hobby or local run. | Plain SPA (Vite): lacks easy server-side DB querying without exposing keys or always running a separate backend. |
| **UI Components & Tables** | **shadcn/ui (Radix + Tailwind) + TanStack Table** | Crisp editorial financial terminal aesthetic (like the reference site), fast client/server sorting & filtering on 2,500-stock tables, accessible keyboard nav, zero runtime cost. | Heavy enterprise grids (AG Grid Enterprise): licensing cost & overkill for personal use. |
| **Charts & Visualisations** | **Apache ECharts (or Recharts) + TradingView Lightweight Charts** | **Recharts** for simple sparklines, bar/line charts, and stacked distributions; **ECharts** or custom SVG for RRG 4-quadrant trajectory plots, 23×12 flow heatmaps, and 125-day breadth grids; **Lightweight Charts** for fast OHLC stock candles & volume. All open-source & free. | Highcharts: paid license even for many advanced charts; D3-only: slow to build and maintain for standard charts. |
| **Data Engine & Analytics** | **Python 3.12 + pandas / Polars + DuckDB + SQLAlchemy/psycopg** | Best-in-class ecosystem for CSV/ZIP/Excel/XBRL parsing, vectorized rolling indicators (EMA/SMA/RSI/RS/RRG across 2,500 stocks in seconds), holiday logic, and fast Parquet cold-archive analytics. | Node.js-only data engine: painful for vectorized financial math, Excel/XBRL parsing, and 20-year historical studies. |
| **API Layer** | **Next.js Route Handlers (serving DB reads) + Python CLI/Batch Engine** *(No always-on paid FastAPI server needed!)* | Eliminates hosting/cold-start headaches of Render free tier (30s+ sleep delays and 512 MB RAM OOMs on pandas jobs). Next.js reads directly from Postgres/SQLite; Python runs batch ingestion, indicator math, and report generation! Optional local FastAPI wrapper only if on-demand Python recompute endpoints are later needed. | Always-on FastAPI on Render Free: spins down after 15 min, Postgres expires after 30 days, tight RAM. |
| **Hot Serving Database** | **SQLite (Phase 1 local dev) → Neon Serverless Postgres Free (1 GB, no 7-day auto-pause)** | **Neon Free wins over Supabase Free** for a daily equity platform: **1 GB storage** (2× Supabase's 500 MB!) and **never pauses/deactivates after 7 days of inactivity** (scales to zero in 5 min, wakes in ~300 ms). SQLite keeps local Phase 1 dev instant and zero-setup; use portable SQL schema / SQLAlchemy. | Supabase Free: 500 MB ceiling fills in ~5Y of raw prices + pauses after 7 idle days. Render Postgres Free: deleted after 30 days! |
| **Cold Historical Archive** | **Local Parquet files + DuckDB** *(optional backup to free Google Drive / private cloud storage)* | 20 years of all-NSE EOD prices (~12–15M rows) compresses to **~160–240 MB** in ZSTD Parquet — zero DB cost! DuckDB scans 20 years in <1 second for Phase 6 Multibagger & Comeback studies, then writes only compact summary results into Neon. | Storing 20Y raw OHLCV inside Postgres Free: blows past 1 GB limit (~1.8–2.2 GB with indexes). |
| **Hosting (Optional Cloud Access)** | **Localhost (`next start`) first; Vercel Hobby Free (\$0)** for phone/anywhere read access | Vercel Hobby serves Next.js + read API routes for free; **zero heavy scraping runs on Vercel**. Personal-use single-user passcode middleware protects private pages if hosted online. | Cloudflare Pages: 10 ms CPU Worker cap is tight for complex SSR queries and heavy charting APIs. |
| **Automation / Scheduling** | **Cloudflare Worker Cron Trigger + free instabox Linux box (`box-6bb17e`) + GitHub Actions Free (report editions, global snapshots & RSS)** | **Critical:** NSE's Akamai bot protection blocks AWS/GitHub Actions datacenter IPs (`403 Forbidden`). NSE/NSDL/Upstox ingestion runs on the free instabox box (Frankfurt egress reaches NSE; systemd-managed HTTP trigger on port 8791; `flock`-guarded `intraday` every 5 min 09:15–15:30 IST, `daily --days 7`, `sync-flows` + `alert-health`, `desk` (deals, alerts, con-call metadata + LLM summaries), `weekly` (backup, valuations, 20Y archive refresh, studies) and `prune` tasks). The Cloudflare Worker (`workers/report-scheduler`) has one daily Cron Trigger (`*/5 * * * *`) that dispatches GitHub Actions at 08:30 / 16:15 / 20:00 IST Mon–Fri plus the Sat 08:30 weekly wrap, and **wakes the idle-paused instabox box** at 09:15–15:30 every 5 min Mon–Fri, 19:30 / 19:45 / 20:15 IST Mon–Fri, Sat 06:00 IST and first Sunday 09:00 IST via an authenticated HTTPS port request; GitHub Actions runs the report editions from Neon plus `yfinance`/RSS. During the intraday window the 5-minute port requests count as box use, extending the free run (+120 min at ~5 min before the 120-min cap, up to 480 min) through 15:30. | GitHub Actions-only for NSE downloads fails due to Akamai IP blocks. A plain in-box cron cannot fire while the free box auto-pauses after 30 idle minutes, hence the Worker as the clock. Vercel Legacy Cron: capped at once/day on Hobby. |
| **Report Delivery (Phase 5 — built)** | **`report_v1.0` deterministic engine → immutable `reports` rows (JSON) + archive/reader + optional Telegram Bot** | Stores immutable structured report revisions grounded strictly in DB metrics; identical content hashes are a no-op and changed content adds a revision. Reader supports White/Black theme, A−/A+, print/PDF, table of contents and missing-input honesty. No LLM is used. Scheduled by the Cloudflare Worker `workers/report-scheduler` → `.github/workflows/reports.yml` `workflow_dispatch` (08:30 / 16:15 / 20:00 IST, explicit IST report date; native GitHub `schedule:` disabled after 6–10 h delays in Dec 2026); optional Telegram push on new revisions only. | Paid headless PDF APIs / paid LLM APIs — not used. |

> **As built (2027-01-01; Phases 1–9 + feature waves merged to `main` & live):** Next.js **15.5.31** App Router + React 19 + TypeScript + Tailwind v4 + lucide-react + Recharts (with custom SVG components for RRG, candlestick `PriceChart`, breadth grids, heatmaps and Phase 6 `DataPointChart`); Python 3.12 + SQLAlchemy 2 + psycopg 3 + pandas/numpy + `yfinance` 1.9.0 + BeautifulSoup4 + openpyxl + pyarrow + DuckDB 2.0.1 + pytest. Live database is **Neon Postgres 18.7** (branch `br-bitter-heart-bijlfpz1`, `aws-ap-southeast-1`): **29 `public` tables** (Phase 9 adds `index_valuation_history`), **25 registered sources**, **18 freshness keys** (adds `index_valuations`), **445 ingestion runs**, **440.9 MB** of the 1 GB free limit (43.1%). Web runs locally on port 3100 and is deployed on Vercel (`web/` root + `DATABASE_URL`, optional `APP_ACCESS_PIN`); The Cloudflare Worker `workers/report-scheduler` (single `*/5 * * * *` UTC Cron Trigger) dispatches the weekday report editions plus the Sat 08:30 IST weekly wrap via `workflow_dispatch` to GitHub Actions per `.github/workflows/reports.yml` (native `schedule:` disabled after 6–10 h delays in Dec 2026) and wakes the free instabox box `box-6bb17e` at 09:15–15:30 IST every 5 min Mon–Fri (intraday breadth on the box), 19:30 / 19:45 / 20:15 IST Mon–Fri (daily, flows+alert-health, desk incl. box-side `summarize-concalls --limit 40` with `GEMINI_API_KEY`/`LLM_PROVIDER`/`LLM_MODEL` in the box `.env`), Sat 06:00 IST (weekly: backup, 7Y valuations, 20Y archive refresh, studies) and first Sunday 09:00 IST (prune) (`ops/instabox/` trigger server on port 8791, bearer-token protected; the box auto-pauses after 30 idle minutes, so the Worker is the clock). During the intraday window the 5-minute requests keep the box active via free-plan runtime extensions (+120 min at ~5 min before the 120-min cap, up to 480 min), carrying a 09:15 run through 15:30. Phase 6 `study_v1.0` uses a 20Y ZSTD Parquet archive (`data/parquet/`, 130.9 MB, git-ignored; box copy refreshed weekly) read by a DuckDB runner (`alphadesk run-studies`) that persists compact snapshots into `research_studies` / `theme_baskets`; the web app (`/market-data`, `POST/DELETE /api/research/themes`) reads only those Neon snapshots. **Phase 7** adds `engine/alphadesk/ops/` (`ops_v1.0`): `alphadesk alert-health` evaluates stored freshness/anomaly/size/backup state and pushes a plain-text Telegram digest only when the issue fingerprint is new or changed (plus one recovery message), and `alphadesk backup` writes portable gzip JSONL archives to git-ignored `data/backups/` (last 7 kept; `alphadesk restore <file> [--replace --yes]`); state lives in `dataset_freshness` keys `ops_health` / `ops_backups` and is shown in the `/data-health` Operations panel. Personal tables `watchlists` and `journal_entries` back `/watchlist` (plus stock-detail star) and the optional manual `/journal` workspace (`/api/watchlist*`, `/api/journal*`). The optional passcode gate is implemented in `web/src/middleware.ts` + `web/src/lib/access.ts` (HMAC-signed HttpOnly cookie, `/login`, `/api/auth/login|logout`), and `web/next.config.ts` sends the security headers (CSP, nosniff, frame-deny, permissions policy, COOP, HSTS on Vercel). **Phase 8** adds saved custom-screener presets (`screener_presets`, pure validation in `web/src/lib/screener-presets.ts`, server CRUD in `web/src/lib/screener-presets-server.ts`, APIs `/api/screener-presets` + `/api/screener-presets/[id]`, UI `SavedPresets.tsx` on `/screeners`) and optional broker-API intraday breadth (`intraday_v1.0`: `engine/alphadesk/collectors/upstox_intraday.py` reads Upstox Market Quote v3 in batches of 500 `NSE_EQ|ISIN` keys, `engine/alphadesk/intraday.py` enforces trading-day/time-slot/coverage/warm-up guards and upserts one aggregate row per 5-minute slot into `intraday_breadth_snapshots`; CLI `alphadesk intraday-breadth`; freshness key `intraday_breadth`; sources `776 UPSTOX_MARKET_QUOTES` / `777 ALPHADESK_INTRADAY_ENGINE`; `/breadth` renders `IntradayBreadthSection` + `IntradayBreadthChart` from `getIntradayBreadth`, and `/api/breadth` includes an `intraday` payload). The intraday job is scheduled on instabox via the Worker every 5 minutes 09:15–15:30 IST Mon–Fri; the first live box sample (2027-01-01 10:15 IST) is stored, and manual `--dry-run`/`--force` runs remain available. `DEPLOYMENT.md` covers GitHub/Vercel/Neon/cron/Upstox/Telegram/ops.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    subgraph SOURCES["External Data Sources"]
        NSE["NSE Archives (Bhavcopy UDiFF, Full Bhav, EQUITY_L, Holidays)"]
        NIND["Nifty Indices (Constituents, Index EOD, P/E-P/B)"]
        NSDL["NSDL FPI Portal (Fortnightly Sector Excel)"]
        AMFI["AMFI Portal (Half-Yearly Market Cap Excel)"]
        YF["Yahoo Finance / RSS Feeds (Global Indices, FX, Commodities, Headlines)"]
        MANUAL["Manual CSV/Excel Uploads (Earnings / XBRL fallback)"]
        BROKER["Optional Personal Broker API (Upstox / Angel One SmartAPI)"]
    end

    subgraph RUNNERS["Zero-Cost Scheduled Runners"]
        LOCAL["instabox box-6bb17e (Worker-woken HTTP trigger; daily / flows / desk / weekly / prune)"]
        GHA["Cloudflare Worker → GitHub Actions Free (Report editions, Yahoo Global/RSS, Watchdog)"]
    end

    subgraph ENGINE["Central Python Data Engine"]
        INGEST["Collectors + Holiday Calendar Gate (IST)"]
        VALID["Validation, Dedup & Corporate Action Adjuster"]
        CALC["Reusable Indicator, Breadth, RRG, Screener & Flow Engine"]
        REPORT["report_v1.0 Deterministic Report Builder (08:30 / 16:15 / 20:00 IST)"]
        RESEARCH["study_v1.0 DuckDB Study Runner (Multibaggers, Comebacks, Data Points, Themes)"]
    end

    subgraph STORAGE["Hybrid Free Storage Layer"]
        HOT["Hot DB: SQLite (dev) / Neon Postgres Free (1 GB)"]
        COLD["Cold Archive: Local ZSTD Parquet + DuckDB (20Y History)"]
    end

    subgraph WEB["Presentation Layer (Next.js App Router)"]
        API["Next.js Server Reads / Route Handlers"]
        UI["9-Section Intelligence Dashboard (Light/Dark + Mobile)"]
    end

    NSE & NIND & NSDL & AMFI & MANUAL & BROKER --> LOCAL
    YF --> GHA
    LOCAL --> INGEST
    GHA --> INGEST
    INGEST --> VALID --> HOT
    VALID --> COLD
    HOT --> CALC --> HOT
    COLD --> CALC
    COLD --> RESEARCH --> HOT
    GHA --> REPORT
    HOT --> REPORT --> HOT
    REPORT -. optional Telegram push .-> TG["Telegram Bot API"]
    HOT --> API --> UI
```

---

## 3. Free-Tier Limits Verification (Checked Dec 2026)

| Service | Free Allowance | Key Gotcha | Architectural Mitigation |
|---|---|---|---|
| **Neon Postgres Free** | 1 GB/project, 100 CU-hrs/mo, up to 100 projects, no inactivity deletion | Scales to zero after 5 min (~300 ms cold wake) | Keep hot window to 2–3Y stock prices (~300–450 MB total w/ indexes); Parquet holds 20Y history |
| **Supabase Free** *(not primary)* | 500 MB DB, 1 GB storage, 5 GB egress | **Pauses after 7 days inactivity** | Only consider if Neon ever changes terms |
| **Vercel Hobby** | Unlimited static, serverless functions, personal/non-commercial | Legacy crons max 1/day (Schedules beta allows 15 min); non-commercial only | Do not run scraping or heavy pandas on Vercel; personal non-commercial use fits Hobby |
| **GitHub Actions Free** | Unlimited (public); **\$12/mo compute** (~2,000 Linux min) for private | **Datacenter IPs blocked by NSE Akamai** | Use strictly for non-NSE tasks (report editions, `yfinance` global/preliminary snapshots, RSS, watchdog) |
| **Local SQLite / Parquet** | Unlimited (Mac disk) | Available only when Mac is on | Local-first dev; push hot snapshots to Neon for phone/remote access |
| **instabox Free box** (`box-6bb17e`) | 4 vCPU / 8 GiB, 20 GB persistent `/data`, public port; **auto-pauses after 30 min idle**, max run 120 min (grows to 480 while requests keep arriving) | A port request wakes a self-paused box (503 while still resuming); manual pause/stop does not auto-wake | Worker POSTs the trigger every 5 min 09:15–15:30 IST, then at 19:30/19:45/20:15 IST, Sat 06:00 and first Sun 09:00; the box idles back to sleep after the final request. Not for always-on services |

---

## 4. Navigation & UI/UX Architecture

**Brand Concept:** Clean, editorial, high-information-density terminal (light default + dark mode toggle, tabular numerals, crisp `1px` borders, minimal animations, responsive bottom nav on narrow screens).

**Top Navigation (9 primary destinations matching requirement):**
1. **Dashboard** (`/`) — Market pulse, benchmark sparklines, 125D breadth grid, highs/lows, top/bottom sectors, latest report links
2. **Market Breadth** (`/breadth`) — A/D, DMAs, momentum thrusts, trade-regime checklist, size-band flow scorecard, highs/lows, sector breadth
3. **Sectors** (`/sectors`) — Tabs: `Overview`, `Sectoral Shift`, `RRG`, `Indices`, `Revenue & Profit`
4. **Stocks** (`/stocks`) — Tabs: `Screeners`, `Swing Setups`, `Earnings`, plus `/stocks/[symbol]` detail & watchlist
5. **Institutional Flows** (`/flows`) — FII/DII daily cash + NSDL FPI fortnightly sector matrix
6. **Reports** (`/reports`, `/reports/[id]`) — Automated `report_v1.0` archive + reader for `08:30 IST Pre-Market`, `16:15 IST Preliminary` and `20:00 IST Final` editions
7. **Market Data** (`/market-data`) — `Data Points`, `Multibaggers`, `Comebacks`, `Themes`
8. **Data Sources** (`/data-sources`) — Transparent source table + `/methodology` formula specs
9. **Data Health** (`/data-health`) — Per-dataset freshness, job run history, warnings, manual re-run / upload trigger notes

**Global Header Utilities:** Live `Asia/Kolkata` clock + exchange open/closed/holiday badge · Instant stock symbol search (`⌘K`) · Light/Dark toggle · Optional watchlist drawer.

---

## 5. Personal Auth & Redistribution Guardrail

- If run **locally (`localhost:3000`)**: No login required while `APP_ACCESS_PIN` is unset (the default).
- **Phase 7 — built:** the optional single-PIN gate is active only when `APP_ACCESS_PIN` is set (in Vercel + `web/.env.local`). `web/src/middleware.ts` protects every page and API (`/login` + `/api/auth/*` + static assets stay public); the PIN is checked server-side with SHA-256 + constant-time compare (350 ms delay on failure) and sets the HttpOnly, SameSite=Lax, HMAC-SHA256-signed `alphadesk_access` cookie (30 days, Secure on HTTPS). `next` redirect targets are restricted to same-origin paths. A footer **Lock app** button appears only when the gate is on. It is a single shared passcode, not multi-user accounts.
- When deployed to **Vercel Hobby** for mobile access, set `APP_ACCESS_PIN` so **personal-use-licensed data** (`yfinance`, broker API candles/FII-DII) is **never exposed publicly**, keeping you compliant with provider terms.
- Keep secrets exclusively in `.env.local` / Vercel env vars (never committed to Git). Security headers (CSP, frame-deny, nosniff, Referrer-Policy, Permissions-Policy, COOP; HSTS on Vercel only) are sent from `web/next.config.ts`.
- A persistent research disclaimer is shown in the footer.
