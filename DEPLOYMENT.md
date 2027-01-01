# AlphaDesk — Deployment & Scheduling Guide

Phase 5 moved AlphaDesk from "runs on the Mac" to a **$0/month hosted setup**; Phase 6 added the **20-year Parquet/DuckDB study layer** whose compact results are persisted to Neon; **Phase 7** adds the personal **Watchlist** and optional **Trading Journal**, **Data Health operations** (Telegram health alerts + scheduled backups on instabox), an **optional single-PIN access gate** (`APP_ACCESS_PIN`) and security headers; **Phase 8** adds **saved screener presets** (web + Postgres only) and the **intraday breadth job** (`alphadesk intraday-breadth`, §3C — scheduled on instabox during market hours); **Phase 9** adds **index valuation history** (`index_valuation_history`, `alphadesk backfill-index-valuations`, refreshed weekly on instabox, §3D), sector/index detail pages and 7-year P/E bands. Phase 9 and the feature waves are merged to `main` and live on Vercel (pushes to `main` auto-deploy). **Scheduling (2027-01-01):** the Cloudflare Worker runs a daily 5-minute Cron Trigger (`*/5 * * * *` UTC) that dispatches reports (weekday editions + Sat weekly wrap), weekday intraday breadth samples every 5 minutes 09:15–15:30 IST, weekday ingestion/desk ops (including box-side LLM con-call summaries), a Saturday 06:00 maintenance task and a first-Sunday monthly prune on the instabox box (`box-6bb17e`), so `backup`, `prune-db --vacuum`, the 20Y archive refresh/studies and the weekly valuation refresh are all scheduled (see §3).

| Piece | Where it runs | Free tier | Role |
|---|---|---|---|
| Postgres | **Neon** (`dry-surf-96033740`, Postgres 18.7) | 1 GB storage | Single shared database for the engine and the web app |
| Source + scheduler | **GitHub** (`srinfinityvlogs/AlphaDesk`) + **GitHub Actions** + **Cloudflare Worker** (`alphadesk-report-scheduler`) | GitHub public unlimited; Workers Free 100k req/day | Version control; the Worker's single `*/5 * * * *` UTC Cron Trigger dispatches the report workflow at 08:30/16:15/20:00 IST Mon–Fri and Sat 08:30 IST (weekly wrap), and wakes the instabox box for intraday breadth (09:15–15:30 IST every 5 min Mon–Fri), weekday ingestion/desk ops (19:30/19:45/20:15 IST), Saturday maintenance (06:00 IST) and first-Sunday prune (09:00 IST) |
| Web app | **Vercel** (Next.js 15) — Cloudflare Pages optional | Hobby plan | Serves the dashboard, market data studies, reports archive/reader, watchlist/journal, ops panel and JSON APIs; optional PIN gate |
| Report writer | **`alphadesk generate-report`** in Actions | — | Deterministic Python engine; writes immutable rows to Neon |
| NSE EOD ingestion | **instabox box `box-6bb17e`** (Cloudflare Worker-woken) | Free box; 20 GB persistent `/data`; auto-pauses after 30 idle min and caps a run at 120–480 min | Linux VM in Frankfurt whose egress reaches NSE API/archives (GitHub-hosted runners get Akamai 403). Runs `daily`, `sync-flows` + `alert-health`, weekday `intraday-breadth` samples every 5 min 09:15–15:30 IST, the weekday `desk` task (deals, alerts, con-call metadata + LLM summaries), the Saturday 06:00 `weekly` task and the monthly `prune` task |
| Phase 6 archive & studies | **instabox box** (Saturday `weekly` task; Mac copy kept as a fallback) | — | 130.9 MB ZSTD Parquet archive built on the box at `/data/home/alphadesk/data/parquet`; `backfill-history --refresh` + `run-studies` write compact snapshots to Neon `research_studies` / `theme_baskets` |
| Phase 7 ops | **instabox box** | — | `alert-health` runs after the 19:45 IST flows slot; `backup` (gzip JSONL archives, last 7 kept) and `prune-db --vacuum` run in the Saturday 06:00 `weekly` and first-Sunday `prune` tasks |

```
 instabox box (Worker-woken: 09:15–15:30 every 5 min Mon-Fri; 19:30 / 19:45 / 20:15 Mon-Fri; Sat 06:00; 1st Sun 09:00 IST)   Cloudflare Worker cron (08:30 / 16:15 / 20:00 Mon-Fri; Sat 08:30 IST weekly)
 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────   ──► GitHub Actions (workflow_dispatch) ──► Vercel (reads Neon)
 alphadesk intraday-breadth (every 5 min during session) ──► Neon Postgres ◄────── alphadesk generate-report ──► Neon
 alphadesk daily / sync-flows / alert-health              ──► (one database)                                      /reports /market-data /watchlist /journal /api/*
 alphadesk sync-deals / check-alerts / sync-concalls / summarize-concalls (20:15 IST)
 alphadesk backup --keep 7 → box data/backups/*.jsonl.gz; backfill-index-valuations; backfill-history --refresh; run-studies (Sat 06:00 IST)
 alphadesk prune-db --vacuum (first Sunday 09:00 IST)
```

The reports only **read** Neon plus public Yahoo Finance / RSS. They therefore work from GitHub
Actions without any machine at home. If today's NSE EOD was not ingested yet, the edition honestly
shows those inputs as `Pending Update` instead of inventing them. NSE EOD, delivery, index snapshot,
corporate actions, FII/DII + Upstox flows, `alert-health`, backups, archive refreshes, studies and
`prune-db` run on the **instabox** box, woken by the Cloudflare Worker (the box auto-pauses when
idle; see §3). The archive and backups live on the runner that wrote them (box or Mac) — not in
Git or Actions; the web app reads only the persisted Neon snapshots.

---

## 1. What's already in the repo

| Path | Purpose |
|---|---|
| `.github/workflows/reports.yml` | Report generation (`workflow_dispatch` only; native `schedule:` removed because GitHub Actions cron arrived 6–10 h late in Dec 2026). **Only workflow** — ingestion, ops, archive/studies and backups run on the instabox box via the Worker |
| `workers/report-scheduler/` | Cloudflare Worker (`alphadesk-report-scheduler`) — single Cron Trigger `*/5 * * * *` (UTC) that dispatches `reports.yml` at 08:30 / 16:15 / 20:00 IST Mon–Fri and Sat 08:30 (weekly) with the explicit edition and IST report date, and calls the instabox trigger for intraday breadth (`intraday`, 09:15–15:30 every 5 min Mon–Fri), 19:30 (`daily`) / 19:45 (`flows`) / 20:15 (`desk`) Mon–Fri, Sat 06:00 (`weekly`) and first Sunday 09:00 (`prune`) IST; unit tests (19) + `wrangler.toml` |
| `ops/instabox/` | Source for the instabox ingestion trigger: `trigger_server.py` (stdlib HTTP server on 127.0.0.1:8791, bearer-token auth, background task launcher), `run_ingest.sh` (flock + `daily` / `flows` / `desk` / `intraday` / `weekly` / `prune` / `all`), and the systemd unit `alphadesk-ingest-trigger.service` (installed on `box-6bb17e` under `/data/home/alphadesk`) |
| `.env.example` | Every environment variable with notes (incl. `APP_ACCESS_PIN` and Telegram health alerts) |
| `engine/pyproject.toml` | Engine package installed in Actions with `pip install -e ./engine` |
| `engine/alphadesk/research/` | Phase 6 `study_v1.0` archive builder (`backfill-history`) + DuckDB 2.0.1 study runner (`run-studies`) |
| `engine/alphadesk/ops/` | Phase 7 `ops_v1.0`: `health.py` (health checks, Telegram digest, alert dedupe, `test-telegram`) and `backup.py` (portable gzip JSONL backup + restore) |
| `web/` | Next.js 15.5.31 App Router app, deployed as-is on Vercel; `src/middleware.ts` holds the optional PIN gate, `next.config.ts` the security headers |
| `data/parquet/` | 20Y ZSTD Parquet archive (130.9 MB: 33 index histories + 2,659 active stocks + manifest) — on the instabox box (and a local Mac copy), git-ignored, **not deployed** |
| `data/backups/` | Phase 7 backup archives (`alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz`) — on the runner that wrote them (instabox box `/data/home/alphadesk/data/backups/` and older Mac archives), git-ignored, **not deployed**, not in Git |
| `.gitignore` | Excludes `.env`, `.env.local`, `engine/.venv`, `web/node_modules`, `web/.next`, `data/raw`, **`data/parquet`**, **`data/backups`**, logs, `*.db` |

**Never commit** `.env` (root) or `web/.env.local`. Only `.env.example` belongs in Git. Backup archives under `data/backups/` are full logical snapshots (gzip, **not encrypted**) — never commit or share them.

---

## 2. One-time setup

### 2.1 Code on GitHub

The repository already exists: **`https://github.com/srinfinityvlogs/AlphaDesk.git`**, branch `main`. It is currently **public** (checked 2026-12-28) — that is fine because only code is in Git: `.env`, `web/.env.local`, `data/parquet/`, `data/backups/`, `data/raw/` and `.venv` are all git-ignored, and live data stays in Neon. Public repos also get unlimited GitHub Actions minutes. If you prefer the code private, switch it in **Settings → General → Danger Zone → Change repository visibility**, and remember private repos get 2,000 Actions minutes/month on the free plan. After Phase 7 is committed and pushed, a normal update is:

```bash
cd "/Users/travelandfood/Desktop/Alpha Project"
git status                 # confirm .env / web/.env.local / data/backups are NOT staged
git add -A
git commit -m "AlphaDesk Phase 7: watchlist, journal, ops, security"
git push origin main
```

For a fresh clone on another machine (or disaster recovery):

