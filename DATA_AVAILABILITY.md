# DATA AVAILABILITY & SOURCED VS. CALCULATED METRICS

> **Golden Rule:** Every number displayed on the platform must declare its **Origin** (`Sourced` vs. `Calculated`), **Formula / Rule**, **Underlying Dataset**, **Update Frequency**, and **Limitations**. Never display a calculated metric as an official exchange statistic.

---

## 1. Data Availability Summary (A–E Counts)

| Class | Meaning | Key Datasets |
|---|---|---|
| **A** | Official & freely accessible | Nifty index constituent CSVs, NSDL FPI portal, NSE holiday circulars, FRED/RBI/MoSPI macro |
| **B** | Free with anti-bot, rate-limit, or personal-use restrictions | NSE UDiFF Bhavcopy, `sec_bhavdata_full`, `EQUITY_L.csv`, **NSE FII/DII provisional cash & Upstox Market Information API** (built in Phase 4; Upstox token configured in local `.env` since Phase 6), **Upstox Market Quote v3** (Phase 8 optional intraday breadth, read-only), Angel One SmartAPI, `yfinance` (incl. **quarterly statements**, Phase 3, **global indices/FX/commodities + preliminary index quotes**, Phase 5, and **20-year daily price history** for active NSE mainboard stocks, Phase 6), RSS headlines (9 feeds, title + link only, Phase 5) |
| **C** | Manual download / upload (clean & sustainable) | AMFI half-yearly market-cap `.xlsx`, custom sector tags, **manual quarterly results CSV / Excel upload** (built in Phase 3 — optional `filed_at` timestamps), **manual FPI sector upload** (tidy CSV/XLSX or saved NSDL HTML, built in Phase 4), GIFT Nifty (not supplied; listed Unavailable), Nifty Indices historical P/E-P/B bulk CSV |
| **D** | Paid data provider needed for full automation | Real-time structured quarterly earnings (all 2,500 stocks, 1–2 min latency), commercial redistribution index/live feeds, reliable real-time GIFT Nifty |
| **E** | Calculated internally from legitimate datasets | All breadth metrics, regime checklists, DMAs/EMAs/RSI/RS, RRG, screeners, swing setups, revenue/profit growth %, **flow streaks, trailing 6M cumulative, 23×12 heatmap & FPI sector backtest (`flow_v1.0`)**, **automated report editions (`report_v1.0` deterministic assembly; no LLM)**, **all Phase 6 study outputs (`study_v1.0`): 20Y archive studies — Multibaggers, Comebacks, Data Points, thematic baskets**, **Phase 7 operations (`ops_v1.0`): health digest/severity/fingerprint, backup metadata, journal P&L/return/R-multiple/win-rate (calculated on read from your own entries, open trades marked at the latest stored EOD close)**, **Phase 8 intraday breadth aggregates (`intraday_v1.0`: covered/ranged/advance/decline/near-high/near-low/mid counters and percentages from Upstox quotes)** |

---

## 2. Sourced Data Register (Direct from Identified Origin)

| Metric | Source | Granularity | Caveat / Verification |
|---|---|---|---|
| Stock Symbol, Name, Series, ISIN, Listing Date | NSE `EQUITY_L.csv` | Snapshot | Exclude non-`EQ`/`BE`/`BZ` (or keep SME tagged separately) |
| Raw Daily Open, High, Low, Close, Prev Close, Volume, Value, Trades | NSE UDiFF Bhavcopy | Daily | Unadjusted for splits/bonuses! |
| Delivery Quantity & Delivery % | NSE `sec_bhavdata_full` | Daily | Joined on `(symbol, series, trade_date)` |
| Official Index Close, OHLC, Volume | Nifty Indices / NSE Archive | Daily | Price return vs. Total Return (TRI) must be clearly labeled |
| Index P/E, P/B, Dividend Yield | Nifty Indices Historical | Daily | NSE suppresses P/E when aggregate earnings ≤ 0 |
| Market-Cap Rank & Category (Large 1–100, Mid 101–250, Small 251+) | AMFI Half-Yearly Excel | Semi-annual | Lagged up to 6 months; show AMFI period end date |
| FII / DII Cash Buy, Sell, Net (₹ cr) | NSE `fiidiiTradeReact` (cookie bootstrap from `/reports/fii-dii`) **and/or** Upstox Market Information API (`/v2/market/{fii|dii}`) | Daily (provisional) | NSE combined NSE/BSE/MSEI cash provisional, **latest session only** (so history accumulates one session per sync; live `CASH_PROVISIONAL`: 2 rows, 24 Dec 2026); may be revised later. **Upstox token configured in local `.env`** returns the latest ~30 trading days of **NSE-only** cash stored as a separate `NSE_CASH` segment (live: 60 rows / 30 sessions, 2026-11-12 → 2026-12-24; amounts already in ₹ crore). Segments are never merged |
| NSDL FPI Sector Net Flows & AUC (₹ cr) | NSDL FPI Portal (`FPI_Fortnightly_Selection.aspx` + static HTML report pages) **or** manual CSV/XLSX/saved-HTML upload | Fortnightly (1st–15th & 16th–end, lagged) | Settled custodian data (primary + secondary), 23-sector taxonomy from **30 Apr 2022** (pre-2022 legacy pages rejected); **112 fortnights / 2,800 rows stored, 2022-04-30 → 2026-12-15**. **Separate from NSE cash FII — never added or double-counted!** |
| Reported Quarterly Revenue, Operating Profit, Net Profit, EPS | **Manual CSV / Excel upload** (`MANUAL_FINANCIALS_UPLOAD`, class C — template in `data/templates/`) or **Yahoo Finance quarterly statements** (`YAHOO_FINANCE_QUARTERLY`, class B, `yfinance` 1.9.0, personal use) | Quarterly | Flag `Consolidated` vs. `Standalone`; never mix without label. No free official bulk source exists (no BSE XBRL parser built). Yahoo coverage is **partial** — 1,473 of 2,659 active mainboard stocks overall, **1,443 in Q2 FY27 (54.3%)** after the Phase 9 expansion (was 586 / 22.04%); banks/NBFCs often lack revenue & operating profit; Yahoo supplies no filing timestamp (`filed_at` NULL → post-result move “—”) |
| Expected Earnings Dates | Yahoo Finance calendar (`yfinance`) → `corporate_events` (`EARNINGS`) | Upcoming estimates | Estimates only, can move; 283 rows after Phase 9 (was 240), earliest 2027-01-07 |
| Corporate Action Ratio (Split, Bonus, Dividend) | NSE/BSE Corporate Actions / `yfinance` | Event-driven | Double-checked when raw price gaps >35% in one session |
| Global Indices, FX (USD/INR), Gold, Silver, Crude, US 10Y, India VIX | Yahoo Finance (`yfinance` → `YAHOO_FINANCE_GLOBAL`) | EOD / ~15m delay | Report cue board: 9 global indices (S&P 500, Nasdaq Composite, Dow Jones, FTSE 100, DAX, CAC 40, Nikkei 225, Hang Seng, KOSPI) + 6 commodities/FX (USD/INR, US Dollar Index, Gold, Silver, WTI, Brent). Personal use only; snapshot stored per report. On fetch failure the latest stored snapshot is reused for up to 4 days (marked fallback), else listed `Unavailable` |
| Preliminary Indian index quotes (16:15 IST prelim only) | Yahoo Finance (`yfinance`) | Intraday-delayed daily close | Tried only when official NSE EOD for the session is not stored yet; only rows dated exactly the report date. Covers Nifty 50, Nifty Bank, India VIX, Nifty 500 and is labelled preliminary; if official EOD is already stored it is not used |
| News headlines (report link-outs only) | Public RSS feeds (`NEWS_RSS_FEEDS`): RBI, SEBI, Business Standard (markets/companies/economy), Mint (markets/companies/economy), CNBC world markets | Per report (up to 8 items/feed) | **Title, link, publisher and timestamp only** — article text is never stored, reproduced or summarised. Feed failures mark those sections `Unavailable` |
| 20Y index price history (33 core indices) | Official Nifty Indices historical OHLC API → local ZSTD Parquet `data/parquet/index_history_20y.parquet` | Daily, 2006-12-27 → 2026-12-24 (160,744 rows, 2.7 MB) | Price OHLC only (no total-return series); 33 core NSE indices; local-only archive, not in Neon; queried by DuckDB 2.0.1 for Phase 6 studies |
| 20Y equity price history (current active NSE mainboard) | Yahoo Finance daily history via `yfinance` → local ZSTD Parquet `data/parquet/equity_prices_20y.parquet` | Daily, 2,659 of 2,659 active symbols (6,948,878 rows, 134.6 MB, 0 missing) | `Close` split/bonus-adjusted (dividends excluded — `Adj Close` stored separately as `adj_close`); median 2,373 sessions/symbol; 1,933 symbols have ≥3 years; **current active stocks only → survivorship-biased**; personal use; local-only archive, not in Neon |
| GIFT Nifty | None (no verified free real-time feed configured) | — | Listed as `Unavailable` in the morning report; gap analysis is omitted rather than estimated |

