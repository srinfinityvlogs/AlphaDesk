# AlphaDesk — Deployment & Scheduling Guide

Phase 5 moves AlphaDesk from "runs on the Mac" to a **$0/month hosted setup**; Phase 6 adds the **local-only 20-year Parquet/DuckDB study layer** whose compact results are persisted to Neon.

| Piece | Where it runs | Free tier | Role |
|---|---|---|---|
| Postgres | **Neon** (`dry-surf-96033740`, Postgres 18.7) | 1 GB storage | Single shared database for the engine and the web app |
| Source + scheduler | **GitHub** + **GitHub Actions** | 2,000 min/month private (unlimited public) | Version control + runs the three report editions on time |
| Web app | **Vercel** (Next.js 15) — Cloudflare Pages optional | Hobby plan | Serves the dashboard, market data studies, reports archive/reader and JSON APIs |
| Report writer | **`alphadesk generate-report`** in Actions | — | Deterministic Python engine; writes immutable rows to Neon |
| NSE EOD ingestion | **Your Mac** (`launchd`) | — | NSE blocks datacenter IPs, so daily NSE fetches must come from a residential connection |
| Phase 6 archive & studies | **Your Mac** (manual / local schedule) | — | 130.9 MB ZSTD Parquet archive is local-only; `run-studies` writes compact snapshots to Neon `research_studies` / `theme_baskets` |

```
 Mac (launchd ~19:00 IST)                    GitHub Actions (UTC cron)                     Vercel
 ─────────────────────────                   ─────────────────────────                     ──────
 alphadesk daily        ──►  Neon Postgres  ◄── alphadesk generate-report ──►  Neon  ──►  Next.js web
 alphadesk sync-flows   ──►  (one database)      08:30 / 16:15 / 20:00 IST               / /reports / /market-data / /api/*
 alphadesk backfill-history → local Parquet       (also fetches Yahoo + RSS)
 alphadesk run-studies  ──►  Neon research_studies snapshots
```

The reports only **read** Neon plus public Yahoo Finance / RSS. They therefore work from GitHub
Actions even when the Mac is asleep — and if today's NSE EOD was not ingested yet, the edition
honestly shows those inputs as `Pending Update` instead of inventing them. Phase 6 studies are
computed **on the Mac** (the Parquet archive is not in Git or Actions); the web app reads only the
persisted Neon snapshots.

---

## 1. What's already in the repo

| Path | Purpose |
|---|---|
| `.github/workflows/reports.yml` | Scheduled report generation (3 weekday crons + manual dispatch). **Only workflow** — Phase 6 archive/studies are local-Mac only |
| `.env.example` | Every environment variable with notes |
| `engine/pyproject.toml` | Engine package installed in Actions with `pip install -e ./engine` |
| `engine/alphadesk/research/` | Phase 6 `study_v1.0` archive builder (`backfill-history`) + DuckDB 2.0.1 study runner (`run-studies`) |
| `web/` | Next.js 15 App Router app, deployed as-is on Vercel |
| `data/parquet/` | Local 20Y ZSTD Parquet archive (130.9 MB: 33 index histories + 2,659 active stocks + manifest) — git-ignored, **not deployed** |
| `.gitignore` | Excludes `.env`, `.env.local`, `engine/.venv`, `web/node_modules`, `web/.next`, `data/raw`, **`data/parquet`**, logs |

**Never commit** `.env` (root) or `web/.env.local`. Only `.env.example` belongs in Git.

---

## 2. One-time setup

### 2.1 Put the code on GitHub

The project is not a git repository yet. From the project root:

```bash
cd "/Users/travelandfood/Desktop/Alpha Project"
git init -b main
git add -A
git status                 # confirm .env / web/.env.local / .venv / node_modules are NOT staged
git commit -m "AlphaDesk Phase 6: automated reports + market data studies"
```

Create an **empty private repository** on GitHub (no README, no .gitignore), then:

```bash
git remote add origin https://github.com/<you>/alphadesk.git
git push -u origin main
```

> Check `git status` before committing: if `.env` or `web/.env.local` ever appears, stop and fix
> `.gitignore`.

### 2.2 GitHub repository secrets and variables

In the GitHub repo: **Settings → Secrets and variables → Actions**.

