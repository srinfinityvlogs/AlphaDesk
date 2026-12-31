#!/usr/bin/env bash
# AlphaDesk NSE ingestion task for the instabox box.
# Usage: run_ingest.sh [daily|flows|all]
#   daily -> alphadesk daily --days 7
#   flows -> alphadesk sync-flows, then alphadesk alert-health
#   all   -> daily, flows, alert-health (default)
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
  echo "another AlphaDesk ingest is already running; skipping task=$TASK"
  exit 0
fi

cd "$ENGINE_DIR" || exit 1
ALPHADESK="$ENGINE_DIR/.venv/bin/alphadesk"

run_step() {
  local name="$1"
  shift
  echo "--- $(TZ=Asia/Kolkata date '+%F %T %Z') $name: $* ---"
  local rc=0
  "$@" || rc=$?
  echo "--- $(TZ=Asia/Kolkata date '+%F %T %Z') $name exit=$rc ---"
  return "$rc"
}

rc_daily=0
rc_flows=0
rc_alert=0

case "$TASK" in
  daily)
    run_step daily "$ALPHADESK" daily --days 7 || rc_daily=$?
    ;;
  flows)
    run_step sync-flows "$ALPHADESK" sync-flows || rc_flows=$?
    run_step alert-health "$ALPHADESK" alert-health || rc_alert=$?
    ;;
  all)
    run_step daily "$ALPHADESK" daily --days 7 || rc_daily=$?
    run_step sync-flows "$ALPHADESK" sync-flows || rc_flows=$?
    run_step alert-health "$ALPHADESK" alert-health || rc_alert=$?
    ;;
  *)
    echo "unknown task: $TASK (expected daily|flows|all)"
    exit 2
    ;;
esac

echo "=== $(TZ=Asia/Kolkata date '+%F %T %Z') done task=$TASK daily=$rc_daily flows=$rc_flows alert=$rc_alert ==="

# Keep 60 days of ingest logs.
find "$LOG_DIR" -maxdepth 1 -name 'ingest-*.log' -mtime +60 -delete 2>/dev/null || true