---

## 3. Calculated Data Register (Versioned Formulas)

Every calculated metric below carries a **formula version** (`v1.0`) displayed on `/methodology` and reproducible from raw DB rows.

### A. Corporate-Action Adjusted Prices (`v1.0`)
- **Dataset:** Raw `daily_prices` + `corporate_actions`
- **Formula:**
  - For a split `N:M` (e.g., 10→2 = factor `0.2`) or bonus `A:B` (ratio `B / (A+B)`), multiply all historical OHLC prior to `ex_date` by cumulative `adj_factor` and divide volume by `adj_factor`.
- **Frequency:** Recalculated for affected stock only when a new action is recorded.
- **Validation:** Flag anomaly alert if any stock has `|close / prev_close - 1| > 0.35` with no recorded corporate action.

### B. Market Breadth (`v1.0` — Main-board `EQ`, `BE`, `BZ`, excluding SME & ETFs/REITs)
| Metric | Formula | Frequency | Validation / Limitation |
|---|---|---|---|
| **Advance / Decline / Unchanged** | `close > prev_close` / `close < prev_close` / `close == prev_close` (using official `prev_close` when unadjusted day has no split; else adjusted) | Daily | Equal-weighted; counts illiquid stocks unless filtered by turnover |
| **A/D Ratio** | `advances / max(declines, 1)` | Daily | Display `N/A` if declines = 0 |
| **% Above 20 / 50 / 200 DMA** | `(count(adj_close > SMA_n(adj_close)) / count(eligible_stocks_with_n_days)) × 100` | Daily | Requires ≥ `n` prior trading sessions; show eligible `N`! |
| **Breadth Status Badge** | `< 40%` above 50 DMA = `Weak`; `40%–59.9%` = `Mixed`; `≥ 60%` = `Strong` | Daily | Thresholds configurable in config table |
| **Momentum Thrusts (`+4.5%`, `−4.5%`)** | Count of stocks with daily return ≥ `+4.5%` or ≤ `−4.5%` (configurable min volume/turnover option) | Daily | Inspired by Stockbee Market Monitor rules |
| **5D / 10D Movers (`±20%`)** | Count of stocks with `adj_close[t] / adj_close[t-5] - 1 ≥ 0.20` (and `≤ −0.20`, plus 10D) | Daily | Uses trading days, not calendar days |
| **1M / 3M / 6M / 52W Highs & Lows** | `adj_high[t] ≥ max(adj_high[t-W+1..t])` (or `adj_close` option, explicitly noted); `W` = 21 / 63 / 126 / 252 trading days | Daily | Disclose intra-day high vs. close basis |
| **AT20 (20-Day Avg/Median Turnover)** | Median of daily `traded_value` (`₹ cr`) over last 20 sessions | Daily | Median resists one-day block-deal spikes |
| **5-Stage Stock Classifier** | Deterministic rules using `adj_close` vs. 20/50/200 DMA, 200 DMA slope, and 52W high proximity: `Breakout`, `Uptrend`, `Pullback`, `Sideways`, `Downtrend` | Daily | Transparent threshold rules stored in `/methodology` |
| **Trade-Regime Checklist** | 10 binary checks (5 Trend + 5 Breadth): `≥8` = `Size big`, `5–7` = `Play small`, `≤4` = `Stay in cash` | Daily | Configurable personal decision aid — **not advice** |
| **Size-Band Money Flow Score (`/12`)** | 6 checks (0–2 pts each) across Large/Mid/Small/Micro filtered to `AT20 ≥ ₹5 cr`: 1W ret, 1M ret, % uptrend, turnover share, turnover vs 1M, index trend | Daily | Illustrates rotation across caps |

### C. Sector Intelligence & Relative Rotation Graph (`sector_v1.0` — Built in Phase 2, Open Approximation)
All Phase 2 sector metrics are **Calculated** by AlphaDesk (price/index based) and carry `formula_version = sector_v1.0`; NSE/Nifty index levels, P/E, P/B and dividend yield are **Sourced**.

**C1. Equal-weight stock-sector composites (`sector_metrics_daily`)**
- **Dataset:** `stocks` (NSE industry sector mapping) + `daily_prices` (split/bonus-adjusted close via verified `adj_factor`) + `corporate_actions` + `market_calendar`.
- **Universe:** active NSE mainboard scrips in `EQ`/`BE`/`BZ` excluding ETFs/REITs — **2,659** stocks. **747 (28.1%)** carry one of the 22 NSE industry sectors and are mapped; **1,912 (71.9%)** have no sector code at the source and are excluded from composites (disclosed on page and Data Health).
- **Composite:** equal-weight daily return of mapped active members, chained from 100. A suspended stock-day is carried at its last price (0% return). Stock-days flagged unverified `ANOMALY_REVIEW` (unexplained ±35% moves) are **excluded** from the composite return, advances/declines and strongest-stock pick until verified — never silently adjusted.
- **Metrics per sector-day:** `ret_1d` (1-session composite return %), `ret_4w` (20-session composite return %), `pct_above_50dma` (share of members with a valid 50-session SMA closing above it, %), `advances` / `declines` / `unchanged`, `members`, `strongest_symbol` + `strongest_ret_1d` (best non-excluded member on the day, with its sector-relative 1-day return).
- **Thin-sector warning:** sectors with fewer than **5** mapped active members are flagged `THIN` in the UI and listed as freshness warnings — currently **DIVERSIFIED (1), FOREST_MATERIALS (1), UTILITIES (4)**.
- **Sectoral Shift (7 / 15 / 30-session rank change, Phase 9):** `rank_pos` ranks the 22 sectors (1 = strongest) by RS-Ratio within each `(trade_date, benchmark, timeframe)`; `rank_change_Nd` = rank N daily sessions earlier − current rank (positive = climbed) for N = 7, 15, 30, looked up by exact trade date from the last 85 days of `sector_metrics_daily` (stored `rank_change_15d` kept as fallback). Weekly rows carry no rank shift; windows stay blank during warm-up and are never estimated, and the table shows reference dates. **Strong themes upcoming** = sectors outside the current top 5 with `rank_change_30d ≥ 2`, ordered by gain. **My view** compares the current rank with the nearest stored session on or before a chosen date (first stored session 2025-06-23 → snapshot) via `GET /api/sectors/shift`. Only the 22 stored NSE industry sectors are ranked — no 69-group sub-industry taxonomy exists in the data.