```bash
git clone https://github.com/srinfinityvlogs/AlphaDesk.git "Alpha Project"
cd "Alpha Project"
cp .env.example .env                 # then fill DATABASE_URL (+ optional tokens)
cp .env.example web/.env.local       # then fill DATABASE_URL (+ optional APP_ACCESS_PIN)
```

> Check `git status` before every commit: if `.env`, `web/.env.local` or `data/backups/` ever appears, stop and fix `.gitignore`.

### 2.2 GitHub repository secrets and variables

In the GitHub repo: **Settings → Secrets and variables → Actions**.

| Kind | Name | Required | Value |
|---|---|---|---|
| Secret | `DATABASE_URL` | Yes | Neon connection string (`postgresql://...neondb?sslmode=require`) |
| Secret | `TELEGRAM_BOT_TOKEN` | No | From `@BotFather` — enables report pushes (and health alerts if you ever run the engine in Actions) |
| Secret | `TELEGRAM_CHAT_ID` | No | Your chat id (see §6) |
| Secret | `UPSTOX_ANALYTICS_TOKEN` | No | Optional — `sync-flows` runs on the instabox box, where the token is already in the box `.env` (and the Mac `.env`); not needed in Actions |
| Variable | `APP_BASE_URL` | No | Public web URL, e.g. `https://alphadesk.vercel.app` (used for Telegram links in reports and health digests) |

`DATABASE_URL` is the same string as in your local root `.env`. The workflow fails fast with a
clear message if it is missing. (`APP_ACCESS_PIN` is a **Vercel** env var for the web app — it is not needed in Actions.)

The **Cloudflare Worker** holds its own secrets (not GitHub Actions secrets):
- `GITHUB_TOKEN` — a GitHub token with `repo` + `workflow` scopes (or a fine-grained PAT with Actions read/write on `AlphaDesk`) used to call `workflow_dispatch`. Rotate with `gh auth token | npx wrangler secret put GITHUB_TOKEN` from `workers/report-scheduler/`.
- `INGEST_TOKEN` — the bearer token shared with the instabox trigger server (`ALPHADESK_INGEST_TOKEN` in `/data/home/alphadesk/ingest-trigger.env` on the box). Rotate with `openssl rand -hex 32` written to both places (update the box env then restart `alphadesk-ingest-trigger`, and run `npx wrangler secret put INGEST_TOKEN`).
- `INGEST_URL` is a plain Worker var in `wrangler.toml`: `https://8791-agq6lz22mhvmamgd4tfvtvmoce.instabox.tech` (the published public port for `box-6bb17e:8791`; it stays the same across pause/resume until unpublished).

### 2.3 Check the workflow

1. **Actions → Automated reports → Run workflow**.
2. Choose `report_type = morning` (or `auto`), leave `report_date` empty, `send_telegram = false`.
3. The run should install the engine, resolve the edition, run `alphadesk generate-report`, and
   print the outcome (`status: CREATED` or `NO_CHANGE`, plus word count, revision, missing inputs).
4. Re-running the same type/date immediately is a **no-op** (`NO_CHANGE`) because the content hash
   is unchanged — that is the immutability guarantee working.

