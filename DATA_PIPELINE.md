# CENTRAL DATA PIPELINE ARCHITECTURE

> **Pipeline Flow:** `DATA SOURCES → COLLECT → VALIDATE → CLEAN/ADJUST → PROCESS → STORE (HOT + COLD) → API/QUERY → DASHBOARDS & REPORTS`

---

## 1. Execution Topology (Solving the NSE Akamai Cloud Block)

Because NSE/BSE/Akamai routinely block AWS/GitHub Actions datacenter IPs (`HTTP 403`), we split execution honestly by network reliability:

| Runner | Location | Runs | Why |
|---|---|---|---|
| **Primary Ingestion + Ops Runner (instabox, Worker-woken)** | instabox box `box-6bb17e` (Frankfurt Linux VM, free plan, 20 GB persistent `/data`; egress reaches NSE/NSDL/Upstox/Yahoo) | Run by `ops/instabox/run_ingest.sh` on the box when the Worker POSTs to its public trigger. `task=intraday` every 5 min **09:15–15:30 IST** Mon–Fri: `alphadesk intraday-breadth` — one aggregate Upstox Market Quote v3 sample per slot (holidays/off-hours skipped by the engine). `task=daily` at **19:30 IST** Mon–Fri: `alphadesk daily --days 7` — NSE UDiFF Bhavcopy, `sec_bhavdata_full` delivery %, EQUITY_L, NSE index snapshot, corporate-action check, indicator/breadth/sector/fundamentals recompute. `task=flows` at **19:45 IST** Mon–Fri: `alphadesk sync-flows` — NSE FII/DII latest session, Upstox `NSE_CASH` latest ~30 sessions (token configured), new NSDL FPI fortnights, `flow_v1.0` recompute — then **`alphadesk alert-health`**: `ops_v1.0` checks + Telegram digest on new/changed issues. `task=desk` at **20:15 IST** Mon–Fri: `sync-deals --days 7`, `check-alerts`, `sync-concalls --days 45 --no-summaries`, `summarize-concalls --limit 40` (LLM summaries on the box). `task=weekly` Sat **06:00 IST**: `backup --keep 7`, `backfill-index-valuations --years 7`, `backfill-history --refresh`, `run-studies`. `task=prune` first Sun **09:00 IST**: `prune-db --vacuum`. | A free box **auto-pauses after 30 idle minutes** (and caps a run at 120 min, growing to 480), so a plain in-box cron would not fire; the Cloudflare Worker wakes it on schedule via a bearer-authenticated HTTPS port trigger (`trigger_server.py` on `127.0.0.1:8791`, systemd-managed) and the box idles back to sleep after the run. For the intraday window, 5-minute port requests count as use and keep extending the run (+120 min at ~5 min before the cap, up to 480 min), covering 09:15–15:30 before an idle pause at ~15:30 with no cooldown. Avoids Akamai bans at **$0/month**. `daily --days 7` gives catch-up on the next run. Manual remaining: AMFI / quarterly-results / FPI uploads, shareholding sync and catch-up/`--force` runs. Setup in `DEPLOYMENT.md` §3. |
| **Report Scheduler + Runner (Cloudflare Worker → GitHub Actions Free + instabox)** | Cloudflare edge + GitHub Actions + instabox | `workers/report-scheduler` (Cloudflare Worker `alphadesk-report-scheduler`, single Cron Trigger `*/5 * * * *` UTC, no-op outside the scheduled slots): at **08:30 IST** (`morning`), **16:15 IST** (`prelim`) and **20:00 IST** (`final`) Mon–Fri and **Sat 08:30 IST** (`weekly`) it calls GitHub `workflow_dispatch` for `.github/workflows/reports.yml` with the explicit IST `report_date` from `event.scheduledTime`; GitHub runs `alphadesk generate-report --type … --date …`. Native `schedule:` is removed (scheduled runs arrived 6–10 h late in Dec 2026). At **09:15–15:30 every 5 min** Mon–Fri it POSTs `{task:"intraday"}`; at **19:30 / 19:45 / 20:15 IST** Mon–Fri `{task:"daily"|"flows"|"desk"}`; Sat **06:00 IST** `{task:"weekly"}`; first Sun **09:00 IST** `{task:"prune"}`. The engine fetches the Yahoo global snapshot (9 indices + 6 commodities/FX), Yahoo preliminary index quotes (prelim only, when official EOD is absent) and RSS headlines (9 feeds, title/link/publisher/timestamp only). Optional Telegram push on new revisions. `workflow_dispatch` accepts `report_type` (`auto`/`morning`/`prelim`/`final`/`weekly`), `report_date`, `send_telegram`. | Reports never touch Akamai-blocked NSE endpoints; they read Neon plus Yahoo/RSS and run reliably without any local machine. When ingestion has not stored session EOD or flows yet, editions honestly show `Pending Update` / `Final Edition — Inputs Pending` instead of inventing numbers. Weekly wrap normalises Saturday to Friday's last session. |