**C2. Relative Rotation Graph — open approximation (explicitly NOT proprietary RRG®)**
- **Entities:**
  - `stock_sectors`: the 22 equal-weight stock-sector composites in `sector_metrics_daily`.
  - `sector_indices`: the 18 official Nifty sectoral indices in `index_rrg_daily`.
  - `broad_indices`: 15 broad-market Nifty indices in `index_rrg_daily` (India VIX excluded). 32 entities have long OHLC history; `NIFTY_LARGEMIDCAP_250` is snapshot-only and stays listed as “No trail yet” during warm-up (no trail drawn).
- **Benchmarks (5):** `NIFTY_TOTAL_MARKET` (default on Sector Overview), `NIFTY_500` (default on RRG), `NIFTY_50`, `NIFTY_MIDCAP_150`, `NIFTY_SMALLCAP_250`.
- **Formula:**
  - `RS = 100 × (entity_close / benchmark_close)`
  - `RS-Ratio = EMA_smooth(100 × RS / SMA_slow(RS))`
  - `RS-Momentum = EMA_smooth(100 × RS-Ratio[t] / RS-Ratio[t-1])`
  - **Daily:** slow SMA = **50 sessions**, smoothing EMA = **15 sessions**. **Weekly:** slow SMA = **10 weeks**, smoothing EMA = **3 weeks**; weekly points sit on the last trading day of each W-FRI week (80 weekly dates, 2025-06-27 → 2026-12-24). Warm-up produces NULL coordinates until enough history exists (first valid daily point 2025-09-22; first weekly 2025-09-12).
  - **Quadrants:** `Leading` (RS-Ratio ≥ 100, RS-Momentum ≥ 100) · `Weakening` (≥ 100, < 100) · `Lagging` (< 100, < 100) · `Improving` (< 100, ≥ 100).
  - **Calendar alignment:** index closes are filtered to the stock trading calendar (NSE Bhavcopy dates) before computing RRG, so stock-sector and index RRG dates always line up. Index closes can still run one session ahead in the Indices valuation table when the Nifty Indices history API has a later close.
- **Coverage in DB:** `sector_metrics_daily` 50,050 rows (daily 41,250 + weekly 8,800); `index_rrg_daily` 72,830 rows (daily 60,020 + weekly 12,810). History 2025-06-23 → 2026-12-24.
- **Limitation:** Relative to the benchmark only — an entity can be `Leading` while falling in absolute price. Always read the quadrant beside absolute 1-day / 4-week returns. The RRG UI is an open approximation, not RRG®.

**C3. NSE Indices valuation table (`/sectors` → Indices tab)**
- **Universe:** all **168** tracked Nifty indices in `indices` (India VIX excluded): Broad 15, Sectoral 18, Thematic 28, Strategy 40, Other 67.
- **Sourced fields:** latest stored `ind_close_all` snapshot per index (4 sessions stored: 2026-12-21 → 2026-12-24) — close level, 1-day %, P/E, P/B, dividend yield. 147 indices carry at least one valuation field (146 with P/E).
- **Level date:** the table shows each row's level date beside its valuation date. The daily NSE `ind_close_all` snapshot supplies recent levels and valuations (through 2026-12-24); the Nifty Indices historical API supplies the 6-year OHLC history for 33 core indices (stored history rows cover 2020-12-24 → 2026-12-18).
- **Calculated returns:** `1Y` = absolute price return `close[t] / close[t−1Y] − 1`; `3Y` and `5Y` = annualised (CAGR) price return. Reference close must sit inside a tolerance band around the horizon, otherwise “—”. 32 indices have long history (6 years of daily closes); snapshot-only indices show “—” with their stored session count visible.
- **Reading (7Y P/E band, `index_val_v1.0`, Phase 9):** weekly NSE `ind_close_all_DDMMYYYY.csv` archive samples are stored in `index_valuation_history` (40,238 rows, 169 indices, 2020-01-03 → 2026-12-24, 32,581 with P/E). Percentile = share of the index's own trailing-7-year weekly P/E samples below its latest P/E (ties count 0.5). Bands: **Cheap ≤ 20, Below usual 20–40, Usual 40–60, Above usual 60–80, Expensive > 80**; **at least 104 weekly samples** are required, otherwise “—”. **111 of 169 indices** currently qualify (120 have ≥52 samples; 146 have any P/E; 58 show “—”); 32 indices have long daily OHLC history for 1Y/3Y/5Y returns. P/B and dividend yield remain snapshot-only (no band). Each index also has a detail page at `/indices/<slug>` with the P/E history chart, band thresholds, 52W closing range and stored constituents (6 broad indices only).
- **Categories:** follow the Nifty Indices grouping stored at ingestion; unclassified indices appear under “Other”.