Schedule (all weekdays, IST = UTC+5:30) is driven by the **Cloudflare Worker** `workers/report-scheduler`, not by GitHub's native `schedule:` trigger. In December 2026 GitHub's scheduled runs consistently arrived **6–10 hours late** (the 20:00 final landed after midnight and rolled onto the next day's report date), so `reports.yml` is now `workflow_dispatch`-only and the clock lives in the free Worker.

- The Worker has a single Cron Trigger, `*/5 * * * *` (UTC, every day) — Cloudflare Workers Free allows 5 triggers per account and other Workers already use 4. Every 5-minute tick is a cheap no-op unless its scheduled IST time is one of these slots (IST = UTC+5:30):

| Slot | IST | UTC tick | Action |
|---|---|---|---|
| Morning report | 08:30 Mon–Fri | 03:00 | `workflow_dispatch` `reports.yml` → `report_type=morning`, IST `report_date` |
| **Intraday breadth** | **09:15–15:30 every 5 min Mon–Fri** | **03:45–10:00** | **POST instabox `/run` `{task:"intraday"}`** → `alphadesk intraday-breadth` (one aggregate sample per slot) |
| Preliminary report | 16:15 Mon–Fri | 10:45 | `workflow_dispatch` `reports.yml` → `report_type=prelim`, IST `report_date` |
| Final report | 20:00 Mon–Fri | 14:30 | `workflow_dispatch` `reports.yml` → `report_type=final`, IST `report_date` |
| **Daily ingestion** | **19:30 Mon–Fri** | **14:00** | **POST instabox `/run` `{task:"daily"}`** → `alphadesk daily --days 7` |
| **Flows ingestion** | **19:45 Mon–Fri** | **14:15** | **POST instabox `/run` `{task:"flows"}`** → `alphadesk sync-flows` then `alert-health` |
| **Desk ops** | **20:15 Mon–Fri** | **14:45** | **POST instabox `/run` `{task:"desk"}`** → `sync-deals --days 7`, `check-alerts`, `sync-concalls --days 45 --no-summaries`, `summarize-concalls --limit 40` (LLM) |
| **Weekly maintenance** | **06:00 Sat** | **00:30** | **POST instabox `/run` `{task:"weekly"}`** → `backup --keep 7`, `backfill-index-valuations --years 7`, `backfill-history --refresh`, `run-studies` |
| **Weekly report** | **08:30 Sat** | **03:00** | `workflow_dispatch` `reports.yml` → `report_type=weekly`, IST `report_date` (engine normalises Saturday to Friday's last session) |
| **Monthly prune** | **09:00 first Sun** | **03:30** | **POST instabox `/run` `{task:"prune"}`** → `prune-db --vacuum` |

- Reports: the IST date is computed from `event.scheduledTime`, so even a late invocation cannot roll the report onto the next day; GitHub starts the run within about a minute. The workflow validates `report_date` (real calendar date) and always calls `generate-report --type … --date …`; `report_type` accepts `auto`/`morning`/`prelim`/`final`/`weekly`. By default every new revision with `send_telegram` enabled sends a Telegram summary only if both Telegram secrets are configured.
- Ingestion/ops: the Worker's POST wakes the idle-paused instabox box through its public port (instabox holds the request until the box resumes, typically ~1 s; if resume is still running it returns 503 and the Worker retries up to 3 times). The trigger returns 202 immediately and the engine runs in the background with `flock` (see §3). If the box is manually paused/stopped or a wake cooldown is active, the Worker logs an error in its cron invocation; the next tick/day tries again.
- Intraday session keep-alive: during 09:15–15:30 the Worker POSTs every 5 minutes. Each port request counts as box use, so the free plan extends the run by +120 minutes at ~5 minutes before the 120-minute limit (up to 480 minutes); the box idle-pauses after the 15:30 request with no cooldown. If the box was already running before 09:15 (or a manual run kept it awake), the extension still applies while requests arrive.
- The engine checks `market_calendar` (seeded 2025–2027 from official NSE circulars; 2027 per NSE/CMTR/78111 — 1 Jan 2027 is a normal trading day, 9 weekday holidays + 29 Oct Muhurat); weekends and NSE holidays are skipped cleanly (no empty rows), including the instabox `daily` trigger via `is_nse_holiday_or_weekend`. The weekly report is scheduled Sat 08:30 IST (`generate-report --type weekly`; the engine normalises Saturday's date to Friday's last trading session).

Worker operations (from `workers/report-scheduler/`):

```bash
node --test                                                         # 19 unit tests (slot mapping, report dispatch, ingest trigger, intraday/weekly/prune rules, retries, health)
npx wrangler@latest deploy                                          # deploy code / cron / var changes
gh auth token | npx wrangler@latest secret put GITHUB_TOKEN         # rotate the GitHub token (needs repo + workflow scopes)
tr -d '\n' < token-file | npx wrangler@latest secret put INGEST_TOKEN  # rotate the instabox trigger token (match the box env)
curl -s https://alphadesk-report-scheduler.srinfinityvlogs.workers.dev/health   # token_configured + ingest.token_configured must be true
```

The deployed Worker is `https://alphadesk-report-scheduler.srinfinityvlogs.workers.dev` (`/health` never exposes secrets; it reports `token_configured: true` and `ingest: {url_configured: true, token_configured: true}`). Its Cron Trigger was confirmed via the Cloudflare API. Both secrets (`GITHUB_TOKEN`, `INGEST_TOKEN`) are set. The workflow file and Worker source must be pushed to `main` to stay in sync with the deployed code.

### 2.4 Deploy the web app on Vercel (recommended)

1. **vercel.com → Add New → Project → Import** `srinfinityvlogs/AlphaDesk`.
2. Configure:
   - **Root Directory**: `web`
   - **Framework Preset**: Next.js (auto-detected)
   - **Build Command**: `npm run build` (default)
   - **Install Command**: `npm install` (default)
   - **Node.js Version**: 20.x or 22.x
3. **Environment Variables** (Production + Preview):
   - `DATABASE_URL` = the same Neon connection string.
   - `APP_ACCESS_PIN` *(optional)* = a long private passcode. **If unset, the access gate is completely off** (the site is public to anyone with the URL). Set it before sharing the URL, then **redeploy** so the new env var is picked up. Changing or removing the PIN invalidates existing session cookies.
4. **Deploy**. Vercel gives you a URL such as `https://alphadesk.vercel.app`.
5. Optionally set the GitHub variable `APP_BASE_URL` to that URL and redeploy if you change it.
6. Optional: **Settings → Domains** to attach a custom domain.

> **Next.js version floor:** keep `web/package.json` on **`next` ≥ `15.5.31`** (the latest 15.5 backport).
> Vercel blocks deploys of Next.js versions affected by CVE-2025-66478 at the deploy gate (“Vulnerable
> version of Next.js detected”); the repo was moved from `15.5.0` to `15.5.31` on 2026-12-28. `sharp`
> is at `0.35.6`. `web/package.json` carries `overrides.next.postcss: ^8.5.23`, and the Phase 7 lockfile
> regeneration deduped `postcss@8.5.35` under Next — **`npm audit` reports 0 vulnerabilities** (do not run
> `npm audit fix --force`, which would jump to Next 16).

Notes:
- All data pages (`/`, `/reports`, `/reports/[id]`, `/watchlist`, `/journal`, `/data-health`, APIs …) are dynamic
  (`export const dynamic = "force-dynamic"`) and read Neon per request, so new report editions and
  watchlist/journal changes appear immediately without a rebuild.
- `pg` is kept external in `next.config.ts` (`serverExternalPackages: ["pg"]`) — do not remove
  that or TCP connections to Neon can break in the bundle.
- Serverless function regions: pick the Vercel region closest to your Neon project region (shown
  in the Neon console) for the lowest latency.
- **Security headers** come from `web/next.config.ts`: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`
  (camera/microphone/geolocation/payment/usb off), `Cross-Origin-Opener-Policy: same-origin`, a
  Content-Security-Policy (`default-src 'self'`, `frame-ancestors 'none'`, inline styles/scripts
  allowed for Tailwind/Next hydration, no third-party origins) and HSTS **only on Vercel**
  (`VERCEL === "1"`). `X-Powered-By` is disabled.
- **Access gate (`APP_ACCESS_PIN`)** runs in `web/src/middleware.ts`. When set, pages redirect to
  `/login?next=…`, APIs return `401 {"error":"AlphaDesk is locked. Unlock at /login first."}`, and a
  valid login sets the `alphadesk_access` HttpOnly cookie (HMAC-SHA256, 30 days, SameSite=Lax,
  Secure on HTTPS). `/login`, `/api/auth/login`, `/api/auth/logout`, static assets and `/_next/*`
  stay public. The footer shows a **Lock app** button only when the gate is enabled. Set the same
  `APP_ACCESS_PIN` in `web/.env.local` if you want the gate locally too. Note that `/methodology` is
  the one page prerendered at build time, so its footer Lock button reflects whether `APP_ACCESS_PIN`
  was present at build time — changing the PIN requires a redeploy, which rebuilds it anyway.

#### Cloudflare alternative (optional)

Cloudflare is not required. If you prefer it, use the OpenNext Cloudflare adapter in `web/`:

```bash
cd web
npm install --save-dev @opennextjs/cloudflare wrangler
npx opennextjs-cloudflare build
npx opennextjs-cloudflare deploy
```

Add a `wrangler.jsonc` with `nodejs_compat` compatibility flag, set `DATABASE_URL` (and optionally
`APP_ACCESS_PIN`) as a Worker secret, and keep the `pg` package external. The Next.js 15 + `pg`
stack is exercised daily on Vercel; treat Cloudflare as an alternate host you maintain yourself.
GitHub Actions + Neon stay the same either way.

### 2.5 Set `web/.env.local` locally (development)

```bash
cd web
printf 'DATABASE_URL=%s\n' "<same Neon string>" > .env.local
chmod 600 .env.local
# optional: add APP_ACCESS_PIN=<same passcode as Vercel> to test the gate locally
```

Run locally with `npm run dev` or `npm run build && npm run start -- -p 3100`.
With `APP_ACCESS_PIN` unset, local `http://localhost:3100` is open and `/login` shows an honest
“Access gate is off” explainer.

---

## 3. NSE ingestion and scheduled ops on instabox (Worker-woken)

NSE's Akamai edge returns 403 to GitHub-hosted runners and many cloud IPs, so NSE EOD cannot run
in GitHub Actions. Scheduled ingestion and ops therefore run on the **instabox** Linux VM
`box-6bb17e` (Frankfurt; 4 vCPU / 8 GiB; 20 GB persistent `/data`, free box), whose egress reaches
NSE `www.nseindia.com/api`, `nsearchives.nseindia.com`, NSDL, Upstox and Yahoo Finance. GitHub
Actions still runs the report editions (weekday morning/prelim/final plus the Saturday weekly wrap);
reports read Neon only and honestly show `Pending Update` if ingestion has not run yet.

**Why the Worker wakes it:** a free instabox box **pauses itself after 30 idle minutes**, and each
run is capped at 120 minutes (growing with use to 480). A normal cron inside the box would not fire
while it is paused. The Cloudflare Worker therefore POSTs to the box's published public port for
**every 5 minutes 09:15–15:30 IST Mon–Fri** (`task=intraday`), **19:30 IST** (`task=daily`),
**19:45 IST** (`task=flows`) and **20:15 IST** (`task=desk`) Mon–Fri, **Saturday 06:00 IST**
(`task=weekly`) and the **first Sunday 09:00 IST** (`task=prune`). A port request wakes an
idle-paused box and is held while it resumes (503 if still waking; the Worker retries). The box
idles back to sleep after the run, which also resets the runtime cap. During the intraday session
the 5-minute requests keep the box active: at ~5 minutes before the 120-minute cap, a run with
recent use is extended by +120 minutes (up to 480 minutes total), which carries a fresh 09:15 run
through 15:30; the final 15:30 request is followed by idle pause with no cooldown.

### Box layout (`box-6bb17e`)

| Path on the box | Purpose |
|---|---|
| `/data/home/alphadesk/engine/` | Engine source pushed from this repo (git-ignored files such as `.venv` and `data/raw` stay on the box), editable install in `.venv` (Python 3.13.5) |
| `/data/home/alphadesk/.env` (chmod 600) | The 10 vars ingestion/ops need: `DATABASE_URL`, `UPSTOX_ANALYTICS_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `APP_BASE_URL`, `ALPHADESK_WEB_URL`, `REVALIDATE_SECRET`, `GEMINI_API_KEY`, `LLM_PROVIDER`, `LLM_MODEL` (LLM summaries run on the box; never printed) |
| `/data/home/alphadesk/run_ingest.sh` | Task runner with `flock`: `daily` → `alphadesk daily --days 7`; `flows` → `sync-flows` then `alert-health`; `desk` → `sync-deals --days 7`, `check-alerts`, `sync-concalls --days 45 --no-summaries`, `summarize-concalls --limit 40`; `intraday` → `intraday-breadth`; `weekly` → `backup --keep 7`, `backfill-index-valuations --years 7`, `backfill-history --refresh`, `run-studies`; `prune` → `prune-db --vacuum`; `all` → manual catch-up (`daily` + `flows`) |
| `/data/home/alphadesk/trigger_server.py` | Stdlib HTTP server on `127.0.0.1:8791`; `POST /run` requires `Authorization: Bearer <ALPHADESK_INGEST_TOKEN>` and `{"task":"daily"\|"flows"\|"desk"\|"intraday"\|"weekly"\|"prune"\|"all"}`, returns 202, runs the script in the background |
| `/data/home/alphadesk/ingest-trigger.env` (chmod 600) | `ALPHADESK_INGEST_TOKEN=...` (same value as the Worker secret `INGEST_TOKEN`) |
| `/data/home/alphadesk/logs/ingest-YYYY-MM-DD.log` | Dated ingestion log (60 days kept); `trigger.log` records accepted/401 requests |
| `/etc/systemd/system/alphadesk-ingest-trigger.service` | Enabled systemd unit; starts the trigger server on boot and restarts on failure |
| Published port | `https://8791-agq6lz22mhvmamgd4tfvtvmoce.instabox.tech` → box port 8791 (`instabox port publish box-6bb17e 8791 --name alphadesk-ingest`; URL stays the same until unpublished) |
| `/data/home/alphadesk/data/parquet/` | Box copy of the Phase 6 20Y Parquet archive, rebuilt by the Saturday `weekly` task |
| `/data/home/alphadesk/data/backups/` | Box Phase 7 backup archives (`backup --keep 7`, written by the Saturday `weekly` task; git-ignored, never uploaded) |

Source of the three box files is in the repo at `ops/instabox/` (`trigger_server.py`,
`run_ingest.sh`, `alphadesk-ingest-trigger.service`). The box was set up on 2026-12-31; the service
is active, the port is public with bearer-token protection (unauthenticated requests get 401), and
the `daily`, `flows`, `desk` and `intraday` tasks were tested end-to-end (`daily` returned
ALREADY_PRESENT for the caught-up sessions; `flows` refreshed FII/DII + Upstox flows and ran
`alert-health`; `desk` synced bulk/block deals, ran `check-alerts`, `sync-concalls --no-summaries`
and `summarize-concalls --limit 40` with LLM enabled; `intraday` stored a live 10:15 IST sample for
2027-01-01: 2,657/2,659 covered, 2,423 ranged, near high 26.95% / near low 14.69%). The `weekly`
and `prune` tasks are scheduled for the first time on Sat 2 Jan 2027 06:00 IST and Sun 3 Jan 2027
09:00 IST respectively.

Scheduled flow:

| IST | Days | Where | Command | Notes |
|---|---|---|---|---|
| 08:30 / 16:15 / 20:00 | Mon–Fri | Cloudflare Worker → GitHub Actions | `generate-report --type morning\|prelim\|final --date <IST date>` | Reports archive + Telegram push (`reports.yml`) |
| 08:30 | Sat | Cloudflare Worker → GitHub Actions | `generate-report --type weekly --date <IST date>` | Weekly wrap report (engine uses Friday's last session); Telegram push on new revision |
| 09:15–15:30 every 5 min | Mon–Fri | Cloudflare Worker → instabox | `alphadesk intraday-breadth` | Upstox Market Quote v3 aggregate sample per 5-min slot; holiday/off-hours skipped inside the engine. 5-minute requests keep the box alive through the session |
| 19:30 | Mon–Fri | Cloudflare Worker → instabox | `alphadesk daily --days 7` | NSE EOD + delivery + corporate actions + index snapshot + incremental recompute (`ind_v1.1`, breadth, sectors, fundamentals). Holiday-gated; 7-day catch-up lookback |
| 19:45 | Mon–Fri | Cloudflare Worker → instabox | `alphadesk sync-flows`, then `alphadesk alert-health` | NSE FII/DII latest session + Upstox `NSE_CASH` + NSDL FPI fortnight + `flow_v1.0`; then `ops_v1.0` health check → Telegram **only when issues are new/changed** (see §3B) |
| 20:15 | Mon–Fri | Cloudflare Worker → instabox | `alphadesk sync-deals --days 7`, `check-alerts`, `sync-concalls --days 45 --no-summaries`, `summarize-concalls --limit 40` | Bulk/block deals + threshold alerts + con-call announcements/metadata + LLM summaries using the box's Gemini key |
| 06:00 | Sat | Cloudflare Worker → instabox | `alphadesk backup --keep 7`; `backfill-index-valuations --years 7`; `backfill-history --refresh`; `run-studies` | Weekly maintenance (moved earlier to a quieter slot): backup archive on box (`/data/home/alphadesk/data/backups/`), 7Y valuation refresh, 20Y archive rebuild + study snapshots. Each step runs even if an earlier one fails; log shows all exit codes |
| 09:00 | First Sun | Cloudflare Worker → instabox | `alphadesk prune-db --vacuum` | Monthly retention + VACUUM on the 7 large tables |

**Current local Mac state (2026-12-31):** `crontab -l` has **no active AlphaDesk entries** (only
header comments remain after `crontab -l | grep -v 'alphadesk' | crontab -`) and no AlphaDesk
`launchd` job is loaded. The earlier failure — `data/*_cron.log` showing `/bin/sh:
.venv/bin/alphadesk: Operation not permitted` because macOS privacy protection blocked cron access
under `Desktop` — is therefore historical. Everything scheduled now runs on the box; these remain
**manual on the Mac**:

- **Shareholding sync** (`alphadesk sync-shareholding`), **manual CSV/XLSX imports** (quarterly
  results, AMFI caps, FPI sector fallback) remain manual.
- **Ad-hoc FPI sector backfills** (`backfill-fpi-sectors`) remain manual.
- **Catch-up / `--force` runs** (e.g. `intraday-breadth --force` after 15:35 IST to store closing
  quotes in the 15:30 slot, or a manual `summarize-concalls` backfill) can still be run on either
  runner; they are not required for the normal schedule.
- **Con-call LLM summaries** (`summarize-concalls --limit 40`) and **intraday breadth** now run on
  the box as part of `desk` (20:15 IST Mon–Fri) and `intraday` (09:15–15:30 every 5 min Mon–Fri);
  the weekly report edition is dispatched Sat 08:30 IST by the Worker.

Useful box commands:

```bash
instabox get box-6bb17e                                    # state, maxRunMinutes, runStartedAt
instabox port ls box-6bb17e                                # published URL (public)
instabox exec box-6bb17e -- systemctl status alphadesk-ingest-trigger --no-pager
instabox exec box-6bb17e -- bash -lc 'tail -n 60 /data/home/alphadesk/logs/ingest-$(TZ=Asia/Kolkata date +%F).log'
instabox exec box-6bb17e -- ls -lh /data/home/alphadesk/data/backups/
instabox exec box-6bb17e -- bash /data/home/alphadesk/run_ingest.sh all   # manual run (flock; logs to file)
# After pulling engine changes, sync the engine source to the box (trailing slash = contents into that dir):
instabox push box-6bb17e ./engine/ /data/home/alphadesk/engine
```

If the box was **manually** paused or stopped (`instabox suspend` / `stop`), a port request will
not wake it — run `instabox resume box-6bb17e` (pause keeps memory/processes) or `instabox start
box-6bb17e` (cold boot from disk; systemd restarts the trigger server). A box that paused itself
(idle or max-run cooldown) wakes on the Worker's request; max-run pauses have a 5–20 minute
cooldown (longer if repeated back-to-back). If `box-6bb17e` is ever deleted, recreate it with the
`agent-browser` template, push `ops/instabox/` + `./engine/`, recreate `.env` and the token, install
the systemd unit, and publish port 8791. The 20Y archive and backup history are on the box's
persistent `/data`; copy them off-box if the box is ever torn down.

**Fallback / manual local Mac cron (NOT installed — only if you re-enable Mac runs):**

```cron
# crontab -e   (macOS timezone must be Asia/Kolkata — check: date; System Settings → General → Date & Time)
# Grant Full Disk Access to /usr/sbin/cron first, or keep the project off Desktop.
# --- AlphaDesk local runs (NOT installed; instabox handles scheduled ingestion/ops) ---
30 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk daily >> ../data/daily_cron.log 2>&1
45 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk sync-flows >> ../data/flows_cron.log 2>&1
50 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk alert-health >> ../data/health_cron.log 2>&1
55 19 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk check-alerts >> ../data/alerts_cron.log 2>&1

# --- weekly backup (Saturday 06:00 IST; now scheduled on instabox `weekly` task) ---
0 10 * * 6 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk backup >> ../data/backup_cron.log 2>&1

# --- monthly Neon maintenance (1st 09:00 IST; now scheduled on instabox `prune` task) ---
0 9 1 * * cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk prune-db --vacuum >> ../data/prune_cron.log 2>&1

# --- optional Phase 6 weekly refresh (Saturday 11:00 IST; now in instabox `weekly` task) ---
0 11 * * 6 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk backfill-history >> ../data/history_cron.log 2>&1 && .venv/bin/alphadesk run-studies >> ../data/studies_cron.log 2>&1

# --- Phase 8 intraday breadth (every 5 min, Mon-Fri 09:15-15:30 IST; now scheduled on instabox via Worker, see §3C) ---
# */5 9-15 * * 1-5 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk intraday-breadth >> ../data/intraday_cron.log 2>&1

# --- Phase 9 weekly P/E archive refresh (now inside instabox `weekly` task at Sat 06:00 IST; see §3D) ---
# 30 10 * * 6 cd "/Users/travelandfood/Desktop/Alpha Project/engine" && .venv/bin/alphadesk backfill-index-valuations --years 7 >> ../data/index_val_cron.log 2>&1
```

Notes:

- Do **not** install the daily/sync-flows/alert-health/desk/weekly/prune Mac lines while the
  instabox box is running them — both would write the same rows and duplicate health checks. Pick
  one runner.
- `daily` defers today's session until after the NSE publish window and catches up missed evenings
  with its 7-day lookback. `alphadesk backup` writes `data/backups/` on the runner (box:
  `/data/home/alphadesk/data/backups/`, git-ignored) and `prune-db --vacuum` runs retention + VACUUM
  on the 7 large tables.
- Local Mac manual commands: `cd engine && .venv/bin/alphadesk summarize-concalls --limit 40`,
  `.venv/bin/alphadesk backup`, `.venv/bin/alphadesk alert-health --dry-run`. To test the box
  tasks manually use the authenticated `/run` endpoint or `instabox exec … run_ingest.sh <task>`
  (flock protects against overlap).
- The Cloudflare Worker dispatches the final report at 20:00 IST; ingestion at 19:30 / 19:45 usually
  finishes within a few minutes, before the final is generated. Desk ops at 20:15 runs after the
  final report is generated and updates deals/alerts/con-call metadata + LLM summaries (normally a
  few minutes; `--limit 40` caps new summaries per run). The intraday task runs every 5 minutes
  through the session and shares the same `flock` (a long-running overlap skips that one slot).

### Con-calls sync & optional LLM summaries

`alphadesk sync-concalls` pulls NSE announcements (default 45-day window; add
`--end YYYY-MM-DD` to backfill older windows) and merges schedules, transcripts,
investor presentations and recordings into one `concalls` row per call. With no
LLM key it stores deterministic extractive keyword quotes (`method: "extractive"`).
Transcript PDFs are cached under `data/raw/concalls/`.

**Scheduling:** the box `desk` task runs `sync-concalls --days 45 --no-summaries` then
`summarize-concalls --limit 40` every weekday at **20:15 IST** (woken by the Worker), so new calls,
transcripts, presentations and recordings are discovered and summarised automatically. The box
`.env` holds `GEMINI_API_KEY`, `LLM_PROVIDER` and `LLM_MODEL`; on 2027-01-01 a box run reported
`llm_enabled: True`, `method: llm`; all 295 stored transcripts already have LLM summaries (0
pending), so future runs only summarise new transcripts. The same keys remain in the Mac root
`.env` for manual/local runs.

To enable AI summaries, add an OpenAI-compatible key + model to root `.env`
(free-tier examples in `.env.example`): `GEMINI_API_KEY` + `LLM_MODEL`, or
`GROQ_API_KEY` + `LLM_MODEL`, or `OPENROUTER_API_KEY` + `LLM_MODEL`; generic /
custom endpoint: `LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL`. If you store
more than one provider key, set `LLM_PROVIDER=gemini|groq|openrouter|openai`
to choose which one is used. These keys are engine-only: **Vercel does not need them**
(the web app only displays summaries already stored in Neon), GitHub
Actions does not run `sync-concalls`/`summarize-concalls`, and the box `.env`
holds `GEMINI_API_KEY`/`LLM_PROVIDER`/`LLM_MODEL` for the weekday `desk` task
(`summarize-concalls --limit 40`). Transcript text is then sent to the active
provider's API. If the call fails (HTTP error, invalid
JSON) the engine falls back to the extractive summary; an existing extractive
summary is only replaced when an LLM result succeeds. The web labels the two as
**AI summary** and **Extractive**.

```bash
cd engine
.venv/bin/alphadesk sync-concalls --days 45                      # announcements + summaries
.venv/bin/alphadesk summarize-concalls --limit 40                # backfill/upgrade from cached PDFs
.venv/bin/alphadesk summarize-concalls --limit 40 --refresh-pdf  # refetch transcript PDFs
```

`summarize-concalls` walks stored calls that have a transcript, newest first,
and caps new/upgraded summaries per run (`--limit`, default 40) — repeat it to
drain a backlog without hammering a free-tier LLM quota. `sync-concalls` also
accepts `--max-summaries N` (default 40) and `--no-summaries`.

**Current status (2026-12-31):** all 295 stored transcripts have an LLM summary
(290 `gemini-3.5-flash-lite`, 5 Groq `openai/gpt-oss-120b`); root `.env` holds
both keys with `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-3.5-flash-lite` active.
Groq's free tier is 8,000 tokens/minute — default 18k-char prompts (~4–5k
tokens each) hit HTTP 429 quickly, so use Gemini for bulk runs or lower
`LLM_MAX_INPUT_CHARS`. Provider model ids are retired often; if you get HTTP
404, list the key's models and update `LLM_MODEL`. Notice-only PDFs yield empty
sections with key points; a summary with `sections` or `key_quotes` counts as
present and is not re-generated unless it is still extractive with an LLM key
configured.

> ### ⚠️ If you install any fallback/optional Mac cron lines
>
> The local Mac crontab was cleared on 2026-12-31 (`crontab -l` shows comments only) and no AlphaDesk `launchd` job is loaded. If you ever install the fallback lines above or the optional intraday line (§3C), remember they keep running until removed (`crontab -e`, or `crontab -l | grep -v 'alphadesk' | crontab -`). Everything scheduled in §3 (weekday + weekly reports, intraday breadth, daily/flows ingestion, desk ops, weekly backup/valuations/archive/studies, monthly prune) runs on GitHub Actions + instabox without the Mac.

---

## 3A. Phase 6 20-year archive & study runner (instabox weekly; not in GitHub Actions)

The Phase 6 ZSTD Parquet archive (`data/parquet/`, **130.9 MB**, git-ignored) and the DuckDB 2.0.1
study runner run on the **instabox box** in the Saturday `weekly` task (plus a local Mac copy from
the 2026-12-27 build). Neon/Vercel read the compact `research_studies` snapshots (18 rows:
1 Multibaggers, 1 Comebacks, 10 Data Points, 6 Themes) and `theme_baskets` (6 presets).

**Archive build (first built on the Mac 2026-12-27; box rebuilds `--refresh` every Saturday):**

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
- There is **no Phase 6 GitHub Actions workflow**. The box `weekly` task (Sat 06:00 IST) runs
  `backfill-history --refresh` then `run-studies`, so the archive and study snapshots refresh
  without the Mac being awake; the box has `duckdb 2.0.1` and `pyarrow` installed and reaches both
  Yahoo Finance and Nifty Indices. Custom themes saved from the web UI are still computed on the
  next weekly run (`run-studies`); run `run-studies --skip-multibaggers --skip-comebacks
  --skip-data-points` locally if you want them immediately.
- **Vercel/Neon do not need DuckDB, pyarrow or the Parquet files** — the Next.js app only reads the
  JSON snapshots in Postgres.

---

## 3B. Phase 7 ops: Telegram health alerts & backups (both on instabox)

`alphadesk alert-health` runs automatically on **instabox** after the 19:45 IST `sync-flows` task
(`task=flows`) and uses the Telegram values copied into the box's `/data/home/alphadesk/.env`.
`alphadesk backup --keep 7` is now scheduled on **instabox** in the Saturday `weekly` task
(06:00 IST): it writes `alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz` to
`/data/home/alphadesk/data/backups/` on the box (git-ignored, never uploaded), keeps the newest 7
archives, and updates `ops_backups`. The older Mac archives remain in `data/backups/` on the Mac.
`/data-health` shows a backup-age warning once the latest backup is over 8 days old; a manual
backup run was verified on 2026-12-31 (64.26 MB, 1,460,739 rows, 34 tables). State is stored in
Neon under `dataset_freshness` keys **`ops_health`** and **`ops_backups`** (source
`522 ALPHADESK_OPS`), and the `/data-health` **Operations** panel reads those two rows.

### Health alerts — `alphadesk alert-health`

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk alert-health --dry-run        # evaluate + print the digest/JSON; no state written, no Telegram
.venv/bin/alphadesk alert-health                  # evaluate, save state, send Telegram only if issues are new/changed
.venv/bin/alphadesk alert-health --force          # send even when the issue fingerprint is unchanged
.venv/bin/alphadesk alert-health --no-telegram    # evaluate + save state, never call Telegram
.venv/bin/alphadesk test-telegram                 # one-off "Telegram works" message to verify bot/chat
.venv/bin/alphadesk test-telegram --message "hi"  # custom test message
```

What it checks (`ops_v1.0`, all thresholds in `OpsConfig`):

1. **Freshness statuses** — `Update Failed` (critical) and `Pending Update` / `Delayed` / `Unavailable` (warning) on every tracked dataset except `ops_*`.
2. **EOD session gap** — after `eod_expected_after_ist` (19:00 IST) on a trading day the latest expected NSE session (from `market_calendar`) must be present in `daily_prices`; missing → critical (`eod_missing`). Also warns when indicators, breadth or FII/DII cash lag the latest EOD session.
3. **Failed/partial runs** — `FAILED` and `PARTIAL`/`MISSING_SOURCE` rows in `ingestion_runs` within the last 24 h (`failed_run_lookback_hours`).
4. **New anomalies** — unverified `corporate_actions` price jumps (`ANOMALY_REVIEW`) created in the last 7 days (the 18 long-standing active anomalies are counted and listed on `/data-health`, not re-alerted).
5. **DB size** — against the 1,024 MB Neon free limit: warning at 80% (`db_alert_pct`), critical at 90% (`db_critical_pct`). Not a hard ceiling — the engine never deletes data to stay under it.
6. **Backup age** — missing `ops_backups` record or last backup older than `backup_max_age_days` (8 days) → warning. (Run `backup` at least weekly so this stays quiet.)
7. **Personal counts** — watchlist symbols and journal entries (informational only).

How sending works:

- The digest is plain text (`< 3,500` chars, trimmed with a truncation note), includes the overall severity (`OK` / `WARNING` / `CRITICAL`), issue titles/details and an optional link from `APP_BASE_URL` (omitted when unset).
- **Dedupe by fingerprint:** a SHA-256 over the sorted issue list (code + severity + detail). If the fingerprint equals `ops_health.last_alert_fingerprint`, nothing is sent (the run only refreshes `checked_at`/metrics). A **new or changed** issue list sends a message.
- **Recovery message:** when a previous run alerted (fingerprint recorded) and the new evaluation is clean `OK`, one recovery/“all clear” message is sent, then dedupe applies.
- **Delivery failure:** if Telegram returns an error, `ops_health.last_alert_error` is set and the fingerprint is *not* marked as delivered, so the next run retries. A Telegram failure never changes the health severity of the data.
- **Run log:** every non-dry-run writes a `health_alert` row in `ingestion_runs` under source `522 ALPHADESK_OPS`; `--dry-run` writes nothing.
- **Not configured:** if `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` are missing (and `ops.telegram_enabled` is off), the check still runs and saves state (`telegram_configured: false`), it just cannot send.
- `alert-health` **does not** run during page render; `/data-health` shows the last stored result.

### Backups & restore — `alphadesk backup` / `alphadesk restore`

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk backup                         # data/backups/alphadesk-backup-YYYYMMDD-HHMMSS.jsonl.gz, keep last 7
.venv/bin/alphadesk backup --keep 14               # override retention for this run
.venv/bin/alphadesk backup --out /path/to/dir      # different output directory
.venv/bin/alphadesk backup --tables stocks,sectors # subset of tables (diagnostics only)
.venv/bin/alphadesk restore ../data/backups/<file>.jsonl.gz --replace --yes
```

- **Format:** a single gzip JSON Lines file (`alphadesk-jsonl-v1`) — header with table/column order; one `{"t":"<table>","r":[...]}` line per row in foreign-key-safe order; footer with per-table row counts, total rows, SHA-256 and byte size. It is a **logical snapshot**, independent of the local PostgreSQL client version (local `pg_dump` v17 cannot dump Neon Postgres 18.7; this replaced it).
- **What it covers:** every table in `public` (26 when the first live backup ran on 28 Dec 2026; 28 after Phase 8 added `screener_presets` and `intraday_breadth_snapshots`; 29 after Phase 9 added `index_valuation_history`), read in one consistent pass. **Not included:** the `neon_auth` schema, roles/grants, sequences (restore resets Postgres serial sequences), and anything outside the public schema.
- **Retention:** keeps the newest `backup_keep` (7) archives in `data/backups/` and deletes older `alphadesk-backup-*.jsonl.gz` files it manages (only in the chosen `--out` directory).
- **State:** logs a `backup` row in `ingestion_runs` and updates `ops_backups` freshness (`Current` on success; `Update Failed` on failure) with file name, size, total rows, table count, per-table row counts, SHA-256 and the restore command.
- **Restore:** validates the header, opens one transaction, and inserts rows with `ON CONFLICT DO NOTHING` (additive) or, with `--replace`, deletes rows from the archive's tables in child-first order first — then resets sequences. `--yes` is required to actually write (it refuses to run without it); without `--replace` it merges into existing data. **Restore has been exercised on SQLite in the test suite only — never run it against live Neon.** To restore a real loss, prefer creating a fresh Neon branch/database, restoring there, and repointing `DATABASE_URL`.
- **Runner-local and unencrypted:** archives stay on the runner that wrote them under `data/backups/` (instabox: `/data/home/alphadesk/data/backups/`; older Mac archives: `data/backups/`), git-ignored, no off-site sync (`remote_sync: off` in `ops_backups`). Copy them to your own encrypted storage if the box disk alone is not enough (the free box persists `/data` but is not a backup service); treat the file as sensitive — it contains the full database (prices, reports, your journal notes). A backup with a lost or stale state is a warning, not an error: the box `weekly` task retries every Saturday, or run `alphadesk backup` manually on either runner. For the box archive, `instabox exec`/`instabox push` (or restoring from a box shell) is needed to restore; the recorded restore path (`../data/backups/<file>` from `engine/`) resolves correctly on both the Mac and the box.

---

## 3D. Phase 9 index valuation archive (`index_val_v1.0`)

The 7-year P/E band on `/sectors?tab=indices` and `/indices/<slug>` reads `index_valuation_history` — weekly NSE `ind_close_all_DDMMYYYY.csv` archive samples (one per ISO week; up to 5 weekdays walked back on a holiday/404), never `index_daily`. The 7-year backfill is already loaded in Neon (40,238 rows, 169 indices, 2020-01-03 → 2026-12-24, 32,581 with P/E; 111 indices have ≥104 weekly samples). No new data source was registered (rows use `NSE_INDICES_ARCHIVE`, id 3); freshness key `index_valuations` is written by the job.

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk backfill-index-valuations --years 7            # idempotent upsert; safe to re-run
.venv/bin/alphadesk backfill-index-valuations --start 2026-01-01 --end 2026-12-31   # explicit window
```

- **Where it runs:** on the **instabox box** in the Saturday `weekly` task (06:00 IST) — `backfill-index-valuations --years 7` runs after the backup and before the 20Y archive rebuild; the box reaches NSE archives and caches the dated weekly CSVs under `data/raw/indices/archive`. It is idempotent and extends the archive by the latest week. It can still be run manually on the Mac if needed.
- **Weekly schedule:** now handled by the Worker → box `weekly` task (no local cron installed; see §3). The Mac crontab is empty of AlphaDesk entries.
- **Schema:** `index_valuation_history` was added additively by `alphadesk init-db`; Vercel does **not** run migrations, but the table already exists in Neon. If restoring the local PostgreSQL 17 backup, run `alphadesk init-db` there first.
- **Limits:** weekly granularity, no data before Jan 2020, bands need ≥104 samples (58 of 169 indices currently show “—”; 23 have no P/E), P/B and dividend-yield history are not stored.

---

## 3C. Phase 8 intraday breadth (scheduled on instabox every 5 min during market hours)

`alphadesk intraday-breadth` captures one **aggregate** NSE mainboard intraday breadth sample per 5-minute slot (09:15–15:30 IST) from Upstox Market Quote v3 (read-only; needs `UPSTOX_ANALYTICS_TOKEN` in root `.env`, already configured in both local `.env` and the box `.env`). It stores one row in `intraday_breadth_snapshots` per slot — never per-stock ticks (~18,750 rows/yr ≈ a few MB on the 1 GB Neon tier). The `/breadth` page shows an honest “No intraday samples stored yet” setup panel until the first sample exists; the first stored sample creates the `intraday_breadth` freshness row.

**Where it runs:** the Cloudflare Worker POSTs `{task:"intraday"}` to the box trigger **every 5 minutes from 09:15 to 15:30 IST, Monday–Friday**; `run_ingest.sh intraday` runs `alphadesk intraday-breadth` and the engine itself skips NSE holidays and off-hours. The `intraday` task shares the `flock` with the other box tasks, so an overlapping long run can skip a slot (the sample for that slot stays absent, never guessed).

**Why it works on the free box:** the free box idle-pauses after 30 minutes and caps a run at 120 minutes, but a run with recent use is extended by **+120 minutes** at ~5 minutes before the cap (up to 480 minutes per run), and port requests count as use. A fresh run woken at 09:15 therefore extends at ~11:10, ~13:10 and ~15:10 and stays alive through 15:30; the last 15:30 request is followed by an idle pause with no cooldown. This was verified manually on 2027-01-01 (10:15 IST sample stored: 2,657/2,659 covered, 2,423 ranged, near high 26.95% / near low 14.69%); watch the first live scheduled sessions on the box log in case a max-run cooldown or manually stopped box skips slots. A manual `intraday-breadth --force` remains available for closing quotes.

```bash
cd "/Users/travelandfood/Desktop/Alpha Project/engine"
.venv/bin/alphadesk intraday-breadth --dry-run   # real quotes, prints what would be stored; bypasses time guards; writes nothing
.venv/bin/alphadesk intraday-breadth             # one sample for the current slot (clean skip outside 09:15–15:30 on trading days)
.venv/bin/alphadesk intraday-breadth --force     # after 15:35 IST: store final quotes into the 15:30 slot of today's session
.venv/bin/alphadesk intraday-breadth --loop --interval 5   # optional foreground loop (manual use; schedule is on instabox)
```

- **Universe:** active NSE mainboard non-ETF/REIT stocks with an ISIN in series `EQ` + `BE` + `BZ` (`NSE_MAIN`, 2,659 live). Quotes are fetched in 6 batches of 500 `NSE_EQ|ISIN` keys and matched strictly by `instrument_token`.
- **Guards:** non-trading day / before 09:15 / at or after 15:35 without `--force` → clean skip, **no DB writes, no run row, no freshness change**. Missing token → freshness `Unavailable` with note and no run row; fetch error / zero coverage → `FAILED` + `Update Failed`; coverage < 80% → `PARTIAL` sample rejected + `Update Failed`; fewer than 100 ranged stocks → `SKIPPED_WARMUP` with no writes; success → idempotent upsert, `SUCCESS` run under source `777 ALPHADESK_INTRADAY_ENGINE`, freshness `Current`.
- **No local Mac cron is installed** — the instabox schedule is the only automatic runner. Running the same job from the Mac while the box is running it would just duplicate the same idempotent slot; pick one runner for any manual catch-up.
- **Limits:** 5-minute REST snapshot (not a WebSocket/tick stream; payload can lag); missed slots are absent and never interpolated; no fallback data source; `UPSTOX_MARKET_QUOTES` is class B personal-use only (do not redistribute). Near high/low = top/bottom 20% of each stock's day range (`high > low > 0`). `ops/health.py` is unchanged — once a freshness row exists, its normal status check flags `Unavailable`/`Update Failed`.

---

## 4. Environment variable reference

| Variable | Used by | Required | Notes |
|---|---|---|---|
| `DATABASE_URL` | Engine + web + Actions | Yes | Neon Postgres connection string |
| `APP_NAME` | Engine | No | Default `AlphaDesk` |
| `APP_TIMEZONE` | Engine | No | `Asia/Kolkata` |
| `UPSTOX_ANALYTICS_TOKEN` | Flows + scheduled intraday breadth | No | Enables the `NSE_CASH` segment in `sync-flows` and (Phase 8) read-only Market Quote v3 access for `alphadesk intraday-breadth`; **already configured in local `.env` and in the instabox box `.env`** (live flows: 60 rows, 30 sessions). Not in `web/.env.local`; no order placement |
| `TELEGRAM_BOT_TOKEN` | Optional reports + health alerts | No | Needs both Telegram values to send. Configured in root `.env`, GitHub Actions secrets (reports) and the instabox box `.env` (health alerts) |
| `TELEGRAM_CHAT_ID` | Optional reports + health alerts | No | See §6 |
| `APP_BASE_URL` | Optional reports + health alerts | No | Public web URL for links inside Telegram messages |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USERNAME` / `SMTP_PASSWORD` / `SMTP_USE_TLS` | Optional report email delivery | No | SMTP server for `alphadesk deliver-report --channel email` (PDF attached). Gmail: `smtp.gmail.com:587` + app password |
| `REPORT_EMAIL_FROM` / `REPORT_EMAIL_TO` | Optional report email delivery | No | Sender/recipient; email is skipped unless host + from + to are all set |
| `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `LLM_API_KEY` + `LLM_MODEL` | Optional con-call LLM summaries | No | OpenAI-compatible provider key + model. `LLM_API_KEY` uses `LLM_BASE_URL` (default OpenAI); provider keys use that provider's OpenAI-compatible URL. `LLM_PROVIDER=gemini\|groq\|openrouter\|openai` picks the active provider when several keys are present (default order Gemini → Groq → OpenRouter → OpenAI). Unconfigured = deterministic extractive summaries, no external API call. Optional `LLM_BASE_URL`, `LLM_MAX_INPUT_CHARS` (18000), `LLM_TIMEOUT_SECONDS` (90). Engine-only (local `.env`; **not copied to the box, Vercel or GitHub Actions** — the web app only reads stored summaries) |
| `DATA_DIR` | Engine | No | Default `data` (backups go to `<DATA_DIR>/backups/` by default) |
| `INITIAL_BACKFILL_MONTHS` | Engine | No | Default `18` |
| **`APP_ACCESS_PIN`** | **Web only** | **No** | **Optional single-PIN access gate. Gate is OFF when unset. Set the same value in Vercel (then redeploy) and optionally `web/.env.local`. Changing it logs everyone out. Keep it long and private — it is the only thing protecting the site if the Vercel URL leaks** |

| `ALPHADESK_WEB_URL` | Engine | No | Deployed web app URL for instant cache refresh after ingest (falls back to `APP_BASE_URL`) |
| `REVALIDATE_SECRET` | Engine + web | No | Shared bearer secret for `POST /api/revalidate`; set the same value in Vercel (Production) and root `.env` |

Local files: root `.env` (engine) and `web/.env.local` (web). Hosted: GitHub Actions secrets
(engine) and Vercel env vars (web).

### Instant cache refresh after ingest (optional)

Shared EOD reads are cached in the web app for 60–300s, so without this a page can lag a
fresh ingest by up to ~5 minutes. With it, every successful data-changing engine command
(`daily`, `generate-report`, `sync-flows`, `intraday-breadth`, …) invalidates the web cache
immediately. It is opt-in and fail-soft: unconfigured or unreachable means the TTL applies,
exactly as before.

1. Generate a secret: `openssl rand -hex 32`
2. Vercel → AlphaDesk → Settings → Environment Variables: add `REVALIDATE_SECRET` (Production),
   then redeploy so it is picked up.
3. Root `.env` on the Mac: set the same `REVALIDATE_SECRET` and
   `ALPHADESK_WEB_URL=https://alpha-desk-sigma.vercel.app` (or rely on `APP_BASE_URL`).
4. Test from `engine/`: `.venv/bin/alphadesk revalidate-web` → `Web cache revalidated
   (source=revalidate-web).`

### Report editions, PDF & delivery (Wave C1)

Editions map onto stored report types: **8AM** = `MORNING` (08:30 IST),
**Full Day** = `FINAL` (20:00 IST; `PRELIM` 16:15 remains the early read),
**Weekly** = `WEEKLY` (run Saturday; keys on Friday's session). Archive:
`/reports?type=8am|full-day|weekly` with search + date filters; every reader
page has PDF download (`/api/reports/<id>/pdf`, generated on demand from the
stored snapshot, text/tables v1) and Share.

```bash
cd engine
.venv/bin/alphadesk generate-report --type weekly
.venv/bin/alphadesk deliver-report --type 8am --channel both      # telegram|email|both
.venv/bin/alphadesk deliver-report --type full-day --dry-run      # resolve only, no send/log
.venv/bin/alphadesk export-report-pdf --type weekly               # writes ./alphadesk-weekly-<date>-rev1.pdf
```

Delivery is explicit (generation alone only sends the existing Telegram
new-revision push). Every `deliver-report` attempt is logged in
`report_deliveries` (`SENT`/`SKIPPED`/`FAILED`); unconfigured channels are
skipped, and one channel failing never blocks the other. Email needs the
SMTP env vars above (root `.env`); Telegram needs the bot token/chat id.
Scheduling examples are in the §3 cron block (commented out — install only
what you want, and remove with the other AlphaDesk lines when done).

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

## 6. Telegram push (report editions & health alerts)

1. In Telegram, message `@BotFather` → `/newbot` → copy the token.
2. Send any message to your new bot (or add it to a group).
3. Find your chat id:
   ```bash
   curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | python3 -m json.tool | grep '"id"'
   ```
   Use the `chat.id` value (group ids are negative).
4. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as GitHub Actions secrets, and in root `.env` for local runs.
5. **Reports:** push happens **only when a new revision is created** by `generate-report`. A `NO_CHANGE` regeneration sends nothing. Pass `--no-telegram` locally to suppress it.
6. **Health alerts (Phase 7):** `alphadesk alert-health` sends the ops digest from the Mac using the same bot/chat in root `.env` (see §3B). Verify with `.venv/bin/alphadesk test-telegram`; preview without sending via `alphadesk alert-health --dry-run`. Duplicate issue fingerprints are not re-sent; clearing an alerted issue sends one recovery message. Re-running `alert-health` immediately after a send is a no-op unless something changed.
7. Optional: set `APP_BASE_URL` (local `.env` and GitHub variable) so messages link to the site. Messages are plain text (no Markdown parse mode), so characters like `_` or `*` in the text are not formatted.

---

## 7. Verification checklist after deployment

```bash
# Web (local or deployed)
curl -s https://<your-app>/api/reports | head -c 400
curl -s "https://<your-app>/api/reports?type=FINAL" | head -c 400
curl -s https://<your-app>/api/reports/<report_id> | head -c 400
curl -s https://<your-app>/api/watchlist | head -c 400
curl -s https://<your-app>/api/journal | head -c 400
curl -s https://<your-app>/api/screener-presets | head -c 400
curl -s https://<your-app>/api/breadth | head -c 400
```

- [ ] `/` shows the “Latest editions” panel with 4 cards and links to readers.
- [ ] `/reports` shows masthead, hero edition, recent cards, filter chips and the archive list.
- [ ] `/reports/<id>` renders all 10 sections, White/Black toggle, A−/A+, Print / PDF.
- [ ] `/data-health` shows the reports dataset, the “Report editions & missing inputs” panel and the **Operations · ops_v1.0** panel (digest status, Telegram configured, backup file/age/size/SHA-256, restore command, watchlist/journal counts).
- [ ] `/methodology` shows the `report_v1.0` badge and rules table.
- [ ] `/market-data` loads all four tabs (Data Points, Multibaggers, Comebacks, Themes) from the persisted snapshots and shows the `research_studies` freshness badge + survivorship callout.
- [ ] `/data-sources` lists **25** sources (including `YAHOO_FINANCE_HISTORY`, `ALPHADESK_RESEARCH_ENGINE`, `ALPHADESK_OPS`, `UPSTOX_MARKET_QUOTES`, `ALPHADESK_INTRADAY_ENGINE`); `/data-health` shows the archive & studies panel (6,948,878 archive rows, DuckDB 2.0.1, 18 stored snapshots, 6 themes) and a **17-row** freshness matrix (`ops_health`, `ops_backups` included).
- [ ] Custom theme round-trip: save a custom basket on `/market-data?tab=themes` → shows Pending Update → run `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` on the Mac → snapshot computed → delete it → gone.
- [ ] **Watchlist:** `/watchlist` empty state → add a symbol + note → appears with latest stored EOD close and indicator → duplicate add is a no-op notice → inline note saved → star on `/stocks?symbol=…` toggles to “In watchlist” and persists after reload → “Log a trade” opens `/journal?symbol=…&new=1`.
- [ ] **Journal (optional):** `/journal` → create an open LONG → P&L marked at latest stored EOD close (labelled unrealized) → close it with exit date/price → realized P&L, return %, R-multiple and planned R:R appear → filters `All` / `Open` / `Closed` and symbol search → edit → delete.
- [ ] **Phase 7 ops live check:** `cd engine && .venv/bin/alphadesk alert-health --dry-run` prints `OK` with no sends; `test-telegram` arrives in your chat; `ls -lh ../data/backups/` shows the latest `.jsonl.gz`; `/data-health` Operations panel agrees.
- [ ] **Phase 8 presets:** `/screeners?view=custom` → save a filter set under a name → appears in the saved list and on the Presets tab strip → Apply reopens the custom screen with the filters → inline rename persists after reload → delete asks for confirmation and removes it. `/data-health` shows the Saved screener presets tile.
- [ ] **Phase 8 intraday breadth:** `/breadth` shows the intraday section — chart + 5 stat tiles + recent samples table + freshness badge once a sample is stored (the honest “No intraday samples stored yet” panel appears only before the first sample). Scheduled on instabox every 5 min 09:15–15:30 IST Mon–Fri; 2027-01-01 samples from 10:15 and 10:30 IST are stored. `alphadesk intraday-breadth --dry-run` prints totals/batches and writes nothing; a real run during market hours stores one row and marks `intraday_breadth` Current. `/data-health` shows the Intraday breadth samples tile.
- [ ] **Phase 9 sectors & indices:** `/sectors` overview titles open `/sectors?name=…` (stat tiles, 7/15/30 rank trail, linked index where present, quarterly fundamentals, top results, members, events); `/sectors?tab=shift` has the 7 / 15 / 30-session toggle, Strong themes upcoming and My view date picker calling `/api/sectors/shift`; `/sectors?tab=indices` has the sortable 7Y P/E band column (e.g. Nifty 50 `Cheap · 13th pct · n=365`) and “7Y P/E bands available” tile; `/indices/nifty-50` shows the P/E history chart + thresholds + constituents, `/indices/nifty-it` shows the honest no-constituent panel, an unknown slug shows the not-found page; `/methodology` documents `index_val_v1.0` and 7/15/30 shift.
- [ ] **Access gate (if `APP_ACCESS_PIN` set):** logged-out browser is redirected to `/login`; wrong PIN shows “Incorrect PIN.”; correct PIN lands on the page you asked for; API without cookie returns `401`; footer shows **Lock app** and it returns you to `/login`. With `APP_ACCESS_PIN` unset, `/login` says the gate is off and everything is open.
- [ ] `/flows` cash tab offers the segment selector (`CASH_PROVISIONAL` 1 session vs `NSE_CASH` 30 sessions) and never blends them.
- [ ] Actions run from §2.3 completes and a new row appears in `/reports`.
- [ ] Worker `/health` shows `token_configured: true`, all `schedules_ist` slots (including `report_weekly` 08:30 Sat, `ingest_intraday` 09:15-15:30 every 5 min Mon-Fri, `ingest_weekly` 06:00 Sat); on the next weekday the GitHub run created at 08:30 / 16:15 / 20:00 IST carries `report_date` equal to that IST date (no midnight rollover); the Saturday 08:30 IST run creates the `WEEKLY` report for Friday's session.
- [ ] Re-running the same edition returns `NO_CHANGE`.
- [ ] On a weekday after ~19:00 IST, the 20:00 final is `Final Verified` (if the instabox box ingested EOD and flows at 19:30 / 19:45 IST); otherwise it is `Final Edition — Inputs Pending` with the gaps listed.
- [ ] Worker scheduled ingest slots: `curl -s https://alphadesk-report-scheduler.srinfinityvlogs.workers.dev/health` shows `ingest.url_configured` and `ingest.token_configured` true and `schedules_ist` entries `report_weekly` (08:30 Sat), `ingest_intraday` (09:15-15:30 every 5 min Mon-Fri), `ingest_daily` (19:30 Mon-Fri), `ingest_flows` (19:45 Mon-Fri), `ingest_desk` (20:15 Mon-Fri), `ingest_weekly` (06:00 Sat), `ingest_prune` (09:00 first Sun); Worker trigger is `*/5 * * * *`; `GET https://8791-agq6lz22mhvmamgd4tfvtvmoce.instabox.tech/health` returns `ok` (public), and an unauthenticated `POST /run` returns `401`. After the first Saturday, `instabox exec box-6bb17e -- ls -lh /data/home/alphadesk/data/backups/` lists an archive and `/data-health` shows it Current. During a weekday session, `/data/home/alphadesk/logs/ingest-YYYY-MM-DD.log` shows intraday runs every 5 minutes and `/breadth` gains samples.

---

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Action fails “DATABASE_URL repository secret is not set” | Add the secret in repo settings (§2.2). |
| Action succeeds with all inputs `Pending Update` | The instabox box hasn't ingested NSE EOD/flows yet (check `/data/home/alphadesk/logs/ingest-YYYY-MM-DD.log` and `systemctl status alphadesk-ingest-trigger`); trigger `/run` with `task=all` or run `alphadesk daily` + `sync-flows` locally, then re-dispatch `final`. |
| Web page shows “Database unavailable” | Wrong/missing `DATABASE_URL` in Vercel env vars, or Neon project suspended (it wakes on first query). |
| Vercel build succeeds, then deploy says “Vulnerable version of Next.js detected” (CVE-2025-66478) | The pinned `next` version is below the patched release. Keep `web/package.json` at `next` ≥ `15.5.31`, run `npm install`, commit both `package.json` and `package-lock.json`, push, and redeploy. (`npm audit` is clean as of Phase 7 after the lockfile regen; do not `npm audit fix --force` — it jumps to Next 16.) |
| `reports` row missing in Data Health | Run `alphadesk generate-report` once (it seeds `dataset_freshness`); or `alphadesk init-db`. |
| `/market-data` says the archive is missing / setup needed | The Saturday `weekly` task on instabox builds `/data/home/alphadesk/data/parquet` and runs `run-studies`; check `/data/home/alphadesk/logs/ingest-*.log` on the box. As a fallback run `cd engine && .venv/bin/alphadesk backfill-history` then `alphadesk run-studies` on the Mac (the Parquet archive is not deployed to Vercel). |
| A custom theme shows **Pending Update** | It is saved in `theme_baskets` but not computed yet — run `alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points` on the Mac. |
| `research_studies` shows **Update Failed** | Inspect `data/run_studies.log` and the failed `generate_studies` row in `ingestion_runs`; existing snapshots are preserved. Fix the cause and re-run `run-studies`. |
| **Locked out: every page goes to `/login` and the PIN is rejected** | Check `APP_ACCESS_PIN` in Vercel (and `web/.env.local` locally) for stray spaces/quotes — then **redeploy** after changing a Vercel env var. Clear the site cookie `alphadesk_access` to start fresh. If you forgot the PIN, set a new `APP_ACCESS_PIN` and redeploy (old cookies stop working); to disable the gate entirely, remove the variable and redeploy. |
| **`/login` says “Access gate is off”** even though you set `APP_ACCESS_PIN` | Vercel env vars apply to new deployments only — trigger a redeploy. Locally, restart `next start`/`next dev` after editing `web/.env.local` (and rebuild if you used `next start`). |
| **`curl` to an API returns `401 {"error":"AlphaDesk is locked…"}`** | The gate is on. Log in at `/login` in a browser, or unset `APP_ACCESS_PIN` and redeploy if you did not want it. |
| **`alert-health` sends Telegram every run / sends nothing** | Every *changed* issue list sends once; identical fingerprints are deduped. `--force` re-sends. If nothing arrives, check `.venv/bin/alphadesk test-telegram` output, that both Telegram env vars are in root `.env`, and `ops_health.last_alert_error` on `/data-health`. |
| **`ops_health` shows WARNING “backup missing/old”** | The Saturday `weekly` task on instabox runs `alphadesk backup --keep 7`; check its log/`instabox exec … ls -lh /data/home/alphadesk/data/backups/`. To fix now run `.venv/bin/alphadesk backup` on the Mac or POST `/run` `{"task":"weekly"}` to the box; `alert-health` then sends a recovery message on its next run. |
| **`ops_backups` shows Update Failed** | Inspect the latest `job_name = 'backup'` row in `ingestion_runs` (`error_message`) and ensure `data/backups/` on the runner (box `/data/home/alphadesk/data/backups/`) is writable and the disk has > ~100 MB free (`df -h /data` on the box). |
| **Backup archive missing / how to restore** | The latest archives are on the box at `/data/home/alphadesk/data/backups/` (last 7 kept, unencrypted); older archives remain on the Mac at `data/backups/`. From the runner's `engine/` directory restore with `.venv/bin/alphadesk restore ../data/backups/<file>.jsonl.gz --replace --yes` — prefer restoring into a fresh Neon branch, not over live data. Copy the archive off the box first if restoring from the Mac. |
| **Journal P&L looks wrong** | P&L, return %, R-multiple and win rate are **calculated on read** from your own entry/exit/stop/target and quantity. Open trades use the **latest stored EOD close** (never live) and are labelled unrealized. No brokerage/taxes/slippage are modelled. |
| **A watchlist symbol shows stale or unpriced** | It has no stored EOD close for the latest session yet (new listing, suspended, or data gap) — it is counted under “Stale / unpriced” and shows “—”, never a guessed price. |
| `sync-flows` stores tiny Upstox values or `upstox_error` | Upstox returns ₹ crore directly; check the token has not expired and that the collector stores values as received (no `1e7` scaling). The combined `CASH_PROVISIONAL` segment is unaffected. |
| Telegram not sending report pushes | Both secrets must be set; message goes only when status is `CREATED` (not `NO_CHANGE`); check the action log line `telegram:`. |
| Report editions late / missing or mis-dated | Native GitHub `schedule:` is intentionally removed (it ran 6–10 h late in Dec 2026). Check the Worker `/health` (`token_configured: true`), its Cron Trigger `*/5 * * * *`, and GitHub Actions runs triggered via `workflow_dispatch` near 08:30/16:15/20:00 IST (plus Sat 08:30 IST weekly). If the `GITHUB_TOKEN` secret expired, rotate it with `wrangler secret put`. |
| Intraday breadth slots missing | Check `instabox get box-6bb17e` (box may be in a max-run cooldown or manually paused; it should wake on the next 5-minute request), `trigger.log` (`202 accepted task=intraday`) and `ingest-YYYY-MM-DD.log` on the box. Remember the engine skips outside 09:15–15:35 IST and on NSE holidays; a `flock` overlap also skips a slot. `intraday-breadth --dry-run` tests the Upstox token. |
| Weekly/monthly box task never ran or failed | Check `instabox get box-6bb17e` and `/data/home/alphadesk/logs/ingest-YYYY-MM-DD.log` (the log ends with `failed=<step,...>`); the Worker `/health` should list `ingest_weekly` (06:00 Sat) and `ingest_prune` (09:00 first Sun). The box must not be manually suspended/stopped. Each step in `weekly` runs even if an earlier one fails, so inspect each exit code. |
| Strict TLS errors locally | The engine uses `certifi` explicitly for RSS/Telegram; if you override `SSL_CERT_FILE` in your shell, unset it. |
| instabox trigger not running / box asleep | A self-paused free box wakes on the Worker's port request (first request may take a few seconds; 503 while resuming → Worker retries). Check `instabox get box-6bb17e`, `instabox exec box-6bb17e -- systemctl status alphadesk-ingest-trigger --no-pager`, and `/data/home/alphadesk/logs/trigger.log`. If manually paused/stopped, run `instabox resume box-6bb17e` or `instabox start box-6bb17e`. |
| `crontab` jobs never run (old local-Mac fallback, not installed) | Check `date` shows IST (`Asia/Kolkata`), `crontab -l`, and `data/*_cron.log`. If a log says `/bin/sh: .venv/bin/alphadesk: Operation not permitted`, macOS is blocking cron access to Desktop: grant **Full Disk Access** to `/usr/sbin/cron` (System Settings → Privacy & Security) or move the project off Desktop. |
| Cron keeps writing / messaging after you stopped using the Mac runs | You have not removed the crontab entries yet — see the removal instructions at the end of §3. |

---

## 9. Security checklist

- [ ] `.env` and `web/.env.local` are untracked (`git check-ignore -v .env web/.env.local`).
- [ ] `data/backups/`, `data/parquet/` and `data/raw/` are untracked (`git check-ignore -v data/backups data/parquet data/raw`).
- [ ] Neon password rotated if it was ever pasted into chat/screenshots.
- [ ] Upstox / Telegram tokens stored only as GitHub secrets + local `.env` (Upstox token is in local `.env` only).
- [ ] Decide on repo visibility knowingly: the GitHub repo is currently **public** (code only, no data/secrets); make it private if you prefer, since data stays in Neon either way.
- [ ] Vercel project env vars set for Production only (or Production + Preview knowingly).
- [ ] **`APP_ACCESS_PIN` is set in Vercel (and redeployed) if the site is reachable by anyone else.** Long random PIN; change it if you suspect it leaked (this also invalidates old cookies). Remember the gate protects the site/API, not the Neon connection string.
- [ ] Security headers present on the deployed URL (`curl -sI https://<your-app>/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy|permissions-policy|strict-transport-security'`; no `x-powered-by`).
- [ ] `cd web && npm audit` reports 0 vulnerabilities and `npm run build` passes after dependency changes; keep `next` ≥ 15.5.31.
- [ ] Backup archives treated as sensitive (gzip JSONL of the whole DB, unencrypted) and stored privately; copy them off the runner (box `/data/home/alphadesk/data/backups/` or Mac `data/backups/`) only to encrypted storage.
- [ ] Local Mac crontab has no AlphaDesk lines and no `launchd` job is loaded (cleared 2026-12-31; verify with `crontab -l` and `launchctl list | grep alphadesk`). The instabox trigger token is shared only between the box's `ingest-trigger.env` and the Worker secret `INGEST_TOKEN`; rotate both together if leaked.