Required Actions secret: `DATABASE_URL`. Optional secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `UPSTOX_ANALYTICS_TOKEN`. Optional variable: `APP_BASE_URL` (used for Telegram links). Deployment steps are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## 2. Standard Ingestion Job Contract (Every Collector Follows This)

1. **Holiday & Session Gate (`Asia/Kolkata`):** Query `market_calendar`. If weekend or exchange holiday (e.g., Diwali, Holi, Republic Day), log `SKIPPED_HOLIDAY` and exit cleanly without generating bogus trading-day reports or failure alerts! (Report editions do the same: a weekend/holiday date writes no `reports` row and no freshness update.)
2. **Source Identification & Run Start:** Insert `ingestion_runs` row with `status='RUNNING'`, `source_id`, `target_date`, `started_at`. Report jobs log as `REPORT_MORNING` / `REPORT_PRELIM` / `REPORT_FINAL` under source `ALPHADESK_REPORT_ENGINE` (165); Phase 6 studies log as `generate_studies` under source `ALPHADESK_RESEARCH_ENGINE` (389); Phase 7 ops log as `health_alert` / `backup` under source `ALPHADESK_OPS` (522).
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
| `08:30` | NSE trading days | `generate-report --type morning` (Worker dispatches at 03:00 UTC) | Cloudflare Worker → GitHub Actions | Holiday-gated. Report date = upcoming trading day; `reference_session` = prior trading session. 10 sections; uses stored prior EOD + Yahoo global snapshot + RSS. Missing-by-design inputs listed `Unavailable`. |
| `16:15` | NSE trading days | `generate-report --type prelim` (Worker dispatches at 10:45 UTC) | Cloudflare Worker → GitHub Actions | Holiday-gated. Uses Yahoo preliminary quotes (Nifty 50, Nifty Bank, India VIX, Nifty 500) only when official NSE EOD is not yet stored; official breadth/flows marked `Pending Update` until stored. Status `PRELIMINARY`. |
| `19:30` | NSE trading days | `alphadesk daily --days 7` (Worker POSTs `task=daily`) | Cloudflare Worker → instabox | NSE EOD Bhavcopy + delivery + index snapshot + recompute. Defers today's session until after the NSE publish window and retries missed days via the 7-day lookback. Trigger returns `202` immediately; engine runs in background with `flock`. |
| `19:45` | NSE trading days | `alphadesk sync-flows` then `alphadesk alert-health` (Worker POSTs `task=flows`) | Cloudflare Worker → instabox | NSE FII/DII latest session + Upstox `NSE_CASH` latest ~30 sessions (token configured) + any newly published NSDL FPI fortnight + `flow_v1.0` derivatives. Never blends `CASH_PROVISIONAL` and `NSE_CASH`. Then `ops_v1.0` health evaluation; sends a Telegram digest **only when the issue fingerprint is new/changed** (one recovery message when a previously-alerted issue clears). `--dry-run`, `--force`, `--no-telegram`; state in `dataset_freshness.ops_health`. Logs in `/data/home/alphadesk/logs/ingest-YYYY-MM-DD.log`. |
| `20:00` | NSE trading days | `generate-report --type final` (Worker dispatches at 14:30 UTC) | Cloudflare Worker → GitHub Actions | Holiday-gated. `FINAL_VERIFIED` when all final-required inputs are stored, else `FINAL_PARTIAL` (“Final Edition — Inputs Pending”). Optional local catch-up returns `NO_CHANGE` if unchanged or creates revision `n+1` if flows/EOD arrived between runs. |
| `20:15` | NSE trading days | `alphadesk sync-deals --days 7`, `alphadesk check-alerts`, `alphadesk sync-concalls --days 45 --no-summaries`, `alphadesk summarize-concalls --limit 40` (Worker POSTs `task=desk`) | Cloudflare Worker → instabox | Bulk/block deals, user threshold alerts, con-call announcements/metadata, and LLM summaries for new transcripts using the box's Gemini key. Runs after the 20:00 final report. |
| Sat `06:00` | Weekly | `alphadesk backup --keep 7`; `backfill-index-valuations --years 7`; `backfill-history --refresh`; `run-studies` (Worker POSTs `task=weekly`) | Cloudflare Worker → instabox | Portable gzip JSONL backup written to the box `data/backups/` (keep 7, logs `backup`, updates `ops_backups`); weekly NSE `ind_close_all` archive refresh (`index_valuation_history`, idempotent upsert); 20Y Parquet archive rebuild (33 indices + 2,659 active stocks) then `research_studies` snapshots (Multibaggers, Comebacks, latest 10 Data Point sessions, Themes). No off-site sync. |
| Sat `08:30` | Weekly | `generate-report --type weekly` (Worker dispatches `workflow_dispatch`) | Cloudflare Worker → GitHub Actions | Weekly wrap report; the engine normalises Saturday's date to Friday's last trading session; Telegram push on new revision. |
| Sun `09:00` (1st only) | Monthly | `alphadesk prune-db --vacuum` (Worker POSTs `task=prune`) | Cloudflare Worker → instabox | Retention on the large tables + `VACUUM (ANALYZE)`; logs a `prune_db` run. |
| Fortnightly (1st–15th & 16th–end, with lag) | NSDL release | `backfill-fpi-sectors` (also picked up by `sync-flows`) | Manual | NSDL FPI sector pages, 23-sector taxonomy from 30 Apr 2022; manual CSV/XLSX/saved-HTML fallback `import-fpi-sectors`. |
| Every 5 min `09:15–15:30` | NSE trading days | `alphadesk intraday-breadth` (Worker POSTs `task=intraday`) | Cloudflare Worker → instabox | Phase 8 `intraday_v1.0`: Upstox Market Quote v3 aggregate sample per 5-min slot, guards in §5C. 5-minute port requests keep the box alive through the session; engine skips holidays/off-hours; `flock` skips a slot if another task is still running. |
| On demand / after `desk` | Scheduled when new transcripts appear | `alphadesk summarize-concalls --limit 40` | instabox `desk` (or Mac manual) | LLM summaries/upgrades for new transcripts; the box `.env` holds `GEMINI_API_KEY`/`LLM_PROVIDER`/`LLM_MODEL` and `desk` runs it after `sync-concalls`. Backlog as of 2027-01-01: 0 (295/295 transcripts summarised). |
| On demand / next weekly run | Manual / next Sat | `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` | Local Mac or instabox `weekly` | Computes custom themes saved from `/market-data?tab=themes` (they show **Pending Update** until the next `run-studies`, or run the skip command immediately). |
| On demand | Manual | `alphadesk sync-shareholding`, AMFI / quarterly-results / FPI uploads, `backfill-fpi-sectors` | Manual (Mac) | Quarterly/slow-cadence or company-specific inputs; not scheduled. |
| Jan & Jul | Half-yearly | AMFI Large/Mid/Small Excel import + index constituent refresh | Manual upload + script | AMFI release. |
| Seasonal | Quarterly / Weekly | Manual results CSV/Excel import + Yahoo fallback (`import-results-yahoo`) | Manual / Local | Company filings (partial coverage disclosed). |
| Manual | On demand | `workflow_dispatch` (Actions → Automated reports → Run workflow) | GitHub Actions | Choose `report_type` (`auto`/`morning`/`prelim`/`final`/`weekly`), optional `report_date`, `send_telegram`. `auto` resolves from the IST clock: `<12:00` morning, `<18:15` prelim, else final. |