| Kind | Name | Required | Value |
|---|---|---|---|
| Secret | `DATABASE_URL` | Yes | Neon connection string (`postgresql://...neondb?sslmode=require`) |
| Secret | `TELEGRAM_BOT_TOKEN` | No | From `@BotFather` — enables report pushes |
| Secret | `TELEGRAM_CHAT_ID` | No | Your chat id (see §6) |
| Secret | `UPSTOX_ANALYTICS_TOKEN` | No | Optional — `sync-flows` runs locally on the Mac, where the token is already in `.env`; only add to Actions if you ever trigger flows sync from the cloud |
| Variable | `APP_BASE_URL` | No | Public web URL, e.g. `https://alphadesk.vercel.app` (used for Telegram links) |

`DATABASE_URL` is the same string as in your local root `.env`. The workflow fails fast with a
clear message if it is missing.

### 2.3 Check the workflow

1. **Actions → Automated reports → Run workflow**.
2. Choose `report_type = morning` (or `auto`), leave `report_date` empty, `send_telegram = false`.
3. The run should install the engine, resolve the edition, run `alphadesk generate-report`, and
   print the outcome (`status: CREATED` or `NO_CHANGE`, plus word count, revision, missing inputs).
4. Re-running the same type/date immediately is a **no-op** (`NO_CHANGE`) because the content hash
   is unchanged — that is the immutability guarantee working.

Schedule (all weekdays, IST = UTC+5:30):

| Edition | IST | UTC cron in `reports.yml` | `report_type` |
|---|---|---|---|
| Morning pre-market | 08:30 | `0 3 * * 1-5` | `morning` |
| Preliminary post-market | 16:15 | `45 10 * * 1-5` | `prelim` |
| Final post-market | 20:00 | `30 14 * * 1-5` | `final` |

The engine checks `market_calendar`; weekends and NSE holidays are skipped cleanly (no empty rows).
By default every new revision with `send_telegram` enabled sends a Telegram summary only if both
Telegram secrets are configured.

> GitHub cron can be delayed by a few minutes at busy times; that is fine. The slot label inside
> the report is fixed (`08:30 IST Pre-Market`, `16:15 IST Preliminary`, `20:00 IST Final`).

### 2.4 Deploy the web app on Vercel (recommended)

1. **vercel.com → Add New → Project → Import** your GitHub repo.
2. Configure:
   - **Root Directory**: `web`
   - **Framework Preset**: Next.js (auto-detected)
   - **Build Command**: `npm run build` (default)
   - **Install Command**: `npm install` (default)
   - **Node.js Version**: 20.x or 22.x
3. **Environment Variables** (Production + Preview):
   - `DATABASE_URL` = the same Neon connection string.
4. **Deploy**. Vercel gives you a URL such as `https://alphadesk.vercel.app`.
5. Optionally set the GitHub variable `APP_BASE_URL` to that URL and redeploy if you change it.
6. Optional: **Settings → Domains** to attach a custom domain.

> **Next.js version floor:** keep `web/package.json` on **`next` ≥ `15.5.31`** (the latest 15.5 backport).
> Vercel blocks deploys of Next.js versions affected by CVE-2025-66478 at the deploy gate (“Vulnerable
> version of Next.js detected”); the repo was moved from `15.5.0` to `15.5.31` on 2026-12-28. `sharp`
> is resolved via `npm audit fix` at `0.35.6`; the only remaining `npm audit` note is Next's internal
> build-time `postcss@8.4.31`, which would need the Next.js 16 major upgrade to clear.

Notes:
- All data pages (`/`, `/reports`, `/reports/[id]`, `/data-health`, APIs …) are dynamic
  (`export const dynamic = "force-dynamic"`) and read Neon per request, so new report editions
  appear immediately without a rebuild.
- `pg` is kept external in `next.config.ts` (`serverExternalPackages: ["pg"]`) — do not remove
  that or TCP connections to Neon can break in the bundle.
- Serverless function regions: pick the Vercel region closest to your Neon project region (shown
  in the Neon console) for the lowest latency.

#### Cloudflare alternative (optional)

Cloudflare is not required. If you prefer it, use the OpenNext Cloudflare adapter in `web/`:

```bash
cd web
npm install --save-dev @opennextjs/cloudflare wrangler
npx opennextjs-cloudflare build
npx opennextjs-cloudflare deploy
```

Add a `wrangler.jsonc` with `nodejs_compat` compatibility flag, set `DATABASE_URL` as a Worker
secret, and keep the `pg` package external. The Next.js 15 + `pg` stack is exercised daily on
Vercel; treat Cloudflare as an alternate host you maintain yourself. GitHub Actions + Neon stay the
same either way.

