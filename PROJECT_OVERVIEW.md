# PROJECT OVERVIEW — Personal Indian Equity Market Intelligence Platform

> **Working Name:** AlphaDesk
> **Status:** **Phases 1–9 + the8amreport.in feature waves (B1–C) Built, Verified & Live** (GitHub `srinfinityvlogs/AlphaDesk` + Vercel + Neon Postgres 18.7); Telegram configured for report pushes, alerts and health digests
> **Last Updated:** 2027-01-01 (IST) — **Live on Vercel:** feature waves add con-calls, F&O live map, chart portal, deals/shareholding screens, IPOs, news, alerts, phone bar, report PDF/delivery and storage ops; **Phase 9 (merged & live)** adds sector & index depth: 7/15/30-session Sectoral Shift + Strong themes + My view (`/api/sectors/shift`), 7-year P/E bands (`index_val_v1.0`: `index_valuation_history` weekly NSE archive, 40,238 rows, `alphadesk backfill-index-valuations`, `index_valuations` freshness; 111 of 169 indices have ≥104 samples), `/sectors?name=…` sector detail, `/indices/<slug>` index detail with P/E chart, expanded Yahoo quarterly results, and `SectorDetail`/`IndexPeChart`; **34 tables, 27 sources, 21 freshness keys, 253 tests**; NSE 2027 calendar seeded (1 Jan 2027 is a normal trading day; 9 holidays + 29 Oct Muhurat); `concalls` **1,892 calls / 295 transcripts / 295 LLM summaries** (290 `gemini-3.5-flash-lite`, 5 Groq `openai/gpt-oss-120b`); **NSE ingestion and scheduled ops moved to free instabox box `box-6bb17e`**, woken by the Cloudflare Worker (`*/5 * * * *` daily cron): **Mon–Fri 09:15–15:30 every 5 min `intraday`** (Upstox aggregate sample; 5-minute port requests keep the box alive through the session via runtime extensions), Mon–Fri 19:30 `daily` / 19:45 `flows` + `alert-health` / 20:15 `desk` (deals, alerts, con-call metadata + **`summarize-concalls --limit 40`** with the box's Gemini key), **Sat 06:00 `weekly`** (`backup --keep 7`, 7Y valuations, 20Y archive refresh, `run-studies`), **Sat 08:30 weekly report**, first Sun 09:00 `prune` (`prune-db --vacuum`); first live box intraday sample stored 2027-01-01 10:15 IST; box `.env` now has 10 keys incl. `GEMINI_API_KEY`/`LLM_PROVIDER`/`LLM_MODEL`; report 19 `FINAL_VERIFIED` for 2026-12-31 sent; local Mac crontab cleared (only shareholding/CSV imports and catch-up/`--force` runs remain manual). 69 industry groups remain not built. Previous: Phase 8 shipped the two optional Phase 7 items: **saved screener presets** (`screener_presets` + `GET/POST /api/screener-presets`, `PATCH/DELETE /api/screener-presets/[id]` + save/apply/rename/delete UI on `/screeners`) and **optional broker-API Intraday Breadth** (`intraday_v1.0`: Upstox Market Quote v3 collector, `alphadesk intraday-breadth`, `intraday_breadth_snapshots`, `intraday_breadth` freshness key, chart + recent-samples section on `/breadth`, `/api/breadth` intraday payload, `/data-health` tiles; 28 tables, 25 sources, 122 tests). The intraday job is scheduled on the instabox box during market hours; `/breadth` shows samples as they are stored (first live sample 2027-01-01 10:15 IST). Neon project `dry-surf-96033740`, branch `br-bitter-heart-bijlfpz1` live (**34 `public` tables**, **27 sources**, **21 freshness datasets**, **497 runs**, 264 MB table+index size, 18 `research_studies` snapshots, first local backup 62.23 MB / 1,388,223 rows)

---

## 1. Purpose & Vision

Build a practical, fast, accurate, **personal-use Indian Equity Market Intelligence Platform** inspired by the structure and analytical clarity of [the8amreport.in](https://the8amreport.in/), consolidated into one daily-use workspace covering:

- Overall Indian market health and benchmark indices
- Market breadth (participation, DMAs, momentum thrusts, highs/lows, regime checklist)
- Sector intelligence (overview, sectoral shift, Relative Rotation Graph / RRG, NSE sector/broad/thematic/strategy indices, quarterly revenue & profit analysis)
- Stock intelligence (custom + preset screeners, swing setups, quarterly earnings)
- Institutional fund flows (daily provisional FII/DII cash + fortnightly NSDL FPI sector flows)
- Automated daily market reports (`08:30 IST Pre-Market`, `16:15 IST Preliminary`, `20:00 IST Final` in `Asia/Kolkata` timezone, deterministic `report_v1.0`)
- Long-term market data studies (`study_v1.0`: 20-year archive, Daily Data Points, Multibaggers, Comebacks, thematic growth baskets with custom curation — survivorship bias disclosed)
- Personal workspace (Phase 7: Watchlist, optional manual Trading Journal; Phase 8: saved custom-screener presets) and operations (`ops_v1.0`: Telegram health alerts + weekly backups on instabox)
- Intraday breadth (Phase 8 `intraday_v1.0`: Upstox Market Quote v3 aggregate samples every 5 minutes 09:15–15:30 IST, scheduled on instabox via the Cloudflare Worker; near-high/near-low/advancing chart on `/breadth`)
- Full **source transparency** and **data health monitoring** (expanded in Phase 7 with the Operations panel; Phase 8 adds optional `intraday_breadth` freshness and workspace tiles)

---

## 2. Personal-Use Scope & Non-Goals

| In Scope | Out of Scope (Non-Goals) |
|---|---|
| Single-user personal research workstation | Multi-user SaaS, RBAC, tenant isolation |
| Optional simple passcode/single-user auth for cloud deployment | Subscriptions, billing, payment gateways |
| **Strict free-tier-first (\$0/mo target)** infrastructure | Paid market-data vendor redistribution licenses |
| Transparent sourced vs. calculated metrics | Real-time tick-by-tick algo execution or order routing |
| Daily trading-day reliability & historical storage | Copying proprietary branding, prose, logos, or assets from `the8amreport.in` |
| Educational/research analytics with explicit disclaimers | Presenting screens, scores, or studies as investment advice |

---

## 3. Core Architectural Principles

1. **Data Engine First:** Build reusable ingestion, validation, corporate-action adjustment, storage, and freshness monitoring before scaling dashboards.
2. **Free-Tier-First & Honest Limitations:** Never assume undocumented scraping works reliably from cloud IPs; never fabricate missing data or mask stale data as live.
3. **Every Metric Has a Lineage:** Distinguish **Sourced Data** (direct from exchange/regulator/provider) from **Calculated Data** (versioned formulas stored/reproduced deterministically).
4. **Per-Dataset Freshness:** Replace generic site-wide "Updated" timestamps with explicit per-dataset status labels (`Current`, `Latest Available`, `Delayed`, `Historical`, `Pending Update`, `Unavailable`, `Update Failed`).
5. **Phase-Gated Execution:** `DISCOVER → PLAN → APPROVE → BUILD → TEST → COMPLETE`. Zero code before Phase 1 approval; no jumping ahead without explicit sign-off.
6. **Respect Terms of Use:** Respect NSE, BSE, NSDL, AMFI, Yahoo Finance, and broker API terms. Personal-use feeds remain strictly private (never exposed publicly if the app is deployed).

---

## 4. Local Workspace Context

- **Target Project Directory:** `/Users/travelandfood/Desktop/Alpha Project/` (AlphaDesk engine, web app and architecture docs; Phases 1–8 built and verified).
- **Separate Existing Project Detected:** `/Users/travelandfood/AlphaLog/` contains an existing Google Apps Script + Telegram Bot stock watchlist tracker. It is untouched and kept separate. Phase 5's optional Telegram push and Phase 7 health alerts use env-configured `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` (the AlphaLog bot was not reused directly).

---

## 5. Documentation Map

| Document | Contents |
|---|---|
| [PROJECT_OVERVIEW.md](file:///Users/travelandfood/Desktop/Alpha%20Project/PROJECT_OVERVIEW.md) | Vision, scope, principles, workspace context |
| [FEATURE_INVENTORY.md](file:///Users/travelandfood/Desktop/Alpha%20Project/FEATURE_INVENTORY.md) | Full `the8amreport.in` teardown + feature matrix & consolidation |
| [ARCHITECTURE.md](file:///Users/travelandfood/Desktop/Alpha%20Project/ARCHITECTURE.md) | Recommended stack, system diagram, free-tier hosting analysis, UI/UX design |
| [DATA_SOURCES.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DATA_SOURCES.md) | Complete source mapping, access methods, costs, ToS & Akamai analysis |
| [DATA_AVAILABILITY.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DATA_AVAILABILITY.md) | A–E availability classifications + Sourced vs. Calculated metrics register |
| [DATABASE_SCHEMA.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DATABASE_SCHEMA.md) | Entities, ER diagram, tables, indexes, and storage budget math |
| [DATA_PIPELINE.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DATA_PIPELINE.md) | Pipeline contract, schedules, IST holiday gating, Data Health, report engine, Phase 6 archive & study runner |
| [DEVELOPMENT_ROADMAP.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DEVELOPMENT_ROADMAP.md) | Phase 0–8 roadmap, Phase 1 detailed scope, as-built notes per phase and Risk Assessment |
| [DEPLOYMENT.md](file:///Users/travelandfood/Desktop/Alpha%20Project/DEPLOYMENT.md) | Cloudflare Worker report scheduler → GitHub Actions `workflow_dispatch` + instabox ingestion trigger, Vercel + Neon deployment, instabox box setup, Upstox token and Telegram setup |
| [IMPLEMENTATION_STATUS.md](file:///Users/travelandfood/Desktop/Alpha%20Project/IMPLEMENTATION_STATUS.md) | Living progress tracker across phases |
| [CHANGELOG.md](file:///Users/travelandfood/Desktop/Alpha%20Project/CHANGELOG.md) | Chronological project changelog |
