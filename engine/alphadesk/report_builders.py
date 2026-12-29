"""Deterministic section builders for Phase 5 reports (report_v1.0).

No LLM, no free-form narrative: every sentence is assembled by code from stored DB rows plus
explicitly labelled external snapshots (Yahoo global closes, RSS link-outs). Anything missing
is listed in ``ctx.missing`` and rendered as Pending Update / Unavailable.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from alphadesk.calcs.reports import fmt_cr, fmt_num, fmt_pct, fmt_signed_num
from alphadesk.report_core import (
    STATUS_LABELS,
    IndexInfo,
    ReportContext,
    fmt_date_long,
    fmt_date_med,
    fmt_date_short,
    fmt_dt_ist,
)

SECTOR_FLOW_RE = re.compile(
    r"\b(bank|banks|nifty it|it stocks|auto|pharma|metal|fmcg|realty|energy|sector|sectors|"
    r"fii|dii|fpis?|fund flow|flows?|rupee|oil|gold|bond yield|yield|psu|financial services|"
    r"healthcare|consumer|capital goods|infra|power|telecom|chemicals|cement)\b",
    re.IGNORECASE,
)
DEAL_RE = re.compile(
    r"\b(order|orders|acquisition|acquires?|merger|merges?|stake|buyback|promoter|promoters|"
    r"block deal|qip|ipo|contract|wins?|joint venture|investment|divest|divestment|takeover)\b",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Small block builders
# ---------------------------------------------------------------------------


def _kpi(
    label: str,
    value: str,
    *,
    sub: str | None = None,
    delta: str | None = None,
    tone: str = "neutral",
    status: str | None = None,
    source: str | None = None,
) -> dict[str, Any]:
    return {
        "label": label,
        "value": value,
        "sub": sub,
        "delta": delta,
        "tone": tone,
        "status": status,
        "source": source,
    }


def _tone(value: float | None) -> str:
    if value is None or value == 0:
        return "neutral"
    return "pos" if value > 0 else "neg"


def _chg(pct: float | None) -> str | None:
    return None if pct is None else fmt_pct(pct, 2, signed=True)


def _col(key: str, label: str, align: str = "left") -> dict[str, str]:
    return {"key": key, "label": label, "align": align}


def _table(
    title: str | None,
    columns: list[dict[str, str]],
    rows: list[dict[str, Any]],
    *,
    note: str | None = None,
    status: str | None = None,
    source: str | None = None,
) -> dict[str, Any]:
    return {
        "type": "table",
        "title": title,
        "columns": columns,
        "rows": rows,
        "note": note,
        "status": status,
        "source": source,
    }


def _paragraph(text: str, *, status: str | None = None, source: str | None = None) -> dict[str, Any]:
    return {"type": "paragraph", "text": text, "status": status, "source": source}


def _bullets(items: list[str], *, title: str | None = None, status: str | None = None, note: str | None = None) -> dict[str, Any]:
    return {"type": "bullets", "title": title, "items": items, "status": status, "note": note}


def _callout(tone: str, title: str, *, text: str | None = None, items: list[str] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"type": "callout", "tone": tone, "title": title, "text": text}
    if items:
        out["items"] = items
    return out


def _kpis(items: list[dict[str, Any]]) -> dict[str, Any]:
    return {"type": "kpis", "items": items}


def _sparkline(title: str, points: list[dict[str, Any]], *, change_pct: float | None = None, note: str | None = None) -> dict[str, Any]:
    return {"type": "sparkline", "title": title, "points": points, "change_pct": change_pct, "note": note}


FEED_SECTION_LABELS = {
    "economy_policy": "Economy & policy",
    "markets": "Markets",
    "companies": "Companies",
    "world": "World",
}


# ---------------------------------------------------------------------------
# News link helpers
# ---------------------------------------------------------------------------


def _sorted_news(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        items,
        key=lambda i: (i.get("published_at") is not None, i.get("published_at") or ""),
        reverse=True,
    )


def _ensure_section_feeds(ctx: ReportContext, sec: dict[str, Any], feed_section: str) -> None:
    feeds = ctx.news_feeds(feed_section)
    label = FEED_SECTION_LABELS.get(feed_section, feed_section)
    if not feeds:
        ctx.add_missing(
            f"RSS — {label}",
            f"rss_{feed_section}",
            f"RSS — {label}",
            "Unavailable",
            "RSS feeds were not fetched for this edition (offline or --no-feeds run).",
            sec["id"],
        )
        return
    for f in feeds:
        if f.get("status") != "ok":
            ctx.add_missing(
                f"RSS feed — {f.get('name', f.get('id'))}",
                f"rss_{f.get('id')}",
                f"RSS feed — {f.get('name', f.get('id'))}",
                "Unavailable",
                f"Feed fetch failed: {f.get('error') or 'unknown error'}",
                sec["id"],
            )


def _emit_links(
    ctx: ReportContext,
    sec: dict[str, Any],
    items: list[dict[str, Any]],
    *,
    title: str | None,
    limit: int = 8,
    empty_text: str,
    note: str | None = None,
) -> None:
    picked = _sorted_news(items)[:limit]
    if picked:
        sec["blocks"].append(
            {
                "type": "links",
                "title": title,
                "items": [
                    {
                        "title": i.get("title"),
                        "source": i.get("source"),
                        "url": i.get("url"),
                        "published_at": i.get("published_at"),
                    }
                    for i in picked
                ],
                "note": note,
            }
        )
    else:
        sec["blocks"].append(_paragraph(empty_text, status="Unavailable"))


def _news_section_links(
    ctx: ReportContext,
    sec: dict[str, Any],
    feed_section: str,
    *,
    kind: str | None = None,
    title: str | None,
    limit: int = 8,
    empty_text: str,
    note: str | None = "Headlines link out to the publisher; article text is not stored, reproduced or summarised.",
) -> None:
    _ensure_section_feeds(ctx, sec, feed_section)
    items = ctx.news_items(feed_section)
    if kind:
        items = [i for i in items if i.get("kind") == kind]
    _emit_links(ctx, sec, items, title=title, limit=limit, empty_text=empty_text, note=note)


def _keyword_links(
    ctx: ReportContext,
    sec: dict[str, Any],
    title: str,
    *,
    regex: re.Pattern[str],
    limit: int = 8,
    empty_text: str,
    note: str | None = "Headline link-outs only — titles are matched by keyword, not summarised.",
) -> None:
    items = [
        i
        for i in ((ctx.data.news or {}).get("items") or [])
        if i.get("kind") == "media" and regex.search(i.get("title") or "")
    ]
    _emit_links(ctx, sec, items, title=title, limit=limit, empty_text=empty_text, note=note)


# ---------------------------------------------------------------------------
# Shared blocks: global snapshot, calendar, feeds, our-read
# ---------------------------------------------------------------------------


def _world_blocks(ctx: ReportContext, sec: dict[str, Any]) -> None:
    snap = ctx.data.global_snapshot
    if not snap or snap.get("status") == "failed" or (
        not (snap.get("indices") or []) and not (snap.get("commodities_fx") or [])
    ):
        detail = (snap or {}).get("error") or "Global snapshot fetch returned no usable rows."
        ctx.add_missing(
            "Yahoo Finance global snapshot",
            "global_snapshot",
            "Yahoo Finance global snapshot",
            "Unavailable",
            f"No global indices/FX/commodities snapshot is available for this edition ({detail}).",
            sec["id"],
        )
        sec["blocks"].append(
            _kpis([_kpi("Global markets snapshot", "Unavailable", sub=str(detail)[:160], status="Unavailable")])
        )
        return

    if snap.get("status") == "fallback":
        reused = snap.get("reused_from") or {}
        sec["blocks"].append(
            _callout(
                "warn",
                "Live global fetch failed — reusing the latest stored snapshot",
                text=(
                    f"Showing the snapshot stored with report #{reused.get('report_id', '?')} "
                    f"({reused.get('report_type', '?')} · {reused.get('report_date', '?')}), "
                    f"fetched {fmt_dt_ist(snap.get('fetched_at'))}. Treat values as Latest Available."
                ),
            )
        )
    indices = snap.get("indices") or []
    if indices:
        rows = [
            {
                "name": r["name"],
                "close": fmt_num(r.get("close"), 2),
                "change": _chg(r.get("pct_change")) or "—",
                "as_of": fmt_date_short(date.fromisoformat(r["as_of"])) if r.get("as_of") else "—",
            }
            for r in indices
        ]
        sec["blocks"].append(
            _table(
                "Global indices (9)",
                [_col("name", "Index"), _col("close", "Close", "right"), _col("change", "1D", "right"), _col("as_of", "As of", "right")],
                rows,
                note=f"{len(indices)} of 9 configured global indices returned a usable daily close.",
                source="Yahoo Finance via yfinance · daily closes (not real-time)",
                status="Latest Available" if snap.get("status") == "fallback" else None,
            )
        )
    else:
        sec["blocks"].append(_paragraph("Global indices: Unavailable — no rows returned.", status="Unavailable"))
    comm = snap.get("commodities_fx") or []
    if comm:
        rows = [
            {
                "name": r["name"],
                "close": fmt_num(r.get("close"), 2),
                "change": _chg(r.get("pct_change")) or "—",
                "as_of": fmt_date_short(date.fromisoformat(r["as_of"])) if r.get("as_of") else "—",
            }
            for r in comm
        ]
        sec["blocks"].append(
            _table(
                "Commodities & FX (6)",
                [_col("name", "Instrument"), _col("close", "Close", "right"), _col("change", "1D", "right"), _col("as_of", "As of", "right")],
                rows,
                note=f"{len(comm)} of 6 configured commodities/FX instruments returned a usable daily close.",
                source="Yahoo Finance via yfinance · daily closes (not real-time)",
                status="Latest Available" if snap.get("status") == "fallback" else None,
            )
        )
    else:
        sec["blocks"].append(_paragraph("Commodities & FX: Unavailable — no rows returned.", status="Unavailable"))

    failed = snap.get("failed") or []
    if failed and snap.get("status") in ("partial", "fallback"):
        names = ", ".join(f.get("symbol") or f.get("name") or "?" for f in failed)
        ctx.add_missing(
            "Yahoo Finance global snapshot (partial)",
            "global_snapshot_partial",
            "Yahoo Finance global snapshot — partial",
            "Unavailable",
            f"Ticker(s) without usable rows: {names}.",
            sec["id"],
        )
    sec["sources"].append("Yahoo Finance via yfinance (global daily closes)")
    # fetched_at is kept as structured metadata (excluded from the content hash)
    sec["blocks"].append(
        {
            "type": "paragraph",
            "text": (
                "Source: Yahoo Finance via yfinance — latest daily closes, not real-time quotes. "
                "The “As of” column shows each instrument's most recent session date."
            ),
            "status": "Latest Available" if snap.get("status") == "fallback" else None,
            "source": "Yahoo Finance via yfinance",
            "fetched_at": snap.get("fetched_at"),
        }
    )


def _calendar_blocks(ctx: ReportContext, sec: dict[str, Any]) -> None:
    data = ctx.data
    upcoming = data.events_upcoming[:15]
    if upcoming:
        rows = [
            {
                "date": fmt_date_short(e["event_date"]),
                "symbol": e["symbol"],
                "company": e["company_name"] or "—",
                "event": "Expected earnings",
            }
            for e in upcoming
        ]
        total = len(data.events_upcoming)
        note = f"Showing {len(upcoming)} of {total} stored events in the next 14 days. Yahoo Finance expected dates are estimates and can shift." if total > len(upcoming) else "Yahoo Finance expected dates are estimates and can shift."
        sec["blocks"].append(
            _table(
                "Expected earnings — next 14 days (Yahoo Finance estimates)",
                [_col("date", "Date"), _col("symbol", "Symbol"), _col("company", "Company"), _col("event", "Event")],
                rows,
                note=note,
                source="corporate_events (Yahoo Finance expected earnings)",
            )
        )
    else:
        sec["blocks"].append(
            _paragraph("No expected earnings dates stored for the next 14 days (Yahoo Finance calendar).", status="Latest Available")
        )

    if data.holidays:
        rows = [
            {
                "date": fmt_date_short(h["cal_date"]),
                "day": h["cal_date"].strftime("%A"),
                "holiday": h.get("description") or h.get("session_type") or "—",
            }
            for h in data.holidays
        ]
        sec["blocks"].append(
            _table(
                "NSE trading holidays — next 30 days",
                [_col("date", "Date"), _col("day", "Day"), _col("holiday", "Holiday")],
                rows,
                source="market_calendar (official NSE holiday list)",
            )
        )
    else:
        sec["blocks"].append(_paragraph("No exchange holidays in the next 30 days.", source="market_calendar"))

    sec["blocks"].append(
        _callout(
            "warn",
            "Dividends, buybacks, IPOs & board meetings — Unavailable",
            text=(
                "Only expected earnings dates (Yahoo Finance estimates) and the official NSE trading-holiday "
                "calendar are stored. Corporate-action and primary-market calendars are not ingested."
            ),
        )
    )
    ctx.add_missing(
        "Corporate calendars (dividends, buybacks, IPOs, board meetings)",
        "corporate_calendar",
        "Dividends, buybacks, IPOs & board meetings",
        "Unavailable",
        "No structured source is ingested for dividend/buyback/IPO/board-meeting calendars.",
        sec["id"],
    )
    sec["sources"].append("corporate_events, market_calendar")


def _macro_read_items(ctx: ReportContext) -> list[str]:
    data = ctx.data
    items: list[str] = []
    vix = data.index("INDIA_VIX")
    if vix is not None:
        items.append(f"India VIX: {fmt_num(vix.close)} ({_chg(vix.pct_change) or '—'}) — close dated {fmt_date_med(vix.trade_date)}.")
    snap = data.global_snapshot or {}
    for row in snap.get("commodities_fx") or []:
        if row.get("key") == "USDINR":
            items.append(f"USD/INR: {fmt_num(row.get('close'))} ({_chg(row.get('pct_change')) or '—'}) — Yahoo daily close dated {row.get('as_of')}.")
            break
    flows = data.flows
    if flows and flows.get("rows"):
        fii = flows["rows"].get("FII")
        dii = flows["rows"].get("DII")
        bits = []
        if fii:
            bits.append(f"FII cash {fmt_cr(fii['net_cr'])}")
        if dii:
            bits.append(f"DII cash {fmt_cr(dii['net_cr'])}")
        if bits:
            items.append(" · ".join(bits) + f" on {fmt_date_med(flows['latest_date'])} (provisional, NSE cash).")
    if not items:
        items.append("No macro data proxies are available for this edition.")
    return items


# ---------------------------------------------------------------------------
# MORNING report builders
# ---------------------------------------------------------------------------


def _nifty_missing(ctx: ReportContext, sec_id: str, expected: date, *, required_for_final: bool = True) -> None:
    n50 = ctx.data.index("NIFTY_50")
    if n50 is None:
        ctx.add_missing(
            "NSE index EOD (Nifty 50)",
            "nifty50_eod",
            "Nifty 50 index close",
            "Unavailable",
            f"No index_daily rows for NIFTY_50 up to {fmt_date_med(expected)}.",
            sec_id,
            required_for_final=required_for_final,
        )
    elif n50.trade_date != expected:
        ctx.add_missing(
            "NSE index EOD (Nifty 50)",
            "nifty50_eod",
            "Nifty 50 index close",
            "Pending Update",
            f"Expected session {fmt_date_med(expected)}; latest stored NSE close is {fmt_date_med(n50.trade_date)}.",
            sec_id,
            required_for_final=required_for_final,
        )


def _breadth_missing(ctx: ReportContext, sec_id: str, expected: date, *, required_for_final: bool = True) -> None:
    b = ctx.data.breadth
    if b is None:
        ctx.add_missing(
            "NSE market breadth (NSE_MAIN)",
            "breadth",
            "Market breadth (advances/declines, % above 50/200 DMA)",
            "Unavailable",
            f"No market_breadth_daily rows up to {fmt_date_med(expected)}.",
            sec_id,
            required_for_final=required_for_final,
        )
    elif b["trade_date"] != expected:
        ctx.add_missing(
            "NSE market breadth (NSE_MAIN)",
            "breadth",
            "Market breadth (advances/declines, % above 50/200 DMA)",
            "Pending Update",
            f"Expected session {fmt_date_med(expected)}; latest stored breadth is {fmt_date_med(b['trade_date'])}.",
            sec_id,
            required_for_final=required_for_final,
        )


def _flows_missing(ctx: ReportContext, sec_id: str, expected: date, *, required_for_final: bool = True) -> None:
    flows = ctx.data.flows
    if flows is None:
        ctx.add_missing(
            "NSE FII/DII provisional cash",
            "cash_flows",
            "FII/DII cash (provisional)",
            "Unavailable",
            f"No NSE FII/DII cash rows stored up to {fmt_date_med(expected)}.",
            sec_id,
            required_for_final=required_for_final,
        )
    elif flows["latest_date"] != expected:
        ctx.add_missing(
            "NSE FII/DII provisional cash",
            "cash_flows",
            "FII/DII cash (provisional)",
            "Pending Update",
            f"Expected session {fmt_date_med(expected)}; latest stored cash print is {fmt_date_med(flows['latest_date'])}.",
            sec_id,
            required_for_final=required_for_final,
        )


def _morning_cover(ctx: ReportContext) -> None:
    data = ctx.data
    p = data.expected_session
    sec = ctx.add_section("cover", "Cover", "Morning pre-market · 08:30 IST")
    sec["summary"] = (
        f"Pre-market brief for {fmt_date_long(ctx.report_date)} using the {fmt_date_med(p)} "
        "completed session and the latest stored flows, sectors and global closes."
    )
    items: list[dict[str, Any]] = []
    items.append(
        _kpi(
            "GIFT Nifty",
            "Unavailable",
            sub="No verified free real-time feed configured",
            status="Unavailable",
        )
    )
    ctx.add_missing(
        "GIFT Nifty",
        "gift_nifty",
        "GIFT Nifty",
        "Unavailable",
        "No verified free real-time GIFT Nifty feed is configured; gap analysis is omitted rather than estimated.",
        "cover",
    )

    n50 = data.index("NIFTY_50")
    bank = data.index("NIFTY_BANK")
    vix = data.index("INDIA_VIX")
    for label, info, sym in (("Nifty 50", n50, "NIFTY_50"), ("Nifty Bank", bank, "NIFTY_BANK")):
        if info is None or info.trade_date != p:
            _nifty_missing(ctx, "cover", p) if sym == "NIFTY_50" else None
            if info is None:
                items.append(_kpi(label, "Unavailable", sub="No stored index rows", status="Unavailable"))
            else:
                items.append(
                    _kpi(
                        label,
                        fmt_num(info.close),
                        delta=_chg(info.pct_change),
                        tone=_tone(info.pct_change),
                        sub=f"Latest available {fmt_date_short(info.trade_date)} · expected {fmt_date_short(p)}",
                        status="Pending Update",
                        source="NSE index_daily",
                    )
                )
        else:
            items.append(
                _kpi(
                    label,
                    fmt_num(info.close),
                    delta=_chg(info.pct_change),
                    tone=_tone(info.pct_change),
                    sub=f"Close {fmt_date_short(info.trade_date)}",
                    status="Current",
                    source="NSE index_daily",
                )
            )
    if vix is not None and vix.trade_date == p:
        items.append(
            _kpi("India VIX", fmt_num(vix.close), delta=_chg(vix.pct_change), tone=_tone(vix.pct_change), sub=f"Close {fmt_date_short(vix.trade_date)}", status="Current", source="NSE index_daily")
        )
    else:
        items.append(_kpi("India VIX", "Unavailable" if vix is None else fmt_num(vix.close), sub="Latest available" if vix else None, status="Unavailable" if vix is None else "Pending Update"))

    flows = data.flows
    for cat in ("FII", "DII"):
        row = (flows or {}).get("rows", {}).get(cat) if flows else None
        if row is None:
            if flows is None:
                _flows_missing(ctx, "cover", p)
            items.append(_kpi(f"{cat} cash net", "Unavailable", sub="No stored cash rows", status="Unavailable"))
        elif flows["latest_date"] == p:
            items.append(
                _kpi(
                    f"{cat} cash net",
                    fmt_cr(row["net_cr"]),
                    sub=f"Provisional · {fmt_date_short(p)}",
                    status="Current",
                    source="NSE fiidiiTradeReact",
                )
            )
        else:
            _flows_missing(ctx, "cover", p)
            items.append(
                _kpi(
                    f"{cat} cash net",
                    fmt_cr(row["net_cr"]),
                    sub=f"Latest available {fmt_date_short(flows['latest_date'])} · provisional",
                    status="Pending Update",
                    source="NSE fiidiiTradeReact",
                )
            )
    sec["blocks"].append(_kpis(items))
    sec["blocks"].append(
        _paragraph(
            f"Morning pre-market edition for {fmt_date_long(ctx.report_date)}. Reference session: "
            f"{fmt_date_long(p)}. All index and flow values are from stored NSE data; GIFT Nifty has no verified free feed."
        )
    )
    sec["sources"].append("NSE index_daily, NSE FII/DII cash")

    b = data.breadth
    ctx.cover = {
        "nifty_close": n50.close if n50 else None,
        "nifty_pct": n50.pct_change if n50 else None,
        "bank_nifty_close": bank.close if bank else None,
        "bank_nifty_pct": bank.pct_change if bank else None,
        "vix": vix.close if vix else None,
        "fii_net_cr": flows["rows"]["FII"]["net_cr"] if flows and flows["rows"].get("FII") else None,
        "dii_net_cr": flows["rows"]["DII"]["net_cr"] if flows and flows["rows"].get("DII") else None,
        "breadth_label": b["breadth_label"] if b and b.get("trade_date") == p else None,
        "regime_label": b.get("regime_label") if b and b.get("trade_date") == p else None,
        "reference_session": p.isoformat(),
    }


def _morning_before_bell(ctx: ReportContext) -> None:
    data = ctx.data
    p = data.expected_session
    n50 = data.index("NIFTY_50")
    sec = ctx.add_section("before_bell", "Before the bell", "Gap analysis · trading map · risks · flows")
    sec["summary"] = "What is known before the 09:15 IST open: prior-session levels, regime checks and institutional flows."

    sec["blocks"].append(
        _callout(
            "warn",
            "Gap analysis — GIFT Nifty Unavailable",
            text=(
                "No verified free real-time GIFT Nifty feed is configured. AlphaDesk does not estimate the "
                "opening gap; use the prior-session levels below as reference."
            ),
        )
    )

    # Trading map (levels)
    if n50 is not None and n50.trade_date == p:
        rows: list[dict[str, Any]] = [
            {"level": "Prior close", "value": fmt_num(n50.close), "basis": f"NSE EOD · {fmt_date_short(n50.trade_date)}"},
            {"level": "Prior high", "value": fmt_num(n50.high), "basis": f"NSE EOD · {fmt_date_short(n50.trade_date)}"},
            {"level": "Prior low", "value": fmt_num(n50.low), "basis": f"NSE EOD · {fmt_date_short(n50.trade_date)}"},
        ]
        for n in (20, 50, 200):
            dma = n50.dma(n)
            rows.append(
                {
                    "level": f"{n} DMA",
                    "value": fmt_num(dma) if dma is not None else "—",
                    "basis": f"Calculated · mean of last {n} closes" if dma is not None else f"Needs {n} sessions of history",
                }
            )
        if n50.high is not None and n50.low is not None:
            pivot = (n50.high + n50.low + n50.close) / 3.0
            rows.append({"level": "Pivot", "value": fmt_num(pivot), "basis": "Calculated · (H + L + C) / 3"})
            rows.append({"level": "R1", "value": fmt_num(2 * pivot - n50.low), "basis": "Calculated · 2×Pivot − Low"})
            rows.append({"level": "S1", "value": fmt_num(2 * pivot - n50.high), "basis": "Calculated · 2×Pivot − High"})
        sec["blocks"].append(
            _table(
                "Trading map — Nifty 50 reference levels",
                [_col("level", "Level"), _col("value", "Value", "right"), _col("basis", "Basis")],
                rows,
                note="Reference levels only — classical pivots and moving averages, not forecasts or trade recommendations.",
                source="NSE index_daily · Calculated",
            )
        )
    else:
        _nifty_missing(ctx, "before_bell", p)
        sec["blocks"].append(
            _paragraph(
                f"Nifty 50 levels: Pending Update — the {fmt_date_med(p)} NSE index close is not stored yet.",
                status="Pending Update",
            )
        )

    # Risks & regime checklist
    b = data.breadth
    if b is None or b["trade_date"] != p:
        _breadth_missing(ctx, "before_bell", p)
        last = (
            f" Latest stored breadth is {fmt_date_med(b['trade_date'])} ({b['breadth_label']} · {b.get('regime_label') or '—'})."
            if b
            else ""
        )
        sec["blocks"].append(
            _paragraph(
                f"Breadth regime: Pending Update — {fmt_date_med(p)} breadth is not stored yet.{last}",
                status="Pending Update",
            )
        )
    else:
        rj = b.get("regime_json") or {}
        checks = (rj.get("trend_checks") or []) + (rj.get("breadth_checks") or [])
        passed = sum(1 for c in checks if c.get("passed") and c.get("available", True))
        bullets: list[str] = [
            f"Breadth regime: {b['breadth_label']} — {b.get('regime_label') or '—'} (score {b.get('regime_score', '—')}/10); {passed} of {len(checks)} checklist checks passed."
        ]
        for c in checks:
            if not c.get("passed"):
                val = c.get("value")
                suffix = f" (value: {val})" if val not in (None, "") else ""
                bullets.append(f"Not met — {c.get('label')}{suffix}.")
                if len(bullets) >= 5:
                    break
        bullets.append(
            f"Advances {b['advances']:,} vs declines {b['declines']:,} ({b['ad_ratio']:.2f}×); "
            f"{fmt_num(b.get('pct_above_50dma'))}% of stocks above 50 DMA and {fmt_num(b.get('pct_above_200dma'))}% above 200 DMA."
        )
        vix_info = data.index("INDIA_VIX")
        if vix_info is not None:
            bullets.append(f"India VIX: {fmt_num(vix_info.close)} ({_chg(vix_info.pct_change) or '—'}) — close dated {fmt_date_med(vix_info.trade_date)}.")
        flows = data.flows
        if flows and flows.get("rows"):
            fii = flows["rows"].get("FII")
            dii = flows["rows"].get("DII")
            bit = []
            if fii:
                bit.append(f"FII cash {fmt_cr(fii['net_cr'])}")
            if dii:
                bit.append(f"DII cash {fmt_cr(dii['net_cr'])}")
            label = "on" if flows["latest_date"] == p else f"latest available {fmt_date_short(flows['latest_date'])}"
            bullets.append(" · ".join(bit) + f" {label} (provisional NSE cash).")
            if flows["latest_date"] != p:
                _flows_missing(ctx, "before_bell", p)
        else:
            _flows_missing(ctx, "before_bell", p)
            bullets.append("FII/DII cash: Unavailable.")
        fpi = data.fpi
        if fpi:
            gt = (fpi.get("total") or {}).get("net_equity_cr")
            top = fpi["top_bought"][0] if fpi.get("top_bought") else None
            top_txt = f"; top net buy {top['sector_name']} {fmt_cr(top['net_equity_cr'], signed=True)}" if top else ""
            bullets.append(
                f"NSDL FPI (fortnight {fmt_date_short(fpi['period_start'])}–{fmt_date_short(fpi['period_end'])}, settled, latest available): "
                f"Grand Total net equity {fmt_cr(gt, signed=True)}{top_txt}. Never added to NSE cash."
            )
        sec["blocks"].append(_bullets(bullets, title="Risks, regime & flows — data-derived"))
        sec["sources"].append("market_breadth_daily (breadth_v1.0), NSE index_daily")
    sec["sources"].append("institutional_flows_daily, fpi_sector_flows")


def _morning_nifty(ctx: ReportContext) -> None:
    data = ctx.data
    p = data.expected_session
    n50 = data.index("NIFTY_50")
    sec = ctx.add_section("nifty50", "Nifty 50", "Prior session OHLC · levels · trend")
    sec["summary"] = f"Nifty 50 prior-session price action and calculated trend levels for {fmt_date_med(p)}."
    if n50 is None or n50.trade_date != p:
        _nifty_missing(ctx, "nifty50", p)
        last = f" Latest stored close is {fmt_num(n50.close)} on {fmt_date_med(n50.trade_date)}." if n50 else ""
        sec["blocks"].append(
            _kpis([_kpi("Nifty 50 prior close", "Pending Update" if n50 else "Unavailable", sub=("Expected " + fmt_date_med(p) + "." + last), status="Pending Update" if n50 else "Unavailable")])
        )
    else:
        items = [
            _kpi("Open", fmt_num(n50.open), status="Current", sub=fmt_date_short(n50.trade_date)),
            _kpi("High", fmt_num(n50.high), status="Current", sub=fmt_date_short(n50.trade_date)),
            _kpi("Low", fmt_num(n50.low), status="Current", sub=fmt_date_short(n50.trade_date)),
            _kpi("Close", fmt_num(n50.close), delta=_chg(n50.pct_change), tone=_tone(n50.pct_change), status="Current", sub=fmt_date_short(n50.trade_date), source="NSE index_daily"),
            _kpi("Points change", fmt_signed_num(n50.points_change), delta=_chg(n50.pct_change), tone=_tone(n50.pct_change), status="Current", sub="vs previous close"),
            _kpi("20 DMA", fmt_num(n50.dma(20)), sub="Calculated", status="Current" if n50.dma(20) is not None else None),
            _kpi("50 DMA", fmt_num(n50.dma(50)), sub="Calculated", status="Current" if n50.dma(50) is not None else None),
            _kpi("200 DMA", fmt_num(n50.dma(200)), sub="Calculated", status="Current" if n50.dma(200) is not None else None),
        ]
        sec["blocks"].append(_kpis(items))
        if len(n50.history) >= 2:
            pts = n50.history[-30:]
            change = (pts[-1][1] / pts[0][1] - 1.0) * 100.0 if pts[0][1] else None
            sec["blocks"].append(
                _sparkline(
                    "Nifty 50 — last 30 sessions (close)",
                    [{"date": d.isoformat(), "close": round(c, 2)} for d, c in pts],
                    change_pct=change,
                    note="Calculated from stored NSE index_daily closes.",
                )
            )
        level_rows: list[dict[str, Any]] = []
        if n50.high is not None and n50.low is not None:
            level_rows.append({"metric": "Prior session range", "value": f"{fmt_num(n50.low)} – {fmt_num(n50.high)}"})
        for n in (20, 50, 200):
            dma = n50.dma(n)
            if dma is not None:
                diff = (n50.close / dma - 1.0) * 100.0
                level_rows.append({"metric": f"Close vs {n} DMA", "value": f"{fmt_pct(diff)} ({'above' if diff >= 0 else 'below'}) · DMA {fmt_num(dma)}"})
            else:
                level_rows.append({"metric": f"Close vs {n} DMA", "value": "Insufficient history"})
        for sessions, label in ((5, "1-week return"), (21, "1-month return"), (63, "3-month return")):
            r = n50.ret_sessions(sessions)
            level_rows.append({"metric": label, "value": fmt_pct(r) if r is not None else "Insufficient history"})
        hi, lo = n50.range_52w()
        level_rows.append({"metric": "52-week high (stored ~1y)", "value": fmt_num(hi)})
        level_rows.append({"metric": "52-week low (stored ~1y)", "value": fmt_num(lo)})
        sec["blocks"].append(
            _table(
                "Levels & returns (Calculated)",
                [_col("metric", "Metric"), _col("value", "Value", "right")],
                level_rows,
                note="Calculated from stored NSE index_daily history (≈260 sessions). Informational only.",
            )
        )
    sec["blocks"].append(
        _callout(
            "info",
            "Intraday chart — Unavailable",
            text="AlphaDesk stores official end-of-day data only; no intraday minute bars are ingested, so no intraday chart is drawn.",
        )
    )
    ctx.add_missing(
        "Nifty 50 intraday chart",
        "nifty_intraday",
        "Nifty 50 intraday chart",
        "Unavailable",
        "EOD-only architecture: no intraday minute bars are stored.",
        sec["id"],
    )
    sec["sources"].append("NSE index_daily")


def _flows_table_rows(flows: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for cat in ("FII", "DII"):
        r = flows["rows"].get(cat)
        if not r:
            continue
        rows.append(
            {
                "participant": "FII/FPI" if cat == "FII" else "DII",
                "buy": fmt_num(r["buy_cr"]),
                "sell": fmt_num(r["sell_cr"]),
                "net": fmt_num(r["net_cr"]),
                "session": fmt_date_short(r["trade_date"]),
            }
        )
    return rows


def _fpi_table_rows(fpi: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for r in list(fpi.get("top_bought") or []) + list(fpi.get("top_sold") or []):
        if r["sector_name"] in seen:
            continue
        seen.add(r["sector_name"])
        streak = (
            f"{'Buy' if (r.get('equity_streak_dir') or 0) > 0 else 'Sell'} ×{r.get('equity_streak_len') or 0}"
            if r.get("equity_streak_len")
            else "—"
        )
        rows.append(
            {
                "sector": r["sector_name"],
                "net": fmt_num(r.get("net_equity_cr"), 1),
                "streak": streak,
                "cum6m": fmt_num(r.get("cum_6m_net_equity_cr"), 1),
            }
        )
    return rows


def _sector_table_rows(sectors: dict[str, Any], limit: int = 6) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for r in sectors["rows"][:limit]:
        ch = r.get("rank_change_15d")
        ch_txt = "—" if ch is None else f"{ch:+d}"
        rows.append(
            {
                "sector": r["sector"],
                "ret_1d": fmt_pct(r.get("ret_1d")),
                "ret_4w": fmt_pct(r.get("ret_4w")),
                "above50": fmt_pct(r.get("pct_above_50dma"), 1, signed=False),
                "quadrant": r.get("quadrant") or "—",
                "rank": f"{r.get('rank_pos') if r.get('rank_pos') is not None else '—'} ({ch_txt})",
            }
        )
    return rows


SECTOR_COLUMNS = [
    _col("sector", "Sector"),
    _col("ret_1d", "1D", "right"),
    _col("ret_4w", "4W", "right"),
    _col("above50", "% >50 DMA", "right"),
    _col("quadrant", "Quadrant"),
    _col("rank", "Rank (15D Δ)", "right"),
]


def _morning_money_sectors(ctx: ReportContext) -> None:
    data = ctx.data
    p = data.expected_session
    sec = ctx.add_section("money_sectors", "Money & sectors", "FII/DII cash · NSDL FPI · RRG quadrants")
    sec["summary"] = "Who bought and sold on the prior session, and where sector leadership sits."

    flows = data.flows
    if flows and flows.get("rows"):
        stale = flows["latest_date"] != p
        if stale:
            _flows_missing(ctx, "money_sectors", p)
        sec["blocks"].append(
            _table(
                "FII/FPI & DII cash — latest provisional session",
                [_col("participant", "Participant"), _col("buy", "Buy (₹ Cr)", "right"), _col("sell", "Sell (₹ Cr)", "right"), _col("net", "Net (₹ Cr)", "right"), _col("session", "Session", "right")],
                _flows_table_rows(flows),
                note=(
                    f"Expected session {fmt_date_med(p)} is not ingested yet — showing the latest available session {fmt_date_med(flows['latest_date'])}."
                    if stale
                    else "NSE combined NSE+BSE+MSEI provisional cash figures; subject to revision."
                ),
                status="Pending Update" if stale else "Current",
                source="NSE fiidiiTradeReact · CASH_PROVISIONAL",
            )
        )
        fii = flows["rows"].get("FII")
        dii = flows["rows"].get("DII")
        if fii and dii:
            sec["blocks"].append(
                _paragraph(
                    f"Same-session FII + DII net: {fmt_cr(fii['net_cr'] + dii['net_cr'], signed=True)} "
                    f"(Calculated sum of the two NSE cash rows; not NSDL data).",
                    status="Pending Update" if stale else "Current",
                )
            )
    else:
        _flows_missing(ctx, "money_sectors", p)
        sec["blocks"].append(_paragraph("FII/DII cash — Unavailable: no NSE cash rows stored.", status="Unavailable"))

    fpi = data.fpi
    if fpi:
        gt = (fpi.get("total") or {}).get("net_equity_cr")
        sec["blocks"].append(
            _paragraph(
                f"NSDL FPI — fortnight {fmt_date_short(fpi['period_start'])} to {fmt_date_short(fpi['period_end'])} "
                f"(settled custodian data, published with a lag; Grand Total net equity {fmt_cr(gt, signed=True)}). "
                "This is separate from NSE cash above and the two are never added together."
            )
        )
        rows = _fpi_table_rows(fpi)
        if rows:
            sec["blocks"].append(
                _table(
                    "NSDL FPI — top net bought & sold sectors (₹ Cr)",
                    [_col("sector", "Sector"), _col("net", "Net equity", "right"), _col("streak", "Streak (fortnights)"), _col("cum6m", "6M cumulative", "right")],
                    rows,
                    note="Latest published fortnight only; streak and 6M cumulative follow flow_v1.0 from stored fortnights.",
                    status="Latest Available",
                    source="NSDL FPI sector flows",
                )
            )
    else:
        sec["blocks"].append(_paragraph("NSDL FPI sector flows — no stored fortnights yet.", status="Unavailable"))

    sectors = data.sectors
    if sectors and sectors.get("rows"):
        stale = sectors["trade_date"] != p
        if stale:
            ctx.add_missing(
                "Sector metrics & RRG (sector_v1.0)",
                "sector_metrics",
                "Sector metrics & RRG",
                "Pending Update",
                f"Expected session {fmt_date_med(p)}; latest stored sector metrics are {fmt_date_med(sectors['trade_date'])}.",
                sec["id"],
                required_for_final=True,
            )
        sec["blocks"].append(
            _table(
                f"Sector leadership — daily RRG vs Nifty Total Market ({'latest ' if stale else ''}{fmt_date_med(sectors['trade_date'])})",
                SECTOR_COLUMNS,
                _sector_table_rows(sectors, 6),
                note="sector_v1.0 open RRG approximation from equal-weight mapped stocks; rank 1 = strongest. Calculated, not a recommendation.",
                status="Pending Update" if stale else "Current",
                source="sector_metrics_daily",
            )
        )
    else:
        ctx.add_missing(
            "Sector metrics & RRG (sector_v1.0)",
            "sector_metrics",
            "Sector metrics & RRG",
            "Unavailable",
            "No sector_metrics_daily rows stored.",
            sec["id"],
            required_for_final=True,
        )
        sec["blocks"].append(_paragraph("Sector leadership — Unavailable: no sector metrics stored.", status="Unavailable"))
    sec["sources"].extend(["institutional_flows_daily", "fpi_sector_flows", "sector_metrics_daily"])


def _morning_policy_macro(ctx: ReportContext) -> None:
    sec = ctx.add_section("policy_macro", "India policy & macro", "Official releases & economy headlines")
    sec["summary"] = "RBI and SEBI releases plus economy headlines, as link-outs only, with a data-derived macro read."
    _news_section_links(
        ctx,
        sec,
        "economy_policy",
        kind="official",
        title="Official releases — RBI · SEBI",
        limit=8,
        empty_text="No official policy releases were returned by the configured feeds for this edition.",
    )
    _news_section_links(
        ctx,
        sec,
        "economy_policy",
        kind="media",
        title="Economy headlines — Business Standard · Mint",
        limit=6,
        empty_text="No economy media headlines were returned by the configured feeds for this edition.",
    )
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_macro_read_items(ctx)))
    sec["blocks"].append(
        _paragraph("Headlines are external link-outs only: titles are shown as published; article text is not reproduced or summarised.")
    )
    sec["sources"].append("RSS feeds (official + media)")


def _morning_world_news(ctx: ReportContext) -> None:
    sec = ctx.add_section("world_news", "World news", "Global headlines · link-outs only")
    sec["summary"] = "Overnight global headlines from the configured world feed."
    _news_section_links(
        ctx,
        sec,
        "world",
        title="World markets headlines — CNBC",
        limit=8,
        empty_text="No world headlines were returned by the configured feed for this edition.",
    )
    sec["blocks"].append(
        _paragraph("Headlines are external link-outs only; article text is not stored, reproduced or summarised.")
    )
    sec["sources"].append("RSS feed (CNBC World Markets)")


def _morning_movers_results(ctx: ReportContext) -> None:
    data = ctx.data
    p = data.expected_session
    sec = ctx.add_section("movers_results", "Nifty 50 gainers/losers & today's results", "Prior session movers · expected earnings")
    sec["summary"] = "Prior-session Nifty 50 leaders and laggards, plus expected earnings dates for today."
    movers = data.movers
    if movers is None or movers["trade_date"] != p:
        ctx.add_missing(
            "NSE daily prices (Nifty 50 constituents)",
            "nifty50_movers",
            "Nifty 50 gainers/losers",
            "Unavailable" if movers is None else "Pending Update",
            f"No Nifty 50 constituent price rows stored for {fmt_date_med(p)}.",
            sec["id"],
            required_for_final=True,
        )
        sec["blocks"].append(
            _paragraph(f"Nifty 50 movers for {fmt_date_med(p)}: Pending Update — official price rows are not stored yet.", status="Pending Update")
        )
    else:
        g_rows = [
            {"symbol": r["symbol"], "company": r["company"], "close": fmt_num(r["close"]), "pct": fmt_pct(r["pct_change"])}
            for r in movers["gainers"]
        ]
        l_rows = [
            {"symbol": r["symbol"], "company": r["company"], "close": fmt_num(r["close"]), "pct": fmt_pct(r["pct_change"])}
            for r in movers["losers"]
        ]
        cols = [_col("symbol", "Symbol"), _col("company", "Company"), _col("close", "Close", "right"), _col("pct", "1D", "right")]
        sec["blocks"].append(
            _table(
                f"Top 5 gainers — Nifty 50 ({fmt_date_short(p)})",
                cols,
                g_rows,
                note=f"{movers['up']} up / {movers['down']} down across {movers['count']} Nifty 50 constituents with stored prices.",
                source="NSE UDiFF Bhavcopy · daily_prices",
            )
        )
        sec["blocks"].append(
            _table(
                f"Top 5 losers — Nifty 50 ({fmt_date_short(p)})",
                cols,
                l_rows,
                source="NSE UDiFF Bhavcopy · daily_prices",
            )
        )

    events_today = data.events_today
    if events_today:
        rows = [
            {"symbol": e["symbol"], "company": e["company_name"] or "—", "event": "Expected earnings", "source": "Yahoo estimate"}
            for e in events_today
        ]
        sec["blocks"].append(
            _table(
                f"Expected earnings today — {fmt_date_long(ctx.report_date)}",
                [_col("symbol", "Symbol"), _col("company", "Company"), _col("event", "Event"), _col("source", "Basis")],
                rows,
                note="Yahoo Finance expected earnings dates are estimates, not confirmed filings.",
            )
        )
    else:
        upcoming = data.events_upcoming[:5]
        if upcoming:
            bits = [f"{e['symbol']} ({fmt_date_short(e['event_date'])})" for e in upcoming]
            sec["blocks"].append(
                _paragraph(
                    f"No expected earnings dates stored for {fmt_date_med(ctx.report_date)}. Next expected dates: " + ", ".join(bits) + "."
                )
            )
        else:
            sec["blocks"].append(_paragraph(f"No expected earnings dates stored for {fmt_date_med(ctx.report_date)} or the following 14 days."))

    cov = data.results_cov
    if cov.get("period_end"):
        pct = cov.get("coverage_pct")
        sec["blocks"].append(
            _paragraph(
                f"Stored quarterly results — latest quarter {cov.get('fy_label') or ''} (period ended {fmt_date_med(cov['period_end'])}): "
                f"{cov['reported']:,} of {cov['total_active']:,} active stocks ({pct:.2f}% coverage). Mostly Yahoo Finance fallback, CONSOLIDATED basis."
                if pct is not None
                else f"Stored quarterly results — {cov['reported']:,} reported stocks."
            )
        )
    sec["blocks"].append(
        _callout(
            "warn",
            "Confirmed filings today — Unavailable",
            text="Stored quarterly results carry no filing timestamps and no real-time filing feed is connected; expected Yahoo dates may shift and are not confirmations.",
        )
    )
    ctx.add_missing(
        "Confirmed results filed today",
        "results_filed_today",
        "Confirmed results filed today",
        "Unavailable",
        "No filing-timestamped results feed is ingested; only Yahoo expected earnings estimates are stored.",
        sec["id"],
    )
    sec["sources"].append("daily_prices, corporate_events, financial_results")


def _morning_deals(ctx: ReportContext) -> None:
    sec = ctx.add_section("deals", "Corporate deals, orders & promoter buys", "Not ingested — shown honestly")
    sec["summary"] = "This section is intentionally unavailable; no unverified deal or order narrative is generated."
    sec["blocks"].append(
        _callout(
            "warn",
            "Unavailable — no structured corporate-announcement feed is connected",
            text=(
                "AlphaDesk does not ingest exchange announcements, order wins, M&A/block deals or promoter "
                "shareholding changes. The section is left empty rather than filled with unverified summaries."
            ),
        )
    )
    ctx.add_missing(
        "Corporate announcements, deals, orders & promoter buys",
        "corporate_deals",
        "Corporate deals, orders & promoter buys",
        "Unavailable",
        "No structured feed is ingested for exchange announcements, orders, deals or SEBI promoter disclosures.",
        sec["id"],
    )
    sec["sources"].append("None (not ingested)")


def _morning_calendar(ctx: ReportContext) -> None:
    sec = ctx.add_section("calendar", "Calendar", "Expected earnings · market holidays")
    sec["summary"] = "Expected earnings dates for the next 14 days and NSE trading holidays for the next 30 days."
    _calendar_blocks(ctx, sec)


def build_morning_content(ctx: ReportContext) -> None:
    _morning_cover(ctx)
    _morning_before_bell(ctx)
    sec_world = ctx.add_section("world", "The world", "Global cue board · daily closes")
    sec_world["summary"] = "Nine global indices and six commodities/FX instruments at their latest Yahoo Finance daily close."
    _world_blocks(ctx, sec_world)
    _morning_nifty(ctx)
    _morning_money_sectors(ctx)
    _morning_policy_macro(ctx)
    _morning_world_news(ctx)
    _morning_movers_results(ctx)
    _morning_deals(ctx)
    _morning_calendar(ctx)


# ---------------------------------------------------------------------------
# POST-MARKET report builders (PRELIM 16:15 IST & FINAL 20:00 IST)
# ---------------------------------------------------------------------------


def _post_index_kpi(
    ctx: ReportContext,
    sec: dict[str, Any],
    *,
    label: str,
    symbol: str,
    prelim_key: str,
    T: date,
    required_for_final: bool = True,
) -> dict[str, Any]:
    data = ctx.data
    info = data.index(symbol)
    key = f"{symbol.lower()}_eod"
    if info is not None and info.trade_date == T:
        return _kpi(
            label,
            fmt_num(info.close),
            delta=_chg(info.pct_change),
            tone=_tone(info.pct_change),
            sub=f"Official close {fmt_date_short(T)}",
            status="Current",
            source="NSE index_daily",
        )
    pq = ((data.prelim_quotes or {}).get("quotes") or {}).get(prelim_key)
    if pq and pq.get("as_of") == T.isoformat():
        ctx.add_missing(
            f"NSE index EOD — {label}",
            key,
            f"{label} official close",
            "Pending Update",
            f"Official NSE close for {fmt_date_med(T)} is not stored yet; Yahoo preliminary close shown instead.",
            sec["id"],
            required_for_final=required_for_final,
        )
        return _kpi(
            label,
            fmt_num(pq.get("close")),
            delta=_chg(pq.get("pct_change")),
            tone=_tone(pq.get("pct_change")),
            sub="Yahoo preliminary close · official NSE EOD pending",
            status="Latest Available",
            source="Yahoo Finance (preliminary)",
        )
    if info is None:
        ctx.add_missing(
            f"NSE index EOD — {label}",
            key,
            f"{label} official close",
            "Unavailable",
            f"No NSE index_daily rows for {symbol} up to {fmt_date_med(T)}.",
            sec["id"],
            required_for_final=required_for_final,
        )
        return _kpi(label, "Unavailable", sub="No stored index rows", status="Unavailable")
    ctx.add_missing(
        f"NSE index EOD — {label}",
        key,
        f"{label} official close",
        "Pending Update",
        f"Official NSE close for {fmt_date_med(T)} is not stored yet; latest stored is {fmt_date_med(info.trade_date)}.",
        sec["id"],
        required_for_final=required_for_final,
    )
    return _kpi(
        label,
        "Pending Update",
        sub=f"Latest available {fmt_date_short(info.trade_date)}: {fmt_num(info.close)}",
        status="Pending Update",
        source="NSE index_daily",
    )


def _post_breadth_kpi(ctx: ReportContext, sec: dict[str, Any], T: date, *, required_for_final: bool = True) -> dict[str, Any]:
    b = ctx.data.breadth
    if b and b["trade_date"] == T:
        return _kpi(
            "Advances / declines",
            f"{b['advances']:,} / {b['declines']:,}",
            sub=f"{b['breadth_label']} · {b.get('regime_label') or '—'}",
            status="Current",
            source="market_breadth_daily",
        )
    _breadth_missing(ctx, sec["id"], T, required_for_final=required_for_final)
    if b is None:
        return _kpi("Advances / declines", "Unavailable", sub="No breadth rows stored", status="Unavailable")
    return _kpi(
        "Advances / declines",
        "Pending Update",
        sub=f"Latest {fmt_date_short(b['trade_date'])}: {b['advances']:,} / {b['declines']:,} · {b['breadth_label']}",
        status="Pending Update",
    )


def _post_pct50_kpi(ctx: ReportContext, sec: dict[str, Any], T: date, *, required_for_final: bool = True) -> dict[str, Any]:
    b = ctx.data.breadth
    if b and b["trade_date"] == T:
        return _kpi(
            "% above 50 DMA",
            fmt_pct(b.get("pct_above_50dma"), 2, signed=False),
            sub=f"200 DMA: {fmt_pct(b.get('pct_above_200dma'), 2, signed=False)} · breadth_v1.0",
            status="Current",
            source="market_breadth_daily",
        )
    _breadth_missing(ctx, sec["id"], T, required_for_final=required_for_final)
    if b is None:
        return _kpi("% above 50 DMA", "Unavailable", sub="No breadth rows stored", status="Unavailable")
    return _kpi(
        "% above 50 DMA",
        "Pending Update",
        sub=f"Latest {fmt_date_short(b['trade_date'])}: {fmt_pct(b.get('pct_above_50dma'), 2, signed=False)}",
        status="Pending Update",
    )


def _post_flow_kpi(ctx: ReportContext, sec: dict[str, Any], cat: str, T: date, *, required_for_final: bool = True) -> dict[str, Any]:
    flows = ctx.data.flows
    row = (flows or {}).get("rows", {}).get(cat) if flows else None
    label = "FII cash net" if cat == "FII" else "DII cash net"
    if flows and flows["latest_date"] == T and row:
        return _kpi(label, fmt_cr(row["net_cr"]), sub=f"Provisional · {fmt_date_short(T)}", status="Current", source="NSE fiidiiTradeReact")
    _flows_missing(ctx, sec["id"], T, required_for_final=required_for_final)
    if flows and row:
        return _kpi(
            label,
            "Pending Update",
            sub=f"Latest available {fmt_date_short(flows['latest_date'])}: {fmt_cr(row['net_cr'])}",
            status="Pending Update",
            source="NSE fiidiiTradeReact",
        )
    return _kpi(
        label,
        "Unavailable" if flows is None else "Pending Update",
        sub="No cash rows stored" if flows is None else f"Expected {fmt_date_short(T)} not ingested",
        status="Unavailable" if flows is None else "Pending Update",
    )


def _post_cover(ctx: ReportContext) -> None:
    data = ctx.data
    T = ctx.report_date
    edition = "Preliminary · 16:15 IST" if ctx.report_type == "PRELIM" else "Final · 20:00 IST"
    sec = ctx.add_section("cover", "Cover", "Post-market · " + edition)
    sec["summary"] = (
        f"Post-market report for {fmt_date_long(T)} ({edition}). Values not yet stored for today's session "
        "are marked Pending Update rather than estimated."
    )
    items = [
        _post_index_kpi(ctx, sec, label="Nifty 50", symbol="NIFTY_50", prelim_key="NIFTY_50", T=T),
        _post_index_kpi(ctx, sec, label="Nifty Bank", symbol="NIFTY_BANK", prelim_key="NIFTY_BANK", T=T),
        _post_index_kpi(ctx, sec, label="India VIX", symbol="INDIA_VIX", prelim_key="INDIA_VIX", T=T),
        _post_breadth_kpi(ctx, sec, T),
        _post_flow_kpi(ctx, sec, "FII", T),
        _post_flow_kpi(ctx, sec, "DII", T),
    ]
    sec["blocks"].append(_kpis(items))
    if ctx.report_type == "PRELIM":
        sec["blocks"].append(
            _callout(
                "info",
                "Preliminary edition — 16:15 IST",
                text=(
                    "Official NSE Bhavcopy, full-market breadth, sector metrics and provisional FII/DII cash are "
                    "normally published after 18:00 IST. Inputs not yet stored are marked Pending Update; preliminary "
                    "index values, where shown, are Yahoo Finance third-party closes — not official NSE closes."
                ),
            )
        )
    else:
        sec["blocks"].append(
            _paragraph(
                f"Final edition for {fmt_date_long(T)}. Any input not stored at generation time remains marked "
                "Pending Update and is listed under Missing inputs; the edition status becomes Final Verified only "
                "when today's core official inputs are present."
            )
        )

    n50 = data.index("NIFTY_50")
    bank = data.index("NIFTY_BANK")
    vix = data.index("INDIA_VIX")
    pq = (data.prelim_quotes or {}).get("quotes") or {}
    n50_pq = pq.get("NIFTY_50") if (not n50 or n50.trade_date != T) else None
    bank_pq = pq.get("NIFTY_BANK") if (not bank or bank.trade_date != T) else None
    vix_pq = pq.get("INDIA_VIX") if (not vix or vix.trade_date != T) else None

    def _pick(info: IndexInfo | None, prelim: dict[str, Any] | None) -> tuple[float | None, float | None, bool]:
        if info is not None and info.trade_date == T:
            return (info.close, info.pct_change, False)
        if prelim and prelim.get("as_of") == T.isoformat():
            return (float(prelim["close"]), prelim.get("pct_change"), True)
        return (None, None, False)

    n_close, n_pct, n_prelim = _pick(n50, n50_pq)
    b_close, b_pct, b_prelim = _pick(bank, bank_pq)
    v_close, v_pct, _v_prelim = _pick(vix, vix_pq)
    b = data.breadth
    flows = data.flows
    ctx.cover = {
        "nifty_close": n_close,
        "nifty_pct": n_pct,
        "nifty_is_prelim": n_prelim,
        "bank_nifty_close": b_close,
        "bank_nifty_pct": b_pct,
        "bank_nifty_is_prelim": b_prelim,
        "vix": v_close,
        "vix_pct": v_pct,
        "breadth_label": b["breadth_label"] if b and b["trade_date"] == T else None,
        "regime_label": b.get("regime_label") if b and b["trade_date"] == T else None,
        "fii_net_cr": flows["rows"]["FII"]["net_cr"] if flows and flows["latest_date"] == T and flows["rows"].get("FII") else None,
        "dii_net_cr": flows["rows"]["DII"]["net_cr"] if flows and flows["latest_date"] == T and flows["rows"].get("DII") else None,
        "reference_session": T.isoformat(),
    }
    sec["sources"].append("NSE index_daily, market_breadth_daily, NSE FII/DII cash")


def _post_the_close(ctx: ReportContext) -> None:
    data = ctx.data
    T = ctx.report_date
    sec = ctx.add_section("the_close", "The close", "6 KPIs · 14-sector strip · Nifty 50 movers")
    sec["summary"] = f"Today's close at a glance for {fmt_date_med(T)}: indices, breadth, sector tape and Nifty 50 movers."
    items = [
        _post_index_kpi(ctx, sec, label="Nifty 50", symbol="NIFTY_50", prelim_key="NIFTY_50", T=T),
        _post_index_kpi(ctx, sec, label="Nifty Bank", symbol="NIFTY_BANK", prelim_key="NIFTY_BANK", T=T),
        _post_index_kpi(ctx, sec, label="Nifty 500", symbol="NIFTY_500", prelim_key="NIFTY_500", T=T),
        _post_index_kpi(ctx, sec, label="India VIX", symbol="INDIA_VIX", prelim_key="INDIA_VIX", T=T),
        _post_breadth_kpi(ctx, sec, T),
        _post_pct50_kpi(ctx, sec, T),
    ]
    sec["blocks"].append(_kpis(items))

    strip = data.sector_strip or []
    available = [r for r in strip if r.get("close") is not None]
    if available:
        ordered = sorted(available, key=lambda r: (r.get("pct_change") is None, -(r.get("pct_change") or 0.0)))
        rows = [
            {"sector": r["name"], "close": fmt_num(r["close"]), "pct": fmt_pct(r.get("pct_change"))}
            for r in ordered
        ]
        missing_strip = [r["name"] for r in strip if r.get("close") is None]
        note = f"{len(available)} of 14 Nifty sectoral indices stored for {fmt_date_med(T)}."
        if missing_strip:
            note += " Missing: " + ", ".join(missing_strip) + "."
        sec["blocks"].append(
            _table(
                "14-sector strip — Nifty sectoral indices",
                [_col("sector", "Sector index"), _col("close", "Close", "right"), _col("pct", "1D", "right")],
                rows,
                note=note,
                status="Current" if not missing_strip else "Pending Update",
                source="NSE index_daily",
            )
        )
        if missing_strip:
            ctx.add_missing(
                "Nifty sectoral index closes (14-sector strip)",
                "sector_strip_partial",
                f"{len(missing_strip)} sectoral indices in the 14-sector strip",
                "Pending Update",
                f"Missing for {fmt_date_med(T)}: {', '.join(missing_strip)}.",
                sec["id"],
                required_for_final=True,
            )
    else:
        ctx.add_missing(
            "Nifty sectoral index closes (14-sector strip)",
            "sector_strip",
            "14-sector strip",
            "Pending Update",
            f"No sectoral index closes stored for {fmt_date_med(T)} yet.",
            sec["id"],
            required_for_final=True,
        )
        sec["blocks"].append(
            _paragraph(
                f"14-sector strip: Pending Update — official NSE sectoral index closes for {fmt_date_med(T)} are not stored yet.",
                status="Pending Update",
            )
        )

    movers = data.movers
    if movers and movers["trade_date"] == T:
        cols = [_col("symbol", "Symbol"), _col("close", "Close", "right"), _col("pct", "1D", "right")]
        sec["blocks"].append(
            _table(
                f"Nifty 50 — top 5 gainers ({fmt_date_short(T)})",
                cols,
                [{"symbol": r["symbol"], "close": fmt_num(r["close"]), "pct": fmt_pct(r["pct_change"])} for r in movers["gainers"]],
                note=f"{movers['up']} up / {movers['down']} down across {movers['count']} constituents with stored prices.",
                source="NSE UDiFF Bhavcopy · daily_prices",
            )
        )
        sec["blocks"].append(
            _table(
                f"Nifty 50 — top 5 losers ({fmt_date_short(T)})",
                cols,
                [{"symbol": r["symbol"], "close": fmt_num(r["close"]), "pct": fmt_pct(r["pct_change"])} for r in movers["losers"]],
                source="NSE UDiFF Bhavcopy · daily_prices",
            )
        )
    else:
        ctx.add_missing(
            "NSE daily prices (Nifty 50 constituents)",
            "nifty50_movers",
            "Nifty 50 top 5 gainers/losers",
            "Pending Update",
            f"No Nifty 50 constituent price rows stored for {fmt_date_med(T)} yet.",
            sec["id"],
            required_for_final=True,
        )
        sec["blocks"].append(
            _paragraph(
                f"Nifty 50 top 5 gainers / losers: Pending Update — official Bhavcopy prices for {fmt_date_med(T)} are not stored yet.",
                status="Pending Update",
            )
        )
    sec["sources"].extend(["NSE index_daily, market_breadth_daily", "NSE UDiFF Bhavcopy · daily_prices"])


def _post_world(ctx: ReportContext) -> None:
    sec = ctx.add_section("world", "The world", "9 global indices · 6 commodities/FX · daily closes")
    sec["summary"] = "Global indices, commodities and FX at their latest Yahoo Finance daily close."
    _world_blocks(ctx, sec)


def _post_market_read(ctx: ReportContext) -> list[str]:
    data = ctx.data
    T = ctx.report_date
    items: list[str] = []
    n50 = data.index("NIFTY_50")
    bank = data.index("NIFTY_BANK")
    vix = data.index("INDIA_VIX")
    pq = (data.prelim_quotes or {}).get("quotes") or {}
    if n50 is not None and n50.trade_date == T:
        line = f"Nifty 50 closed at {fmt_num(n50.close)} ({_chg(n50.pct_change) or '—'}) on {fmt_date_med(T)}"
        if bank is not None and bank.trade_date == T:
            line += f"; Nifty Bank {fmt_num(bank.close)} ({_chg(bank.pct_change) or '—'})"
        items.append(line + ".")
    elif pq.get("NIFTY_50") and pq["NIFTY_50"].get("as_of") == T.isoformat():
        q = pq["NIFTY_50"]
        items.append(f"Nifty 50 preliminary Yahoo close: {fmt_num(q.get('close'))} ({_chg(q.get('pct_change')) or '—'}) — official NSE close pending.")
    else:
        items.append(f"Nifty 50 close for {fmt_date_med(T)}: Pending Update.")
    b = data.breadth
    if b and b["trade_date"] == T:
        items.append(
            f"Breadth: {b['advances']:,} advances vs {b['declines']:,} declines; {fmt_num(b.get('pct_above_50dma'))}% of stocks above 50 DMA "
            f"and {fmt_num(b.get('pct_above_200dma'))}% above 200 DMA; regime {b.get('regime_label') or '—'} ({b.get('regime_score', '—')}/10)."
        )
    else:
        items.append("Market breadth: Pending Update.")
    sectors = data.sectors
    if sectors and sectors.get("rows") and sectors["trade_date"] == T:
        by_ret = [r for r in sectors["rows"] if r.get("ret_1d") is not None]
        if by_ret:
            best = max(by_ret, key=lambda r: r["ret_1d"])
            worst = min(by_ret, key=lambda r: r["ret_1d"])
            items.append(
                f"Sector tape (sector_v1.0, 1D): best {best['sector']} {fmt_pct(best['ret_1d'])}; weakest {worst['sector']} {fmt_pct(worst['ret_1d'])}."
            )
    else:
        items.append("Sector metrics: Pending Update.")
    if vix is not None and vix.trade_date == T:
        items.append(f"India VIX closed at {fmt_num(vix.close)} ({_chg(vix.pct_change) or '—'}).")
    elif pq.get("INDIA_VIX") and pq["INDIA_VIX"].get("as_of") == T.isoformat():
        q = pq["INDIA_VIX"]
        items.append(f"India VIX preliminary Yahoo close: {fmt_num(q.get('close'))} ({_chg(q.get('pct_change')) or '—'}) — official pending.")
    return items


def _post_markets(ctx: ReportContext) -> None:
    sec = ctx.add_section("markets", "Markets", "Index & breadth read · market headlines")
    sec["summary"] = "A data-derived read of today's market, followed by market headlines as link-outs."
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_post_market_read(ctx)))
    _news_section_links(
        ctx,
        sec,
        "markets",
        title="Market headlines — Business Standard · Mint",
        limit=8,
        empty_text="No market headlines were returned by the configured feeds for this edition.",
    )
    sec["sources"].append("NSE index_daily, market_breadth_daily, sector_metrics_daily, RSS feeds")


def _streak_text(streaks: dict[str, tuple[int, int]], cat: str) -> str:
    length, direction = streaks.get(cat, (0, 0))
    if not length:
        return "no streak"
    if direction > 0:
        return f"{length}-session buying streak"
    if direction < 0:
        return f"{length}-session selling streak"
    return "flat"


def _post_sectors_flows_read(ctx: ReportContext) -> list[str]:
    data = ctx.data
    T = ctx.report_date
    items: list[str] = []
    sectors = data.sectors
    if sectors and sectors.get("rows"):
        ok = sectors["trade_date"] == T
        rows = sectors["rows"]
        top = rows[:3]
        bottom = [r for r in rows if r.get("rank_pos") is not None][-2:]
        if top:
            lead = "; ".join(
                f"{r['sector']} (rank {r.get('rank_pos', '—')}, 1D {fmt_pct(r.get('ret_1d'))}, 4W {fmt_pct(r.get('ret_4w'))}, {r.get('quadrant') or '—'})"
                for r in top
            )
            items.append(("Sector leaders — " if ok else f"Sector leaders (latest {fmt_date_short(sectors['trade_date'])}) — ") + lead + ".")
        if bottom:
            lag = "; ".join(f"{r['sector']} (rank {r.get('rank_pos', '—')}, 1D {fmt_pct(r.get('ret_1d'))})" for r in bottom)
            items.append("Sector laggards — " + lag + ".")
        if not ok:
            items.append(f"Sector RRG metrics for {fmt_date_med(T)}: Pending Update.")
    else:
        items.append("Sector RRG metrics: Unavailable.")
    flows = data.flows
    if flows and flows["latest_date"] == T and flows.get("rows"):
        fii = flows["rows"].get("FII")
        dii = flows["rows"].get("DII")
        if fii and dii:
            items.append(
                f"FII cash {fmt_cr(fii['net_cr'])} ({_streak_text(flows['streaks'], 'FII')}) and DII cash {fmt_cr(dii['net_cr'])} "
                f"({_streak_text(flows['streaks'], 'DII')}) on {fmt_date_med(T)} — provisional NSE cash."
            )
    else:
        items.append(f"FII/DII provisional cash for {fmt_date_med(T)}: Pending Update.")
    fpi = data.fpi
    if fpi:
        top = fpi["top_bought"][0] if fpi.get("top_bought") else None
        sold = fpi["top_sold"][0] if fpi.get("top_sold") else None
        gt = (fpi.get("total") or {}).get("net_equity_cr")
        line = (
            f"NSDL FPI (fortnight {fmt_date_short(fpi['period_start'])}–{fmt_date_short(fpi['period_end'])}, settled, latest available): "
            f"Grand Total net equity {fmt_cr(gt, signed=True)}"
        )
        if top:
            line += f"; top net buy {top['sector_name']} {fmt_cr(top['net_equity_cr'], signed=True)}"
        if sold:
            line += f"; top net sell {sold['sector_name']} {fmt_cr(sold['net_equity_cr'], signed=True)}"
        items.append(line + ". Never added to NSE cash.")
    return items


def _post_sectors_flows(ctx: ReportContext) -> None:
    data = ctx.data
    T = ctx.report_date
    sec = ctx.add_section("sectors_flows", "Sectors & flows", "Sector leadership · FII/DII cash · NSDL FPI")
    sec["summary"] = "Where sector strength sits today and what institutional flows show; NSDL FPI stays separate from NSE cash."
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_post_sectors_flows_read(ctx)))

    flows = data.flows
    if flows and flows.get("rows"):
        stale = flows["latest_date"] != T
        _flows_missing(ctx, sec["id"], T, required_for_final=True)
        sec["blocks"].append(
            _table(
                "FII/FPI & DII cash — provisional",
                [_col("participant", "Participant"), _col("buy", "Buy (₹ Cr)", "right"), _col("sell", "Sell (₹ Cr)", "right"), _col("net", "Net (₹ Cr)", "right"), _col("session", "Session", "right")],
                _flows_table_rows(flows),
                note=(
                    f"Today's {fmt_date_med(T)} print is not ingested yet — showing the latest available session {fmt_date_med(flows['latest_date'])}."
                    if stale
                    else "NSE combined NSE+BSE+MSEI provisional cash; subject to revision. Never added to NSDL FPI below."
                ),
                status="Pending Update" if stale else "Current",
                source="NSE fiidiiTradeReact · CASH_PROVISIONAL",
            )
        )
    else:
        _flows_missing(ctx, sec["id"], T, required_for_final=True)
        sec["blocks"].append(_paragraph("FII/DII cash — Unavailable: no NSE cash rows stored.", status="Unavailable"))

    sectors = data.sectors
    if sectors and sectors.get("rows"):
        stale = sectors["trade_date"] != T
        if stale:
            ctx.add_missing(
                "Sector metrics & RRG (sector_v1.0)",
                "sector_metrics",
                "Sector metrics & RRG",
                "Pending Update",
                f"Sector metrics for {fmt_date_med(T)} are not stored yet; latest available is {fmt_date_med(sectors['trade_date'])}.",
                sec["id"],
                required_for_final=True,
            )
        rows = sectors["rows"]
        picked = rows[:5] + rows[-3:] if len(rows) > 8 else rows
        sec["blocks"].append(
            _table(
                f"Sector leadership — daily RRG vs Nifty Total Market ({fmt_date_med(sectors['trade_date'])})",
                SECTOR_COLUMNS,
                _sector_table_rows({"rows": picked}, len(picked)),
                note="Top 5 and bottom 3 by rank. sector_v1.0 open RRG approximation; rank 1 = strongest. Calculated, not a recommendation.",
                status="Pending Update" if stale else "Current",
                source="sector_metrics_daily",
            )
        )
    else:
        ctx.add_missing(
            "Sector metrics & RRG (sector_v1.0)",
            "sector_metrics",
            "Sector metrics & RRG",
            "Unavailable",
            "No sector_metrics_daily rows stored.",
            sec["id"],
            required_for_final=True,
        )
        sec["blocks"].append(_paragraph("Sector leadership — Unavailable: no sector metrics stored.", status="Unavailable"))

    fpi = data.fpi
    if fpi:
        gt = (fpi.get("total") or {}).get("net_equity_cr")
        sec["blocks"].append(
            _paragraph(
                f"NSDL FPI — fortnight {fmt_date_short(fpi['period_start'])} to {fmt_date_short(fpi['period_end'])} "
                f"(settled custodian data, published with a lag; Grand Total net equity {fmt_cr(gt, signed=True)}). "
                "Separate from NSE cash above — never added together."
            )
        )
        rows = _fpi_table_rows(fpi)
        if rows:
            sec["blocks"].append(
                _table(
                    "NSDL FPI — top net bought & sold sectors (₹ Cr)",
                    [_col("sector", "Sector"), _col("net", "Net equity", "right"), _col("streak", "Streak (fortnights)"), _col("cum6m", "6M cumulative", "right")],
                    rows,
                    status="Latest Available",
                    source="fpi_sector_flows",
                )
            )
    else:
        sec["blocks"].append(_paragraph("NSDL FPI sector flows — no stored fortnights yet.", status="Unavailable"))

    _keyword_links(
        ctx,
        sec,
        "Sector & flow headlines (matched link-outs)",
        regex=SECTOR_FLOW_RE,
        limit=6,
        empty_text="No sector- or flow-specific headlines matched today's fetched feeds.",
    )
    sec["sources"].extend(["sector_metrics_daily, institutional_flows_daily, fpi_sector_flows", "RSS feeds (keyword matched)"])


def _post_companies_read(ctx: ReportContext) -> list[str]:
    data = ctx.data
    T = ctx.report_date
    items: list[str] = []
    movers = data.movers
    if movers and movers["trade_date"] == T and movers["gainers"] and movers["losers"]:
        g = movers["gainers"][0]
        l = movers["losers"][0]
        items.append(
            f"Nifty 50 breadth: {movers['up']} up / {movers['down']} down across {movers['count']} constituents; "
            f"top gainer {g['symbol']} {fmt_pct(g['pct_change'])}, top loser {l['symbol']} {fmt_pct(l['pct_change'])}."
        )
    else:
        items.append(f"Nifty 50 movers for {fmt_date_med(T)}: Pending Update.")
    cov = data.results_cov
    if cov.get("period_end"):
        pct = cov.get("coverage_pct")
        items.append(
            f"Stored quarterly results: {cov['fy_label'] or ''} (period ended {fmt_date_med(cov['period_end'])}) — "
            f"{cov['reported']:,} of {cov['total_active']:,} active stocks ({pct:.2f}% coverage), Yahoo Finance fallback, CONSOLIDATED basis."
        )
    if data.events_today:
        syms = ", ".join(e["symbol"] for e in data.events_today[:6])
        more = "…" if len(data.events_today) > 6 else ""
        items.append(f"Expected earnings today (Yahoo estimates): {len(data.events_today)} — {syms}{more}.")
    else:
        items.append(f"No expected earnings dates stored for today ({fmt_date_med(T)}).")
    if data.events_upcoming:
        items.append(f"Next 14 days: {len(data.events_upcoming)} expected earnings dates stored (Yahoo estimates).")
    return items


def _post_companies(ctx: ReportContext) -> None:
    sec = ctx.add_section("companies", "Companies", "Movers, results & corporate headlines")
    sec["summary"] = "Today's Nifty 50 movers, stored results coverage and corporate headlines as link-outs."
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_post_companies_read(ctx)))
    _news_section_links(
        ctx,
        sec,
        "companies",
        title="Corporate headlines — Business Standard · Mint",
        limit=8,
        empty_text="No corporate headlines were returned by the configured feeds for this edition.",
    )
    sec["sources"].append("daily_prices, financial_results, corporate_events, RSS feeds")


def _post_world_read(ctx: ReportContext) -> list[str]:
    data = ctx.data
    snap = data.global_snapshot or {}
    items: list[str] = []
    idx = [r for r in (snap.get("indices") or []) if r.get("pct_change") is not None]
    if idx:
        best = max(idx, key=lambda r: r["pct_change"])
        worst = min(idx, key=lambda r: r["pct_change"])
        items.append(
            f"Global indices (latest daily close): best {best['name']} {_chg(best['pct_change'])} ({best.get('as_of')}); "
            f"weakest {worst['name']} {_chg(worst['pct_change'])} ({worst.get('as_of')})."
        )
    else:
        items.append("Global indices: Unavailable for this edition.")
    comm = snap.get("commodities_fx") or []
    if comm:
        bits = [f"{r['name']} {fmt_num(r.get('close'))} ({_chg(r.get('pct_change')) or '—'})" for r in comm if r.get("key") in ("USDINR", "DXY", "GOLD", "WTI", "BRENT")]
        if bits:
            items.append("Commodities & FX: " + "; ".join(bits) + " (Yahoo daily closes).")
    else:
        items.append("Commodities & FX: Unavailable for this edition.")
    return items


def _post_world_cues(ctx: ReportContext) -> None:
    sec = ctx.add_section("world_news", "World & global cues", "Global market read · world headlines")
    sec["summary"] = "A data-derived read of global indices, commodities and FX, plus world market headlines as link-outs."
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_post_world_read(ctx)))
    sec["blocks"].append(
        _paragraph(
            "Global values are Yahoo Finance daily closes — the latest completed session per instrument. "
            "US cash markets open at 20:00 IST in winter (21:30 IST in summer), so today's US close is not available at the 16:15 or 20:00 IST editions."
        )
    )
    _news_section_links(
        ctx,
        sec,
        "world",
        title="World markets headlines — CNBC",
        limit=8,
        empty_text="No world headlines were returned by the configured feed for this edition.",
    )
    sec["sources"].append("Yahoo Finance via yfinance, RSS feed (CNBC World Markets)")


def _post_economy_policy(ctx: ReportContext) -> None:
    sec = ctx.add_section("economy_policy", "Economy & policy briefs", "Official releases & economy headlines")
    sec["summary"] = "RBI and SEBI releases plus economy headlines as link-outs, with a data-derived macro read."
    sec["blocks"].append(_callout("info", "Our read (data-derived, Calculated)", items=_macro_read_items(ctx)))
    _news_section_links(
        ctx,
        sec,
        "economy_policy",
        kind="official",
        title="Official releases — RBI · SEBI",
        limit=8,
        empty_text="No official policy releases were returned by the configured feeds for this edition.",
    )
    _news_section_links(
        ctx,
        sec,
        "economy_policy",
        kind="media",
        title="Economy headlines — Business Standard · Mint",
        limit=6,
        empty_text="No economy media headlines were returned by the configured feeds for this edition.",
    )
    sec["blocks"].append(
        _paragraph("Headlines are external link-outs only: titles are shown as published; article text is not reproduced or summarised.")
    )
    sec["sources"].append("RSS feeds (official + media)")


def _post_deals(ctx: ReportContext) -> None:
    sec = ctx.add_section("deals", "Companies & deals briefs", "Matching headline link-outs only")
    sec["summary"] = "No structured deal/order dataset is ingested; only matching RSS headline link-outs are shown."
    sec["blocks"].append(
        _callout(
            "warn",
            "Structured deals, orders & promoter-buy data — Unavailable",
            text=(
                "AlphaDesk does not ingest structured exchange announcements, order books, M&A/block deals or "
                "promoter shareholding changes. No deal values are compiled; below are only headline link-outs "
                "whose titles match deal/order/stake keywords."
            ),
        )
    )
    ctx.add_missing(
        "Corporate deals, orders & promoter buys (structured)",
        "corporate_deals_structured",
        "Structured corporate deals data",
        "Unavailable",
        "No structured announcement feed is ingested; this section carries only keyword-matched RSS link-outs.",
        sec["id"],
    )
    _keyword_links(
        ctx,
        sec,
        "Deal / order / stake headlines (matched link-outs)",
        regex=DEAL_RE,
        limit=8,
        empty_text="No deal-, order- or stake-related headlines matched today's fetched feeds.",
    )
    sec["sources"].append("RSS feeds (keyword matched; structured deals not ingested)")


def _source_attribution(ctx: ReportContext) -> list[str]:
    data = ctx.data
    T = ctx.report_date
    lines: list[str] = []
    n50 = data.index("NIFTY_50")
    idx_date = n50.trade_date if n50 else None
    lines.append(
        f"NSE index daily — latest stored session {fmt_date_med(idx_date)}"
        + ("" if idx_date == T else f"; {fmt_date_med(T)} pending.")
    )
    b = data.breadth
    b_date = b["trade_date"] if b else None
    lines.append(
        f"Market breadth & regime (breadth_v1.0) — {fmt_date_med(b_date)}"
        + ("" if b_date == T else f"; {fmt_date_med(T)} pending.")
    )
    sectors = data.sectors
    s_date = sectors["trade_date"] if sectors else None
    lines.append(
        f"Sector metrics & RRG (sector_v1.0) — {fmt_date_med(s_date)}"
        + ("" if s_date == T else f"; {fmt_date_med(T)} pending.")
    )
    flows = data.flows
    f_date = flows["latest_date"] if flows else None
    lines.append(
        f"NSE FII/DII provisional cash — {fmt_date_med(f_date)}"
        + ("" if f_date == T else f"; {fmt_date_med(T)} pending.")
    )
    fpi = data.fpi
    if fpi:
        lines.append(
            f"NSDL FPI sector flows — fortnight ended {fmt_date_med(fpi['period_end'])} (settled, latest available)."
        )
    cov = data.results_cov
    if cov.get("period_end"):
        lines.append(
            f"Financial results & expected earnings — latest quarter {cov.get('fy_label') or ''} (Yahoo Finance fallback, partial coverage)."
        )
    snap = data.global_snapshot or {}
    lines.append(
        "Global snapshot — Yahoo Finance via yfinance daily closes"
        + ("" if snap.get("status") not in (None, "failed") else " (unavailable this edition).")
    )
    feeds = (data.news or {}).get("feeds") or []
    ok = sum(1 for f in feeds if f.get("status") == "ok")
    lines.append(f"RSS headlines — {ok} of {len(feeds)} configured feeds returned items; link-outs only.")
    return lines


def _post_calendar_sources(ctx: ReportContext) -> None:
    sec = ctx.add_section("calendar_sources", "Upcoming dates & source attribution", "Calendar · sources · attribution")
    sec["summary"] = "Expected earnings and market holidays ahead, plus every dataset used in this edition."
    _calendar_blocks(ctx, sec)
    sec["blocks"].append(_bullets(_source_attribution(ctx), title="Sources used in this edition"))
    sec["blocks"].append(
        _callout(
            "info",
            "Deterministic assembly — report_v1.0",
            text=(
                "Every number in this report is sourced from a stored dataset or calculated by code; no LLM "
                "wrote or summarised it. Headlines are external link-outs. Personal research use only — not investment advice."
            ),
        )
    )
    sec["sources"].extend(["All datasets listed in Sources used in this edition"])


def build_postmarket_content(ctx: ReportContext) -> None:
    _post_cover(ctx)
    _post_the_close(ctx)
    _post_world(ctx)
    _post_markets(ctx)
    _post_sectors_flows(ctx)
    _post_companies(ctx)
    _post_world_cues(ctx)
    _post_economy_policy(ctx)
    _post_deals(ctx)
    _post_calendar_sources(ctx)


# ---------------------------------------------------------------------------
# WEEKLY wrap builder (Saturday; covers the trading week just ended)
# ---------------------------------------------------------------------------


def build_weekly_content(ctx: ReportContext) -> None:
    """Weekly wrap from the same stored datasets as the daily editions.

    ``ctx.report_date`` is the last trading session of the week (the engine
    normalises a Saturday run back to Friday). Weekly index returns use the
    stored index history (5-session change); sector rotation uses the latest
    sector metrics (rank + 4-week return); breadth/flows are the latest
    stored snapshots. Missing datasets are listed, never estimated.
    """
    data = ctx.data
    T = ctx.report_date

    sec = ctx.add_section("cover", "Cover", "Weekly wrap · week ended " + fmt_date_med(T))
    sec["summary"] = (
        f"Weekly wrap for the trading week ended {fmt_date_long(T)}: index moves, breadth, "
        "sector rotation, institutional flows and the week ahead."
    )
    n50 = data.index("NIFTY_50")
    bank = data.index("NIFTY_BANK")
    vix = data.index("INDIA_VIX")
    b = data.breadth
    flows = data.flows

    def _weekly_kpi(label: str, info: IndexInfo | None) -> dict[str, Any]:
        if info is None:
            ctx.add_missing("index_daily", f"weekly_{label}", f"{label} index history",
                            "Unavailable", "No stored index history for the weekly wrap.", sec["id"])
            return _kpi(label, "—", sub="Unavailable", status="Unavailable")
        wk = info.ret_sessions(5)
        return _kpi(
            label, fmt_num(info.close), delta=_chg(wk), tone=_tone(wk),
            sub=f"Week {_chg(wk) or '—'} · {fmt_date_med(info.trade_date)}",
            source="NSE index_daily",
        )

    items = [
        _weekly_kpi("Nifty 50", n50),
        _weekly_kpi("Nifty Bank", bank),
        _weekly_kpi("India VIX", vix),
    ]
    if b:
        items.append(_kpi(
            "Breadth (% > 50 DMA)",
            f"{fmt_num(b.get('pct_above_50dma'))}%",
            sub=f"{b.get('breadth_label') or '—'} · regime {b.get('regime_label') or '—'} · {fmt_date_med(b['trade_date'])}",
            source="market_breadth_daily",
        ))
    else:
        ctx.add_missing("market_breadth_daily", "weekly_breadth", "Market breadth",
                        "Unavailable", "No stored breadth snapshot for the weekly wrap.", sec["id"])
        items.append(_kpi("Breadth (% > 50 DMA)", "—", sub="Unavailable", status="Unavailable"))
    for cat in ("FII", "DII"):
        row = (flows or {}).get("rows", {}).get(cat) if flows else None
        if row:
            items.append(_kpi(
                f"{cat} cash net (latest)",
                fmt_cr(row.get("net_cr"), 1),
                tone=_tone(row.get("net_cr")),
                sub=f"Provisional · {fmt_date_med(flows['latest_date'])}",
                source="NSE FII/DII cash",
            ))
        else:
            items.append(_kpi(f"{cat} cash net (latest)", "—", sub="Unavailable", status="Unavailable"))
    sec["blocks"].append(_kpis(items))
    ctx.cover = {
        "nifty_close": n50.close if n50 else None,
        "nifty_pct": n50.ret_sessions(5) if n50 else None,
        "nifty_is_prelim": False,
        "bank_nifty_close": bank.close if bank else None,
        "bank_nifty_pct": bank.ret_sessions(5) if bank else None,
        "bank_nifty_is_prelim": False,
        "vix": vix.close if vix else None,
        "vix_pct": vix.ret_sessions(5) if vix else None,
        "breadth_label": b.get("breadth_label") if b else None,
        "regime_label": b.get("regime_label") if b else None,
        "fii_net_cr": flows["rows"]["FII"]["net_cr"] if flows and flows["rows"].get("FII") else None,
        "dii_net_cr": flows["rows"]["DII"]["net_cr"] if flows and flows["rows"].get("DII") else None,
        "reference_session": T.isoformat(),
    }
    sec["sources"].append("NSE index_daily, market_breadth_daily, NSE FII/DII cash")

    # Indices: week / month moves from stored history.
    sec_idx = ctx.add_section("indices", "Indices — the week", "5-session and 21-session moves")
    rows = []
    for symbol, info in sorted(data.indices.items()):
        if info is None:
            continue
        rows.append({
            "index": info.name,
            "close": fmt_num(info.close),
            "week": _chg(info.ret_sessions(5)) or "—",
            "month": _chg(info.ret_sessions(21)) or "—",
            "pe": fmt_num(info.pe_ratio) if info.pe_ratio else "—",
        })
    if rows:
        sec_idx["blocks"].append(_table(
            "Core indices",
            [_col("index", "Index"), _col("close", "Close", "right"), _col("week", "Week", "right"),
             _col("month", "Month", "right"), _col("pe", "P/E", "right")],
            rows, source="NSE index_daily (stored history)",
        ))
    else:
        ctx.add_missing("index_daily", "weekly_indices", "Index history", "Unavailable",
                        "No stored core index history.", sec_idx["id"])
        sec_idx["blocks"].append(_paragraph("Index history unavailable for this edition.", status="Unavailable"))

    # Sector rotation.
    sec_sec = ctx.add_section("sectors", "Sector rotation", "Rank, quadrant and 4-week return")
    srows = (data.sectors or {}).get("rows") or []
    if srows:
        sec_sec["blocks"].append(_table(
            "Sectors by rank",
            [_col("sector", "Sector"), _col("rank", "Rank", "right"), _col("quadrant", "Quadrant"),
             _col("ret_4w", "4W", "right"), _col("above50", "% > 50 DMA", "right")],
            [{
                "sector": r["sector"],
                "rank": r.get("rank_pos") if r.get("rank_pos") is not None else "—",
                "quadrant": r.get("quadrant") or "—",
                "ret_4w": _chg(r.get("ret_4w")) or "—",
                "above50": f"{fmt_num(r.get('pct_above_50dma'))}%" if r.get("pct_above_50dma") is not None else "—",
            } for r in srows],
            note=f"Sector metrics as of {fmt_date_med(data.sectors['trade_date'])} vs {data.sectors['benchmark']}.",
            source="sector_metrics_daily",
        ))
    else:
        ctx.add_missing("sector_metrics_daily", "weekly_sectors", "Sector metrics", "Unavailable",
                        "No stored sector metrics for the weekly wrap.", sec_sec["id"])
        sec_sec["blocks"].append(_paragraph("Sector metrics unavailable for this edition.", status="Unavailable"))

    # Breadth + flows narrative (deterministic, from stored rows).
    sec_bf = ctx.add_section("breadth_flows", "Breadth & flows", "Latest stored snapshots")
    bullets: list[str] = []
    if b:
        bullets.append(
            f"Breadth {fmt_date_med(b['trade_date'])}: {fmt_num(b.get('pct_above_20dma'))}% above 20 DMA, "
            f"{fmt_num(b.get('pct_above_50dma'))}% above 50 DMA, {fmt_num(b.get('pct_above_200dma'))}% above 200 DMA; "
            f"advances {b.get('advances')}, declines {b.get('declines')}."
        )
    if flows:
        for cat in ("FII", "DII"):
            row = flows["rows"].get(cat)
            if row:
                bullets.append(
                    f"{cat} cash net {fmt_cr(row.get('net_cr'), 1)} on {fmt_date_med(flows['latest_date'])} (provisional)."
                )
    fpi = data.fpi
    if fpi:
        bullets.append(
            f"NSDL FPI sector flows: fortnight ended {fmt_date_med(fpi['period_end'])} (settled, latest available)."
        )
    if bullets:
        sec_bf["blocks"].append(_bullets(bullets, title="Week-end snapshot"))
    else:
        sec_bf["blocks"].append(_paragraph("Breadth and flow snapshots unavailable for this edition.", status="Unavailable"))

    # Week ahead + sources (reuse daily helpers).
    _post_calendar_sources(ctx)