Report + ingestion + ops clock: the Cloudflare Worker `workers/report-scheduler` has one Cron Trigger `*/5 * * * *` UTC (Cloudflare Workers Free allows 5 triggers per account; other Workers already use 4). Every tick is a no-op except:
- Mon–Fri 03:00 / 10:45 / 14:30 UTC = **08:30 / 16:15 / 20:00 IST** → report `workflow_dispatch` (morning / prelim / final);
- Sat 03:00 UTC = **08:30 IST** → report `workflow_dispatch` (weekly);
- Mon–Fri 03:45–10:00 UTC = **09:15–15:30 IST every 5 min** → instabox trigger `POST /run` with `task=intraday`;
- Mon–Fri 14:00 / 14:15 / 14:45 UTC = **19:30 / 19:45 / 20:15 IST** → instabox trigger `POST /run` with `task=daily|flows|desk` (bearer token, retries on 408/429/5xx/network);
- Sat 00:30 UTC = **06:00 IST** → instabox `task=weekly`;
- first Sunday 03:30 UTC = **09:00 IST** → instabox `task=prune`.

The IST date is derived from `event.scheduledTime`, so a late invocation cannot roll the day. `reports.yml` is `workflow_dispatch`-only (native `schedule:` removed because GitHub Actions cron ran 6–10 h late in Dec 2026). The instabox free box auto-pauses when idle, so its HTTP trigger on `127.0.0.1:8791` (published as `https://8791-agq6lz22mhvmamgd4tfvtvmoce.instabox.tech`) is woken by the Worker's request; `run_ingest.sh` uses `flock` so overlapping triggers cannot double-run (e.g. if a Saturday `weekly` run overlaps another wake).

