#!/usr/bin/env python3
"""Minimal authenticated HTTP trigger for AlphaDesk ingestion on an instabox box.

The Cloudflare Worker (workers/report-scheduler) calls POST /run on this
service at the IST slots (weekday ingestion, weekday desk ops, weekday
intraday breadth samples every 5 minutes 09:15-15:30, Saturday maintenance,
first-Sunday prune). Each request starts run_ingest.sh in the background; the
script takes a flock so overlapping triggers cannot run two jobs at once. Only
stdlib is used.
"""

from __future__ import annotations

import hmac
import json
import os
import subprocess
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path("/data/home/alphadesk")
RUN_SCRIPT = BASE_DIR / "run_ingest.sh"
LOG_DIR = BASE_DIR / "logs"
TOKEN = os.environ.get("ALPHADESK_INGEST_TOKEN", "").strip()
PORT = int(os.environ.get("PORT", "8791"))
VALID_TASKS = ("daily", "flows", "desk", "intraday", "weekly", "prune", "all")
IST = timezone(timedelta(hours=5, minutes=30))


def _log(message: str) -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(IST).strftime("%Y-%m-%d %H:%M:%S IST")
    with (LOG_DIR / "trigger.log").open("a", encoding="utf-8") as fh:
        fh.write(f"{stamp} {message}\n")


class Handler(BaseHTTPRequestHandler):
    server_version = "AlphaDeskIngestTrigger/1.0"

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        header = self.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return False
        supplied = header[len("Bearer ") :].strip()
        return bool(TOKEN) and hmac.compare_digest(supplied, TOKEN)

    def do_GET(self) -> None:  # noqa: N802
        if self.path in ("/", "/health"):
            self._json(200, {"ok": True, "service": "alphadesk-ingest-trigger"})
            return
        self._json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/run":
            self._json(404, {"error": "Not found"})
            return
        if not self._authorized():
            _log(f"401 unauthorized request from {self.client_address[0]}")
            self._json(401, {"error": "Unauthorized"})
            return

        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(min(length, 4096)) if length > 0 else b""
        task = "all"
        if raw:
            try:
                body = json.loads(raw.decode("utf-8"))
                if isinstance(body, dict) and body.get("task") is not None:
                    task = str(body["task"])
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._json(400, {"error": "Invalid JSON body"})
                return
        if task not in VALID_TASKS:
            self._json(400, {"error": f"task must be one of {VALID_TASKS}"})
            return

        LOG_DIR.mkdir(parents=True, exist_ok=True)
        log_path = LOG_DIR / f"ingest-{datetime.now(IST):%Y-%m-%d}.log"
        try:
            with log_path.open("ab") as log_fh:
                subprocess.Popen(
                    ["/bin/bash", str(RUN_SCRIPT), task],
                    stdin=subprocess.DEVNULL,
                    stdout=log_fh,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                    cwd=str(BASE_DIR / "engine"),
                )
        except OSError as exc:
            _log(f"failed to start ingest task={task}: {exc}")
            self._json(500, {"error": "Failed to start ingestion"})
            return

        _log(f"202 accepted task={task}")
        self._json(202, {"accepted": True, "task": task, "log": str(log_path)})

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        # Keep the default noisy access log out of systemd journals.
        return


def main() -> None:
    if not TOKEN:
        raise SystemExit("ALPHADESK_INGEST_TOKEN is required")
    if not RUN_SCRIPT.exists():
        raise SystemExit(f"Missing run script: {RUN_SCRIPT}")
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    _log(f"listening on 127.0.0.1:{PORT}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
