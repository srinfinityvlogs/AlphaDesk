"""Optional LLM summaries for earnings-call transcripts (llm_v1).

Calls an OpenAI-compatible ``/chat/completions`` endpoint, which covers
free-tier providers (Google Gemini, Groq, OpenRouter) as well as OpenAI and
custom gateways. Configuration comes from ``Settings.llm`` (``LLM_API_KEY``
or a provider key + ``LLM_MODEL``; see ``.env.example``).

Fail-soft by design: any HTTP/JSON/validation failure returns ``None`` and
``sync-concalls`` falls back to the deterministic extractive summary. A
missing key performs no network call at all. Transcripts are public exchange
filings; still, sending them to a third-party API is opt-in via env config.

The stored summary uses the same shape as the extractive summary
(``sections`` / ``key_quotes`` / ``note``) plus ``method: "llm"``, ``model``
and ``version: "llm_v1"``. The prompt forbids inventing facts and asks for
JSON only.
"""

from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any

import requests

from alphadesk.config import LlmConfig

logger = logging.getLogger(__name__)

LLM_VERSION = "llm_v1"
MIN_TRANSCRIPT_CHARS = 500
SECTION_KEYS = ("guidance", "capex", "margins", "order_book", "risks")
_MAX_SECTION_ITEMS = 4
_MAX_SECTION_CHARS = 420
_MAX_KEY_POINTS = 5

_SYSTEM_PROMPT = """You summarise earnings-call transcripts of Indian listed companies for a personal research dashboard.
Use ONLY facts explicitly stated in the transcript. Never invent numbers, guidance, people, customers or events. Keep exact figures, units (₹ crore, %, bps) and periods (e.g. Q2 FY27, H1 FY27) as stated.
Return ONLY a JSON object with this exact shape:
{
  "sections": {
    "guidance": ["..."],
    "capex": ["..."],
    "margins": ["..."],
    "order_book": ["..."],
    "risks": ["..."]
  },
  "key_quotes": ["..."]
}
Rules:
- Each section is an array of 0 to 4 concise, self-contained bullet points (max 35 words each).
- guidance: management outlook, targets, growth or earnings guidance.
- capex: capex plans, capacity expansion, new plants, investments.
- margins: margins, pricing, costs, operating leverage.
- order_book: order book, order inflows, pipeline and demand.
- risks: risks, headwinds, challenges, uncertainties.
- key_quotes: 3 to 5 of the most important takeaways for an investor (short bullets, no quotation marks, no invented numbers).
- If a section is not discussed, use [].
- No markdown, no commentary, JSON only."""


def _prepare_text(text: str, max_chars: int) -> str:
    clean = re.sub(r"\s+", " ", text or "").strip()
    if max_chars <= 0 or len(clean) <= max_chars:
        return clean
    marker = " [...] "
    budget = max(200, max_chars - len(marker))
    head = int(budget * 0.6)
    tail = budget - head
    return clean[:head] + marker + clean[-tail:]


def _build_user_prompt(text: str, context: dict[str, Any] | None) -> str:
    ctx = context or {}
    lines = []
    if ctx.get("symbol"):
        lines.append(f"Symbol: {ctx['symbol']}")
    if ctx.get("company_name"):
        lines.append(f"Company: {ctx['company_name']}")
    if ctx.get("quarter"):
        lines.append(f"Quarter: {ctx['quarter']}")
    if ctx.get("call_date"):
        lines.append(f"Call date: {ctx['call_date']}")
    header = ("\n".join(lines) + "\n\n") if lines else ""
    return f"{header}TRANSCRIPT:\n{text}"


def _clean_list(values: Any, *, max_items: int, max_chars: int) -> list[str]:
    if not isinstance(values, list):
        return []
    out: list[str] = []
    for value in values:
        if not isinstance(value, str):
            continue
        item = re.sub(r"\s+", " ", value).strip().strip('"').strip("“”").strip()
        if not item:
            continue
        if len(item) > max_chars:
            item = item[: max_chars - 1].rstrip() + "…"
        if item in out:
            continue
        out.append(item)
        if len(out) >= max_items:
            break
    return out


def parse_llm_summary(content: str, model: str) -> dict[str, Any] | None:
    """Validate the model's JSON reply into the stored summary shape."""
    raw = (content or "").strip()
    if not raw:
        return None
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
        raw = re.sub(r"\s*```$", "", raw)
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        obj = json.loads(raw[start : end + 1])
    except (TypeError, ValueError):
        return None
    if not isinstance(obj, dict):
        return None

    sections_in = obj.get("sections") if isinstance(obj.get("sections"), dict) else {}
    sections: dict[str, list[str]] = {}
    for key in SECTION_KEYS:
        cleaned = _clean_list(
            sections_in.get(key),
            max_items=_MAX_SECTION_ITEMS,
            max_chars=_MAX_SECTION_CHARS,
        )
        if cleaned:
            sections[key] = cleaned
    key_points = _clean_list(
        obj.get("key_quotes"),
        max_items=_MAX_KEY_POINTS,
        max_chars=_MAX_SECTION_CHARS,
    )
    if not sections and not key_points:
        return None

    return {
        "method": "llm",
        "version": LLM_VERSION,
        "model": model,
        "sections": sections,
        "key_quotes": key_points,
        "note": (
            f"AI-generated summary from the filed transcript ({model}). "
            "It can make mistakes — verify figures against the transcript before acting."
        ),
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def _extract_message(data: Any) -> str | None:
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return None
    if isinstance(content, list):
        parts = [
            part.get("text", "")
            for part in content
            if isinstance(part, dict)
        ]
        content = " ".join(parts)
    return content if isinstance(content, str) else None


def llm_summary(
    text: str,
    config: LlmConfig,
    *,
    context: dict[str, Any] | None = None,
    max_retries: int = 2,
) -> dict[str, Any] | None:
    """Summarise a transcript via the configured LLM; ``None`` on any failure.

    Never raises. Retries transient HTTP 429/5xx responses; a non-retryable
    HTTP error or invalid JSON returns ``None`` so the caller can fall back.
    """
    if not config.enabled:
        return None
    prepared = _prepare_text(text, config.max_input_chars)
    if len(prepared) < MIN_TRANSCRIPT_CHARS:
        return None

    url = f"{config.base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {config.api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": config.model,
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": _build_user_prompt(prepared, context)},
        ],
    }

    for attempt in range(max_retries + 1):
        try:
            resp = requests.post(url, headers=headers, json=payload, timeout=config.timeout_s)
        except requests.RequestException as exc:
            logger.warning("LLM summary request failed (%s %s): %s", config.model, url, exc)
            if attempt < max_retries:
                time.sleep(2 ** (attempt + 1))
                continue
            return None

        if resp.status_code == 200:
            try:
                data = resp.json()
            except ValueError:
                logger.warning("LLM summary returned non-JSON response (%s)", config.model)
                return None
            message = _extract_message(data)
            summary = parse_llm_summary(message or "", config.model)
            if summary is None:
                logger.warning("LLM summary response did not match the expected JSON (%s)",
                               config.model)
            return summary

        if resp.status_code in (429, 500, 502, 503, 504) and attempt < max_retries:
            wait_s = min(30, 2 ** (attempt + 2))
            logger.warning(
                "LLM summary HTTP %s (%s); retrying in %ss",
                resp.status_code, config.model, wait_s,
            )
            time.sleep(wait_s)
            continue

        logger.warning(
            "LLM summary failed (HTTP %s, %s): %s",
            resp.status_code, config.model, (resp.text or "")[:200],
        )
        return None
    return None