The reports only **read** Neon plus public Yahoo Finance / RSS. They work from GitHub Actions even without any local machine — and if today's NSE EOD or flows were not ingested yet, the edition honestly shows those inputs as `Pending Update` instead of inventing them.

---

## 4. Handling Delayed 4 PM vs. 6:30 PM Exchange Data Honestly

Real-world Indian equity timing fact:
- Markets close at **15:30 IST**, **4 PM reports** are desired around **16:00–16:15 IST**, **official NSE Bhavcopy publishes around 18:00 IST**, and **provisional FII/DII publishes ~18:30–20:00 IST**.
- Therefore the **Post-Market Report** uses a **two-stage snapshot** (`report_v1.0`, as built):
  - **Stage 1 — `16:15 IST Preliminary` (`report_type = PRELIM`, status `PRELIMINARY`):** Uses Yahoo preliminary quotes for four indices (Nifty 50, Nifty Bank, India VIX, Nifty 500 — explicitly labelled preliminary) only while official NSE EOD for the session is absent, plus the Yahoo global snapshot and headline RSS; marks official Bhavcopy breadth, sector metrics, FII/DII cash and NSDL FPI for the session as **`Pending Update`** (never guesses them!). Once official EOD is already stored, the prelim skips Yahoo quotes.
  - **Stage 2 — `20:00 IST Final` (`report_type = FINAL`):** Re-assembles from the now-stored official inputs. Status `FINAL_VERIFIED` when no final-required input is missing; otherwise `FINAL_PARTIAL` (“Final Edition — Inputs Pending”) with every missing item listed in `missing_inputs_json` and marked `Pending Update` in its section. A later re-run after the box has ingested EOD/flows creates a new immutable revision.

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

## 5A. Market Data Study Pipeline (`study_v1.0`, Phase 6 — scheduled weekly on instabox)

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
- **Scheduling note:** `backfill-history --refresh` + `run-studies` run weekly in the instabox `weekly` task (Sat 06:00 IST) and rebuild the archive at `/data/home/alphadesk/data/parquet`; custom themes are computed on the next weekly run unless run immediately with the skip flags.

---

## 5B. Operations Pipeline (`ops_v1.0`, Phase 7 — `alert-health` + `backup` scheduled on instabox)

