"""PDF rendering of a stored report edition (Wave C1).

Text/tables only in v1 — sparkline blocks are summarised as a one-line
change note, no chart images. Built from the same ``sections_json`` blocks
the web reader renders, so the PDF can never disagree with the web edition.
Uses fpdf2 (pure Python) with core Helvetica; non-latin-1 characters
(₹, —, ·) are transliterated for the core font.
"""

from __future__ import annotations

import re
from typing import Any

_TRANSLATE = {
    "₹": "Rs ",
    "—": "-",
    "–": "-",
    "·": "|",
    "‘": "'",
    "’": "'",
    "“": '"',
    "”": '"',
    "…": "...",
    "×": "x",
    "≥": ">=",
    "≤": "<=",
    "↑": "^",
    "↓": "v",
}


def _clean(text: Any) -> str:
    s = "" if text is None else str(text)
    for src, dst in _TRANSLATE.items():
        s = s.replace(src, dst)
    s = s.encode("latin-1", "replace").decode("latin-1")
    return re.sub(r"\s+", " ", s).strip()


def report_pdf_filename(report: dict[str, Any]) -> str:
    rtype = str(report.get("report_type") or "report").lower()
    rdate = str(report.get("report_date") or "")[:10]
    rev = report.get("revision") or 1
    return f"alphadesk-{rtype}-{rdate}-rev{rev}.pdf"


def render_report_pdf(report: dict[str, Any]) -> bytes:
    """Render a report dict (title/subtitle/sections/missing_inputs) to PDF bytes."""
    from fpdf import FPDF

    pdf = FPDF(format="A4")
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.set_margins(16, 14, 16)
    pdf.add_page()

    def line(text: str, *, size: float = 10, style: str = "", gap: float = 5.2) -> None:
        pdf.set_font("helvetica", style, size)
        pdf.multi_cell(0, gap, _clean(text))
        pdf.ln(1.2)

    line("AlphaDesk - Automated Market Report", size=8, style="B", gap=4)
    line(str(report.get("title") or "Report"), size=19, style="B", gap=8)
    if report.get("subtitle"):
        line(str(report["subtitle"]), size=10.5, gap=5.5)
    meta = [
        f"Edition: {report.get('slot_label') or report.get('report_type') or ''}",
        f"Report date: {report.get('report_date') or ''}",
        f"Reference session: {report.get('reference_session') or '-'}",
        f"Revision: {report.get('revision') or 1}",
        f"Status: {report.get('status') or ''}",
    ]
    line(" | ".join(meta), size=8.5, gap=4.5)
    pdf.ln(2)

    missing = report.get("missing_inputs") or []
    if missing:
        line("Inputs not included in this edition", size=11, style="B", gap=6)
        for m in missing:
            line(f"- {m.get('label')} ({m.get('status')})", size=9, gap=4.6)
        pdf.ln(2)

    for sec in report.get("sections") or []:
        line(f"{sec.get('number')}. {sec.get('title')}", size=13.5, style="B", gap=7)
        if sec.get("kicker"):
            line(str(sec["kicker"]), size=8.5, style="I", gap=4.5)
        if sec.get("summary"):
            line(str(sec["summary"]), size=10, gap=5.2)
        for block in sec.get("blocks") or []:
            _render_block(pdf, block, line)
        sources = sec.get("sources") or []
        if sources:
            line("Sources: " + "; ".join(str(s) for s in sources), size=8, style="I", gap=4.2)
        pdf.ln(3)

    line(
        "Deterministic assembly - every number is sourced from a stored dataset or "
        "calculated by code. Personal research use only, not investment advice. "
        "PDF v1: text and tables only, no chart images.",
        size=8, style="I", gap=4.2,
    )
    out = pdf.output()
    return bytes(out)