### D. Stock Indicators & Screeners (`ind_v1.1` — built in Phase 3)
- **Dataset:** `daily_prices` (split/bonus-adjusted) → `stock_indicators_daily`, trailing 130 sessions (327,925 rows, 2026-06-19 → 2026-12-24). Historical opening range `daily_prices` starts **23 Jun 2025**; anything that needs a longer lookback (200 DMA, 52W high, 30-week weekly gate, `pct_from_ath` early rows) is blank during warm-up.
- **Relative Strength (`RS` 1–99 Percentile):** weighted return `0.4×R_3m + 0.2×R_6m + 0.2×R_9m + 0.2×R_12m` percentile-ranked across eligible NSE universe.
- **RSI (14):** Wilder's smoothed RSI on `adj_close`. **MAs:** `SMA_10/20/50/200`, `EMA_10/20/21/50`.
- **Returns:** `ret_1d/1w/1m/3m/6m/12m` + `ret_10d`; `gap_pct` = `(open / prev_close − 1) × 100`.
- **Distance from highs:** `pct_from_52wh` = `(adj_close / 252-session high − 1) × 100`; `pct_from_ath` = distance from the **expanding high over loaded history (since 23 Jun 2025)** — explicitly labelled “loaded-history high”, **not** a lifetime ATH. `is_nh_3m` / `is_nh_52w` = new 63-session / 252-session high.
- **Volatility & volume:** `range_10d_pct` / `range_30d_pct` / `range_60d_pct` = 10/30/60-session high–low range as % of close; `vol_ratio_20` = `volume / SMA_20(volume)`; `at20_cr` = 20-session median traded value.
- **Daily swing setups (`setup_flags`):** 5 rule-based setups. Trend gate = `close > SMA50 > SMA200`; `pct_from_52wh` is the distance from the 52-week rolling high (%). **Tight base:** trend gate, 10D range ≤ 8%, 30D range ≤ 15%, within 8% of 52W high. **Pullback 10 EMA:** trend gate, low ≤ 1.01×EMA10, close ≥ 0.985×EMA10, within 15% of 52W high. **Pullback 20 EMA:** same with EMA20 and within 20%. **Breakout:** stage = `Breakout` and `vol_ratio_20 ≥ 1.5`. **Episodic pivot:** (gap ≥ 4% or 1D return ≥ 7%), `vol_ratio_20 ≥ 2.0`, close in top 40% of the day's range, close > SMA50. Scanned universe: AT20 ≥ ₹5 cr (985 stocks) — latest session 176 flagged.
- **Weekly swing setups (`weekly_setup_flags`, `is_weekly_inside`):** Friday-anchored (W-FRI) weekly bars from adjusted OHLCV **including the current partial week**; weekly trend gate = `close > 30W SMA` and `10W SMA > 30W SMA`. **Tight base:** 6-week range ≤ 12%, within 10% of the loaded-history weekly high (min 26 weeks). **Pullback 10 EMA:** low ≤ 1.02×EMA10(W), close ≥ 0.98×EMA10(W); **Pullback 20 EMA** same with EMA20(W). **Breakout:** close ≥ prior 12-week high, volume ≥ 1.3× prior 10-week average, week up. **Episodic pivot:** week ≥ +10%, volume ≥ 1.8× prior 10-week average, close > 30W SMA. **Weekly inside bar (`is_weekly_inside`):** week high ≤ prior week high and low ≥ prior week low. Flags attach to the week-ending session and forward-fill within that week; empty weeks store JSON `null`. Latest session 355 flagged (incl. 197 inside bars).
- **Preset screeners (21) & custom builder:** presets are unions over the **AT20 ≥ ₹1 cr liquid baseline (1,478 stocks)** from 2,647 priced active mainboard stocks at the latest session; “Cup with handle” and “Near loaded-history high” are price-only proxies. Size tiers use NSE index proxies (497 mapped); sector labels exist for 747 stocks.

### E. Fundamentals & Earnings (`fund_v1.0` — built in Phase 3)
- **Dataset:** `financial_results` (**7,714 rows, 1,473 stocks**, 7 quarters Q4 FY25 → Q2 FY27, all CONSOLIDATED, all Yahoo Finance fallback — expanded in Phase 9) → `sector_fundamentals_quarterly` (154 rows = 7 × 22 sectors; **20 of 22 sectors ranked in Q2 FY27 and Q1 FY27**, 3 in Q4 FY26).
- **Quarter label:** `fy_label` — period end month Mar→Q4, Jun→Q1, Sep→Q2, Dec→Q3; FY = calendar year + 1 when month ≥ April (`2026-09-30` → `Q2 FY27`).
- **OPM %:** `(op_profit_cr / revenue_cr) × 100`; blank when either line is missing (banks/NBFCs often have no revenue or operating profit).
- **YoY Sales %:** `((sales[Q] − sales[Q−4]) / |sales[Q−4]|) × 100` when prior-year sales > 0; otherwise blank. **YoY Profit %:** same formula when both current and prior-year net profit are > 0; loss cases use `profit_turn_flag` instead: `TURNAROUND` (loss→profit), `SWING_TO_LOSS` (profit→loss), `LOSS_NARROWED`, `LOSS_WIDENED` (never a bogus percentage). Prior-year match = same stock, basis, period end − 1 year (nearest within ±10 days fallback, then other basis). Data is thin: YoY exists mainly for Q2 FY27 (546 sales / 279 profit) and Q1 FY27 (41 / 279); Q3 FY26 and earlier have none.
- **Post-Result Share Move:** computed **only when `filed_at` exists** (ISO timestamp with time, from manual uploads): filing ≤ 15:30 IST → `close[t] / close[t−1] − 1`; later → `close[next session] / close[t] − 1`. Currently **all rows have `filed_at = NULL`** (Yahoo gives date only → shown as “date only”), so post-result moves are “—” everywhere.
- **Earnings verdict (deterministic label, not analyst beat/miss):** `Loss` (net profit < 0) → `Turnaround` (flagged TURNAROUND) → `Strong` (profit YoY ≥ +20%) → `Steady` (0 % to +20%) → `Weak` (< 0); `No verdict` when net profit or prior-year profit is unavailable (266 of 586 in Q2 FY27).
- **Sector aggregation (`sector_fundamentals_quarterly`):** per company CONSOLIDATED preferred over STANDALONE. For every sector × quarter: `reported_count` (companies with a stored result), `total_members` (747 active mapped members across 22 sectors), **equal-company-weight medians** of sales YoY, profit YoY and OPM, simple ₹ cr totals of revenue and net profit, `profit_up_count` / `profit_down_count`.
- **Blended rank (1 = strongest):** percentile ranks across the 22 sectors of median profit YoY (40%, clipped ±200%), median sales YoY (30%, clipped ±200%) and profit-up share (30%); a missing component is dropped and the weights renormalised. A sector is ranked only when `reported_count ≥ 2` and at least one comparable metric exists — **19 of 22** ranked in Q2 FY27 and Q1 FY27, 2 in Q4 FY26, 0 earlier. **Diversified** and **Forest Materials** await any stored result. Rank badges shown in the UI are this blended rank.
- **Coverage (after Phase 9 expansion):** latest quarter Q2 FY27 has **1,443 companies = 54.3%** of 2,659 active mainboard stocks (was 586 / 22.04%); Q1 FY27 1,453, Q4 FY26 1,378, Q3 FY26 1,369, Q2 FY26 1,410, Q1 FY26 627, Q4 FY25 34. All rows are **Latest Available** (quarter ended 2026-09-30), never “Current”; freshness key `financial_results` / `sector_fundamentals` / `corporate_events`. DIVERSIFIED and FOREST_MATERIALS have 1 reported member each, so they stay unranked until ≥2 report.

### F. Institutional Flow Derived Metrics (`flow_v1.0` — built in Phase 4)

