"""Instant web-cache refresh after ingest (optional, opt-in).

The web app caches shared EOD reads for 60-300s under the ``alphadesk-eod``
tag. After a successful data-changing engine run, POSTing to the web app's
``/api/revalidate`` endpoint invalidates that tag immediately, so the next
page view shows the fresh ingest instead of waiting out the TTL.

Enabled only when both ``ALPHADESK_WEB_URL`` (or ``APP_BASE_URL``) and
``REVALIDATE_SECRET`` are set in the engine ``.env`` — mirroring the optional
Telegram pattern. When unconfigured this is a silent no-op. Failures are
reported as a warning line and never raised: a cache-refresh hiccup must not
fail an ingest that already succeeded (the TTL remains the fallback).
"""

from __future__ import annotations

from typing import Any, Callable

import requests

from alphadesk.collectors.report_feeds import VERIFY_TLS
from alphadesk.config import Settings


def revalidate_web_cache(
    settings: Settings,
    source: str,
    *,
    timeout_s: float = 10.0,
) -> dict[str, Any]:
    """Ask the web app to drop its EOD cache. Returns a structured result; never raises."""
    base = (settings.alphadesk_web_url or "").strip().rstrip("/")
    secret = (settings.revalidate_secret or "").strip()
    if not base or not secret:
        return {
            "sent": False,
            "skipped": True,
            "reason": "ALPHADESK_WEB_URL / REVALIDATE_SECRET not configured",
        }
    try:
        resp = requests.post(
            f"{base}/api/revalidate",
            json={"source": source},
            headers={"Authorization": f"Bearer {secret}"},
            timeout=timeout_s,
            verify=VERIFY_TLS,
        )
        ok = resp.status_code == 200
        return {
            "sent": ok,
            "status_code": resp.status_code,
            "error": None if ok else resp.text[:200],
        }
    except Exception as exc:  # noqa: BLE001 - fail-soft by design, see module docstring
        return {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}


def notify_web_revalidate(
    settings: Settings,
    source: str,
    *,
    log: Callable[[str], None] = print,
) -> dict[str, Any]:
    """Revalidate and log one line (silent when unconfigured). Never raises."""
    result = revalidate_web_cache(settings, source)
    if result.get("skipped"):
        return result
    if result.get("sent"):
        log(f"Web cache revalidated (source={source}).")
    else:
        detail = result.get("error") or f"HTTP {result.get('status_code')}"
        log(f"WARNING: web cache revalidation failed (source={source}): {detail}")
    return result
