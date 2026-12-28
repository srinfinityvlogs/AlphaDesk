# FEATURE INVENTORY & REFERENCE WEBSITE ANALYSIS

> **Reference Platform:** [https://the8amreport.in/](https://the8amreport.in/)
> **Inspection Date:** 2026-12-21 (~17:19–17:23 IST)
> **Access Result:** All **16 requested URLs** plus `/methodology` and `/pricing` (and one sample 8 AM report + one sample 4 PM Full Day report) returned **HTTP 200** with **no login wall or paywall**.

---

## 1. Verification Scope (Strict Honesty Log)

### Inspected Directly
1. `https://the8amreport.in/` (Homepage)
2. `https://the8amreport.in/breadth` (Market Breadth)
3. `https://the8amreport.in/sectors` (Sectors Overview)
4. `https://the8amreport.in/sectors?tab=rotation` (RRG)
5. `https://the8amreport.in/sectors?tab=revenue` (Revenue & Profit)
6. `https://the8amreport.in/sectors?tab=indices` (Indices)
7. `https://the8amreport.in/screeners` (and `tab=swing` noted inside)
8. `https://the8amreport.in/earnings` (Earnings Calendar & Results)
9. `https://the8amreport.in/flows` (FII/DII Cash & NSDL FPI Sector Flows)
10. `https://the8amreport.in/reports?type=8am` + opened `/reports/8am-2026-12-21`
11. `https://the8amreport.in/reports?type=full-day` + opened `/reports/full-day-2026-12-21`
12. `https://the8amreport.in/news/data` (Data Hub)
13. `https://the8amreport.in/news/data/multibaggers` (Multibaggers Study)
14. `https://the8amreport.in/news/data/comebacks` (Comebacks Study)
15. `https://the8amreport.in/news/data/points` (Daily Data Points)
16. `https://the8amreport.in/data-sources` (Data Sources Policy)
17. Cross-referenced: `/methodology` (versioned formulas v0.1 / v0.2 / v1) and `/pricing` (*"Free, for now"*).

### Discovered in Navigation Only *(NOT individually opened in Phase 0)*
- `/portal` (Stock Portal), `/ipos` (Upcoming IPOs), `/journal` (Trading Journal), `/watchlist` (Watchlist), `/learn` (Learn), `/login` (Sign in)
- `/sectors?tab=shift` (Sectoral Shift), `/sectors?tab=nse` (NSE Sectors), `/sectors?name=<Sector>` (Sector Detail), `/indices/<slug>` (Index History Detail)
- `/news` (Headlines feed)
- `/news/data/power-transmission`, `/electronics-manufacturing`, `/defence`, `/data-centres`, `/ev-two-wheelers`, `/solar-manufacturing` (6 thematic industry pages)
- `/news/data/multibaggers/<SYMBOL>`, `/stock/<SYMBOL>`, `/reports-pdf/*.pdf`, `/legal/*`

---

## 2. Reference Platform UX & Design Patterns

- **Visual Aesthetic:** Clean editorial financial interface — pure white/warm off-white canvas, subtle `1px` borders, rounded cards, high-contrast typography, tabular numerals for numbers/tables, semantic green/red/amber status badges, plus optional dark-mode toggle.
- **Top Navigation (Desktop):** Sticky bar with Brand logo, `Market Breadth`, `Sectors` (dropdown), `Stocks` (dropdown), `Market Reports` (dropdown), highlighted `Watchlist` pill, `Learn`, `Pricing`, live IST clock + market-status indicator (`Market closed`), global stock search (`Find a stock`), theme toggle, and `Sign in`.
- **Mobile Navigation:** Collapses into a 5-item fixed bottom quick-nav (`Breadth`, `Screen`, `Charts`, `News`, `More`).
- **Editorial Report Reader:** Sticky 10-section jump bar, White/Black reader theme toggle, `A-`/`A+` font controls, PDF download link, and explicit `Verified HH:MM IST` cut-off timestamp.
- **Utility Pattern:** Ubiquitous `Copy for TradingView` buttons (generates TradingView watchlist import strings!), `CSV` export buttons, and `Show as a table` accessibility/data toggles under charts.
- **Transparency Pattern:** Dedicated `/data-sources` licensing table and `/methodology` versioned formula cards explaining limitations honestly.

---

## 3. Detailed Module-by-Module Teardown

### Module A — Homepage / Dashboard (`/`)
- Full-bleed stock heatmap hero with 4 quick-launch cards (`Screener/Setups`, `Sector Fundamentals`, `Market Reports`, `Market Breadth`).
- 4 index sparkline cards (`NIFTY 50`, `NIFTY 500`, `MIDCAP 150`, `SMALLCAP 250`) with % below 1Y high.
- 125-session square heatmap grid (% of stocks above 50 DMA).
- Diverging horizontal bar widget: New highs vs. New lows (`1M`, `6M`, `52W`).
- Compact 6-sector strength highlight strip + 6 curated news headlines.

### Module B — Market Breadth (`/breadth`)
- Hero breadth summary (`Weak`/`Mixed`/`Strong` gauge at 40%/60% cutoffs for % above 50 DMA), advance/decline counts, Large/Mid/Small commentary, 3-day & 15-day deltas.
- 3 DMA KPI cards (`Above 20D`, `Above 50D`, `Above 200D` with 1-month pt changes).
- 4 index sparkline cards with % below 1Y high.
- **Actionable Regime Checklist** (*"Should you be trading right now?"*): 3 states (`Stay in cash` / `Play small` / `Size big`) scored from `Trend check` (5 checks) + `Breadth check` (5 checks), plus 10-day streak indicator.
- **Intraday Breadth (`Today`):** Near-high vs. near-low %, A/D ratio, breaking-out %, plus `09:15–15:30` dual-line chart over liquid stocks *(requires live/intraday feed)*.
- **Size-Band Money Flow Scorecard:** Large/Mid/Small/Micro caps scored `/12` across 6 liquidity/return/trend checks (filtered to typical ₹5 cr+ daily turnover).
- **Historical Data Table (`Market breadth by day`, 66 rows / 3M):** Sortable columns for `+4.5%/-4.5%` today, `+20%/-20%` in 5 days, `+20%` in 10 days, above/below 20/50/200 DMA.
- **Charts & Tables:** `% above 20/50/200 DMA` line chart (`3M/6M/1Y`, table toggle), Highs vs. Lows diverging bars (`1M/6M/52W`), `Who is holding up` size-band table, `Session by session` heatmap (`Above 50 DMA`, `Net 1M highs`, `Net 3M highs`), `Net new highs` chart, `Where every stock stands` 5-stage stacked bar (`Breakout`, `Uptrend`, `Pullback`, `Sideways`, `Downtrend`), `Breadth by sector` 23-sector horizontal bar chart, `Session log` table (15 rows).

### Module C — Sector Intelligence (`/sectors`)
- **6 Sub-tabs:** `Overview`, `Sectoral shift`, `RRG`, `Indices`, `NSE sectors`, `Revenue and profit`.
- **Overview:** Global + per-sector `Copy for TradingView`, Sectoral shift teaser card, **23 sector strength cards** (RRG quadrant badge, strength score centered at 100, session %, 4W %, median quarterly profit %, A/D count, strongest stock), and Indices preview table.
- **RRG (`tab=rotation`):** Interactive 4-quadrant SVG Relative Rotation Graph (`Leading`, `Weakening`, `Lagging`, `Improving` centered at `100,100`). Controls: `Symbols` (`Sector indices` / `Broad indices` / `All stock sectors`), `Benchmark` (Nifty 50/500/Midcap 150/Smallcap 250/Total Market), `Daily`/`Weekly`, tail length scrubber (`3+` weeks), `Play` animation timeline, zoom/fit/center/labels controls, searchable symbol table. Open approximation (not proprietary RRG®).
- **Revenue & Profit (`tab=revenue`):** Quarter selector (`Q2 FY27`, `Q1 FY27`), sort pills (`Profit growth`, `Sales growth`, `Profit up`, `Results in`), size-adjusted blended ranking, KPI strip (`Best`, `Weakest`, `Most results in`), 22 sector cards showing median YoY sales/profit %, ₹ cr totals, margin cue, filing progress (`X of Y results in`), and top 2 / bottom 2 companies.
- **Indices (`tab=indices`):** 4 category pills (`Sectoral 22`, `Thematic 56`, `Broad 21`, `Strategy 47`) = 146 indices. 10-column table: `Index`, `Level`, `Day`, `P/E`, `P/B`, `Div yield`, `Reading` (7Y P/E percentile band: `Cheap`/`Below usual`/`Usual`/`Expensive`), `1Y`, `3Y ann.`, `5Y ann.`.

### Module D — Stock Screeners & Swing Setups (`/screeners`)
- **Custom Filter Builder (`Build your own`):** 10 filters (`RS min`, `Below 52W high`, `Below ATH`, `Sector`, `Company size`, `AT20 turnover`, `Daily volume`, `Stage`, `RSI from`, `RSI to`), multi-screen union toggle, `Show all stocks`, `Draw pattern` (deferrable).
- **21 Preset Screens across 5 Categories:**
  - *Strength:* RS leaders, RS rising fast, Above both averages
  - *New highs:* Near 52W high, All-time high, IPOs, New 52W high, New 3M high
  - *Pullbacks:* Pullback to 21 EMA, Pullback to 50 EMA, RSI reset
  - *Momentum:* RSI strength, Up 20% in 5D, Up 20% in 10D, Gainers, Losers
  - *Volume & bases:* Breakouts on volume, Volume surge, Weekly inside bars, Cup with handle, Tightening bases
- **Output Table:** `Table`/`Charts` switcher, `Copy for TradingView`, `CSV` export, 14 sortable columns (including inline 60-day SVG sparkline, watchlist star, RS, RSI, AT20, Stage).
- **Swing Setups (`tab=swing`):** Daily & Weekly views grouping liquid uptrend stocks by industry; setup pills (`Tight base`, `Pullback 10 EMA`, `Pullback 20 EMA`, `Breakout`, `Episodic pivot`); 6-column table.

### Module E — Earnings (`/earnings`)
- Quarter tabs (`Q2 FY27`, `Q1 FY27`, `Q4 FY26`, `Expected next`), total reported counter.
- Scrollable horizontal **Earnings Calendar Strip** showing `X out` / `X expected` per date.
- Search + 8 sort options + `Copy for TradingView`.
- Company cards: Sales, Net Profit, Operating Margin, EPS, YoY %, release timestamp, next-session share move (15:30 IST cutoff), verdict tag, and 3-quarter comparison popover/poster.

### Module F — Institutional Flows (`/flows`)
- Split 2-column layout:
  - **Left (Daily NSE FII/DII Cash):** KPI cards with consecutive streak count, session Bought/Sold/Net table, `Daily`/`Monthly` & `1M`/`3M`/`6M` chart + table with `FII`/`DII`/`Net` toggles.
  - **Right (Fortnightly NSDL FPI by Sector):** Fortnight dropdown (40+ fortnights), AUM total (`₹ lakh cr`), 23-sector diverging bars with streak tags, historical charts (`Confirmed FPI buying`, `All shares`), summary lists (`Turned around`, `Longest runs`, `Most bought/sold 6M`), **23×12 Sector Heatmap Matrix**, and 4-row **empirical backtest** (*same fortnight vs. next fortnight*).

- **AlphaDesk as built (Phase 4):** `/flows` is a two-tab workspace — **FII / DII cash** (default) and **NSDL FPI by sector** (`?tab=fpi&period=YYYY-MM-DD`) — in separate datasets that are never added together. Cash tab: streak cards, latest-session Bought/Sold/Net table (with calculated FII+DII same-session sum), Daily/Monthly + 1M/3M/6M + FII/DII/FII+DII toggles, history-accumulating callout. FPI tab: 112-fortnight selector, Total FPI AUC tile (₹ lakh Cr), 23-sector diverging bars with streak tags, 6M most bought / most sold / turned around / longest runs panels, 23×12 heatmap, and a 4-row empirical backtest (SAME vs NEXT). The reference's "Confirmed FPI buying" / "All shares" charts are not built.

### Module G — Daily Market Reports (`/reports?type=8am` & `type=full-day`)
- Archive landing pages with editorial masthead, hero issue + 4 recent + chronological list.
- **8 AM Pre-Market Report (10 sections):** 1. Cover (GIFT Nifty, Nifty 50, Bank Nifty, FII cash + ToC) · 2. Before the bell (gap analysis, trading map, risks, flows) · 3. The world (global indices + rates/FX/commodities) · 4. Nifty 50 (prior session OHLC + intraday chart + levels) · 5. Money & sectors (FII/DII + RRG quadrants) · 6. India policy/macro · 7. World news · 8. Nifty 50 gainers/losers & today's results · 9. Corporate deals/orders/promoter buys · 10. Calendar (dividends, buybacks, IPOs, board meetings).
- **4 PM Post-Market / Full Day Report (10 sections):** 1. Cover · 2. The close (6 index/breadth KPIs, 14-sector strip, Nifty 50 top 5/bottom 5) · 3. The world (9 global indices + 6 commodities/FX with IST timestamps) · 4–7. Categorized news deep-dives with `Our read` boxes · 8. Economy & policy briefs · 9. Companies & deals briefs · 10. Upcoming dates & source attribution.
- **AlphaDesk as built (Phase 5):** `report_v1.0` deterministic engine (no LLM) produces three editions: `MORNING` 08:30 IST Pre-Market (10 sections: Cover, Before the bell, The world, Nifty 50, Money & sectors, India policy & macro, World news, Nifty 50 gainers/losers & today's results, Corporate deals/orders & promoter buys, Calendar), `PRELIM` 16:15 IST Preliminary and `FINAL` 20:00 IST Final (10 sections: Cover, The close, The world, Markets, Sectors & flows, Companies, World & global cues, Economy & policy briefs, Companies & deals briefs, Upcoming dates & source attribution). `/reports` archive + `/reports/[id]` reader (White/Black, `A−`/`A+`, print/PDF, ToC, missing-input panel, revisions, content hash, prev/next), `/api/reports` + `/api/reports/[id]`. Links only for RSS headlines; GIFT Nifty, intraday chart, confirmed filings, structured deals and corporate calendars are shown `Unavailable` rather than estimated. Optional Telegram push on new revisions only.

### Module H — Market Data Studies (`/news/data/*`)
- **Hub (`/news/data`):** 3 study cards + 6 thematic industry growth leader grids *(custom editorial curation)*.
- **Multibaggers (`/news/data/multibaggers`):** 20-year NSE study (low-to-high & rolling 5Y rise buckets), 11 trait-by-trait 5x/10x bar charts vs. baseline, 10x vs. <5x median comparison table, start-year wave bar chart, sector breakdown, CANSLIM check, biggest risers table, survivorship-bias caveats.
- **Comebacks (`/news/data/comebacks`):** Stocks that fell ≥90% then rose ≥5x — 4 summary KPIs, 14 qualitative case study cards, 150-row comeback table (peak, bottom, fall %, Stage 2 reclaim date, base weeks, rise from bottom, old peak status), bias caveats.
- **Data Points (`/news/data/points`):** Rule-generated daily chart stories (4–7 SVG charts per trading day selected by deterministic rules — YTD leader/laggard, monthly seasonality bars, index drawdown shaded-zone chart, commodity/benchmark vs. 200 DMA).

### Module I — Transparency (`/data-sources` & `/methodology`)
- Licensing/redistribution table listing every feed, update cadence, and personal vs. public rule.
- Versioned mathematical formula definitions and freshness label spec.

---

## 4. Feature Consolidation & Reuse Opportunities

Instead of building isolated modules, several reference screens share the **exact same engine**:
- **Single EOD Equity Table (`daily_prices`)** powers: Homepage heatmap, Breadth (all EOD metrics + DMA + highs/lows + momentum + stage), Screeners (all 21 presets + custom builder), Swing Setups, Stock Detail, Data Points, Multibaggers, and Comebacks.
- **Single Index History Table (`index_daily`)** powers: Homepage KPIs, Breadth index cards, Sector Overview, Sector RRG (all benchmarks!), Indices Valuation table (P/E, P/B, Div Yield, 7Y band), 8 AM / 4 PM reports, and Data Points seasonality/drawdown charts.
- **Single Institutional Flow Store** powers: `/flows`, Homepage teaser, Breadth footer link, and 8 AM / 4 PM report sections.
- **Single Watchlist + TradingView Export Helper** works identically across Screeners, Swing Setups, Sectors, Earnings, and Stock pages.
- **Single Freshness & Job Registry (`ingestion_runs`, `dataset_freshness`)** powers inline timestamps across every card/table/report AND the dedicated Data Health Dashboard.

---

## 5. Master Feature Inventory Matrix

> **Status (2026-12-27):** P1 rows (F-01–F-09, F-31) are built & verified. **P2 rows F-11–F-14 are built & verified.** **P3 rows F-15–F-19 are built & verified** (with the partial-fundamentals caveat below). **P4 rows F-20–F-21 are built & verified** (NSE combined cash = latest session only; Upstox `NSE_CASH` = 60 rows / 30 sessions since Phase 6; NSDL FPI = 112 fortnights; backtest covers 12 of 23 sectors). **P5 rows F-22–F-24 are built & verified** (F-24 partial: GIFT Nifty unavailable, no LLM, RSS link-outs only). **P6 rows F-25–F-28 are built & verified** (survivorship bias disclosed everywhere; archive/runner run locally on the Mac; custom themes show Pending Update until `run-studies`). **P7 rows F-29–F-30 are not started** — locked until explicit approval.

| ID | Module | Feature | Phase | Dependencies | Complexity | Free-Tier Feasible? |
|---|---|---|---|---|---|---|
| F-01 | Foundation | App shell, nav, dark/light theme, IST market clock, global stock search | P1 | `stocks`, `market_calendar` | Low | Yes |
| F-02 | Foundation | Reusable ingestion framework, validation, logging, retry, holiday gate | P1 | DB, Python pipeline | High | Yes (local `launchd`) |
| F-03 | Foundation | Corporate action split/bonus adjustment engine | P1 | `corporate_actions`, `daily_prices` | High | Yes (semi-auto/check) |
| F-04 | Foundation | Per-dataset freshness badges & basic Data Health page | P1 | `dataset_freshness`, `ingestion_runs` | Medium | Yes |
| F-05 | Dashboard | 4+ benchmark index sparkline cards, market summary, % below 1Y high | P1 | `index_daily` | Low | Yes |
| F-06 | Dashboard | 125-session breadth heatmap + Highs/Lows widget + basic sector movers | P1 | `market_breadth_daily`, `index_daily` | Low | Yes |
| F-07 | Breadth | Daily A/D, DMA (20/50/200) breadth, +4.5%/-4.5%, +20% 5D/10D thrusts | P1 | `daily_prices` (EOD) | Medium | Yes |
| F-08 | Breadth | 1M/6M/52W highs-lows, net highs charts, session heatmap, 5-stage breakdown | P1 | `daily_prices`, `stock_indicators_daily` | Medium | Yes |
| F-09 | Breadth | Trade-Regime Checklist (*Stay cash / Play small / Size big*) & Size-band score | P1 | `daily_prices`, `index_daily`, AMFI mcap | Medium | Yes |
| F-10 | Breadth | Live Intraday Breadth (`09:15–15:30` near high/low chart) | P7 (Opt) | Free broker API (Angel/Upstox) | High | Partial (personal API) |
| F-11 | Sectors | Sector Overview — **built** (22 equal-weight NSE sectors, RRG quadrant/RS, 1D & 4W %, % above 50 DMA, A/D, strongest stock, THIN badge, 5 benchmarks). *Copy for TradingView not built* | **P2 Done** | `stocks`, `daily_prices`, `index_daily`, `sector_metrics_daily` | Medium | Yes |
| F-12 | Sectors | RRG open approximation `sector_v1.0` — **built** (3 universes, 5 benchmarks, daily 50/15 & weekly 10/3, tail + step scrubber, Play/Pause, zoom/pan/reset, labels, search, isolate, eye toggle, tooltip) | **P2 Done** | `index_rrg_daily`, `sector_metrics_daily`, `index_daily` | High | Yes |
| F-13 | Sectors | Sectoral Shift rank tracker — **built** (15-session rank changes, before → after ranks, 4W return, THIN flag) | **P2 Done** | `sector_metrics_daily` | Medium | Yes |
| F-14 | Sectors | NSE Indices Valuation Table — **built** for 168 indices (level, P/E, P/B, Div yield, 1/3/5Y price returns, search/sort/category pills, level vs valuation dates). **7Y P/E band deferred** until ≥5Y of valuation snapshots accumulate | **P2 Done (partial)** | `index_daily` (snapshot values + 6Y OHLC history) | Medium | Yes |
| F-15 | Sectors | Sector Revenue & Profit — **built** as 5th `/sectors` tab (`?tab=revenue`): quarter selector, sort pills, KPI tiles, awaiting-sectors chips, 22 sector cards (equal-weight medians of sales/profit YoY & OPM, ₹ cr totals, profit up/down, coverage, blended rank 40/30/30). 19/22 sectors ranked in Q2 FY27 & Q1 FY27; latest-quarter coverage 22.04% | **P3 Done (partial data)** | `financial_results` → `sector_fundamentals_quarterly` (`fund_v1.0`) | High | **Partial (manual CSV/Excel + Yahoo fallback; no BSE XBRL parser)** |
| F-16 | Stocks | Screeners (`/screeners`) — **built**: 21 presets in 5 groups (union, table or sparkline cards, CSV + plain-symbol TradingView copy, 100-row cap + Show all), custom builder with 10 AND filters, active-filter pills. Universe 2,647 priced stocks; presets baseline AT20 ≥ ₹1 cr (1,478); size = NSE index proxy (497 mapped) | **P3 Done** | `stock_indicators_daily` (`ind_v1.1`), `stocks` | High | Yes |
| F-17 | Stocks | Swing Setups (`/screeners?view=swing`, `timeframe=daily|weekly`) — **built**: Tight base, Pullback 10 EMA, Pullback 20 EMA, Breakout, Episodic pivot + weekly inside bar; daily gate `close > 50DMA > 200DMA`, weekly gate `close > 30W SMA & 10W SMA > 30W SMA` on W-FRI bars incl. current partial week; setup chips with counts, sector-grouped tables, rule table. Latest session 176 daily / 355 weekly flagged (AT20 ≥ ₹5 cr, 985 stocks) | **P3 Done** | `stock_indicators_daily` (`ind_v1.1`: `setup_flags`, `weekly_setup_flags`, `is_weekly_inside`) | Medium | Yes |
| F-18 | Stocks | Stock Detail (`/stocks?symbol=…`) — **built**: landing with search + top-24 liquid stocks, honest not-found state; SVG candlestick chart (`PriceChart`: 20/50/200 DMA, volume, crosshair, 3M/6M/1Y/2Y/All), 8 stat tiles, technical panel, sector context, up to 8 stored quarters with verdicts, top-8 sector peers. Watchlist star deferred to Phase 7 | **P3 Done** (3Y/5Y returns n/a — history from Jun 2025) | All stock tables | Medium | Yes |
| F-19 | Stocks | Earnings (`/earnings`) — **built**: 7-quarter selector, verdict chips (Strong/Steady/Weak/Turnaround/Loss/No verdict), sort, search, 120-row cap + Show all, upcoming expected earnings (240 `corporate_events` rows), verdict legend. Engine: manual CSV/Excel upload (`import-results`) + Yahoo Finance fallback (`import-results-yahoo`). **No XBRL parser; post-result move “—” until manual upload supplies `filed_at`**; 3,187 rows / 597 stocks / Q2 FY27 586 stocks = 22.04% coverage; QoQ not shown | **P3 Done (partial data)** | `financial_results` (`fund_v1.0`), `corporate_events` | High | **Partial (manual CSV/Excel + yfinance fallback)** |
| F-20 | Flows | Daily NSE FII/DII Cash — **built** on `/flows` (default tab): streak cards, latest-session Buy/Sell/Net table incl. calculated FII+DII same-session sum and Provisional flag, Recharts Daily/Monthly bar chart with 1M/3M/6M + FII/DII/FII+DII toggles, history-accumulating callout, recent sessions table, empty state; when both segments exist a segment selector switches between NSE combined `CASH_PROVISIONAL` and Upstox `NSE_CASH` (never blended). Live: **62 rows** — `CASH_PROVISIONAL` 2 rows (24 Dec 2026: FII −₹1,855.15 Cr; DII +₹2,211.20 Cr) + Upstox `NSE_CASH` **60 rows** (30 sessions × FII/DII, 2026-11-12 → 2026-12-24; 24 Dec FII −₹1,855.15 Cr / DII +₹2,211.20 Cr); Upstox token configured in local `.env`, ₹ crore parsed as received | **P4 Done + P6 Upstox fix** | `institutional_flows_daily` (`flow_v1.0`) | Low–Med | Yes (NSE latest session; Upstox ~30 days NSE-only) |
| F-21 | Flows | Fortnightly NSDL FPI Sector Flows — **built** on `/flows?tab=fpi`: 112-fortnight selector + Older/Latest/Newer links, 4 stat tiles (Total FPI AUC ₹81.68 lakh Cr, net equity, net total, Others), 23-sector diverging bars sorted by net equity with streak badges, Others/Grand Total footer, 6M most bought / most sold / turned around / longest runs panels, **23×12 heatmap**, **4-row empirical backtest** (12 mapped sectors, ±₹1,000 cr, SAME vs NEXT: hit 65.0% / 51.3% / 63.0% / 52.3%) with excluded 11 sectors + correlation caveat, full sourced Net/AUC detail table. Live: **112 fortnights, 2022-04-30 → 2026-12-15, 2,800 rows** (`fpi_sector_flows`), 4 backtest rows (`fpi_sector_backtest`) | **P4 Done** | `fpi_sector_flows`, `fpi_sector_backtest` (`flow_v1.0`), Nifty sectoral index closes | Medium | Yes (NSDL official HTML; manual CSV/XLSX/saved-HTML fallback) |
| F-22 | Reports | 8:30 AM Pre-Market Report — **built**: `report_v1.0` deterministic engine, 10 sections (Cover, Before the bell, The world, Nifty 50, Money & sectors, India policy & macro, World news, Nifty 50 movers & today's results, Corporate deals, Calendar), prior-session reference, Yahoo global snapshot (9 indices + 6 commodities/FX), 9 RSS link-out feeds, `/reports` archive + `/reports/[id]` reader, `/api/reports`; live id 5 MORNING 2026-12-28 (2,342 words; 5 by-design unavailable inputs) | **P5 Done** | All DB + global `yfinance` + RSS + GHA cron `0 3 * * 1-5` | High | Yes |
| F-23 | Reports | 4 PM Post-Market Report — **built**: two-stage `16:15 IST Preliminary` (`PRELIMINARY`; Yahoo preliminary quotes for Nifty 50/Bank Nifty/India VIX/Nifty 500 while official EOD absent; official inputs `Pending Update`) and `20:00 IST Final` (`FINAL_VERIFIED` when inputs stored, else `FINAL_PARTIAL` “Final Edition — Inputs Pending”), 10 sections each, immutable revisions + content hash (`NO_CHANGE` no-op), print/PDF CSS; live id 4 PRELIM 2026-12-24 r1, id 3 FINAL 2026-12-24 r3; `/api/reports/[id]`; GHA crons `45 10` and `30 14` UTC | **P5 Done** | All DB + RSS + Yahoo prelim + GHA + Mac NSE ingestion | High | Yes |
| F-24 | Reports | Optional GIFT Nifty proxy & curated headline RSS summaries — **partial by design**: GIFT Nifty is listed `Unavailable` (no verified free real-time feed; gap analysis omitted); RSS is 9 public feeds, title + link + publisher + timestamp only (≤8 items/feed), **no article text or LLM summaries**; optional Telegram push fires only on a new revision; Yahoo global snapshot failure falls back to the latest stored snapshot ≤4 days (marked) or `Unavailable` | **P5 Done (partial)** | RSS + Yahoo + Telegram (optional) | Low–Med | Partial (GIFT Nifty unavailable; no LLM summaries) |
| F-25 | Market Data | Rule-generated Daily Data Points — **built** on `/market-data?tab=points`: 10 session chips (`?date=YYYY-MM-DD`), KPI chips, **7 deterministic chart cards** (Nifty 50 drawdown map, YTD leaders & laggards, monthly seasonality, Nifty 500 vs 200-DMA, smallcap vs largecap relative strength, calendar-year returns, sectoral YTD) rendered by dependency-free SVG `DataPointChart` (5 kinds), Sourced/Calculated badges, no LLM text; only latest 10 sessions stored | **P6 Done** | `index_history_20y` + `equity_prices_20y` Parquet via DuckDB 2.0.1 → `research_studies` (`DATA_POINTS`) | Medium | Yes (local archive; snapshots in Neon) |
| F-26 | Market Data | Multibagger Historical Study — **built** on `/market-data?tab=multibaggers`: 20Y rolling 5-year **5× / 10×** episodes, non-overlapping per stock; live **1,569 episodes (93 at 10×)** across 1,219 stocks, base rate 14.41% over 217,304 monthly windows, median 5.64× / 4.48 years to 5×; 9-row trait table vs baseline, start-year wave, sector mix, 5×/10×+ filter, sortable table (top 250 stored of 1,569); survivorship callout. **CANSLIM traits not built** (traits are price-only) | **P6 Done** | Local 20Y Parquet (Yahoo history for 2,659 active stocks, 6,948,878 rows) → `research_studies` (`MULTIBAGGER`) | High | Yes (offline DuckDB/Parquet) |
| F-27 | Market Data | Comeback Stocks Study — **built** on `/market-data?tab=comebacks`: running-peak fall ≤ −90%, ≥ 5× rise from trough + Stage 2 reclaim (close > 50-DMA, close > 200-DMA, 200-DMA above level 20 sessions earlier); live **524 comebacks from 600 deep fallers (87.3%)**, 244 reclaimed old peak (46.6%), median fall −95.4%, median rise 25.66× in 4.94 years, median base 23.2 weeks; 6 case cards with marker charts, rise distribution, sector mix, 120-row table; survivorship callout | **P6 Done** | Local 20Y Parquet → `research_studies` (`COMEBACK`) | High | Yes (offline DuckDB/Parquet) |
| F-28 | Market Data | Thematic Growth Leaders — **built** on `/market-data?tab=themes`: 6 editorial presets in `theme_baskets` (Defence & Aerospace 8, Power & Transmission 10, IT & Digital Services 10, EV & Mobility 12, Pharma & Healthcare 10, Consumer & Retail 10) with equal-weight YTD/1Y/3Y/5Y price returns, coverage, holdings table; **custom theme curation** (name 3–60 chars, 2–30 valid active NSE symbols) via `POST /api/research/themes` + `DELETE /api/research/themes/[slug]`, saved to `theme_baskets`, **Pending Update** until `alphadesk run-studies` computes it on the Mac | **P6 Done** | `theme_baskets` + local 20Y Parquet → `research_studies` (`THEME_BASKET`) | Low–Med | Yes (manual curation) |
| F-29 | Advanced | Watchlist, Personal Trading Journal, Telegram Report/Health Alerts | P7 | `watchlists`, `journal_entries`, Bot | Low–Med | Yes (reuses AlphaLog pattern) |
| F-30 | Advanced | Full Data Health Dashboard, quality anomaly alerts, backups, perf tuning | P7 | All pipeline tables | Medium | Yes |
| F-31 | Transparency | Dedicated Data Sources & Methodology pages (versioned formulas) | P1/P7 | Static + DB freshness | Low | Yes |
| F-32 | Out of Scope | Multi-user auth, billing, paid live tick feed, proprietary news scraping | N/A | N/A | N/A | Not needed / restricted |

### Phase 3 — As-Built Notes vs. Reference
- **Built:** `/screeners` (presets, custom, swing), `/stocks?symbol=` detail, `/earnings`, 5th `/sectors` tab “Revenue & Profit”, `/api/screeners`, `/api/stocks`, `/api/earnings`, `/api/sectors/revenue`; docs pages updated.
- **Not built / different:** no BSE XBRL parser (user-approved manual CSV/Excel + `yfinance` fallback); no Lightweight Charts library — dependency-free SVG candlestick instead; watchlist star deferred to Phase 7 (not shown as a dead control); “Draw pattern” pattern tool not built; QoQ comparison cards not shown; sector medians equal-company-weight; Yahoo rows carry no filing time so post-result moves are “—”; TradingView export is a plain symbol list.

### Phase 4 — As-Built Notes vs. Reference
- **Built:** `/flows` two-tab workspace (cash default; FPI via `?tab=fpi&period=YYYY-MM-DD`), `/api/flows`; NSE FII/DII cash sync (latest session) + optional Upstox NSE-only path; NSDL 23-sector backfill (112 fortnights, 2,800 rows) + manual CSV/XLSX/saved-HTML upload; `flow_v1.0` streaks, trailing 6M cumulative, turnarounds, 23×12 heatmap and 4-row sector backtest; `/data-health` flows coverage panel, `/data-sources`, `/methodology` flow section; nav + footer live.
- **Not built / different:** the reference's “Confirmed FPI buying” and “All shares” historical charts are not built (the page shows diverging sector bars, heatmap, 6M panels and the backtest instead). Bars show net equity only; debt/hybrid/total appear in the detail table. Backtest maps 12 of 23 sectors to official Nifty sectoral indices and excludes the other 11 (no proxy); the SAME-fortnight horizon is contemporaneous and not tradeable. Live FII/DII cash history was a single session at Phase 4 close (NSE's free endpoint returns latest only), so combined cash charts stay in an honest “history accumulating” state until synced over time; **since Phase 6** the configured Upstox token adds the separate `NSE_CASH` segment (60 rows, 30 sessions, 2026-11-12 → 2026-12-24) with a segment selector and never blended. Flows are refreshed with `sync-flows` (not yet inside `daily`/launchd).

### Phase 5 — As-Built Notes vs. Reference
- **Built:** `report_v1.0` deterministic engine (`generate-report --type morning|prelim|final`), immutable `reports` table (5 rows; 3 live editions: id 5 MORNING 2026-12-28, id 3 FINAL 2026-12-24 r3, id 4 PRELIM 2026-12-24 r1; revisions 1–2 superseded), content-hash `NO_CHANGE` semantics, shared freshness row `reports`, `/reports` archive + `/reports/[id]` reader (toolbar, mobile `<details>` + desktop ToC, MissingPanel, typed block renderer including sparkline, revisions, colophon with hash, newer/older nav, White/Black reader theme, persisted `A−`/`A+` scale, print CSS), `/api/reports` + `/api/reports/[id]`; home “Latest editions” panel; `/data-health` reports panel; `/data-sources` (20 sources at Phase 5 close; 22 after Phase 6, adds `YAHOO_FINANCE_GLOBAL`, `NEWS_RSS_FEEDS`), `/methodology` `report_v1.0` rule table; `.github/workflows/reports.yml` + `DEPLOYMENT.md`; optional Telegram push.
- **Not built / different:** no LLM narrative layer (“Our read” boxes are deterministic calculated callouts); GIFT Nifty, intraday Nifty chart, confirmed results filed today, structured corporate deals and corporate calendars are `Unavailable` by design (never estimated); no separate “4 PM Full Day” branding — the two post-market stages are `16:15 IST Preliminary` and `20:00 IST Final`; the reference's 8 AM pre-market GIFT Nifty cue is not shown (gap analysis omitted). RSS feeds store title/link/publisher/timestamp only (no article text or summaries). Live GitHub Actions/Vercel execution still awaits the user's GitHub/Vercel setup, and NSE EOD/flows ingestion remains on the Mac because NSE blocks cloud IPs. Flows sync is not in the shipped `launchd` template (cron documented in `DEPLOYMENT.md`).

### Phase 6 — As-Built Notes vs. Reference
- **Built:** `study_v1.0` engine package `alphadesk/research/` (`archive.py` 20Y ZSTD Parquet backfill, `multibaggers.py`, `comebacks.py`, `data_points.py`, `themes.py`, `runner.py` DuckDB 2.0.1 runner), CLI `backfill-history` + `run-studies`, tables `research_studies` + `theme_baskets`, sources `388 YAHOO_FINANCE_HISTORY` / `389 ALPHADESK_RESEARCH_ENGINE`, freshness `research_studies`; `/market-data` four-tab workspace (`?tab=points|multibaggers|comebacks|themes`), client-safe `web/src/lib/research.ts`, server-only `web/src/lib/research-server.ts`, `DataPointChart`, `DataPointsPanel`, `MultibaggersView`, `ComebacksView`, `ThemesView`; APIs `POST /api/research/themes` and `DELETE /api/research/themes/[slug]`; `/data-health` archive & studies panel, `/data-sources` 22 sources, `/methodology` `study_v1.0` 7-rule panel, nav/footer live; 12 new research tests (suite at **96**); Upstox ₹ crore fix (`parse_upstox_activity`) → 60 real `NSE_CASH` rows. Archive live: 130.9 MB (33 indices / 160,744 rows; 2,659 stocks / 6,948,878 rows); snapshots live: 18 rows (`research_studies`), 6 preset `theme_baskets` rows; DB 434.8 MB (42.5%), 24 tables, 22 sources, 15 freshness keys, 433 runs.
- **Not built / different:** no delisted/merged/renamed stock history (Yahoo Finance current active universe only → **survivorship bias**, disclosed on every study, `warning_count = 1`, stored `caveats_text`); no LLM narration or forecasts in Data Points (deterministic chart rules only, 7 cards, omitted when inputs missing); Multibagger traits are price/technical only (no CANSLIM fundamentals); only top 250 multibagger rows and 120 comeback rows stored in Postgres (full aggregates in `summary_json`); only latest 10 Data Point sessions kept; the 20Y archive and `backfill-history` / `run-studies` are **not in GitHub Actions** (local Mac only; Vercel/Neon read persisted snapshots); custom themes require a local `run-studies` run to compute (Pending Update until then) and presets cannot be replaced/deleted through the API; live GitHub Actions/Vercel deployment and Phase 7 remain pending user action/approval.

> **Key Note on Reference Platform Differentiation:** We are **not** copying `the8amreport.in`'s editorial prose, illustrations, news-article republishing, or proprietary trade branding. Our platform prioritizes **deterministic, auditable quantitative intelligence** and clean link-outs to original sources for headlines.