### 2.5 Set `web/.env.local` locally (development)

```bash
cd web
cp .env.example .env.local   # if present, otherwise create it
# set DATABASE_URL=<same Neon string>
```

Run locally with `npm run dev` or `npm run build && npm run start -- -p 3100`.

---

## 3. Local Mac: NSE ingestion before the 20:00 final

NSE's Akamai edge returns 403 to cloud/datacenter IPs, so **NSE EOD data must be ingested from
your Mac** (or any residential connection). The reports do not fail when it's missing — the
16:15 preliminary uses Yahoo preliminary index quotes for four indices, and the 20:00 final
becomes `Final Edition — Inputs Pending` with the missing items listed — but for a clean
`Final Verified` edition the EOD should already be in Neon before 20:00 IST.

The repository ships a `launchd` template that runs `alphadesk daily` at **19:00 local time**
Monday–Friday (see README “Automatic (macOS launchd)”). Add flows to the same evening so
FII/DII and NSDL FPI are fresh before the final:

```cron
# crontab -e  (macOS timezone must be Asia/Kolkata)
30 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk daily >> ../data/daily_cron.log 2>&1
45 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk sync-flows >> ../data/flows_cron.log 2>&1
```

(If you prefer `launchd`, duplicate the existing plist with a second `StartCalendarInterval` at
19:45 running `sync-flows`.) `daily` is safe to run earlier too: it defers today's session until
after the NSE publish window and catches up missed evenings with its 7-day lookback.

Optional belt-and-braces: add a local 19:50 IST `alphadesk generate-report --type final` — the
20:00 GitHub Action will then simply return `NO_CHANGE` if nothing changed, or create revision 2
if flows arrived between the two runs.

---

## 3A. Phase 6 on the Mac: 20-year archive & study runner (not in GitHub Actions)

The Phase 6 ZSTD Parquet archive (`data/parquet/`, **130.9 MB**, git-ignored) and the DuckDB 2.0.1
study runner live only on this Mac. Neon/Vercel read the compact `research_studies` snapshots
(18 rows: 1 Multibaggers, 1 Comebacks, 10 Data Points, 6 Themes) and `theme_baskets` (6 presets).

**One-time archive build (already done 2026-12-27):**

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk backfill-history          # 33 indices (160,744 rows) + 2,659 stocks (6,948,878 rows), 45 Yahoo batches
```

- Raw Yahoo batches are cached under `data/raw/yahoo_history/`; re-running reuses caches (pass
  `--refresh` to refetch). `--years 20`, `--end YYYY-MM-DD`, `--limit N`, `--batch-size N`,
  `--skip-indices`, `--skip-equities` are available. The equity universe is the **current active
  NSE mainboard list** → survivorship-biased by construction; disclosed on every study page.
- `research_manifest.json` records byte sizes, SHA-256, row/symbol counts and `built_at`.

**Compute / refresh studies (after any archive refresh):**

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk run-studies
# themes only (fast — use after saving, replacing or deleting a custom theme in /market-data):
.venv/bin/alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points
```

- Writes `study_key` rows `multibaggers`, `comebacks`, `data_points:<YYYY-MM-DD>` (latest 10
  sessions kept) and `theme:<slug>`, logs `generate_studies` under source 389, and updates
  `research_studies` freshness (**Current** if archive end ≤10 days, else **Historical**;
  `warning_count = 1` for survivorship bias).
- Custom themes saved in the web UI write straight to `theme_baskets` via
  `POST /api/research/themes` and honestly show **Pending Update** until this command runs; deleting
  a custom theme removes its snapshot on the next run (or immediately via `DELETE /api/research/themes/[slug]`).
- A failed run marks `research_studies` **Update Failed** without erasing existing snapshots.
- There is **no Phase 6 GitHub Actions workflow** (the archive is local-only). To refresh the
  studies you must run these commands on the Mac; if you want a cadence, add a weekly/monthly
  `launchd`/cron entry of your own (e.g. Saturday 10:00: `backfill-history && run-studies`).
  (`backfill-history` can take a while when fetching new sessions for 2,659 symbols.)
- **Vercel/Neon do not need DuckDB, pyarrow or the Parquet files** — the Next.js app only reads the
  JSON snapshots in Postgres. `.venv` on the Mac already has `duckdb 2.0.1` and `pyarrow`.

---

## 4. Environment variable reference