**F0. Sourced flow datasets (kept separate — never added together)**
- **`institutional_flows_daily` — daily cash (Sourced; `institutional_flows` freshness = Current):** **62 rows in two segments, never merged.** Segment `CASH_PROVISIONAL` is the official NSE `fiidiiTradeReact` combined NSE+BSE+MSEI provisional cash figure for the **latest session only** (the endpoint ignores date ranges). Live `CASH_PROVISIONAL`: **2 rows, 24 Dec 2026** — FII buy 7,177.25 / sell 9,032.40 / net −1,855.15; DII buy 14,492.91 / sell 12,281.71 / net +2,211.20 (₹ crore, `is_provisional = true`, source 107). Segment `NSE_CASH` is the Upstox Market Information API series (latest ~30 trading days, **NSE cash only**; `UPSTOX_ANALYTICS_TOKEN` configured in local `.env`), live **60 rows = 30 sessions × FII/DII, 2026-11-12 → 2026-12-24** (source 108; Upstox amounts arrive directly in ₹ crore — the earlier erroneous division by `1e7` was fixed in Phase 6). `/flows` offers a segment selector and never blends them. The same-session FII+DII combined sum (+356.05) is a **Calculated** sum shown only on `/flows`, clearly labelled.
- **`fpi_sector_flows` — fortnightly by sector (Sourced; `fpi_sector_flows` freshness = Latest Available):** official NSDL 23-sector table (23 sectors + `Others` + `Grand Total` = 25 rows per fortnight), **112 fortnights × 25 = 2,800 rows**, 2022-04-30 → 2026-12-15. `period_start` = prior `period_end` + 1 day (first period 2022-04-16); each span is checked to be 10–20 days. Header dates on the NSDL page drive `period_start` / `period_end`. Taxonomy starts 30 Apr 2022; legacy pre-2022 pages are rejected rather than remapped. Latest fortnight (01–15 Dec 2026): Grand Total net equity +22,001, net total +15,639, AUC total 81,67,803 (₹81.68 lakh Cr); 23 sectors sum +20,628; Others +1,372 / +1,300 / 3,13,712. NSDL data is custodian-settled (includes primary-market and off-market), lagged and revised.
- **Why they are never added:** NSE cash is exchange-reported, same-day, provisional turnover in the cash segment; NSDL FPI is custodian-settled net investment across equity, debt and hybrid instruments published after the fortnight ends. Summing them would double-count. `/flows` and `/api/flows` keep them in separate tabs/objects and `/flows` carries a permanent amber callout.
- **Manual FPI fallback:** `import-fpi-sectors <file>` accepts a tidy `.csv`/`.xlsx` (`period_end`, `sector_name`, `net_equity_cr`, optional other metrics) or a saved NSDL `.html` page; rows are validated, replace that fortnight's stored rows and are tagged `MANUAL_FPI_UPLOAD`; re-importing an existing period keeps the stored `period_start`; derivatives and freshness are recomputed.

**F1. Consecutive streaks**
- **Cash (Calculated on read, `computeCashStreak`, computed per segment):** consecutive stored sessions ending at the latest session with the same sign of non-zero net (zero resets the streak). Live: `CASH_PROVISIONAL` has 1 session → FII 1-session selling streak, DII 1-session buying streak; `NSE_CASH` (30 sessions) ends with a **4-session DII buying streak** and a **1-session FII selling streak** (24 Dec 2026: FII net −₹1,855.15 Cr, DII +₹2,211.20 Cr).
- **FPI equity by sector (Calculated and stored: `equity_streak_len`, `equity_streak_dir`):** consecutive stored fortnights ending at the period with the same sign of `net_equity_cr`; a zero resets; `+1` = buying, `−1` = selling. Live example (15 Dec 2026): Financial Services 3F buying, Consumer Services 3F buying, Information Technology 5F buying, FMCG 3F buying; Power / Oil, Gas & Consumable Fuels / Services 1F selling.

**F2. Trailing 6-month cumulative net equity**
- `cum_6m_net_equity_cr` = sum of `net_equity_cr` over the trailing **12 stored fortnights** ending at the period (inclusive), computed **only when all 12 non-null values exist**; otherwise NULL. 2,323 of 2,576 sector rows qualify (first populated 2022-10-15; 101 fortnights × 23 sectors).

**F3. Six-month leadership panels (`web/src/lib/flows.ts`)**
- Over the trailing 12 stored fortnights ending at the selected period (all 12 required): **Most bought** / **Most sold** = largest / smallest cumulative net equity; **Turned around** = latest `net_equity_cr` sign differs from the immediately prior stored fortnight, ranked by |latest net equity|; **Longest current runs** = current equity streak length (buying or selling). Early periods show explicit “Needs a complete 12-fortnight window” / “Needs a prior stored fortnight” messages instead of empty rankings.

**F4. 23 × 12 sector heatmap**
- Rows = the 23 NSDL sectors only (`Others` and `Grand Total` excluded); columns = up to 12 stored fortnights ending at the selected period. Colour = diverging scale around zero scaled to the **95th percentile of |net equity|** across the visible matrix with sqrt intensity, so outliers do not wash out the rest. Cell tooltips show net equity, AUC and equity streak. Early periods show only the columns that exist (1 cell column for 2022-04-30).

**F5. Empirical sector-flow backtest (`fpi_sector_backtest`; `compute_fpi_backtest`)**
- **Sector mapping (12 of 23 NSDL sectors → official Nifty sectoral indices):** Automobile and Auto Components → `NIFTY_AUTO`; Chemicals → `NIFTY_CHEMICALS`; Construction Materials → `NIFTY_CEMENT`; Consumer Durables → `NIFTY_CONSUMER_DURABLES`; Fast Moving Consumer Goods → `NIFTY_FMCG`; Financial Services → `NIFTY_FINANCIAL_SERVICES`; Healthcare → `NIFTY_HEALTHCARE_INDEX`; Information Technology → `NIFTY_IT`; Media, Entertainment & Publication → `NIFTY_MEDIA`; Metals & Mining → `NIFTY_METAL`; Oil, Gas & Consumable Fuels → `NIFTY_OIL_GAS`; Realty → `NIFTY_REALTY`.
- **Excluded (11):** Capital Goods, Construction, Consumer Services, Diversified, Forest Materials, Power, Services, Telecommunication, Textiles, Utilities, Sovereign — no matching long-history official Nifty sectoral index in AlphaDesk's index table, so they are excluded rather than proxied.
- **Sector return:** mapped Nifty index close on/before `period_end` ÷ close on/before `period_start − 1 day` − 1 (price return). **Benchmark:** equal-weight mean of the 12 mapped sectors' index returns for the same window.
- **Signal:** BUY = sector net equity ≥ +₹1,000 cr (`threshold_cr`); SELL = ≤ −₹1,000 cr.
- **Horizons:** `SAME` = the flow fortnight itself — contemporaneous because NSDL publishes after the fortnight ends, therefore **not tradeable**; `NEXT` = the following stored fortnight.
- **Hit rules:** BUY hit = sector return > benchmark; SELL hit = sector return < benchmark. Excess = sector − benchmark. Hit rate = hits ÷ observations.
- **Live results (`as_of_period_end = 2026-12-15`):**

| Signal | Horizon | Fortnights | Obs | Avg sector | Avg benchmark | Avg excess | Hit rate |
|---|---|---|---|---|---|---|---|
| BUY ≥ +₹1,000 cr | SAME (not tradeable) | 91 | 266 | +2.49% | +1.52% | +0.96% | 65.0% |
| BUY ≥ +₹1,000 cr | NEXT | 90 | 261 | +0.68% | +0.54% | +0.14% | 51.3% |
| SELL ≤ −₹1,000 cr | SAME (not tradeable) | 97 | 370 | −1.39% | −0.55% | −0.84% | 63.0% |
| SELL ≤ −₹1,000 cr | NEXT | 96 | 367 | +0.36% | +0.36% | +0.003% | 52.3% |

