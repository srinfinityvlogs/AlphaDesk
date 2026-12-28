# CENTRAL DATA PIPELINE ARCHITECTURE

> **Pipeline Flow:** `DATA SOURCES → COLLECT → VALIDATE → CLEAN/ADJUST → PROCESS → STORE (HOT + COLD) → API/QUERY → DASHBOARDS & REPORTS`

---

## 1. Execution Topology (Solving the NSE Akamai Cloud Block)

Because NSE/BSE/Akamai routinely block AWS/GitHub Actions datacenter IPs (`HTTP 403`), we split execution honestly by network reliability:

| Runner | Location | Runs | Why |
|---|---|---|---|
| **Primary Runner (local `launchd` / cron)** | Local Mac (residential IP) | `alphadesk daily --days 7` (~19:30 IST): NSE UDiFF Bhavcopy, `sec_bhavdata_full` delivery %, EQUITY_L, NSE index snapshot, corporate-action check, indicator/breadth/sector/fundamentals recompute. `alphadesk sync-flows` (~19:45 IST): NSE FII/DII latest session, Upstox `NSE_CASH` latest ~30 sessions (token configured), new NSDL FPI fortnights, `flow_v1.0` recompute. Manual AMFI / quarterly-results / FPI uploads. Optional 19:50 local `generate-report --type final` catch-up. **Phase 6 (on demand, local-only):** `alphadesk backfill-history` updates the 20Y ZSTD Parquet archive under `data/parquet/`; `alphadesk run-studies` runs DuckDB 2.0.1 over it and writes compact snapshots to `research_studies` / `theme_baskets`. | Residential IP avoids Akamai bans at **₹0 cost**. `daily --days 7` gives catch-up-on-wake so a missed evening is recovered the next time the Mac runs. The Parquet archive is local-only (git-ignored, 130.9 MB) so Phase 6 studies are computed on the Mac, never in Actions. |
| **Secondary Runner (GitHub Actions Free)** | Cloud Linux | `.github/workflows/reports.yml` runs `alphadesk generate-report` for the three weekday editions: **MORNING** 08:30 IST (`0 3 * * 1-5`), **PRELIM** 16:15 IST (`45 10 * * 1-5`), **FINAL** 20:00 IST (`30 14 * * 1-5`). The engine fetches the Yahoo global snapshot (9 indices + 6 commodities/FX), Yahoo preliminary index quotes (prelim only, when official EOD is absent) and RSS headlines (9 feeds, title/link/publisher/timestamp only). Optional Telegram push on new revisions. `workflow_dispatch` accepts `report_type` (`auto`/`morning`/`prelim`/`final`), `report_date`, `send_telegram`. | None of these touch Akamai-blocked NSE endpoints; they read Neon plus Yahoo/RSS and run reliably even when the Mac is asleep. When the Mac has not ingested session EOD or flows yet, editions honestly show `Pending Update` / `Final Edition — Inputs Pending` instead of inventing numbers. |