def _render_block(pdf: Any, block: dict[str, Any], line: Any) -> None:
    btype = block.get("type")
    if btype == "paragraph":
        if block.get("text"):
            line(str(block["text"]), size=10)
    elif btype == "kpis":
        for item in block.get("items") or []:
            if isinstance(item, dict):
                bits = [str(item.get("label") or ""), str(item.get("value") or "")]
                if item.get("delta"):
                    bits.append(str(item["delta"]))
                if item.get("sub"):
                    bits.append(f"({item['sub']})")
                line(" - ".join(b for b in bits if b), size=9.5, gap=4.8)
    elif btype == "bullets":
        if block.get("title"):
            line(str(block["title"]), size=10.5, style="B", gap=5.4)
        for item in block.get("items") or []:
            line(f"- {item}", size=9.5, gap=4.8)
        if block.get("note"):
            line(str(block["note"]), size=8.5, style="I", gap=4.4)
    elif btype == "callout":
        title = block.get("title") or "Note"
        line(str(title), size=10.5, style="B", gap=5.4)
        if block.get("text"):
            line(str(block["text"]), size=9.5, gap=4.8)
        for item in block.get("items") or []:
            line(f"- {item}", size=9.5, gap=4.8)
    elif btype == "links":
        if block.get("title"):
            line(str(block["title"]), size=10.5, style="B", gap=5.4)
        for item in block.get("items") or []:
            if isinstance(item, dict):
                src = f" [{item['source']}]" if item.get("source") else ""
                line(f"- {item.get('title')}{src}", size=9, gap=4.6)
                if item.get("url"):
                    line(f"  {item['url']}", size=7.5, gap=3.8)
    elif btype == "table":
        _render_table(pdf, block, line)
    elif btype == "sparkline":
        title = block.get("title") or "Chart"
        chg = block.get("change_pct")
        suffix = f" ({chg:+.2f}%)" if isinstance(chg, (int, float)) else ""
        line(f"[Chart] {title}{suffix} - see web edition for the chart.", size=9, style="I", gap=4.6)
    elif block.get("text"):
        line(str(block["text"]), size=10)


def _render_table(pdf: Any, block: dict[str, Any], line: Any) -> None:
    columns = block.get("columns") or []
    rows = block.get("rows") or []
    if block.get("title"):
        line(str(block["title"]), size=10.5, style="B", gap=5.4)
    if not columns or not rows:
        if block.get("note"):
            line(str(block["note"]), size=8.5, style="I", gap=4.4)
        return
    usable = pdf.w - pdf.l_margin - pdf.r_margin
    # First column wider (labels), rest split evenly.
    if len(columns) == 1:
        widths = [usable]
    else:
        first = usable * 0.34
        rest = (usable - first) / (len(columns) - 1)
        widths = [first] + [rest] * (len(columns) - 1)

    def row_cells(values: list[str], *, style: str = "") -> None:
        pdf.set_font("helvetica", style, 8)
        # Estimate height from longest wrapped cell.
        lines = 1
        for w, v in zip(widths, values):
            text = _clean(v)
            approx_chars = max(6, int(w / 1.9))
            lines = max(lines, -(-len(text) // approx_chars))
        height = max(4.6, lines * 3.9)
        if pdf.get_y() + height > pdf.h - pdf.b_margin:
            pdf.add_page()
        x0, y0 = pdf.get_x(), pdf.get_y()
        for w, v in zip(widths, values):
            pdf.set_xy(x0, y0)
            pdf.multi_cell(w, 3.9, _clean(v), border=0)
            x0 += w
        pdf.set_xy(pdf.l_margin, y0 + height)

    row_cells([str(c.get("label") or c.get("key") or "") for c in columns], style="B")
    for row in rows:
        row_cells([str(row.get(c.get("key")) if row.get(c.get("key")) is not None else "-") for c in columns])
    pdf.ln(1.5)
    if block.get("note"):
        line(str(block["note"]), size=8.5, style="I", gap=4.4)
    if block.get("source"):
        line(f"Source: {block['source']}", size=8, style="I", gap=4.2)