| Variable | Used by | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | Engine + web + Actions | Yes | Neon Postgres connection string |
| `APP_NAME` | Engine | No | Default `AlphaDesk` |
| `APP_TIMEZONE` | Engine | No | `Asia/Kolkata` |
| `UPSTOX_ANALYTICS_TOKEN` | Optional flows | No | Enables the `NSE_CASH` segment in `sync-flows`; **already configured in local `.env`** (live: 60 rows, 30 sessions). Not in `web/.env.local` |
| `TELEGRAM_BOT_TOKEN` | Optional reports | No | Needs both Telegram values to send |
| `TELEGRAM_CHAT_ID` | Optional reports | No | See §6 |
| `APP_BASE_URL` | Optional reports | No | Public web URL for Telegram links |
| `DATA_DIR` | Engine | No | Default `data` |
| `INITIAL_BACKFILL_MONTHS` | Engine | No | Default `18` |

Local files: root `.env` (engine) and `web/.env.local` (web). Hosted: GitHub Actions secrets
(engine) and Vercel env vars (web).

---

## 5. Updating the Upstox token (and running `sync-flows` manually)

`UPSTOX_ANALYTICS_TOKEN` is **already configured in the local root `.env`** (owner-only, never committed) and works — a live `sync-flows` stored 60 real `NSE_CASH` rows (30 sessions × FII/DII, 2026-11-12 → 2026-12-24, source 108), kept separate from NSE's combined `CASH_PROVISIONAL` series (2 rows, 24 Dec 2026). Upstox amounts arrive directly in **₹ crore** and are stored as received (the earlier divide-by-1e7 bug was fixed in Phase 6). To rotate or set it without opening an editor, from the project root:

```bash
cd "/Users/travelandfood/Desktop/Alpha Project"
# Paste the token at the prompt (input is hidden), then press Enter:
printf "Upstox Analytics Token: "; read -rs TOK; echo
# Replace the existing line (or append if absent) in root .env:
python3 - "$TOK" <<'PY'
import pathlib, sys
p = pathlib.Path(".env"); tok = sys.argv[1].strip()
if not tok:
    raise SystemExit("No token pasted — .env left unchanged")
lines = p.read_text().splitlines() if p.exists() else []
out, seen = [], False
for line in lines:
    if line.startswith("UPSTOX_ANALYTICS_TOKEN="):
        out.append("UPSTOX_ANALYTICS_TOKEN=" + tok); seen = True
    else:
        out.append(line)
if not seen:
    out.append("UPSTOX_ANALYTICS_TOKEN=" + tok)
p.write_text("\n".join(out) + "\n")
PY
chmod 600 .env
unset TOK
```

`printf` + `read -rs` works in both zsh (the macOS default) and bash; `read -s -p`
is bash-only and fails under zsh's `read`. Re-running the block rotates the token in place.

Then run the flows sync manually:

```bash
cd engine
.venv/bin/alphadesk sync-flows
```

Options (`alphadesk sync-flows --help`):

- `--since YYYY-MM-DD` — earliest NSDL fortnight to backfill (default `2022-04-30`)
- `--limit N` — only the most recent N missing NSDL fortnights
- `--refresh-nsdl` — refetch cached NSDL pages (also forces the latest filled fortnight)
- `--refresh-nse` — bypass the NSE JSON cache for today
- `--skip-fii` / `--skip-fpi` — run only one side

To refresh just the NSE + Upstox cash series: `.venv/bin/alphadesk sync-fii-dii`. It uses Upstox
automatically when the token is set (pass `--no-upstox` to skip it). Expected result with the
current token: `sync_nse_fii_dii` 2 rows + `sync_upstox_cash` 60 rows (and `institutional_flows`
freshness shows `upstox_configured: true`, `upstox_rows: 60`, `primary_segment: CASH_PROVISIONAL`).

---

## 6. Optional Telegram push

1. In Telegram, message `@BotFather` → `/newbot` → copy the token.
2. Send any message to your new bot (or add it to a group).
3. Find your chat id:
   ```bash
   curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | python3 -m json.tool | grep '"id"'
   ```
   Use the `chat.id` value (group ids are negative).
4. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as GitHub Actions secrets (and optionally to
   root `.env` for local runs).
5. Push happens **only when a new revision is created** by `generate-report`. A `NO_CHANGE`
   regeneration sends nothing. Pass `--no-telegram` locally to suppress it.

---

## 7. Verification checklist after deployment