Required Actions secret: `DATABASE_URL`. Optional secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN`. Optional variable: `APP_BASE_URL` (used for Telegram links). Deployment steps are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## 2. Standard Ingestion Job Contract (Every Collector Follows This)

1. **Holiday & Session Gate (`Asia/Kolkata`):** Query `market_calendar`. If weekend or exchange holiday (e.g., Diwali, Holi, Republic Day), log `SKIPPED_HOLIDAY` and exit cleanly without generating bogus trading-day reports or failure alerts! (Report editions do the same: a weekend/holiday date writes no `reports` row and no freshness update.)
2. **Source Identification & Run Start:** Insert `ingestion_runs` row with `status='RUNNING'`, `source_id`, `target_date`, `started_at`. Report jobs log as `REPORT_MORNING` / `REPORT_PRELIM` / `REPORT_FINAL` under source `ALPHADESK_REPORT_ENGINE` (165); Phase 6 studies log as `generate_studies` under source `ALPHADESK_RESEARCH_ENGINE` (389).
3. **Fetch with Polite Throttling & Retries:** Browser-like headers (only where allowed), timeout `30s`, max 3 exponential retries (`5s → 15s → 45s`) for transient 5xx/network errors. Immediate abort on `403`/`404` (404 on a weekday triggers holiday-check warning, not infinite retries).
4. **Raw Snapshot Cache:** Persist raw downloaded CSV/ZIP/HTML locally under `data/raw/<source>/<YYYY-MM-DD>/` so any parsing bug can be replayed offline without re-hitting exchange servers.
5. **Schema & Sanity Validation Gate:**
   - Required columns present, row-count floor check (e.g., NSE Bhavcopy ≥ 1,800 `EQ` rows; reject truncated files!).
   - Null/NaN check on `close`, `symbol`, `trade_date`; `high ≥ low`; `volume ≥ 0`.
   - Price-jump anomaly detector: flag `|close/prev_close - 1| > 35%` unless matched in `corporate_actions`!
   - Duplicate key detection before upsert.
6. **Cleaning & Normalization:** Trim whitespace, normalize series (`EQ`/`BE`/`BZ`), map symbols via `ISIN` first (handles ticker renames cleanly!), convert units to `₹ cr`.
7. **Idempotent Upsert:** Transactional `INSERT ... ON CONFLICT DO UPDATE` into hot DB; the Phase 6 cold archive is built separately by `alphadesk backfill-history` into ZSTD Parquet under `data/parquet/` (with raw Yahoo batch cache under `data/raw/yahoo_history/` and a SHA-256 manifest). Never delete good history on a failed fetch!
8. **Dependent Recompute Trigger:** Trigger only affected downstream calculations (e.g., new Bhavcopy → adjust check → `stock_indicators_daily` → `market_breadth_daily` → `sector_metrics_daily` → `fundamentals`). `daily` and `recompute` do **not** call flows; run `sync-flows` separately.
9. **Structured Logging & Freshness Update:** Update `ingestion_runs` (`SUCCESS`/`PARTIAL`/`FAILED`, counts, duration, error) and `dataset_freshness` status label. On `FAILED`, **preserve last valid value** and mark `Update Failed`!

---

## 3. As-Built Schedule (All Times `Asia/Kolkata` / IST)

| Time (IST) | Cadence | Job | Runner | Notes |
|---|---|---|---|---|
| `08:30` | NSE trading days | `generate-report --type morning` (`0 3 * * 1-5` UTC) | GitHub Actions | Holiday-gated. Report date = upcoming trading day; `reference_session` = prior trading session. 10 sections; uses stored prior EOD + Yahoo global snapshot + RSS. Missing-by-design inputs listed `Unavailable`. |
| `16:15` | NSE trading days | `generate-report --type prelim` (`45 10 * * 1-5` UTC) | GitHub Actions | Holiday-gated. Uses Yahoo preliminary quotes (Nifty 50, Nifty Bank, India VIX, Nifty 500) only when official NSE EOD is not yet stored; official breadth/flows marked `Pending Update` until stored. Status `PRELIMINARY`. |
| `19:00` local (`launchd` template) / `19:30` (recommended cron) | NSE trading days | `alphadesk daily --days 7` | Local Mac | NSE EOD Bhavcopy + delivery + index snapshot + recompute. Defers today's session until after the NSE publish window and retries missed days via the 7-day lookback. |
| `19:45` | NSE trading days | `alphadesk sync-flows` | Local Mac | NSE FII/DII latest session + Upstox `NSE_CASH` latest ~30 sessions (token configured) + any newly published NSDL FPI fortnight + `flow_v1.0` derivatives. Never blends `CASH_PROVISIONAL` and `NSE_CASH`. Not yet in the shipped `launchd` template; cron lines in `DEPLOYMENT.md` §3. |
| `20:00` | NSE trading days | `generate-report --type final` (`30 14 * * 1-5` UTC) | GitHub Actions | Holiday-gated. `FINAL_VERIFIED` when all final-required inputs are stored, else `FINAL_PARTIAL` (“Final Edition — Inputs Pending”). Optional 19:50 local catch-up returns `NO_CHANGE` if unchanged or creates revision `n+1` if flows/EOD arrived between runs. |
| Fortnightly (1st–15th & 16th–end, with lag) | NSDL release | `sync-flows` / `backfill-fpi-sectors` | Local Mac / manual | NSDL FPI sector pages, 23-sector taxonomy from 30 Apr 2022; manual CSV/XLSX/saved-HTML fallback `import-fpi-sectors`. |
| Sat `10:00` | Weekly (optional, not shipped) | Archive verify, DB backup; optional `backfill-history` + `run-studies` | Local Mac | Not scheduled in the shipped template. Phase 6 archive/studies are on-demand only unless you add a local cron/launchd entry (see `DEPLOYMENT.md` §3A). |
| On demand (local Mac) | Manual | `alphadesk backfill-history` → `alphadesk run-studies` | Local Mac | Builds/refreshes the 130.9 MB 20Y Parquet archive (33 indices + 2,659 active stocks), then writes `research_studies` snapshots (Multibaggers, Comebacks, latest 10 Data Point sessions, Themes) and updates `research_studies` freshness. No GitHub Actions workflow. |
| On demand (after theme edits) | Manual / next run | `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` | Local Mac | Computes custom themes saved from `/market-data?tab=themes` (they show **Pending Update** in the meantime); removes snapshots for deleted themes. |
| Jan & Jul | Half-yearly | AMFI Large/Mid/Small Excel import + index constituent refresh | Manual upload + script | AMFI release. |
| Seasonal | Quarterly / Weekly | Manual results CSV/Excel import + Yahoo fallback (`import-results-yahoo`) | Manual / Local | Company filings (partial coverage disclosed). |
| Manual | On demand | `workflow_dispatch` (Actions → Automated reports → Run workflow) | GitHub Actions | Choose `report_type` (`auto`/`morning`/`prelim`/`final`), optional `report_date`, `send_telegram`. `auto` resolves from the IST clock: `<12:00` morning, `<18:15` prelim, else final. |

The reports only **read** Neon plus public Yahoo Finance / RSS. They work from GitHub Actions even when the Mac is asleep — and if today's NSE EOD or flows were not ingested yet, the edition honestly shows those inputs as `Pending Update` instead of inventing them.

---

## 4. Handling Delayed 4 PM vs. 6:30 PM Exchange Data Honestly

Real-world Indian equity timing fact:
- Markets close at **15:30 IST**, **4 PM reports** are desired around **16:00–16:15 IST**, **official NSE Bhavcopy publishes around 18:00 IST**, and **provisional FII/DII publishes ~18:30–20:00 IST**.
- Therefore the **Post-Market Report** uses a **two-stage snapshot** (`report_v1.0`, as built):
  - **Stage 1 — `16:15 IST Preliminary` (`report_type = PRELIM`, status `PRELIMINARY`):** Uses Yahoo preliminary quotes for four indices (Nifty 50, Nifty Bank, India VIX, Nifty 500 — explicitly labelled preliminary) only while official NSE EOD for the session is absent, plus the Yahoo global snapshot and headline RSS; marks official Bhavcopy breadth, sector metrics, FII/DII cash and NSDL FPI for the session as **`Pending Update`** (never guesses them!). Once official EOD is already stored, the prelim skips Yahoo quotes.
  - **Stage 2 — `20:00 IST Final` (`report_type = FINAL`):** Re-assembles from the now-stored official inputs. Status `FINAL_VERIFIED` when no final-required input is missing; otherwise `FINAL_PARTIAL` (“Final Edition — Inputs Pending”) with every missing item listed in `missing_inputs_json` and marked `Pending Update` in its section. A later re-run after the Mac syncs creates a new immutable revision.

---

## 5. Automated Report Grounding Rules (`report_v1.0`, as built)

- **Strict Anti-Hallucination Rule:** Report sections are assembled deterministically from typed blocks (`paragraph`, `bullets`, `table`, `kpi_tiles`, `callout`, `sparkline`) fed strictly by validated SQL queries. **No LLM is used** — there is no AI narrative layer and no "Interpretation" prose; "Our read" callouts are deterministic data-derived calculations.
- **No Invented Narratives:** Quantitative bullets (e.g., *"Nifty 50 fell 0.96% to 25,280.40; 983 advanced vs. 1,621 declined"*) are produced purely by code from stored rows.
- **Immutable Revisions:** Each `reports` row stores `sections_json`, `missing_inputs_json`, `cover_json`, `global_snapshot_json`, `news_json`, `word_count`, `reading_minutes`, `content_hash` (SHA-256 of content with volatile `fetched_at`/`generated_at` stripped) and `formula_version = report_v1.0`. Regenerating the same `(report_type, report_date)` with an identical hash returns `NO_CHANGE` (no new row; `ingestion_runs` row logged). Changed content inserts `revision + 1` and flips `is_latest` on the older rows.
- **Three editions, 10 sections each:**
  - **Morning (`MORNING`, `08:30 IST Pre-Market`, report date = upcoming trading day, reference session = prior trading day):** Cover · Before the bell · The world · Nifty 50 · Money & sectors · India policy & macro · World news · Nifty 50 gainers/losers & today's results · Corporate deals, orders & promoter buys · Calendar.
  - **Prelim / Final (`PRELIM` / `FINAL`, `16:15 IST Preliminary` / `20:00 IST Final`, report date = session):** Cover · The close · The world · Markets · Sectors & flows · Companies · World & global cues · Economy & policy briefs · Companies & deals briefs · Upcoming dates & source attribution.
- **Missing Data Honesty:** Every missing input appends to `missing_inputs_json` (key, label, status `Pending Update` / `Unavailable`, detail, sections, `required_for_final`) and renders an explicit inline note (e.g., *"GIFT Nifty: Unavailable — no verified free real-time feed configured"*). By design today: final/prelim list 2 unavailable inputs (`corporate_deals_structured`, `corporate_calendar`); morning lists 5 (`gift_nifty`, `nifty_intraday`, `results_filed_today`, `corporate_deals`, `corporate_calendar`).
- **External Feeds Degrade Honestly:** Global snapshot = 9 indices + 6 commodities/FX via `yfinance`; on a failed live fetch the engine reuses the latest stored snapshot for up to **4 days**, clearly marked as fallback; older or absent snapshots are not used. RSS = 9 public feeds (RBI, SEBI, Business Standard ×3, Mint ×3, CNBC), max 8 items per feed, storing only title, link, publisher and timestamp — article text is never stored or reproduced. Feed failures mark those headline sections `Unavailable`.
- **Optional Telegram Push:** Configured by `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`; sent **only when a new revision is created** (`CREATED`), never on `NO_CHANGE`; `--no-telegram` suppresses it for local runs. Message links to the reader via `APP_BASE_URL`.
- **Freshness:** `dataset_freshness` row `reports` (display “Automated Reports (report_v1.0)”) is `Current` when there are no pending inputs and no missing final-required inputs, else `Latest Available`; `details_json` carries latest report id/type/date, status, revision, generation outcome, pending/unavailable/required-for-final counts, sections, word count, missing inputs and live report count.

---

## 5A. Market Data Study Pipeline (`study_v1.0`, Phase 6 — local Mac)

```
Nifty Indices 20Y OHLC API ─┐
                            ├─► alphadesk backfill-history ─► data/parquet/*.parquet (ZSTD) + research_manifest.json (bytes, sha256)
Yahoo Finance daily history ┘        (raw batch cache in data/raw/yahoo_history/)

data/parquet/ ─► DuckDB 2.0.1 views (equities, indices) ─► alphadesk run-studies ─► Postgres
   ├─ multibaggers  : rolling 5Y windows, non-overlapping 5×/10× episodes (top 250 rows stored)
   ├─ comebacks     : ≥90% drawdown → ≥5× trough rise + Stage 2 reclaim (120 rows + 6 case cards)
   ├─ data_points   : 7 deterministic chart cards per session, latest 10 sessions stored
   └─ themes        : 6 preset + custom theme_baskets → equal-weight YTD/1Y/3Y/5Y price returns
          │
          ├─► research_studies (18 snapshots: 1 + 1 + 10 + 6)   + ingestion_runs (generate_studies, source 389)
          └─► dataset_freshness.research_studies (Current if archive end ≤10d else Historical; warning_count 1)
                    │
                    ▼
            Next.js /market-data (4 tabs) ◄── POST/DELETE /api/research/themes ──► theme_baskets
```

- **Inputs:** official Nifty Indices 20Y OHLC for 33 core indices (160,744 rows, 2006-12-27 → 2026-12-24, 2.7 MB) and Yahoo Finance daily history for the 2,659 currently active NSE mainboard symbols (6,948,878 rows, 0 missing, 45 batches, 134.6 MB; `Close` split/bonus-adjusted, `Adj Close` stored as `adj_close`). Total archive 130.9 MB. **Survivorship-biased by construction** (delisted/merged/renamed absent) — disclosed on every study, in `caveats_text`, in freshness (`warning_count = 1`), and in `/methodology`.
- **Runner behaviour:** opens DuckDB views over the Parquet files, computes the four snapshots, upserts `research_studies` by `study_key` (`multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>`, `theme:<slug>`), deletes stale Data Point sessions beyond the latest 10 and snapshots for removed themes, logs `generate_studies` under `ALPHADESK_RESEARCH_ENGINE` (389). On exception it marks `research_studies` **Update Failed** without erasing existing snapshots.
- **Custom themes:** saved immediately to `theme_baskets` from the web UI (`POST /api/research/themes`, 2–30 valid active NSE symbols, name 3–60 chars); they show **Pending Update** until `run-studies` computes `theme:<slug>`. Presets cannot be replaced/deleted through the API. Deleting a custom theme removes its snapshot on the next run (the DELETE endpoint removes the snapshot immediately).
- **Constraints:** no LLM narration or forecasts; compact snapshots only (top 250 multibagger rows, 120 comeback rows, latest 10 Data Point sessions); the archive and runner are **not** in GitHub Actions; Vercel/Neon read only persisted snapshots.

---

## 6. Data Health Dashboard Specification

Minimal view ships in **Phase 1**; expanded alerts/quality rules ship in **Phase 7**. Displays:
- **Summary Strip:** Total datasets · `Current/Latest` · `Pending/Delayed` · `Update Failed` · Last catch-up run.
- **Dataset Matrix Table:** Dataset | Source | Class (A–E) | Expected Cadence | Latest Data Date | Last Success (IST) | Status Badge | Rows / Warnings. (15 keys after Phase 6, including `reports` and `research_studies`.)
- **Recent Job Log (50 runs):** Status, duration, rows in/upserted/rejected, error trace expandable (messages clamped at 4,000 chars).
- **Data Quality Warnings Panel:** Unverified `>35%` price jumps (potential unrecorded split/bonus), symbol/ISIN collisions, missing trading days in calendar, DB storage % of Neon 1 GB ceiling, FII/DII cash & NSDL FPI coverage, the **Report editions & missing inputs** panel, and the **Market Data archive & studies** panel (Parquet archive rows/bytes, DuckDB 2.0.1, snapshot counts, theme count, `research_studies` freshness).
