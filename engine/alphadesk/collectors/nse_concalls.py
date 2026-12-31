"""NSE corporate-announcements collector for earnings con-calls (Wave B3).

Source research (2026-12-30): companies file con-call schedule intimations,
transcripts, investor presentations and audio-recording links with the
exchanges under SEBI LODR Regulation 30. NSE's public announcements JSON

    /api/corporate-announcements?index=equities&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY

returns every filing with symbol, category (``desc``), subject text
(``attchmntText``), a plain-English ``voiceSummary`` and the PDF attachment
URL on nsearchives.nseindia.in. Relevant categories are
"Analysts/Institutional Investor Meet/Con. Call Updates" and
"Investor Presentation". Verified fetchable from the build VM on 2026-12-30
(8-day window returned live rows incl. transcript/schedule/recording
filings); NSE may still WAF-block datacenter IPs at times, so the sync is
fail-soft and intended to run from the owner's Mac like other NSE syncs.
NSE terms restrict automated collection/redistribution — personal research
use only, consistent with the other NSE collectors. BSE carries the same
filings but its API refuses non-browser clients, and aggregators
(concall.in, DalalOS, Apify actors) are paid — neither is used.

Summaries: by default ``summary_json`` is *extractive* — keyword-section
quotes lifted verbatim from the transcript PDF text and labelled
``method: "extractive"``. When an OpenAI-compatible LLM is configured
(``LLM_API_KEY``/provider key + ``LLM_MODEL``, see ``llm_summary.py`` and
``.env.example``), ``sync-concalls`` stores ``method: "llm"`` summaries with
the same ``sections``/``key_quotes`` shape and falls back to extractive on
any API/JSON error. No key = no external API call.
"""

from __future__ import annotations

import io
import json
import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable

from sqlalchemy import select, update
from sqlalchemy.engine import Connection

from alphadesk.collectors.http_client import PoliteHttpClient, SourceBlockedError
from alphadesk.db import upsert_rows
from alphadesk.models import Concall, Stock

logger = logging.getLogger(__name__)
_PYPDF_WARNED = False
# Transcript PDFs from exchanges are often malformed; pypdf logs a warning per
# dictionary entry, flooding sync output. Extraction failures are already
# handled (empty text -> links-only), so keep pypdf at ERROR.
logging.getLogger("pypdf").setLevel(logging.ERROR)

NSE_ANNOUNCEMENTS_URL = "https://www.nseindia.com/api/corporate-announcements"
SOURCE_CODE = "NSE_ANNOUNCEMENTS"
SUMMARY_VERSION = "extractive_v1"

_CONCALL_DESC = "con. call"
_PRESENTATION_DESC = "investor presentation"

_MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"])}
_MONTHS.update({m[:3]: i for m, i in list(_MONTHS.items())})

_DATE_PATTERNS = [
    # 22 January 2027 / 22nd January, 2027
    re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b"),
    # January 22, 2027
    re.compile(r"\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b"),
    # 22-01-2027 / 22/01/2027 (Indian DD-MM-YYYY)
    re.compile(r"\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b"),
]


def announcements_url(start: date, end: date) -> str:
    return (
        f"{NSE_ANNOUNCEMENTS_URL}?index=equities"
        f"&from_date={start.strftime('%d-%m-%Y')}&to_date={end.strftime('%d-%m-%Y')}"
    )


def _row_text(row: dict[str, Any]) -> str:
    parts = [row.get("attchmntText") or "", row.get("voiceSummary") or ""]
    return " ".join(p for p in parts if p).strip()


def classify_announcement(row: dict[str, Any]) -> str | None:
    """Return transcript|recording|presentation|schedule, or None to skip."""
    desc = (row.get("desc") or "").lower()
    text = _row_text(row).lower()
    if _PRESENTATION_DESC in desc:
        return "presentation"
    if _CONCALL_DESC not in desc:
        return None
    if "transcript" in text:
        return "transcript"
    if "recording" in text or "audio" in text:
        return "recording"
    if "presentation" in text:
        return "presentation"
    if any(k in text for k in ("schedule", "intimation", "to be held", "will be held",
                                "earnings call", "conference call", "investor meet",
                                "analyst meet", "group meeting")):
        # "Outcome of ... meet" filings only confirm no UPSI was shared.
        if "outcome" in text and "scheduled" not in text:
            return None
        return "schedule"
    return None