```bash
# Web (local or deployed)
curl -s https://<your-app>/api/reports | head -c 400
curl -s "https://<your-app>/api/reports?type=FINAL" | head -c 400
curl -s https://<your-app>/api/reports/<report_id> | head -c 400
```

- [ ] `/` shows the “Latest editions” panel with 4 cards and links to readers.
- [ ] `/reports` shows masthead, hero edition, recent cards, filter chips and the archive list.
- [ ] `/reports/<id>` renders all 10 sections, White/Black toggle, A−/A+, Print / PDF.
- [ ] `/data-health` shows the reports dataset and the “Report editions & missing inputs” panel.
- [ ] `/methodology` shows the `report_v1.0` badge and rules table.
- [ ] `/market-data` loads all four tabs (Data Points, Multibaggers, Comebacks, Themes) from the persisted snapshots and shows the `research_studies` freshness badge + survivorship callout.
- [ ] `/data-sources` lists 22 sources (including `YAHOO_FINANCE_HISTORY`, `ALPHADESK_RESEARCH_ENGINE`); `/data-health` shows the archive & studies panel (6,948,878 archive rows, DuckDB 2.0.1, 18 stored snapshots, 6 themes).
- [ ] Custom theme round-trip: save a custom basket on `/market-data?tab=themes` → shows Pending Update → run `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` on the Mac → snapshot computed → delete it → gone.
- [ ] `/flows` cash tab offers the segment selector (`CASH_PROVISIONAL` 1 session vs `NSE_CASH` 30 sessions) and never blends them.
- [ ] Actions run from §2.3 completes and a new row appears in `/reports`.
- [ ] Re-running the same edition returns `NO_CHANGE`.
- [ ] On a weekday after ~19:00 IST, the 20:00 final is `Final Verified` (if the Mac ingested EOD
      and flows); otherwise it is `Final Edition — Inputs Pending` with the gaps listed.

---

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Action fails “DATABASE_URL repository secret is not set” | Add the secret in repo settings (§2.2). |
| Action succeeds with all inputs `Pending Update` | The Mac hasn't ingested NSE EOD/flows yet; run `alphadesk daily` then `alphadesk sync-flows` locally, then re-dispatch `final`. |
| Web page shows “Database unavailable” | Wrong/missing `DATABASE_URL` in Vercel env vars, or Neon project suspended (it wakes on first query). |
| Vercel build succeeds, then deploy says “Vulnerable version of Next.js detected” (CVE-2025-66478) | The pinned `next` version is below the patched release. Keep `web/package.json` at `next` ≥ `15.5.31`, run `npm install`, commit both `package.json` and `package-lock.json`, push, and redeploy. |
| `reports` row missing in Data Health | Run `alphadesk generate-report` once (it seeds `dataset_freshness`); or `alphadesk init-db`. |
| `/market-data` says the archive is missing / setup needed | Run `cd engine && .venv/bin/alphadesk backfill-history` then `alphadesk run-studies` on the Mac (the Parquet archive is local-only and not deployed). |
| A custom theme shows **Pending Update** | It is saved in `theme_baskets` but not computed yet — run `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` on the Mac. |
| `research_studies` shows **Update Failed** | Inspect `data/run_studies.log` and the failed `generate_studies` row in `ingestion_runs`; existing snapshots are preserved. Fix the cause and re-run `run-studies`. |
| `sync-flows` stores tiny Upstox values or `upstox_error` | Upstox returns ₹ crore directly; check the token has not expired and that the collector stores values as received (no `1e7` scaling). The combined `CASH_PROVISIONAL` segment is unaffected. |
| Telegram not sending | Both secrets must be set; message goes only when status is `CREATED` (not `NO_CHANGE`); check the action log line `telegram:`. |
| GH cron delayed | Normal on shared runners; run `workflow_dispatch` manually if an edition is urgent. |
| Strict TLS errors locally | The engine uses `certifi` explicitly for RSS/Telegram; if you override `SSL_CERT_FILE` in your shell, unset it. |

---

## 9. Security checklist

- [ ] `.env` and `web/.env.local` are untracked (`git check-ignore -v .env web/.env.local`).
- [ ] Neon password rotated if it was ever pasted into chat/screenshots.
- [ ] Upstox / Telegram tokens stored only as GitHub secrets + local `.env` (Upstox token is in local `.env` only; `data/parquet` and `data/raw` stay out of Git).
- [ ] Repository is private unless you deliberately want the code public (data stays in Neon).
- [ ] Vercel project env vars set for Production only (or Production + Preview knowingly).