- **Limitations:** historical correlation, not causation; NSDL data is revised and published with a lag; no transaction costs, taxes or slippage; benchmark covers only the 12 mapped sectors; this is a transparent sanity check on the stored data, **not a strategy or investment advice**. The table is labelled “Calculated · flow_v1.0 empirical backtest” and “Historical correlation, not causation” on `/flows`.

### G. Automated Reports (`report_v1.0` — built in Phase 5)

**G0. Editions, schedule and immutability**
- Three editions in `Asia/Kolkata`, NSE trading days only (gate = `market_calendar`; weekend/holiday → `SKIPPED_HOLIDAY`, no row, no freshness write):
  - `MORNING` — `08:30 IST Pre-Market`: `report_date` = upcoming trading day, `reference_session` = prior trading session; status `MORNING`.
  - `PRELIM` — `16:15 IST Preliminary`: `report_date` = session; status `PRELIMINARY`.
  - `FINAL` — `20:00 IST Final`: `report_date` = session; status `FINAL_VERIFIED` when no final-required input is missing, otherwise `FINAL_PARTIAL` (“Final Edition — Inputs Pending”).
- Each row in `reports` is an **immutable snapshot** with 10 typed sections (`sections_json`: paragraphs, bullets, tables, KPI tiles, callouts, sparkline), `missing_inputs_json`, `cover_json`, `global_snapshot_json`, `news_json`, `word_count`, `reading_minutes` and a SHA-256 `content_hash` over content excluding volatile `fetched_at`/`generated_at`. Identical regeneration returns `NO_CHANGE` (no row); changed content inserts `revision + 1` and marks older rows `is_latest = false`.
- **No LLM is used.** Every paragraph, table row, KPI and callout is deterministic from stored SQL rows, or from a clearly labelled external snapshot (Yahoo global/preliminary closes, RSS titles/links). “Our read” callouts are data-derived calculations labelled Calculated, not model-written narrative.

**G1. Live editions (built 2026-12-26)**

| Report ID | Type / slot | Report date | Rev | Status | Reference session | Sections | Words | By-design Unavailable inputs | Latest? |
|---|---|---|---|---|---|---|---|---|---|
| 5 | `MORNING` · 08:30 IST Pre-Market | 2026-12-28 | 1 | `MORNING` | 2026-12-24 | 10 | 2,342 | 5 | Yes |
| 3 | `FINAL` · 20:00 IST Final | 2026-12-24 | 3 | `FINAL_VERIFIED` | 2026-12-24 | 10 | 3,010 | 2 | Yes |
| 4 | `PRELIM` · 16:15 IST Preliminary | 2026-12-24 | 1 | `PRELIMINARY` | 2026-12-24 | 10 | 3,018 | 2 | Yes |

Report ids 1 and 2 (`FINAL` 2026-12-24 revisions 1 and 2) are retained immutable snapshots marked `is_latest = false`.

**G2. Sourced inputs vs Calculated values**
- **Sourced (labelled with `source=`/status in blocks or tables):** NSE index closes/OHLC, Nifty 50 constituent closes and movers, market breadth (`market_breadth_daily`), sector metrics & RRG (`sector_v1.0`), FII/DII cash (`CASH_PROVISIONAL` segment only; the optional `NSE_CASH` segment is ignored), NSDL FPI latest fortnights (separate, never added to cash), expected earnings (`corporate_events`), NSE trading holidays, Yahoo global snapshot (9 indices + 6 commodities/FX), Yahoo preliminary quotes (prelim only; 4 indices: Nifty 50, Nifty Bank, India VIX, Nifty 500) and RSS headlines (title/link/publisher/timestamp only; 9 feeds, ≤8 items each).
- **Calculated (labelled Calculated):** 1D/period % changes, FII+DII same-session combined sum, flow streaks, trailing 6M cumulative, derived “Our read” callouts, cover metrics derived from stored values. Formula version `report_v1.0`.

**G3. Missing-input policy (never estimated)**
- Every missing input is appended to `missing_inputs_json` with `key`, `label`, `status` (`Pending Update` / `Unavailable`), `detail`, affected sections and `required_for_final`; its section renders an explicit inline note and badge.
- **By-design Unavailable inputs today:** Final/Prelim — 2: `Structured corporate deals data` (`corporate_deals_structured`), `Dividends, buybacks, IPOs & board meetings` (`corporate_calendar`). Morning — 5: `GIFT Nifty` (`gift_nifty`), `Nifty 50 intraday chart` (`nifty_intraday`), `Confirmed results filed today` (`results_filed_today`), `Corporate announcements, deals, orders & promoter buys` (`corporate_deals`), `Dividends, buybacks, IPOs & board meetings` (`corporate_calendar`).
- **Pending Update inputs:** when the session's official NSE EOD (index closes, breadth, sector metrics, Nifty 50 prices) or FII/DII cash is not yet stored, the values are marked `Pending Update`; any `required_for_final` gap keeps the final `FINAL_PARTIAL` (“Final Edition — Inputs Pending”).
- **External-feed degradation:** failed Yahoo global fetch reuses the latest stored snapshot for up to 4 days (clearly marked fallback) or marks inputs `Unavailable`; failed RSS feeds mark those sections `Unavailable`.

**G4. Freshness:** `reports` freshness key is `Current` only when there are no pending inputs and no missing required-for-final inputs, otherwise `Latest Available`; `details_json` carries latest report id/type/date, edition status, revision, generation outcome, pending/unavailable/required-for-final counts, sections, word count, missing list and live report count.

**Limitations:** reports are **EOD-only and non-AI**; no GIFT Nifty, intraday chart, confirmed filing-timestamped results, structured corporate deals or corporate calendar feeds are ingested. GitHub Actions runs from cloud IPs blocked by NSE, so a clean `FINAL_VERIFIED` at 20:00 IST depends on the Mac having run `daily` and `sync-flows` that evening; otherwise the edition honestly shows `Pending Update` / `FINAL_PARTIAL`. Preliminary Yahoo quotes are third-party, may be delayed or revised, and are labelled preliminary. Reports are personal research snapshots, not investment advice. Live GHA/Vercel scheduling awaits the user's GitHub/Vercel setup (`DEPLOYMENT.md`).

### H. Market Data Studies (`study_v1.0` — built in Phase 6, local DuckDB 2.0.1 + Parquet archive)

**H0. Archive inputs (Sourced; local-only under `data/parquet/`, git-ignored, 130.9 MB total; manifest `research_manifest.json` with bytes + SHA-256)**
- **`index_history_20y.parquet`** — official Nifty Indices 20Y OHLC for **33 core indices**, 160,744 rows, 2006-12-27 → 2026-12-24, 2,734,714 bytes. Price OHLC only (no total-return series).
- **`equity_prices_20y.parquet`** — Yahoo Finance daily history for **2,659 of 2,659 currently active NSE mainboard symbols**, 6,948,878 rows, 0 missing, 45 batches of 60, 134,556,200 bytes; median 2,373 sessions/symbol (1,933 symbols have ≥3 years); `Close` split/bonus-adjusted, `Adj Close` stored separately as `adj_close` (dividends excluded from the studies). Raw Yahoo batch cache under `data/raw/yahoo_history/`.
- **Survivorship bias is structural:** the equity archive holds only today's active mainboard list — delisted, merged and renamed symbols are absent. Disclosed on every study page, in `research_studies` freshness (`warning_count = 1`), in each snapshot's `caveats_text`, and in `/methodology`. Studies are descriptive history, not advice.