def _all_dates(text: str) -> list[date]:
    """Candidate call dates; period-end dates ("quarter ended 30 Sep 2026")
    are excluded — they are the results period, not the call date."""
    out: list[date] = []
    for pat in _DATE_PATTERNS[:2]:
        for m in pat.finditer(text):
            if "ended" in text[max(0, m.start() - 40):m.start()].lower():
                continue
            a, b, y = m.group(1), m.group(2), int(m.group(3))
            if a.isdigit():
                day, mon = int(a), _MONTHS.get(b.lower())
            else:
                day, mon = int(b), _MONTHS.get(a.lower())
            if mon:
                try:
                    out.append(date(y, mon, day))
                except ValueError:
                    pass
    for m in _DATE_PATTERNS[2].finditer(text):
        try:
            out.append(date(int(m.group(3)), int(m.group(2)), int(m.group(1))))
        except ValueError:
            pass
    return out


def parse_call_date(text: str, filed: date, kind: str) -> date:
    """Best-effort call date from filing text; falls back to the filing date."""
    dates = [d for d in _all_dates(text) if abs((d - filed).days) <= 120]
    if not dates:
        return filed
    if kind == "schedule":
        future = [d for d in dates if d >= filed - timedelta(days=1)]
        return min(future) if future else max(dates)
    past = [d for d in dates if d <= filed]
    return max(past) if past else min(dates)


_TIME_RE = re.compile(
    r"\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?|hrs|hours|ist)?\b", re.IGNORECASE)


def parse_call_time(text: str) -> str | None:
    m = _TIME_RE.search(text)
    if not m:
        return None
    hh, mm, suffix = int(m.group(1)), int(m.group(2)), (m.group(3) or "").lower()
    if hh > 23 or mm > 59:
        return None
    if suffix.startswith("p") and hh < 12:
        hh += 12
    if suffix.startswith("a") and hh == 12:
        hh = 0
    return f"{hh:02d}:{mm:02d} IST"


_QUARTER_RE = re.compile(r"\bQ([1-4])\s*(?:FY\s*)?'?(\d{2,4})\b", re.IGNORECASE)
_PERIOD_END_RE = re.compile(
    r"(?:quarter|half year|nine months|year) ended\s+(?:"
    r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})|"
    r"([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}))", re.IGNORECASE)


def parse_quarter(text: str) -> str | None:
    """Normalise to 'Q2 FY27' from Q-labels or period-end phrasing."""
    m = _QUARTER_RE.search(text)
    if m:
        fy = int(m.group(2))
        fy = fy % 100
        return f"Q{m.group(1)} FY{fy:02d}"
    m = _PERIOD_END_RE.search(text)
    if m:
        mon = _MONTHS.get((m.group(2) or m.group(4)).lower())
        year = int(m.group(3) or m.group(6))
        if mon:
            # Indian FY ends in March: Jun->Q1, Sep->Q2, Dec->Q3, Mar->Q4.
            q = {6: 1, 9: 2, 12: 3, 3: 4}.get(mon)
            if q:
                fy = year + 1 if mon >= 4 else year
                return f"Q{q} FY{fy % 100:02d}"
    return None


# ---------------------------------------------------------------- extractive summary

_SECTIONS: dict[str, tuple[str, ...]] = {
    "guidance": ("guidance", "outlook", "we expect", "we target", "targeting",
                 "full year", "fy27", "fy28", "growth of", "revenue growth"),
    "capex": ("capex", "capital expenditure", "capacity expansion", "new plant",
              "investment of", "greenfield", "brownfield"),
    "margins": ("margin", "ebitda", "gross margin", "operating leverage",
                "cost savings", "pricing"),
    "order_book": ("order book", "order inflow", "orders worth", "pipeline",
                   "book-to-bill", "tender"),
    "risks": ("risk", "headwind", "challenge", "uncertainty", "slowdown",
              "pressure", "delay", "raw material"),
}
_SENTENCE_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])")
_SKIP_RE = re.compile(
    r"(good (morning|afternoon|evening)|thank you|thanks for|welcome|"
    r"forward-looking|safe harbour|safe harbor|operator|please go ahead|"
    r"ladies and gentlemen|disclaimer)", re.IGNORECASE)


