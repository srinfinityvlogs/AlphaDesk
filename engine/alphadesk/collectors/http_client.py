"""Polite HTTP client with raw snapshot caching, retries, and typed NSE error handling."""

from __future__ import annotations

import logging
import time
from pathlib import Path

import requests

logger = logging.getLogger(__name__)

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
}


class SourceNotFoundError(Exception):
    """Raised on HTTP 404 (often indicates weekend/holiday or missing archive)."""


class SourceBlockedError(Exception):
    """Raised on HTTP 403/429 (Akamai/WAF block — do NOT retry aggressively)."""


class PoliteHttpClient:
    def __init__(
        self,
        raw_dir: Path,
        timeout_s: int = 30,
        max_retries: int = 3,
        polite_delay_s: float = 0.35,
    ) -> None:
        self.raw_dir = raw_dir
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self.polite_delay_s = polite_delay_s
        self.session = requests.Session()
        self.session.headers.update(DEFAULT_HEADERS)
        self._last_req_ts = 0.0

    def prime_session(self, url: str) -> None:
        """GET a page once to seed cookies for follow-up API requests on the same site."""
        elapsed = time.monotonic() - self._last_req_ts
        if elapsed < self.polite_delay_s:
            time.sleep(self.polite_delay_s - elapsed)
        self._last_req_ts = time.monotonic()
        try:
            resp = self.session.get(url, timeout=self.timeout_s)
            logger.info("Session warm-up %s -> HTTP %s", url, resp.status_code)
        except requests.RequestException as exc:  # API call will surface a clear error
            logger.warning("Session warm-up failed for %s: %s", url, exc)

    def fetch_cached(
        self,
        url: str,
        cache_rel_path: str,
        use_cache: bool = True,
        refresh_cache: bool = False,
        extra_headers: dict[str, str] | None = None,
    ) -> tuple[bytes, bool]:
        """Fetch URL bytes with disk cache. Returns (content_bytes, from_cache)."""
        cache_path = self.raw_dir / cache_rel_path
        if use_cache and not refresh_cache and cache_path.exists() and cache_path.stat().st_size > 0:
            return cache_path.read_bytes(), True

        backoffs = [2.0, 6.0, 15.0]
        last_err: Exception | None = None

        for attempt in range(self.max_retries):
            elapsed = time.monotonic() - self._last_req_ts
            if elapsed < self.polite_delay_s:
                time.sleep(self.polite_delay_s - elapsed)

            try:
                self._last_req_ts = time.monotonic()
                resp = self.session.get(url, timeout=self.timeout_s, headers=extra_headers)
                if resp.status_code == 200:
                    data = resp.content
                    cache_path.parent.mkdir(parents=True, exist_ok=True)
                    cache_path.write_bytes(data)
                    return data, False
                if resp.status_code == 404:
                    raise SourceNotFoundError(f"HTTP 404 for {url}")
                if resp.status_code in (403, 429):
                    raise SourceBlockedError(
                        f"HTTP {resp.status_code} (blocked/rate-limited) for {url}"
                    )
                last_err = RuntimeError(f"HTTP {resp.status_code} for {url}")
            except (SourceNotFoundError, SourceBlockedError):
                raise
            except requests.RequestException as exc:
                last_err = exc

            if attempt < self.max_retries - 1:
                sleep_s = backoffs[min(attempt, len(backoffs) - 1)]
                logger.warning("Retry %d/%d for %s in %.1fs (%s)", attempt + 1, self.max_retries, url, sleep_s, last_err)
                time.sleep(sleep_s)

        raise RuntimeError(f"Failed to fetch {url} after {self.max_retries} attempts: {last_err}")