**H1. Multibaggers (`MULTIBAGGER`, `study_key = multibaggers`)**
- **Definition:** base = first trading-day close of each calendar month; window = 5 calendar years (exit = last close on or before the 5-year anniversary); multiple = exit close / base close (split-adjusted); peak = max close inside the window / base close; `years_to_5x` / `years_to_10x` = base date to first close reaching those multiples. **Episodes non-overlapping per stock** (after a qualifying window, base months up to and including its exit date are skipped). Thresholds **≥ 5×** and **≥ 10×**. Baseline = all 5-year windows of all stocks (overlapping included) — descriptive study, not investable advice.
- **Live results:** 2,659 archive stocks; 1,730 with a 5-year window; **217,304 5-year windows**; 31,318 ≥5× (base rate **14.41%**), 11,081 ≥10× (5.10%); **1,569 non-overlapping 5× episodes (93 at 10×)** across 1,219 unique stocks (93 with 10×); median multiple **5.64×**, median peak 6.49×, median years to 5× **4.48**, median worst drawdown −58.7%; median Nifty 500 return over episode windows +105.45% (trailing Nifty 500 benchmark: 1Y −0.78%, 3Y +24.19%, 5Y +61.37%); sector classified **610 (28.1%)**, unclassified 959; top sector Capital Goods (118 episodes); **9-row trait table** (baseline vs 5–10× vs 10×+: trading above 200-DMA at entry 46.7% / 12.9% / 20.4%, etc.); start-year wave; **top 250 rows stored** (`rows_truncated = true`, full aggregates in `summary_json`).
- **Limitations:** current active stocks only (survivorship bias); rolling 5-year window study (not lifetime high-to-low); traits are price/technical only (no CANSLIM fundamentals); costs, taxes, dividends and liquidity not modelled.

**H2. Comebacks (`COMEBACK`, `study_key = comebacks`)**
- **Definition:** running-peak drawdown **≤ −90%** on split-adjusted closing prices; future high **≥ 5× trough close**; **Stage 2 reclaim** after the trough = close > 50-DMA, close > 200-DMA and 200-DMA above its level 20 sessions earlier; reclaim = first Stage 2 day after trough; base weeks = trough to reclaim; one row per stock (highest rise multiple; ties → earlier trough). 6 case cards (CASE 01–06) with 110-point downsampled price/marker series; 120-row display cap stored.
- **Live results:** **600 stocks** with a ≥90% fall; **524 comebacks (87.3%)**; **244 reclaimed the old peak (46.6% of comeback stocks)**; median fall **−95.4%**; median rise **25.66× in 4.94 years**; median base **23.2 weeks**; **120 rows stored** (`rows_truncated = true`) + 6 case cards.
- **Limitations:** the most survivorship-biased study on the site (companies that never recovered or were delisted are missing); close-to-close only (not intraday); costs/taxes/dividends not modelled.

**H3. Daily Data Points (`DATA_POINTS`, `study_key = data_points:<YYYY-MM-DD>`)**
- **Definition:** rule-generated chart stories per trading session — up to **7 deterministic cards**: `drawdown_zone` (Nifty 50 drawdown map, distance from running all-time high, ~3 years), `ytd_movers` (Nifty 50 YTD leaders & laggards, current membership), `seasonality` (Nifty 50 monthly seasonality since archive start), `dma_regime` (Nifty 500 vs 200-day SMA, ~3 years), `ratio_line` (smallcap vs largecap relative strength), `calendar_year_returns` (Nifty 50 calendar-year returns), `sector_ytd` (sectoral indices YTD price return). A card is omitted when its inputs are missing; each card carries an `origin` (`Sourced` / `Calculated`), series, labels and caption.
- **Live results:** **10 sessions stored** (2026-12-11 → 2026-12-24), **7 cards each**. Older sessions are deleted on the next run (latest 10 only).
- **Limitations:** **no LLM narration, no forecasts**; stock-based cards use current Nifty 50 membership (survivorship applies); deterministic history only.

**H4. Thematic Growth Baskets (`THEME_BASKET`, `study_key = theme:<slug>`; `theme_baskets` table)**
- **Definition:** equal-weight baskets of NSE symbols; period price returns (split/bonus-adjusted, **no rebalancing, dividends, costs or liquidity adjustments**) for **YTD** (from 31 Dec prior year), **1Y**, **3Y**, **5Y**, using last close on or before each target date; coverage and per-holding base dates/reasons reported honestly.
- **6 preset editorial baskets** seeded idempotently into `theme_baskets`: **Defence & Aerospace** (8 symbols), **Power & Transmission** (10), **IT & Digital Services** (10), **EV & Mobility** (12), **Pharma & Healthcare** (10), **Consumer & Retail** (10) — all 60 holdings have archive history. Presets are editorial groupings, not recommendations.
- **Custom curation:** `POST /api/research/themes` creates/replaces a custom basket (name 3–60 chars, optional description, **2–30 distinct valid active NSE symbols**; 400 validation, 409 preset slug, 503 DB) and `DELETE /api/research/themes/[slug]` removes it (presets return 400). Custom baskets persist immediately to `theme_baskets` and show **Pending Update** until `alphadesk run-studies` (optionally `--skip-multibaggers --skip-comebacks --skip-data-points`) computes `theme:<slug>` on the Mac. Replacing or deleting removes the old snapshot.
- **Limitations:** equal-weight price returns only; uneven history for young listings; symbols with no archive history are shown unavailable with a reason; survivorship bias applies.

**H5. Runner & persistence** — `alphadesk backfill-history` → local Parquet; `alphadesk run-studies` (DuckDB 2.0.1 views `equities`, `indices`) upserts `research_studies` (`summary_json`, `rows_json`, `caveats_text`, `content_hash`, `methodology_version = study_v1.0`, `as_of_date` = archive end), deletes stale Data Point sessions and removed-theme snapshots, logs `generate_studies` under source 389, updates freshness `research_studies` (**Current** if archive end ≤ 10 days old, else **Historical**; `warning_count = 1`; `Update Failed` on exception without erasing snapshots). **Local-Mac only:** no Phase 6 GitHub Actions workflow; Neon/Vercel read only the persisted snapshots (18 rows live: 1 Multibagger, 1 Comeback, 10 Data Points, 6 Themes).

### I. Personal Workspace & Operations (`ops_v1.0` — built in Phase 7)

**I1. Personal inputs (user-entered; never sourced or invented)** — `watchlists` (symbol, optional note ≤ 280 chars; max 100 symbols; symbol must exist in `stocks`) and `journal_entries` (optional manual trade log: symbol, direction, entry date/price, quantity, optional exit date/price, stop, target, setup, notes). These are **your own records**, not market data; both live only in your Neon database. Watchlist quotes/indicators are the latest stored NSE EOD values (`daily_prices`, `stock_indicators_daily`) and are explicitly **not live ticks** — symbols without a stored close show as stale/unpriced (“—”).