def extractive_summary(text: str, max_per_section: int = 3) -> dict[str, Any] | None:
    """Keyword-section verbatim quotes from transcript text (no LLM).

    Shape is the contract a future LLM summariser must also produce:
    {method, version, sections: {name: [str]}, key_quotes: [str], note}.
    """
    clean = re.sub(r"\s+", " ", text or "").strip()
    if len(clean) < 500:
        return None
    sentences = [s.strip() for s in _SENTENCE_RE.split(clean)]
    sentences = [s for s in sentences
                 if 60 <= len(s) <= 420 and not _SKIP_RE.search(s)]
    if not sentences:
        return None

    sections: dict[str, list[str]] = {}
    for name, keywords in _SECTIONS.items():
        used: set[str] = set()  # a quote may serve two sections (margin + risk)
        scored: list[tuple[int, int, str]] = []
        for i, s in enumerate(sentences):
            low = s.lower()
            hits = sum(1 for k in keywords if k in low)
            if not hits:
                continue
            score = hits * 2 + (2 if re.search(r"\d", s) else 0) \
                + (1 if "%" in s or "crore" in low or "₹" in s else 0)
            scored.append((score, -i, s))
        scored.sort(reverse=True)
        picked = []
        for _score, _neg_i, s in scored:
            if s in used:
                continue
            picked.append(s)
            used.add(s)
            if len(picked) >= max_per_section:
                break
        if picked:
            sections[name] = picked
    if not sections:
        return None
    key_quotes = list(dict.fromkeys(
        q for name in ("guidance", "margins", "order_book", "capex", "risks")
        for q in sections.get(name, [])[:1]))[:5]
    return {
        "method": "extractive",
        "version": SUMMARY_VERSION,
        "sections": sections,
        "key_quotes": key_quotes,
        "note": "Extractive summary: verbatim quotes selected by keyword, not AI-generated. "
                "Read the transcript for context.",
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


def pdf_text(data: bytes, max_pages: int = 60) -> str:
    """Extract text from a transcript PDF; '' when unparseable/scanned."""
    try:
        from pypdf import PdfReader
    except ImportError:
        global _PYPDF_WARNED
        if not _PYPDF_WARNED:
            _PYPDF_WARNED = True
            logger.warning("pypdf not installed; skipping transcript text extraction "
                           "(pip install -e engine to enable extractive summaries)")
        return ""
    try:
        reader = PdfReader(io.BytesIO(data))
        parts = []
        for page in reader.pages[:max_pages]:
            try:
                parts.append(page.extract_text() or "")
            except Exception:
                continue
        return "\n".join(parts)
    except Exception as exc:
        logger.warning("Transcript PDF parse failed: %s", exc)
        return ""


# ---------------------------------------------------------------- sync

def parse_announcements(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Filter/classify raw NSE announcement rows into concall filing dicts."""
    out = []
    for row in rows or []:
        kind = classify_announcement(row)
        if not kind:
            continue
        symbol = (row.get("symbol") or "").strip().upper()
        if not symbol:
            continue
        filed_raw = (row.get("sort_date") or row.get("an_dt") or "")[:10]
        try:
            filed = date.fromisoformat(filed_raw)
        except ValueError:
            try:
                filed = datetime.strptime(filed_raw, "%d-%b-%Y").date()
            except ValueError:
                continue
        text = _row_text(row)
        out.append({
            "symbol": symbol,
            "kind": kind,
            "call_date": parse_call_date(text, filed, kind),
            "call_time": parse_call_time(text) if kind == "schedule" else None,
            "quarter": parse_quarter(text),
            "title": (row.get("attchmntText") or "").strip() or None,
            "url": (row.get("attchmntFile") or "").strip() or None,
            "filed_date": filed,
        })
    return out


def merge_filings(filings: list[dict[str, Any]]) -> dict[tuple[str, date], dict[str, Any]]:
    """Merge schedule/transcript/presentation/recording filings per call."""
    merged: dict[tuple[str, date], dict[str, Any]] = {}
    url_field = {"transcript": "transcript_url", "presentation": "presentation_url",
                 "recording": "recording_url"}
    for f in sorted(filings, key=lambda x: x["filed_date"]):
        key = (f["symbol"], f["call_date"])
        row = merged.setdefault(key, {
            "symbol": f["symbol"], "call_date": f["call_date"], "call_time": None,
            "quarter": None, "title": None, "transcript_url": None,
            "presentation_url": None, "recording_url": None,
        })
        if f["kind"] in url_field and f["url"]:
            row[url_field[f["kind"]]] = f["url"]
        if f.get("call_time"):
            row["call_time"] = f["call_time"]
        if f.get("quarter"):
            row["quarter"] = f["quarter"]
        if f["kind"] == "schedule" and f.get("title"):
            row["title"] = f["title"]
        elif not row["title"] and f.get("title"):
            row["title"] = f["title"]
    return merged


def _has_summary(summary: Any) -> bool:
    """A stored summary is usable when it carries sections or key points."""
    return isinstance(summary, dict) and bool(
        summary.get("sections") or summary.get("key_quotes")
    )


def sync_concalls(
    conn: Connection,
    client: PoliteHttpClient,
    start: date,
    end: date,
    source_id: int | None = None,
    summarise: bool = True,
    max_summaries: int = 40,
    summariser: Callable[[str, dict[str, Any] | None], dict[str, Any] | None] | None = None,
    upgrade_extractive: bool = False,
) -> dict[str, Any]:
    """Fetch NSE announcements for [start, end] and upsert concalls. Fail-soft
    per transcript PDF; raises only when the announcements fetch itself fails
    (the pipeline wrapper logs it and keeps prior data).

    ``summariser`` receives (transcript_text, context) and returns the stored
    summary shape; defaults to :func:`extractive_summary`. With
    ``upgrade_extractive=True`` calls that already hold an extractive summary
    are re-summarised, but only an ``llm`` result replaces them (a failed LLM
    call never overwrites an existing summary)."""
    client.prime_session("https://www.nseindia.com/companies-listing/corporate-filings-announcements")
    raw, _cached = client.fetch_cached(
        announcements_url(start, end),
        f"nse_announcements_{start:%Y%m%d}_{end:%Y%m%d}.json",
        use_cache=False,
        extra_headers={"Accept": "application/json"},
    )
    try:
        rows = json.loads(raw)
    except (ValueError, TypeError) as exc:
        raise RuntimeError(f"NSE announcements returned non-JSON ({len(raw)} bytes)") from exc
    if isinstance(rows, dict):
        rows = rows.get("data") or []
    filings = parse_announcements(rows if isinstance(rows, list) else [])
    merged = merge_filings(filings)

    summarise_fn = summariser or (lambda text, _ctx: extractive_summary(text))
    stock_rows = conn.execute(
        select(Stock.symbol, Stock.stock_id, Stock.company_name)).all()
    stock_ids = {sym: sid for sym, sid, _name in stock_rows}
    stock_names = {sym: name for sym, _sid, name in stock_rows}
    now = datetime.now(timezone.utc)
    upserts, skipped_unknown, summarised, upgraded = [], 0, 0, 0
    summary_attempts = 0
    max_summary_attempts = max(0, max_summaries) + 20
    for row in merged.values():
        sid = stock_ids.get(row["symbol"])
        if sid is None:
            skipped_unknown += 1
            continue
        existing = conn.execute(
            select(Concall.__table__).where(Concall.stock_id == sid,
                                            Concall.call_date == row["call_date"])
        ).mappings().one_or_none()
        existing_summary = existing["summary_json"] if existing else None
        has_summary = _has_summary(existing_summary)
        summary = existing_summary
        transcript_url = row["transcript_url"] or (existing["transcript_url"] if existing else None)
        needs_summary = (
            summarise
            and transcript_url
            and (summarised + upgraded) < max_summaries
            and summary_attempts < max_summary_attempts
            and (
                not has_summary
                or (upgrade_extractive and existing_summary.get("method") != "llm")
            )
        )
        if needs_summary:
            summary_attempts += 1
            try:
                pdf, _c = client.fetch_cached(
                    transcript_url,
                    f"concalls/{row['symbol']}_{row['call_date']:%Y%m%d}_transcript.pdf")
                ctx = {
                    "symbol": row["symbol"],
                    "company_name": stock_names.get(row["symbol"]),
                    "quarter": row["quarter"] or (existing["quarter"] if existing else None),
                    "call_date": row["call_date"].isoformat(),
                }
                candidate = summarise_fn(pdf_text(pdf), ctx)
                if candidate:
                    if not has_summary:
                        summary = candidate
                        summarised += 1
                    elif candidate.get("method") == "llm":
                        summary = candidate
                        upgraded += 1
            except Exception as exc:  # blocked/oversized PDF: keep links only
                logger.warning("Transcript fetch/summary failed for %s %s: %s",
                               row["symbol"], row["call_date"], exc)
        upserts.append({
            "stock_id": sid,
            "call_date": row["call_date"],
            "call_time": row["call_time"] or (existing["call_time"] if existing else None),
            "quarter": row["quarter"] or (existing["quarter"] if existing else None),
            "title": row["title"] or (existing["title"] if existing else None),
            "transcript_url": transcript_url,
            "presentation_url": row["presentation_url"] or (existing["presentation_url"] if existing else None),
            "recording_url": row["recording_url"] or (existing["recording_url"] if existing else None),
            "summary_json": summary,
            "source": SOURCE_CODE,
            "source_id": source_id,
            "updated_at": now,
        })
    written = upsert_rows(conn, Concall.__table__, upserts,
                          conflict_cols=["stock_id", "call_date"]) if upserts else 0
    return {
        "announcements_in": len(rows) if isinstance(rows, list) else 0,
        "filings_matched": len(filings),
        "calls_upserted": written,
        "summaries_created": summarised,
        "summaries_upgraded": upgraded,
        "skipped_unknown_symbol": skipped_unknown,
    }


def summarize_existing_concalls(
    conn: Connection,
    client: PoliteHttpClient,
    *,
    summariser: Callable[[str, dict[str, Any] | None], dict[str, Any] | None],
    limit: int = 40,
    upgrade_extractive: bool = False,
    refresh_cache: bool = False,
) -> dict[str, Any]:
    """Generate missing/upgraded summaries for stored calls with transcripts.

    Targets the newest calls first and caps created+upgraded summaries at
    ``limit`` per run. Uses cached transcript PDFs when present (no NSE
    request); missing PDFs are fetched via ``client``. An existing summary is
    only replaced by a ``method="llm"`` result, so a failed LLM call never
    overwrites an extractive summary.
    """
    rows = conn.execute(
        select(
            Concall.stock_id, Concall.call_date, Concall.transcript_url,
            Concall.quarter, Concall.summary_json,
            Stock.symbol, Stock.company_name,
        )
        .join(Stock, Stock.stock_id == Concall.stock_id)
        .where(Concall.transcript_url.is_not(None))
        .order_by(Concall.call_date.desc(), Stock.symbol)
    ).mappings().all()
    now = datetime.now(timezone.utc)
    scanned, attempted, created, upgraded, failed = len(rows), 0, 0, 0, 0
    # Bound total attempts too, so a fail-soft summariser (LLM down, PDFs with
    # no extractable text) cannot turn one capped run into hundreds of calls.
    max_attempts = max(0, limit) + 20
    for row in rows:
        existing = row["summary_json"]
        has_summary = _has_summary(existing)
        if has_summary and not (upgrade_extractive and existing.get("method") != "llm"):
            continue
        if created + upgraded >= max(0, limit) or attempted >= max_attempts:
            break
        attempted += 1
        try:
            pdf, _cached = client.fetch_cached(
                row["transcript_url"],
                f"concalls/{row['symbol']}_{row['call_date']:%Y%m%d}_transcript.pdf",
                refresh_cache=refresh_cache,
            )
            ctx = {
                "symbol": row["symbol"],
                "company_name": row["company_name"],
                "quarter": row["quarter"],
                "call_date": row["call_date"].isoformat(),
            }
            candidate = summariser(pdf_text(pdf), ctx)
        except Exception as exc:  # blocked/oversized PDF: leave row as-is
            failed += 1
            logger.warning("Transcript fetch/summary failed for %s %s: %s",
                           row["symbol"], row["call_date"], exc)
            continue
        if not candidate:
            continue
        if not has_summary:
            new_summary = candidate
            created += 1
        elif candidate.get("method") == "llm":
            new_summary = candidate
            upgraded += 1
        else:
            continue
        conn.execute(
            update(Concall)
            .where(Concall.stock_id == row["stock_id"],
                   Concall.call_date == row["call_date"])
            .values(summary_json=new_summary, updated_at=now)
        )
    return {
        "transcripts_with_url": scanned,
        "attempted": attempted,
        "summaries_created": created,
        "summaries_upgraded": upgraded,
        "failed": failed,
    }