```
dataset_freshness (incl. ops_*) + ingestion_runs + corporate_actions + pg_database_size + ops_backups
        │
        ▼
alphadesk alert-health ──► evaluate_health()  ──► issues[] + severity + SHA-256 fingerprint + metrics
        │                        │
        │                        ├─ no issues / unchanged fingerprint ──► update ops_health only (no message)
        │                        ├─ new/changed issues ──► Telegram digest (plain text, ≤3,500 chars) + record fingerprint
        │                        └─ previously alerted, now OK ──► one recovery (“all clear”) message
        ▼
ops_health freshness row (status Current / Delayed / Update Failed from severity) + ingestion_runs (health_alert, source 522)
        │
        ▼
/data-health “Operations · ops_v1.0” panel ◄── ops_backups freshness row ◄── alphadesk backup (Sat 06:00 IST instabox `weekly`; still manual-runnable)
                                                    │
                                                    └─► data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz on the runner (box: /data/home/alphadesk/data/backups/; keep 7, git-ignored)
                                                          restore: alphadesk restore <file> [--replace --yes]
```

- **Checks (`evaluate_health`, no writes):** (1) freshness `Update Failed` → critical, `Pending Update`/`Delayed`/`Unavailable` → warn (excludes `ops_*`); (2) expected NSE session from `market_calendar` after `eod_expected_after_ist` 19:00 IST missing from `daily_prices` → critical `eod_missing`, plus stale indicators / breadth / FII-DII cash vs. latest EOD → warn; (3) `FAILED` and `PARTIAL`/`MISSING_SOURCE` runs in `ingestion_runs` within `failed_run_lookback_hours` 24; (4) new unverified price-jump anomalies (`ANOMALY_REVIEW`) in the last 7 days; (5) DB size vs 1,024 MB — warn at `db_alert_pct` 80%, critical at `db_critical_pct` 90%; (6) backup missing or older than `backup_max_age_days` 8 (`ops_backups`); (7) informational watchlist/journal counts.
- **Dedupe & retry:** the fingerprint is stored in `ops_health.details_json` (`last_alert_fingerprint`); identical issues are not re-sent, `--force` re-sends, a failed Telegram delivery records `last_alert_error` and leaves the fingerprint retryable. `--no-telegram` saves state without sending; `--dry-run` writes nothing.
- **Backup (`backup_database`):** streams every `public` table in FK-safe order as gzip JSON Lines (`_header` with table/column order, `{"t": table, "r": [...]}` lines, `_footer` with row counts, total rows, SHA-256, bytes). Prunes to the last `backup_keep` 7 archives in the output directory, logs a `backup` run and upserts `ops_backups` (`Current` on success, `Update Failed` on exception with the previous good archive metadata preserved). Runner-local (box `/data/home/alphadesk/data/backups/` or Mac `data/backups/`; scheduled in the box `weekly` task), unencrypted, no remote sync.
- **Restore (`restore_backup`):** validates header, streams into one transaction, `ON CONFLICT DO NOTHING` additive by default or deletes archive tables child-first with `--replace`, then resets Postgres serial sequences. Tested on SQLite in `tests/test_phase7_ops.py`; **never run against live Neon**.
- **Phase 8 additions (built):** optional **intraday breadth** (`intraday_v1.0`, `alphadesk intraday-breadth`) and saved custom-screener presets (`screener_presets`; see `## 5C`).
- **Phase 9 additions (built, merged 2026-12-30 & live):** **index valuation archive** (`index_val_v1.0`, `alphadesk backfill-index-valuations` → `index_valuation_history`, freshness `index_valuations`; see `## 5D`) and expanded Yahoo quarterly results (`import-results-yahoo --min-at20 1 --limit 3000 --skip-existing` + `recompute-fundamentals`).

---

## 5C. Intraday Breadth Pipeline (`intraday_v1.0`, Phase 8 — scheduled on instabox during market hours)

```
Upstox Market Quote v3 (Bearer UPSTOX_ANALYTICS_TOKEN, batches of 500 NSE_EQ|ISIN keys, 6 batches for 2,659 stocks)
        │  every 5 min during 09:15–15:30 IST, Mon–Fri trading days (Worker POSTs task=intraday to instabox)
        ▼
alphadesk intraday-breadth  ──► market_calendar + IST clock guards ──► clean skip before 09:15 / at/after 15:35 (no DB writes)
        │
        ├─ missing token → dataset_freshness.intraday_breadth = Unavailable (note), no ingestion-run row
        ├─ fetch error / zero coverage → run FAILED + freshness Update Failed
        ├─ coverage < 80% → run PARTIAL, sample rejected, Update Failed
        ├─ ranged stocks < 100 → SKIPPED_WARMUP, no DB writes
        └─ success → one aggregate row upserted into intraday_breadth_snapshots (UNIQUE trade_date, snapshot_at, universe)
                     run SUCCESS under source 777 ALPHADESK_INTRADAY_ENGINE; freshness Current (/breadth, /data-health)
```

