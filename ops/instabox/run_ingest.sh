#!/usr/bin/env bash
# AlphaDesk scheduler task runner for the instabox box.
# Usage: run_ingest.sh [daily|flows|desk|intraday|weekly|prune|all]
#   daily    -> alphadesk daily --days 7 (NSE EOD + recompute)
#   flows    -> alphadesk sync-flows, then alphadesk alert-health
#   desk     -> alphadesk sync-deals --days 7, check-alerts,
#               sync-concalls --days 45 --no-summaries, summarize-concalls --limit 40 (LLM)
#   intraday -> alphadesk intraday-breadth (one aggregate Upstox sample for the current 5-min slot)
#   weekly   -> alphadesk backup --keep 7, backfill-index-valuations --years 7,
#               backfill-history --refresh, run-studies
#   prune    -> alphadesk prune-db --vacuum
#   all      -> daily, flows, alert-health (manual catch-up)
set -uo pipefail

TASK="${1:-all}"
BASE_DIR="/data/home/alphadesk"
ENGINE_DIR="$BASE_DIR/engine"
LOG_DIR="$BASE_DIR/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/ingest-$(TZ=Asia/Kolkata date +%F).log"
exec >>"$LOG_FILE" 2>&1

echo "=== $(TZ=Asia/Kolkata date '+%F %T %Z') start task=$TASK ==="

exec 9>"$BASE_DIR/ingest.lock"
if ! flock -n 9; then
  echo "another AlphaDesk job is already running; skipping task=$TASK"
  exit 0
fi

cd "$ENGINE_DIR" || exit 1
ALPHADESK="$ENGINE_DIR/.venv/bin/alphadesk"
FAILED=""

run_step() {
  local name="$1"
  shift
  echo "--- $(TZ=Asia/Kolkata date '+%F %T %Z') $name: $* ---"
  local rc=0
  "$@" || rc=$?
  echo "--- $(TZ=Asia/Kolkata date '+%F %T %Z') $name exit=$rc ---"
  if [ "$rc" -ne 0 ]; then
    FAILED="${FAILED:+$FAILED,}$name"
  fi
  return 0
}

case "$TASK" in
  daily)
    run_step daily "$ALPHADESK" daily --days 7
    ;;
  flows)
    run_step sync-flows "$ALPHADESK" sync-flows
    run_step alert-health "$ALPHADESK" alert-health
    ;;
  desk)
    run_step sync-deals "$ALPHADESK" sync-deals --days 7
    run_step check-alerts "$ALPHADESK" check-alerts
    run_step sync-concalls "$ALPHADESK" sync-concalls --days 45 --no-summaries
    run_step summarize-concalls "$ALPHADESK" summarize-concalls --limit 40
    ;;
  intraday)
    run_step intraday "$ALPHADESK" intraday-breadth
    ;;
  weekly)
    run_step backup "$ALPHADESK" backup --keep 7
    run_step valuations "$ALPHADESK" backfill-index-valuations --years 7
    run_step backfill-history "$ALPHADESK" backfill-history --refresh
    run_step run-studies "$ALPHADESK" run-studies
    ;;
  prune)
    run_step prune "$ALPHADESK" prune-db --vacuum
    ;;
  all)
    run_step daily "$ALPHADESK" daily --days 7
    run_step sync-flows "$ALPHADESK" sync-flows
    run_step alert-health "$ALPHADESK" alert-health
    ;;
  *)
    echo "unknown task: $TASK (expected daily|flows|desk|intraday|weekly|prune|all)"
    exit 2
    ;;
esac

echo "=== $(TZ=Asia/Kolkata date '+%F %T %Z') done task=$TASK failed=${FAILED:-none} ==="

# Keep 60 days of ingest logs.
find "$LOG_DIR" -maxdepth 1 -name 'ingest-*.log' -mtime +60 -delete 2>/dev/null || true

if [ -n "$FAILED" ]; then
  exit 1
fi