**I2. Journal metrics (Calculated on read)** — realized/unrealized P&L, return %, R-multiple, planned risk-reward and win rate are computed by `web/src/lib/journal.ts` (`computeJournalMetrics`, `summarizeJournal`) from your entry/exit/stop/target and quantity every time the page or API is read; nothing is stored. Open trades are marked at the **latest stored EOD close** and labelled unrealized. No brokerage, taxes, slippage, dividends or partial fills are modelled. This is a record-keeping tool, not advice.

**I3. Health digest & severity (`ops_v1.0`, Calculated)** — `alphadesk alert-health` reads `dataset_freshness` (15 non-ops datasets), `ingestion_runs`, `corporate_actions` unverified anomalies, `pg_database_size` and `ops_backups`, producing issues with `code` / `severity` (`critical` / `warn`), overall `severity` (`ok` / `warn` / `critical`), a SHA-256 fingerprint over the sorted issues and metrics (latest EOD/indicator/breadth/flows sessions, failed/partial runs in 24 h, new unverified anomalies in 7 days, DB size MB and % of 1,024 MB, backup age, watchlist/journal counts). Thresholds: `eod_expected_after_ist` 19:00 IST, `failed_run_lookback_hours` 24, `db_alert_pct` 80, `db_critical_pct` 90, `backup_max_age_days` 8. Telegram digests are plain text (trimmed to 3,500 chars), sent **only when the fingerprint is new/changed**, plus one recovery message when a previously alerted issue clears. State lives in `dataset_freshness.ops_health` (`Current` / `Delayed` / `Update Failed` from severity). Displayed on `/data-health` from stored state only — never evaluated on page render.

**I4. Backup metadata (`ops_backups`)** — `alphadesk backup` streams every `public` table into `data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz` (gzip JSON Lines v1, header + one line per row in FK-safe order + footer with row counts and SHA-256), keeps the last 7 (`backup_keep`), logs a `backup` run under source `522 ALPHADESK_OPS`, and writes `ops_backups` with file name, size, total rows, table count, per-table row counts, SHA-256, retention, `remote_sync: off` and the restore command. Live first archive: 62.23 MB gzip, 1,388,223 rows, 26 tables. **Limitations:** local-only, unencrypted, no off-site copy; `restore` was exercised on SQLite only and never against live Neon.

**I5. Optional Broker-API Intraday Breadth (`intraday_v1.0`, Phase 8 — built, opt-in)** — `alphadesk intraday-breadth` reads **Upstox Market Quote v3** (`GET https://api.upstox.com/v3/market-quote/quotes`, `Authorization: Bearer $UPSTOX_ANALYTICS_TOKEN`, read-only, no order placement) in batches of 500 `NSE_EQ|ISIN` keys over the **2,659-stock `NSE_MAIN` universe** (active NSE mainboard non-ETF/REIT stocks with ISIN, series `EQ`/`BE`/`BZ`; quotes matched strictly by `instrument_token`), and can store **one aggregate row per 5-minute slot** (`09:15`–`15:30` IST; ~75/day, ~18,750 rows/yr ≈ a few MB) in `intraday_breadth_snapshots` — **never per-stock ticks**.
- **Covered** = `last_price > 0` and `prev_close > 0`; **advances/declines/unchanged** compare LTP with `prev_close_price`; **ranged** = `high > low > 0`; `range_pos = clamp((LTP − low) ÷ (high − low), 0, 1)`; **near high** ≥ 0.80, **near low** ≤ 0.20, else mid. Flat/no-range stocks count in advances/declines but are excluded from range measures. `pct_near_high` / `pct_near_low` divide by ranged, `pct_advancing` / `avg_change_pct` by covered, `avg_range_pos` by ranged; zero denominators are `null`. **Sourced:** quotes. **Calculated:** counters and percentages (`intraday_v1.0`).
- **Guards:** non-trading day / before 09:15 / at or after 15:35 without `--force` → clean skip with no DB writes, no run row, no freshness change; `--force` after the close stores final quotes in the 15:30 slot of the same trading day; `--dry-run` writes nothing. Missing token → freshness `intraday_breadth` `Unavailable` with note, **no run row**; fetch error / zero coverage → `FAILED` + `Update Failed`; coverage < 80% → `PARTIAL`, sample rejected, `Update Failed`; fewer than 100 ranged stocks → `SKIPPED_WARMUP`, no writes; success → idempotent upsert, run `SUCCESS`, freshness `Current`. Sources `776 UPSTOX_MARKET_QUOTES` (class B, personal-use only) and `777 ALPHADESK_INTRADAY_ENGINE` (class E).
- **Live checks (2026-12-29 pre-open IST):** dry-run against real quotes → 2,657/2,659 covered (99.9%), 2,614 ranged, near high 16.03% / near low 26.28%, adv 941 / dec 1,679 / unch 37, avg range pos 0.4434, 6 batches; real pre-open run → `SKIPPED_OUTSIDE_SESSION` with zero writes. **No samples stored yet**; `/breadth` shows the honest setup state until the optional job runs during market hours.
- **Limitations:** 5-minute REST snapshot, not tick/WebSocket; quote payload can lag; missed slots are absent (never interpolated); optional and **not scheduled by default** (optional local cron in `DEPLOYMENT.md` §3C); token lives in local `.env` only; no fallback source; personal-use data must not be redistributed. No dead controls are shown when empty.

**I6. Saved Screener Presets (`screener_presets`, Phase 8 — built)** — user-named custom-screener filter sets (max 50; name ≤ 80 chars, unique case-insensitively; 1–10 active AND filters validated in `web/src/lib/screener-presets.ts`; sector must exist in `sectors`). Stores **filters only, never results**: applying a preset reopens `/screeners?view=custom&…` and recomputes from the latest stored EOD data. APIs `GET/POST /api/screener-presets` + `PATCH/DELETE /api/screener-presets/[id]`; if the additive table is missing, the UI/API return an honest unavailable/503 state (`alphadesk init-db`). Live rows: 0 after QA cleanup.

---

## 4. Standardized Data Freshness Status Labels

Every dashboard card, table, and report section displays **one** of these 7 statuses plus its dataset-specific `as_of_date` and `last_success_at (IST)`:

| Label | Meaning | Color Token |
|---|---|---|
| **Current** | Updated for the latest completed/active expected period | Green |
| **Latest Available** | Prior trading day / latest official publication (expected — e.g., before 18:00 IST or weekend/holiday) | Blue / Slate |
| **Delayed** | Source inherently lags (e.g., ~15 min `yfinance`, fortnightly NSDL) | Amber |
| **Historical** | Frozen archive or backtest snapshot | Gray |
| **Pending Update** | Inside publish window or awaiting manual upload | Amber outline |
| **Unavailable** | No legitimate free source currently available (never show `0`!) | Gray dashed |
| **Update Failed** | Last ingestion job errored; showing previous valid value (alerts suppressed on stale values!) | Red |
