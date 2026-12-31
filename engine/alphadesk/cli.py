"""CLI entrypoint for the AlphaDesk data engine."""

from __future__ import annotations

import argparse
import logging
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from alphadesk.config import IST, get_settings


def now_ist() -> datetime:
    """Current time in IST (mirrors calendar_seed.now_ist without its DB imports)."""
    return datetime.now(tz=IST)


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
)

# Commands that change data the web app serves. After one completes successfully,
# the web EOD cache is invalidated immediately (ops/revalidate.py; no-op unless
# ALPHADESK_WEB_URL + REVALIDATE_SECRET are configured). Failure paths raise or
# SystemExit before the end-of-main call, so they never trigger a refresh.
# Excluded: read-only/local-only commands (health, backup, test-telegram,
# backfill-history's local Parquet archive) and intraday-breadth, which notifies
# per stored sample inside its loop instead.
REVALIDATE_COMMANDS = {
    "init-db",
    "seed-master",
    "backfill",
    "daily",
    "recompute",
    "recompute-sectors",
    "backfill-indices",
    "backfill-index-valuations",
    "import-amfi",
    "import-results",
    "import-results-yahoo",
    "recompute-fundamentals",
    "sync-flows",
    "backfill-fpi-sectors",
    "sync-fii-dii",
    "sync-concalls",
    "summarize-concalls",
    "sync-deals",
    "sync-shareholding",
    "import-fpi-sectors",
    "recompute-flows",
    "generate-report",
    "run-studies",
    "alert-health",
    "restore",
}