- **Universe (`NSE_MAIN`):** active NSE mainboard non-ETF/REIT stocks with an ISIN, series `EQ` + `BE` + `BZ` — **2,659 stocks** live. Each quote is matched strictly by `instrument_token` (`NSE_EQ|<ISIN>`), never by response array/key order.
- **Definitions (`intraday_v1.0`):** covered = `last_price > 0` and `prev_close > 0`; advances/declines/unchanged compare LTP with **`prev_close_price`**; ranged = `high > low > 0`; `range_pos = clamp((LTP − low) ÷ (high − low), 0, 1)`; near high `≥ 0.80`, near low `≤ 0.20`, else mid. Flat/no-range stocks count in advances/declines but are excluded from range measures. `pct_near_high` / `pct_near_low` divide by ranged stocks, `pct_advancing` / `avg_change_pct` by covered, `avg_range_pos` by ranged; zero denominators are `null`.
- **Slot & guards:** slot = IST 5-minute floor from `09:15` to `15:30` (runs with IST time `< 15:35` map to the current slot; a `--force` run after the close stores final quotes into the `15:30` slot of the same trading day). Non-trading day, before `09:15`, or at/after `15:35` without `--force` → clean skip (`SKIPPED_OUTSIDE_SESSION`/holiday) with **no DB writes, no run row, no freshness change**. `--dry-run` bypasses time guards, writes nothing and prints what would be stored. `--loop --interval N` is an optional foreground loop; the instabox schedule is the automatic runner.
- **CLI:** `alphadesk intraday-breadth [--dry-run] [--force] [--loop] [--interval N]`; exit 1 only on `FAILED`. Automatic schedule: Worker → instabox `run_ingest.sh intraday` every 5 min Mon–Fri 09:15–15:30 IST. The engine runs `flock`-guarded via the box runner; if another task overlaps, that slot is skipped (absent, never guessed). Manual `--dry-run`/`--force` remain available; see `DEPLOYMENT.md` §3C.
- **Storage:** aggregate only — one row per slot, never per-stock ticks (~75 slots/day × ~250 sessions/yr ≈ 18,750 rows/yr ≈ a few MB/yr on the 1 GB Neon tier). Idempotent upsert on `(trade_date, snapshot_at, universe)`.
- **Freshness & health:** key `intraday_breadth` (“Intraday Breadth (intraday_v1.0)”, cadence “Trading days every 5 min, 09:15–15:30 IST (scheduled on instabox)”) is created by the first stored sample; no row exists until then. `ops/health.py` is unchanged — once a row exists, its existing freshness-status check flags `Unavailable` / `Update Failed` and `Data Health` notes it.
- **Web:** `/breadth` renders `IntradayBreadthSection` (chart of `% near day high`, `% near day low`, `% advancing`; 5 stat tiles; recent samples table; honest no-table / no-samples / issue states) from `getIntradayBreadth()`; `/api/breadth` includes an `intraday` payload; `/data-health` adds **Saved screener presets** and **Intraday breadth samples** tiles.
- **Saved screener presets (Phase 8):** `screener_presets` + `/api/screener-presets` (`GET`/`POST`) and `/api/screener-presets/[id]` (`PATCH`/`DELETE`) + `SavedPresets.tsx` UI on `/screeners`. Stores only the 10-filter set (max 50, name ≤ 80, unique case-insensitively, ≥ 1 active filter, sector must exist); apply reopens the custom screen via URL params and recomputes from the latest stored EOD data.

---

## 5D. Index Valuation Archive (`index_val_v1.0`, Phase 9 — refreshed weekly on instabox)

