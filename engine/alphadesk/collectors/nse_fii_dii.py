"""Collect NSE FII/DII provisional cash activity (+ optional Upstox NSE cash history)."""

from __future__ import annotations

import json
import logging
from datetime import date
from typing import Any

import requests

from alphadesk.calcs.flows import (
    NSE_SEGMENT_COMBINED,
    FlowParseError,
    parse_nse_fii_dii,
    parse_upstox_activity,
)
from alphadesk.collectors.http_client import PoliteHttpClient
from alphadesk.config import FlowConfig

logger = logging.getLogger(__name__)


def fetch_nse_fii_dii(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    *,
    on_date: date,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Fetch the latest-session NSE combined provisional FII/DII cash rows.

    ``api/fiidiiTradeReact`` only serves the most recent session, so history builds up one
    session at a time with each sync. The raw JSON snapshot is cached per run date.
    """
    client.prime_session(cfg.nse_fii_dii_bootstrap_url)
    raw, _from_cache = client.fetch_cached(
        cfg.nse_fii_dii_api_url,
        f"nse/fii_dii/fiidiiTradeReact_{on_date.isoformat()}.json",
        use_cache=not refresh,
        refresh_cache=refresh,
        extra_headers={
            "Accept": "application/json, text/plain, */*",
            "Referer": cfg.nse_fii_dii_bootstrap_url,
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    try:
        payload = json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError as exc:
        snippet = raw[:180].decode("utf-8", errors="replace").replace("\n", " ")
        raise FlowParseError(f"NSE FII/DII response is not JSON ({snippet!r})") from exc
    return parse_nse_fii_dii(payload)


def fetch_upstox_cash(
    cfg: FlowConfig,
    token: str,
    category: str,
    *,
    timeout_s: int = 30,
) -> list[dict[str, Any]]:
    """Fetch latest 30 trading days of NSE cash activity for FII or DII from Upstox.

    Optional path: requires ``UPSTOX_ANALYTICS_TOKEN`` in the environment. Amounts are returned
    by Upstox directly in ₹ crore (stored as received). The Upstox series is NSE-only (``NSE_CASH``).
    """
    cat = category.upper()
    ep = "fii" if cat == "FII" else "dii"
    url = f"{cfg.upstox_base_url.rstrip('/')}/{ep}"
    resp = requests.get(
        url,
        params={"data_type": "NSE_EQ|CASH", "interval": "1D"},
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        timeout=timeout_s,
    )
    if resp.status_code in (401, 403):
        raise FlowParseError(
            f"Upstox rejected the analytics token for {cat} (HTTP {resp.status_code}); "
            "check UPSTOX_ANALYTICS_TOKEN in .env"
        )
    if resp.status_code != 200:
        raise FlowParseError(f"Upstox {cat} HTTP {resp.status_code}: {resp.text[:160]}")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise FlowParseError(f"Upstox {cat} response is not JSON") from exc
    if isinstance(payload, dict) and str(payload.get("status", "")).lower() == "error":
        raise FlowParseError(f"Upstox {cat} error: {str(payload.get('errors') or payload)[:200]}")
    return parse_upstox_activity(payload, cat)


__all__ = [
    "NSE_SEGMENT_COMBINED",
    "fetch_nse_fii_dii",
    "fetch_upstox_cash",
    "parse_nse_fii_dii",
    "parse_upstox_activity",
]