def _main() -> None:
    parser = argparse.ArgumentParser(prog="alphadesk", description="AlphaDesk Indian Equity Data Engine CLI")
    parser.add_argument("--db", dest="db_url", default=None, help="Override DATABASE_URL (e.g., sqlite:///test.db)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init-db", help="Create Phase 1 tables and seed data_sources + NSE holiday calendar")

    p_master = sub.add_parser("seed-master", help="Download EQUITY_L.csv and Nifty index constituents")
    p_master.add_argument("--refresh", action="store_true", help="Ignore local cache for today")

    p_bf = sub.add_parser("backfill", help="Backfill trailing N months of NSE EOD data + compute breadth")
    p_bf.add_argument("--months", type=int, default=18)
    p_bf.add_argument("--end", type=str, default=None, help="YYYY-MM-DD (default: today IST)")
    p_bf.add_argument("--no-recompute", action="store_true")

    p_daily = sub.add_parser("daily", help="Catch up missing recent trading days and recompute breadth")
    p_daily.add_argument("--days", type=int, default=7, help="Lookback calendar days to catch up (for wake-from-sleep)")
    p_daily.add_argument("--full", action="store_true", help="Full recompute (load all history, rewrite hot window) instead of incremental last-N sessions")

    p_recompute = sub.add_parser("recompute", help="Recompute indicators, market breadth & sector intelligence from stored data (incremental by default)")
    p_recompute.add_argument("--full", action="store_true", help="Full recompute (load all history, rewrite hot window) instead of incremental last-N sessions")

    p_resec = sub.add_parser("recompute-sectors", help="Recompute Phase 2 sector metrics, ranks & RRG only")
    p_resec.add_argument("--no-init", action="store_true", help="Skip schema ensure")
    p_resec.add_argument("--full", action="store_true", help="Full recompute instead of incremental last-N sessions")

    p_bidx = sub.add_parser("backfill-indices", help="Backfill official Nifty Indices OHLC history (default 6Y, 33 core indices)")
    p_bidx.add_argument("--years", type=int, default=6)
    p_bidx.add_argument("--end", type=str, default=None, help="YYYY-MM-DD (default: today IST)")

    p_bval = sub.add_parser(
        "backfill-index-valuations",
        help="Backfill weekly NSE index P/E, P/B & dividend-yield samples from ind_close_all archive (default 7Y)",
    )
    p_bval.add_argument("--years", type=int, default=7)
    p_bval.add_argument("--start", type=str, default=None, help="YYYY-MM-DD (default: end minus --years)")
    p_bval.add_argument("--end", type=str, default=None, help="YYYY-MM-DD (default: today IST)")
    p_bval.add_argument("--no-init", action="store_true", help="Skip schema ensure")

    p_amfi = sub.add_parser("import-amfi", help="Import official AMFI half-yearly market-cap .xlsx/.csv")
    p_amfi.add_argument("file", type=Path)
    p_amfi.add_argument("--as-of", type=str, required=True, help="YYYY-MM-DD (e.g., 2026-06-30)")

    p_res = sub.add_parser(
        "import-results",
        help="Import manual quarterly results (.csv/.xlsx, ₹ crore) and recompute YoY, OPM, post-result move & sector aggregates",
    )
    p_res.add_argument("file", type=Path)

    p_yh = sub.add_parser(
        "import-results-yahoo",
        help="Fallback: fetch quarterly statements from Yahoo Finance for liquid stocks (partial, personal use)",
    )
    p_yh.add_argument("--limit", type=int, default=None, help="Max stocks by 20-day turnover (default: config, 500)")
    p_yh.add_argument("--min-at20", type=float, default=None, help="Minimum 20-day median turnover in ₹ cr (default: 5)")
    p_yh.add_argument("--symbols", type=str, default=None, help="Comma-separated NSE symbols instead of a turnover screen")
    p_yh.add_argument("--pause", type=float, default=None, help="Polite pause between tickers in seconds (default: 0.3)")
    p_yh.add_argument("--skip-existing", action="store_true", help="Skip stocks that already have Yahoo-sourced rows")

    sub.add_parser("recompute-fundamentals", help="Recompute result derivatives (YoY, OPM, post-result move) & sector Revenue/Profit")

    p_flows = sub.add_parser(
        "sync-flows",
        help="Sync NSE FII/DII daily cash (latest session) + NSDL fortnightly FPI sector flows, then recompute flow_v1.0",
    )
    p_flows.add_argument("--since", type=str, default=None, help="Earliest NSDL period_end YYYY-MM-DD (default: 2022-04-30)")
    p_flows.add_argument("--limit", type=int, default=None, help="Only the most recent N missing NSDL fortnights")
    p_flows.add_argument("--refresh-nsdl", action="store_true", help="Refetch cached NSDL pages (also latest filled fortnight)")
    p_flows.add_argument("--refresh-nse", action="store_true", help="Bypass the NSE JSON cache for today")
    p_flows.add_argument("--skip-fii", action="store_true", help="Skip the NSE FII/DII step")
    p_flows.add_argument("--skip-fpi", action="store_true", help="Skip the NSDL FPI sector step")

    p_fpi = sub.add_parser(
        "backfill-fpi-sectors",
        help="Backfill NSDL fortnightly sector-wise FPI flows since 30 Apr 2022",
    )
    p_fpi.add_argument("--since", type=str, default=None, help="Earliest period_end YYYY-MM-DD (default: 2022-04-30)")
    p_fpi.add_argument("--limit", type=int, default=None, help="Only the most recent N missing fortnights")
    p_fpi.add_argument("--refresh", action="store_true", help="Refetch cached NSDL pages")

    p_fii = sub.add_parser("sync-fii-dii", help="Sync NSE FII/DII provisional cash for the latest session (+ optional Upstox)")
    p_fii.add_argument("--refresh", action="store_true", help="Bypass the NSE JSON cache for today")
    p_fii.add_argument("--no-upstox", action="store_true", help="Do not call Upstox even if UPSTOX_ANALYTICS_TOKEN is set")

    p_concalls = sub.add_parser(
        "sync-concalls",
        help="Sync earnings con-call schedules/transcripts/presentations/recordings from NSE announcements (fail-soft)",
    )
    p_concalls.add_argument("--days", type=int, default=45, help="Announcement lookback window in days (default: 45)")
    p_concalls.add_argument("--end", type=str, default=None, help="Window end YYYY-MM-DD (default: today IST)")
    p_concalls.add_argument("--no-summaries", action="store_true",
                            help="Skip transcript PDF download + summaries")
    p_concalls.add_argument("--max-summaries", type=int, default=40,
                            help="Cap new/upgraded summaries per run (default: 40; LLM calls are rate-limited)")
    p_sum_concalls = sub.add_parser(
        "summarize-concalls",
        help="Backfill/upgrade summaries for stored con-calls with transcripts "
             "(uses cached PDFs; LLM when configured, else extractive)",
    )
    p_sum_concalls.add_argument("--limit", type=int, default=40,
                                help="Max new/upgraded summaries this run (default: 40)")
    p_sum_concalls.add_argument("--refresh-pdf", action="store_true",
                                help="Ignore cached transcript PDFs and refetch them")
    p_deals = sub.add_parser(
        "sync-deals",
        help="Sync NSE bulk + block deal disclosures (historical CSV range; archive fallback)",
    )
    p_deals.add_argument("--days", type=int, default=7, help="Trailing calendar days to sync (default: 7)")
    p_deals.add_argument("--from", dest="from_date", type=str, default=None, help="Start YYYY-MM-DD (backfill range)")
    p_deals.add_argument("--to", dest="to_date", type=str, default=None, help="End YYYY-MM-DD (default: today IST)")
    p_deals.add_argument("--refresh", action="store_true", help="Bypass cached NSE CSV snapshots")

    p_shp = sub.add_parser(
        "sync-shareholding",
        help="Sync quarterly shareholding patterns from Screener (resumable, rate-limited)",
    )
    p_shp.add_argument("--limit", type=int, default=None, help="Max stocks by AT20 turnover (default: config, 750)")
    p_shp.add_argument("--min-at20", type=float, default=None, help="Minimum 20-day median turnover in ₹ cr (default: 5)")
    p_shp.add_argument("--symbols", type=str, default=None, help="Comma-separated NSE symbols instead of a turnover screen")
    p_shp.add_argument("--pause", type=float, default=None, help="Polite pause between symbols in seconds (default: 1.0)")
    p_shp.add_argument("--force", action="store_true", help="Refetch even symbols already holding the latest quarter")

    p_ifpi = sub.add_parser(
        "import-fpi-sectors",
        help="Manual fallback: import tidy .csv/.xlsx or saved NSDL .html FPI sector data and recompute flow_v1.0",
    )
    p_ifpi.add_argument("file", type=Path)

    sub.add_parser("recompute-flows", help="Recompute flow_v1.0 derivatives (streaks, 6M cumulative, backtest) from stored data")

    p_rep = sub.add_parser(
        "generate-report",
        help="Generate a report edition (8am | prelim | full-day | weekly; morning/final aliases kept)",
    )
    p_rep.add_argument(
        "--type", dest="report_type", required=True,
        choices=["8am", "morning", "prelim", "full-day", "final", "weekly"],
    )
    p_rep.add_argument("--date", type=str, default=None, help="Report date YYYY-MM-DD (default: today IST)")
    p_rep.add_argument("--no-global", action="store_true", help="Skip the live Yahoo global snapshot fetch")
    p_rep.add_argument("--no-rss", action="store_true", help="Skip RSS headline fetching")
    p_rep.add_argument("--no-prelim", action="store_true", help="Skip Yahoo preliminary index quotes (prelim only)")
    p_rep.add_argument("--no-telegram", action="store_true", help="Never send a Telegram push")

    p_del = sub.add_parser(
        "deliver-report",
        help="Deliver the latest report edition via Telegram and/or SMTP email (PDF attached); logs to report_deliveries",
    )
    p_del.add_argument("--type", dest="report_type", required=True,
                       choices=["8am", "morning", "prelim", "full-day", "final", "weekly"])
    p_del.add_argument("--channel", choices=["telegram", "email", "both"], default="both")
    p_del.add_argument("--date", type=str, default=None, help="Report date YYYY-MM-DD (default: latest stored)")
    p_del.add_argument("--dry-run", action="store_true", help="Resolve the edition without sending or logging")

    p_pdf = sub.add_parser(
        "export-report-pdf",
        help="Write a stored report edition as a PDF file (text/tables; no chart images)",
    )
    p_pdf.add_argument("--type", dest="report_type", required=True,
                       choices=["8am", "morning", "prelim", "full-day", "final", "weekly"])
    p_pdf.add_argument("--date", type=str, default=None, help="Report date YYYY-MM-DD (default: latest stored)")
    p_pdf.add_argument("--out", type=Path, default=None, help="Output path (default: ./<filename>)")

    p_st = sub.add_parser(
        "run-studies",
        help="Phase 6: run DuckDB studies over the 20Y archive (Data Points, Multibaggers, Comebacks, Themes)",
    )
    p_st.add_argument("--as-of", type=str, default=None, help="YYYY-MM-DD (default: archive end)")
    p_st.add_argument("--dp-days", type=int, default=None, help="Sessions of Data Points (default: 10)")
    p_st.add_argument("--skip-multibaggers", action="store_true")
    p_st.add_argument("--skip-comebacks", action="store_true")
    p_st.add_argument("--skip-data-points", action="store_true")
    p_st.add_argument("--skip-themes", action="store_true")

    p_bh = sub.add_parser(
        "backfill-history",
        help="Phase 6: build the local 20Y ZSTD Parquet archive (Nifty Indices + Yahoo Finance equities)",
    )
    p_bh.add_argument("--years", type=int, default=20)
    p_bh.add_argument("--end", type=str, default=None, help="YYYY-MM-DD (default: today IST)")
    p_bh.add_argument("--limit", type=int, default=None, help="Only the first N active stocks (testing)")
    p_bh.add_argument("--batch-size", type=int, default=None)
    p_bh.add_argument("--refresh", action="store_true", help="Ignore cached API batches and refetch")
    p_bh.add_argument("--skip-indices", action="store_true")
    p_bh.add_argument("--skip-equities", action="store_true")

    p_alert = sub.add_parser(
        "alert-health",
        help="Phase 7: evaluate data health and push a Telegram digest when issues are new or changed",
    )
    p_alert.add_argument("--dry-run", action="store_true", help="Evaluate and print the digest without sending or writing state")
    p_alert.add_argument("--force", action="store_true", help="Send even when the issue fingerprint is unchanged")
    p_alert.add_argument("--no-telegram", action="store_true", help="Evaluate and save state but never send a Telegram message")

    p_ca = sub.add_parser(
        "check-alerts",
        help="Evaluate personal price/DMA/results alerts against the latest EOD session and push Telegram/email digests",
    )
    p_ca.add_argument("--dry-run", action="store_true", help="Evaluate and print what would send, without sending or stamping")

    p_tg = sub.add_parser("test-telegram", help="Send a one-off Telegram test message to verify bot/chat configuration")
    p_tg.add_argument("--message", type=str, default=None)

    p_bk = sub.add_parser(
        "backup",
        help="Phase 7: write a gzipped JSONL archive of the database to data/backups/ and prune old archives",
    )
    p_bk.add_argument("--out", type=Path, default=None, help="Directory for archives (default: <DATA_DIR>/backups)")
    p_bk.add_argument("--keep", type=int, default=None, help="Archives to keep (default: OpsConfig.backup_keep = 7)")
    p_bk.add_argument("--tables", type=str, default=None, help="Comma-separated table names (default: every table)")

    p_rs = sub.add_parser("restore", help="Restore an archive written by `alphadesk backup` (requires --yes)")
    p_rs.add_argument("file", type=Path)
    p_rs.add_argument("--replace", action="store_true", help="Delete existing rows in the archive's tables before loading")
    p_rs.add_argument("--yes", action="store_true", help="Confirm the restore")

    p_ib = sub.add_parser(
        "intraday-breadth",
        help="Broker-API Intraday Breadth (intraday_v1.0): one aggregate Upstox quote sample per 5-min slot, 09:15–15:30 IST",
    )
    p_ib.add_argument("--dry-run", action="store_true", help="Fetch and compute; print the sample preview without writing anything")
    p_ib.add_argument("--force", action="store_true", help="After the close, store the final quote snapshot into the 15:30 IST slot (trading days only)")
    p_ib.add_argument("--loop", action="store_true", help="Keep running every sample interval until Ctrl-C (for a local background process)")
    p_ib.add_argument("--interval", type=int, default=None, help="Seconds between samples in --loop mode (default: config 300)")

    sub.add_parser("health", help="Print DB row counts and dataset freshness status")
    sub.add_parser("db-sizes", help="Print Postgres table/index sizes (Neon storage audit)")
    p_prune = sub.add_parser(
        "prune-db",
        help="Retention prune for Neon free tier (derived history only; prices never pruned)",
    )
    p_prune.add_argument("--dry-run", action="store_true", help="Count rows that would be deleted, delete nothing")
    p_prune.add_argument("--indicators-sessions", type=int, default=250)
    p_prune.add_argument("--derived-sessions", type=int, default=500)
    p_prune.add_argument("--deals-days", type=int, default=365)
    p_prune.add_argument("--concalls-days", type=int, default=365)
    p_prune.add_argument("--vacuum", action="store_true", help="VACUUM (ANALYZE) large tables after pruning")
    p_prune.add_argument("--real-floats", action="store_true",
                         help="Convert indicator float8 columns to 4-byte real (one-time, idempotent)")
    p_prune.add_argument("--vacuum-full", action="store_true",
                         help="VACUUM FULL large tables (returns space to Neon; brief lock per table)")

    sub.add_parser(
        "revalidate-web",
        help="Manually invalidate the web app's EOD cache (tests ALPHADESK_WEB_URL + REVALIDATE_SECRET setup)",
    )

    args = parser.parse_args()
    settings = get_settings(db_override=args.db_url)

    if args.cmd == "revalidate-web":
        from alphadesk.ops.revalidate import notify_web_revalidate

        res = notify_web_revalidate(settings, "revalidate-web")
        if res.get("skipped"):
            print(f"Web cache revalidation skipped: {res['reason']}")
            raise SystemExit(1)
        if not res.get("sent"):
            raise SystemExit(1)
        return

    if args.cmd == "test-telegram":
        from alphadesk.ops.health import test_telegram

        res = test_telegram(settings, message=args.message)
        print(f"Telegram test: {res}")
        if not res.get("sent"):
            raise SystemExit(1)
        return

    should_revalidate = args.cmd in REVALIDATE_COMMANDS
    db_url = settings.require_database_url()

    # Lazy imports: pipeline pulls in pandas + collectors, report_engine pulls
    # in yfinance/RSS, models/sqlalchemy only needed for health. Light commands
    # (health, revalidate-web, test-telegram) must not pay those import costs.
    from alphadesk.db import build_engine, ensure_connection, init_schema

    engine = build_engine(db_url)
    # Preflight: every command past this point needs the DB. Verify reachability
    # (retrying transient DNS/connection failures) before paying heavy pipeline
    # imports or doing work, so a network hiccup fails fast and concisely
    # instead of as a traceback deep inside a command.
    ensure_connection(engine)

    if args.cmd not in ("health", "db-sizes", "prune-db", "run-studies", "backfill-history", "alert-health",
                        "check-alerts", "intraday-breadth", "backup", "restore",
                        "deliver-report", "export-report-pdf"):
        from alphadesk.pipeline import (  # noqa: F401
            ingest_single_trading_day,
            recompute_all_indicators_and_breadth,
            recompute_flow_derivatives,
            recompute_result_derivatives,
            recompute_sector_fundamentals,
            recompute_sector_intelligence,
            run_amfi_import,
            run_backfill,
            run_backfill_index_valuations,
            run_manual_fpi_import,
            run_manual_results_import,
            run_seed_master,
            run_summarize_concalls,
            run_sync_concalls,
            run_sync_deals,
            run_sync_fii_dii,
            run_sync_shareholding,
            run_sync_flows,
            run_sync_index_history,
            run_sync_nsdl_fpi,
            run_yahoo_results_import,
            seed_reference_tables,
        )
    if args.cmd == "generate-report":
        from alphadesk.report_engine import generate_report
    if args.cmd == "backfill-history":
        from alphadesk.research.archive import backfill_history
    if args.cmd in ("alert-health", "backup"):
        # These seed reference tables but don't otherwise need the pipeline.
        from alphadesk.pipeline import seed_reference_tables  # noqa: F811

    if args.cmd == "init-db":
        init_schema(engine, force=True)
        with engine.begin() as conn:
            res = seed_reference_tables(conn)
        print(f"Schema initialized successfully. Seeded: {res}")

    elif args.cmd == "seed-master":
        init_schema(engine)
        run_seed_master(engine, settings, refresh=args.refresh)
        print("Equity master and Nifty index constituents synced.")

    elif args.cmd == "backfill":
        init_schema(engine, force=True)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        end_dt = date.fromisoformat(args.end) if args.end else now_ist().date()
        tallies = run_backfill(engine, settings, months=args.months, end_date=end_dt, recompute=not args.no_recompute)
        print(f"Backfill complete: {tallies}")

    elif args.cmd == "daily":
        today = now_ist().date()
        start = today - timedelta(days=args.days)
        ran_any = False
        new_sessions = 0
        cur = start
        while cur <= today:
            if cur == today and now_ist().hour < 18:
                cur += timedelta(days=1)
                continue
            status = ingest_single_trading_day(
                engine,
                settings,
                cur,
                skip_if_present=True,
                fetch_index_snapshot=((today - cur).days <= 3),
            )
            if status == "SUCCESS":
                ran_any = True
                new_sessions += 1
            print(f"{cur}: {status}")
            cur += timedelta(days=1)
        if ran_any:
            res = recompute_all_indicators_and_breadth(
                engine, settings, full=args.full, new_sessions=new_sessions
            )
            print(f"Recomputed: {res}")
        else:
            # Nothing ingested — leave the web cache warm.
            should_revalidate = False

    elif args.cmd == "recompute":
        init_schema(engine)
        res = recompute_all_indicators_and_breadth(engine, settings, full=args.full)
        print(f"Recomputed: {res}")

    elif args.cmd == "recompute-sectors":
        if not args.no_init:
            init_schema(engine)
        res = recompute_sector_intelligence(engine, settings, full=args.full)
        print(f"Recomputed sectors: {res}")

    elif args.cmd == "backfill-indices":
        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        end_dt = date.fromisoformat(args.end) if args.end else now_ist().date()
        start_dt = end_dt - timedelta(days=int(round(args.years * 365.25)))
        res = run_sync_index_history(engine, settings, start_dt, end_dt)
        failed = len(res.get("indices_failed") or {})
        print(
            f"Index history backfilled [{start_dt} -> {end_dt}]: rows_in={res.get('rows_in')} "
            f"rows_upserted={res.get('rows_upserted')} indices_ok={len(res.get('indices_ok') or [])} "
            f"failed={failed}"
        )
        if failed:
            print(f"Failed indices: {res.get('indices_failed')}")

    elif args.cmd == "backfill-index-valuations":
        if not args.no_init:
            init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        end_dt = date.fromisoformat(args.end) if args.end else now_ist().date()
        start_dt = (
            date.fromisoformat(args.start)
            if args.start
            else end_dt - timedelta(days=int(round(args.years * 365.25)))
        )
        res = run_backfill_index_valuations(engine, settings, start_dt, end_dt)
        missing = res.get("weeks_missing") or []
        print(
            f"Index valuation history [{start_dt} -> {end_dt}]: weeks_ok={res.get('weeks_ok')} "
            f"weeks_missing={len(missing)} rows_upserted={res.get('rows_upserted')} "
            f"history={res.get('history_start')}..{res.get('history_end')}"
        )
        if missing:
            print(f"Missing weeks: {', '.join(missing[:12])}{' …' if len(missing) > 12 else ''}")

    elif args.cmd == "import-amfi":
        res = run_amfi_import(engine, args.file, date.fromisoformat(args.as_of))
        print(f"AMFI imported: {res}. Recomputing breadth...")
        recompute_all_indicators_and_breadth(engine, settings)

    elif args.cmd == "import-results":
        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        try:
            res = run_manual_results_import(engine, settings, args.file)
        except Exception as exc:
            print(f"Import failed: {exc}")
            raise SystemExit(1) from exc
        print(f"Manual results import: {res}")

    elif args.cmd == "import-results-yahoo":
        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        syms = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] if args.symbols else None
        res = run_yahoo_results_import(
            engine,
            settings,
            symbols=syms,
            limit=args.limit,
            min_at20_cr=args.min_at20,
            pause_s=args.pause,
            skip_existing=args.skip_existing,
        )
        summary = {k: v for k, v in res.items() if k not in ("error_samples", "unknown_symbols")}
        print(f"Yahoo Finance results import: {summary}")
        if res.get("error_samples"):
            print(f"Sample issues: {res['error_samples']}")

    elif args.cmd == "recompute-fundamentals":
        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        deriv = recompute_result_derivatives(engine)
        sf = recompute_sector_fundamentals(engine, settings)
        print(f"Derivatives: {deriv}")
        print(f"Sector fundamentals: {sf}")

    elif args.cmd == "sync-flows":
        init_schema(engine)
        since_dt = date.fromisoformat(args.since) if args.since else None
        fii = None
        fpi = None
        if not args.skip_fii:
            fii = run_sync_fii_dii(engine, settings, refresh=args.refresh_nse)
            print(f"NSE FII/DII: {fii}")
        if not args.skip_fpi:
            fpi = run_sync_nsdl_fpi(
                engine, settings, since=since_dt, limit=args.limit, refresh=args.refresh_nsdl
            )
            print(
                f"NSDL FPI sectors: options={fpi['options']} targets={fpi['targets']} "
                f"imported={fpi['imported_periods']} latest={fpi['latest_imported']} "
                f"rows={fpi['rows_upserted']} failed={len(fpi['failed'])} error={fpi['error']}"
            )
            if fpi["failed"]:
                for fn, msg in list(fpi["failed"].items())[:12]:
                    print(f"  FAILED {fn}: {msg}")
        if not (args.skip_fii and args.skip_fpi):
            derived = recompute_flow_derivatives(engine, settings, refresh_freshness=True)
            print(f"Flow derivatives: {derived}")

    elif args.cmd == "backfill-fpi-sectors":
        init_schema(engine)
        since_dt = date.fromisoformat(args.since) if args.since else None
        fpi = run_sync_nsdl_fpi(engine, settings, since=since_dt, limit=args.limit, refresh=args.refresh)
        print(
            f"NSDL FPI backfill: options={fpi['options']} targets={fpi['targets']} "
            f"imported={fpi['imported_periods']} latest={fpi['latest_imported']} "
            f"rows={fpi['rows_upserted']} failed={len(fpi['failed'])} aborted={fpi['aborted']} error={fpi['error']}"
        )
        if fpi["failed"]:
            for fn, msg in list(fpi["failed"].items())[:20]:
                print(f"  FAILED {fn}: {msg}")

    elif args.cmd == "sync-fii-dii":
        init_schema(engine)
        fii = run_sync_fii_dii(
            engine, settings, refresh=args.refresh, fetch_upstox=not args.no_upstox
        )
        print(f"NSE FII/DII: {fii}")

    elif args.cmd == "sync-concalls":
        init_schema(engine)
        res = run_sync_concalls(
            engine, settings, days=args.days,
            end=date.fromisoformat(args.end) if args.end else None,
            summarise=not args.no_summaries,
            max_summaries=args.max_summaries,
        )
        print(f"Con-calls: {res}")
    elif args.cmd == "summarize-concalls":
        init_schema(engine)
        res = run_summarize_concalls(
            engine, settings, limit=args.limit, refresh_pdf=args.refresh_pdf,
        )
        print(f"Con-call summaries: {res}")
    elif args.cmd == "sync-deals":
        init_schema(engine)
        res = run_sync_deals(
            engine,
            settings,
            days=args.days,
            start=date.fromisoformat(args.from_date) if args.from_date else None,
            end=date.fromisoformat(args.to_date) if args.to_date else None,
            refresh=args.refresh,
        )
        print(f"NSE bulk/block deals: {res}")
        if res.get("error"):
            raise SystemExit(1)

    elif args.cmd == "sync-shareholding":
        init_schema(engine)
        syms = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] if args.symbols else None
        res = run_sync_shareholding(
            engine,
            settings,
            symbols=syms,
            limit=args.limit,
            min_at20_cr=args.min_at20,
            pause_s=args.pause,
            force=args.force,
        )
        print(f"Shareholding sync: {res}")
        if res.get("error"):
            raise SystemExit(1)

    elif args.cmd == "import-fpi-sectors":
        init_schema(engine)
        try:
            res = run_manual_fpi_import(engine, settings, args.file)
        except Exception as exc:
            print(f"FPI import failed: {exc}")
            raise SystemExit(1) from exc
        print(f"Manual FPI sector import: {res}")

    elif args.cmd == "recompute-flows":
        init_schema(engine)
        res = recompute_flow_derivatives(engine, settings, refresh_freshness=True)
        print(f"Flow derivatives: {res}")

    elif args.cmd == "generate-report":
        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        rdate = date.fromisoformat(args.date) if args.date else None
        res = generate_report(
            engine,
            settings,
            args.report_type,
            rdate,
            fetch_global=not args.no_global,
            fetch_rss=not args.no_rss,
            fetch_prelim=not args.no_prelim,
            send_telegram=not args.no_telegram,
        )
        for key, value in res.items():
            if key != "telegram":
                print(f"  {key}: {value}")
        print(f"  telegram: {res.get('telegram')}")
        if res.get("status") == "FAILED":
            raise SystemExit(1)

    elif args.cmd == "deliver-report":
        from alphadesk.ops.report_delivery import deliver_report

        init_schema(engine)
        res = deliver_report(
            engine, settings, args.report_type, channel=args.channel,
            report_date=date.fromisoformat(args.date) if args.date else None,
            dry_run=args.dry_run,
        )
        print(f"Report delivery: {res}")
        if res.get("status") in ("FAILED", "NOT_FOUND"):
            raise SystemExit(1)

    elif args.cmd == "export-report-pdf":
        from alphadesk.ops.report_delivery import _report_dict, find_report
        from alphadesk.report_pdf import render_report_pdf, report_pdf_filename

        init_schema(engine)
        row = find_report(engine, args.report_type,
                          date.fromisoformat(args.date) if args.date else None)
        if row is None:
            print(f"No stored {args.report_type} report found.")
            raise SystemExit(1)
        report = _report_dict(row)
        out = args.out or Path(report_pdf_filename(report))
        out.write_bytes(render_report_pdf(report))
        print(f"PDF written: {out} ({out.stat().st_size:,} bytes)")

    elif args.cmd == "run-studies":
        from alphadesk.research.runner import run_studies

        res = run_studies(
            engine,
            settings,
            as_of=date.fromisoformat(args.as_of) if args.as_of else None,
            dp_days=args.dp_days,
            skip_multibaggers=args.skip_multibaggers,
            skip_comebacks=args.skip_comebacks,
            skip_data_points=args.skip_data_points,
            skip_themes=args.skip_themes,
            log=print,
        )
        print(f"Studies stored as of {res['as_of_date']} ({res['status']}) in {res['duration_s']}s: {res['counts']}")

    elif args.cmd == "backfill-history":
        res = backfill_history(
            engine,
            settings,
            years=args.years,
            as_of=date.fromisoformat(args.end) if args.end else None,
            limit=args.limit,
            batch_size=args.batch_size,
            refresh=args.refresh,
            skip_indices=args.skip_indices,
            skip_equities=args.skip_equities,
            log=print,
        )
        idx = res.get("indices") or {}
        eq = res.get("equities") or {}
        print(
            f"History archive ready: indices={idx.get('indices')} ({idx.get('rows')} rows) · "
            f"equities={eq.get('symbols')}/{eq.get('requested')} ({eq.get('rows')} rows, missing {eq.get('missing_count')})"
        )

    elif args.cmd == "alert-health":
        from alphadesk.ops.health import format_telegram_digest, run_health_alert

        if args.dry_run:
            should_revalidate = False

        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        res = run_health_alert(
            engine,
            settings,
            send_telegram=not args.no_telegram,
            force=args.force,
            dry_run=args.dry_run,
            log=print,
        )
        alert = res["alert"]
        report = {k: v for k, v in res.items() if k != "alert"}
        if args.dry_run:
            print(format_telegram_digest(report, max_chars=settings.ops.telegram_max_chars))
            print(
                f"\n[dry-run] would_send={alert['would_send']} · reason={alert['reason']} · "
                f"telegram_configured={alert['telegram_configured']}"
            )
        else:
            print(f"Health: {res['status_label']} · {len(res['issues'])} issue(s) · alert: {alert['reason']} · sent={alert['sent']}")
            for issue in res["issues"]:
                print(f"  [{issue['severity'].upper()}] {issue['title']} — {issue['detail']}")
            print(f"  telegram: {alert.get('telegram')}")
            tg = alert.get("telegram") or {}
            if alert.get("should_send") and not tg.get("sent") and not tg.get("skipped"):
                raise SystemExit(1)

    elif args.cmd == "check-alerts":
        from alphadesk.ops.alerts import run_check_alerts

        init_schema(engine)
        res = run_check_alerts(engine, settings, dry_run=args.dry_run, log=print)
        print(f"Alerts: checked={res['checked']} triggered={res['triggered']} "
              f"cooldown={res['skipped_cooldown']} dry_run={res['dry_run']}")

    elif args.cmd == "intraday-breadth":
        from alphadesk.intraday import run_intraday_breadth

        init_schema(engine)
        interval_s = max(30, int(args.interval or settings.intraday.sample_interval_minutes * 60))
        while True:
            res = run_intraday_breadth(engine, settings, dry_run=args.dry_run, force=args.force)
            stamp = now_ist().strftime("%Y-%m-%d %H:%M:%S")
            print(f"[{stamp} IST] Intraday breadth: {res['status']} — {res.get('message', '')}")
            if not args.dry_run and res["status"] in ("SUCCESS", "PARTIAL"):
                # A stored sample should show on /breadth immediately, not after
                # the 60s cache TTL; one cheap POST per ~5-min sample.
                from alphadesk.ops.revalidate import notify_web_revalidate

                notify_web_revalidate(settings, "intraday-breadth")
            if args.dry_run and res.get("pct_near_high") is not None:
                print(
                    f"  sample {res.get('sample_time_ist')} IST · covered {res.get('covered_stocks')}/{res.get('universe_total')} "
                    f"· ranged {res.get('ranged_stocks')} · near high {res.get('pct_near_high')}% / near low {res.get('pct_near_low')}% "
                    f"· adv {res.get('advances')} / dec {res.get('declines')} / unch {res.get('unchanged')} "
                    f"· avg range pos {res.get('avg_range_pos')} · batches {res.get('batches')}"
                )
            if not args.loop:
                if res["status"] == "FAILED":
                    raise SystemExit(1)
                break
            time.sleep(interval_s)

    elif args.cmd == "backup":
        from alphadesk.ops.backup import backup_database

        init_schema(engine)
        with engine.begin() as conn:
            seed_reference_tables(conn)
        tables = [t.strip() for t in args.tables.split(",") if t.strip()] if args.tables else None
        res = backup_database(engine, settings, out_dir=args.out, keep=args.keep, tables=tables, log=print)
        print(
            f"Backup written: {res['path']} ({res['size_bytes'] / 1048576:.2f} MB · "
            f"{res['total_rows']:,} rows · sha256 {res['sha256'][:16]}…) in {res['duration_s']}s"
        )
        if res["removed"]:
            print(f"Pruned old archives: {', '.join(res['removed'])}")

    elif args.cmd == "restore":
        from alphadesk.ops.backup import restore_backup

        if not args.yes:
            print(
                "Refusing to restore without --yes. This writes into the configured database; "
                "add --replace to delete existing rows in the archive's tables first."
            )
            raise SystemExit(2)
        res = restore_backup(engine, args.file, replace=args.replace, log=print)
        print(
            f"Restore complete: {res['rows_read']:,} row(s) across {res['tables']} table(s) "
            f"in {res['duration_s']}s (replace={res['replaced']})"
        )

    elif args.cmd == "db-sizes":
        from sqlalchemy import text

        with engine.connect() as conn:
            total = conn.execute(text("SELECT pg_database_size(current_database())")).scalar_one()
            print(f"Database total: {total / 1e6:.1f} MB")
            rows = conn.execute(text(
                "SELECT c.relname, pg_total_relation_size(c.oid) AS total_bytes, "
                "pg_relation_size(c.oid) AS table_bytes, "
                "pg_indexes_size(c.oid) AS index_bytes, "
                "COALESCE(s.n_live_tup, 0) AS live_rows, COALESCE(s.n_dead_tup, 0) AS dead_rows "
                "FROM pg_class c "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid "
                "WHERE n.nspname = 'public' AND c.relkind = 'r' "
                "ORDER BY total_bytes DESC"
            )).all()
            for name, tot, tbl, idx, live, dead in rows:
                print(f"  {name:<36} total {tot / 1e6:8.1f} MB  table {tbl / 1e6:8.1f}  "
                      f"indexes {idx / 1e6:8.1f}  rows ~{live:,}  dead ~{dead:,}")

    elif args.cmd == "prune-db":
        from alphadesk.ops.retention import convert_indicator_floats, prune_database, vacuum_tables

        res = prune_database(
            engine,
            indicators_sessions=args.indicators_sessions,
            derived_sessions=args.derived_sessions,
            deals_days=args.deals_days,
            concalls_days=args.concalls_days,
            dry_run=args.dry_run,
        )
        print(f"Prune {'(dry-run) ' if res['dry_run'] else ''}total rows: {res['total_deleted']:,}")
        for table, n in res["deleted"].items():
            print(f"  {table:<28} {n:>10,}  (keep from {res['cutoffs'].get(table)})")
        if args.real_floats and not args.dry_run:
            converted = convert_indicator_floats(engine)
            print(f"Converted to real: {len(converted)} column(s)"
                  + (f" ({', '.join(converted)})" if converted else " (already real)"))
        if (args.vacuum or args.vacuum_full) and not args.dry_run:
            done = vacuum_tables(engine, full=args.vacuum_full)
            print(f"Vacuumed: {', '.join(done) if done else 'none (not Postgres)'}")

    elif args.cmd == "health":
        from sqlalchemy import func, select

        from alphadesk.models import (
            Alert,
            BulkBlockDeal,
            Concall,
            CorporateEvent,
            DailyPrice,
            DatasetFreshness,
            FinancialResult,
            FpiSectorBacktest,
            FpiSectorFlow,
            IndexDaily,
            IndexRrgDaily,
            InstitutionalFlowDaily,
            IntradayBreadthSnapshot,
            JournalEntry,
            MarketBreadthDaily,
            Report,
            ReportDelivery,
            ResearchStudy,
            ScreenerPreset,
            SectorFundamentalsQuarterly,
            SectorMetricsDaily,
            ShareholdingQuarterly,
            Stock,
            ThemeBasket,
            Watchlist,
        )

        with engine.connect() as conn:
            print("=== AlphaDesk DB Summary ===")
            for label, tbl in [
                ("stocks", Stock),
                ("daily_prices", DailyPrice),
                ("index_daily", IndexDaily),
                ("market_breadth_daily", MarketBreadthDaily),
                ("sector_metrics_daily", SectorMetricsDaily),
                ("index_rrg_daily", IndexRrgDaily),
                ("financial_results", FinancialResult),
                ("corporate_events", CorporateEvent),
                ("sector_fundamentals_quarterly", SectorFundamentalsQuarterly),
                ("institutional_flows_daily", InstitutionalFlowDaily),
                ("fpi_sector_flows", FpiSectorFlow),
                ("fpi_sector_backtest", FpiSectorBacktest),
                ("bulk_block_deals", BulkBlockDeal),
                ("shareholding_quarterly", ShareholdingQuarterly),
                ("concalls", Concall),
                ("alerts", Alert),
                ("reports", Report),
                ("report_deliveries", ReportDelivery),
                ("research_studies", ResearchStudy),
                ("theme_baskets", ThemeBasket),
                ("watchlists", Watchlist),
                ("journal_entries", JournalEntry),
                ("screener_presets", ScreenerPreset),
                ("intraday_breadth_snapshots", IntradayBreadthSnapshot),
            ]:
                cnt = conn.execute(select(func.count()).select_from(tbl)).scalar_one()
                print(f"  {label:<24}: {cnt:,}")
            print("\n=== Dataset Freshness ===")
            for row in conn.execute(select(DatasetFreshness)).all():
                print(
                    f"  {row.dataset_key:<20} | {row.status:<16} | latest={row.latest_data_date} | rows={row.row_count:,} | warnings={row.warning_count}"
                )

    if should_revalidate:
        from alphadesk.ops.revalidate import notify_web_revalidate

        notify_web_revalidate(settings, args.cmd)


def _connection_failure_message(exc: Exception) -> str | None:
    """One concise stderr line if exc is a DB connection failure, else None.

    Only DatabaseConnectionError and OperationalErrors with a transient
    connection cause qualify: an OperationalError from a query mid-command
    (missing table, statement timeout, ...) keeps its traceback. The db module
    is imported lazily, and only for exception types that look DB-related, so
    light commands (revalidate-web, test-telegram) stay light.
    """
    if type(exc).__name__ == "DatabaseConnectionError" and type(exc).__module__ == "alphadesk.db":
        return f"Error: {exc}; check network/DNS and DATABASE_URL"
    if type(exc).__name__ != "OperationalError":
        return None
    try:
        from alphadesk.db import _concise_reason, is_transient_connection_error
    except Exception:
        return None  # never mask the original failure with an import error
    if not is_transient_connection_error(exc):
        return None
    return (
        f"Error: could not connect to database: {_concise_reason(exc)}; "
        "check network/DNS and DATABASE_URL"
    )


def main() -> None:
    try:
        _main()
    except Exception as exc:
        message = _connection_failure_message(exc)
        if message is None:
            raise
        print(message, file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