- **Purpose:** weekly NSE P/E/P/B/dividend-yield snapshots for every tracked index, used only for the 7-year P/E percentile band on `/sectors?tab=indices` and `/indices/<slug>`. Stored in `index_valuation_history` (PK `index_id, trade_date`; `close`, `pct_change`, `pe_ratio`, `pb_ratio`, `div_yield`, `source_id`); **`index_daily` is never modified** (it keeps the latest `ind_close_all` snapshot).
- **Source & sampling:** NSE public dated archive `ind_close_all_DDMMYYYY.csv` → source `NSE_INDICES_ARCHIVE` (id 3, no new source registered). `weekly_sample_dates(start, end)` picks one sample per ISO week — Friday, or the last weekday of a short week. `backfill_index_valuations` fetches each dated file; if missing/404 it walks back up to 5 weekdays; tracked `indices` only; upserts on `(index_id, trade_date)`.
- **CLI:** `alphadesk backfill-index-valuations [--years 7] [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--no-init]`. Logs a `backfill_index_valuations` run and writes freshness key **`index_valuations`** (“NSE Index Valuation History (weekly archive)”, status `Historical`, cadence “Weekly samples, one-time 7Y backfill”).
- **Live state:** 365 weekly samples fetched, 0 missing, **40,238 rows** upserted — 169 indices, 2020-01-03 → 2026-12-24, **32,581 rows with P/E**; 111 indices have ≥104 weekly P/E samples (enough for a band), 120 have ≥52, 146 have any P/E.
- **Band rule (`index_val_v1.0`):** percentile = share of the index's own weekly P/E samples in the trailing 7 years ending at its latest valuation date that sit below the latest P/E (ties count half) × 100. Bands: Cheap ≤ 20, Below usual 20–40, Usual 40–60, Above usual 60–80, Expensive > 80. **Minimum 104 samples** (~2 years), otherwise “—”. Relative richness only, not a forecast; P/B and yield history are not banded.
- **Refresh:** the instabox `weekly` task runs `alphadesk backfill-index-valuations --years 7` every Saturday at 06:00 IST (idempotent). It can also be re-run manually on the Mac; see `DEPLOYMENT.md` §3D.
- **Web:** `/sectors?tab=indices` band column + sort + “7Y P/E bands available” tile + `/indices/<slug>` detail (P/E history chart via `IndexPeChart`, thresholds, returns, 52W closing range, constituents for 6 broad indices, linked sectors). Sector detail is `/sectors?name=…`; shift API is `GET /api/sectors/shift?benchmark&since`.
- **Not built:** 69 industry groups (only 22 NSE industry sectors stored), P/B or yield history, big deals / FII shareholding screens, news, concalls, IPO calendar, portal.

---

## 6. Data Health Dashboard Specification

Minimal view shipped in **Phase 1**; expanded alerts/quality rules shipped in **Phase 7**. Displays:
- **Summary Strip:** Total datasets · `Current/Latest` · `Pending/Delayed` · `Update Failed` · Last catch-up run.
- **Dataset Matrix Table:** Dataset | Source | Class (A–E) | Expected Cadence | Latest Data Date | Last Success (IST) | Status Badge | Rows / Warnings. (**18 keys** after Phase 9 — 17 after Phase 8 plus `index_valuations`; the `intraday_breadth` row appears once the scheduled intraday job has stored its first sample (live since 2027-01-01) — including `reports`, `research_studies`, `ops_health`, `ops_backups`; `ops_*` rows carry explanatory notes.)
- **Recent Job Log (50 runs):** Status, duration, rows in/upserted/rejected, error trace expandable (messages clamped at 4,000 chars).
- **Data Quality Warnings Panel:** Unverified `>35%` price jumps (potential unrecorded split/bonus), symbol/ISIN collisions, missing trading days in calendar, DB storage % of Neon 1 GB ceiling, FII/DII cash & NSDL FPI coverage, the **Report editions & missing inputs** panel, the **Market Data archive & studies** panel (Parquet archive rows/bytes, DuckDB 2.0.1, snapshot counts, theme count, `research_studies` freshness), and the **Operations · ops_v1.0** panel: health digest status/severity + checked time + issue list (from the last `alert-health` run), Telegram configured state, latest backup archive card (file, created, age in days, size, rows, tables, SHA-256, retention, remote sync off, restore command), personal workspace counts (`watchlists`, `journal_entries` with links to `/watchlist` and `/journal`), and a “What triggers a Telegram alert” callout. The panel reads stored freshness state only — it never runs checks live on page render.
- **Payload stats** include `watchlists` and `journal_entries` row counts.
