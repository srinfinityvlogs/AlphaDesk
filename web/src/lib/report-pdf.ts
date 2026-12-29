import type { ReportBlock, ReportFull } from "./reports-server";

/**
 * Minimal dependency-free PDF writer for report editions (Wave C1).
 * Text/tables only in v1 (sparkline blocks become a one-line note), built
 * from the same sections_json the reader renders. Core Helvetica, A4,
 * multi-page with word wrap. Mirrors engine/alphadesk/report_pdf.py.
 */

const TRANSLATE: Record<string, string> = {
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
};

function clean(text: unknown): string {
  let s = text === null || text === undefined ? "" : String(text);
  for (const [src, dst] of Object.entries(TRANSLATE)) s = s.split(src).join(dst);
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[^\x20-\x7E]/g, "?");
  return s.replace(/\s+/g, " ").trim();
}

function esc(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

interface PdfLine {
  text: string;
  size: number;
  bold?: boolean;
  italic?: boolean;
  gapBefore?: number;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 45;
const USABLE = PAGE_W - MARGIN * 2;

function wrap(text: string, size: number): string[] {
  const maxChars = Math.max(20, Math.floor(USABLE / (size * 0.52)));
  const words = clean(text).split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > maxChars) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
    while (cur.length > maxChars) {
      lines.push(cur.slice(0, maxChars));
      cur = cur.slice(maxChars);
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

function blockLines(block: ReportBlock, out: PdfLine[]): void {
  const push = (text: string, size = 10, extra: Partial<PdfLine> = {}) => {
    for (const l of wrap(text, size)) out.push({ text: l, size, ...extra });
  };
  switch (block.type) {
    case "paragraph":
      if (block.text) push(block.text);
      break;
    case "kpis":
      for (const item of block.items ?? []) {
        if (typeof item === "object" && item !== null && "label" in item) {
          const k = item as { label: string; value: string; delta?: string | null; sub?: string | null };
          push([k.label, k.value, k.delta ?? "", k.sub ? `(${k.sub})` : ""].filter(Boolean).join(" - "), 9.5);
        }
      }
      break;
    case "bullets":
      if (block.title) push(block.title, 10.5, { bold: true, gapBefore: 4 });
      for (const item of block.items ?? []) push(`- ${String(item)}`, 9.5);
      if (block.note) push(block.note, 8.5, { italic: true });
      break;
    case "callout":
      if (block.title) push(block.title, 10.5, { bold: true, gapBefore: 4 });
      if (block.text) push(block.text, 9.5);
      for (const item of block.items ?? []) push(`- ${String(item)}`, 9.5);
      break;
    case "links":
      if (block.title) push(block.title, 10.5, { bold: true, gapBefore: 4 });
      for (const item of block.items ?? []) {
        if (typeof item === "object" && item !== null && "title" in item) {
          const l = item as { title: string; url: string; source?: string | null };
          push(`- ${l.title}${l.source ? ` [${l.source}]` : ""}`, 9);
          if (l.url) push(`  ${l.url}`, 7.5);
        }
      }
      break;
    case "table": {
      if (block.title) push(block.title, 10.5, { bold: true, gapBefore: 4 });
      const cols = block.columns ?? [];
      const rows = block.rows ?? [];
      if (cols.length && rows.length) {
        push(cols.map((c) => c.label).join(" | "), 8, { bold: true });
        for (const row of rows) {
          push(cols.map((c) => String(row[c.key] ?? "-")).join(" | "), 8);
        }
      }
      if (block.note) push(block.note, 8.5, { italic: true });
      if (block.source) push(`Source: ${block.source}`, 8, { italic: true });
      break;
    }
    case "sparkline": {
      const chg = typeof block.change_pct === "number" ? ` (${block.change_pct >= 0 ? "+" : ""}${block.change_pct.toFixed(2)}%)` : "";
      push(`[Chart] ${block.title ?? "Chart"}${chg} - see web edition for the chart.`, 9, { italic: true });
      break;
    }
    default:
      if (block.text) push(block.text);
  }
}

export function reportPdfFilename(r: ReportFull): string {
  return `alphadesk-${r.report_type.toLowerCase()}-${r.report_date}-rev${r.revision}.pdf`;
}

export function renderReportPdf(r: ReportFull): Uint8Array {
  const lines: PdfLine[] = [];
  const push = (text: string, size: number, extra: Partial<PdfLine> = {}) => {
    for (const l of wrap(text, size)) lines.push({ text: l, size, ...extra });
  };
  push("AlphaDesk - Automated Market Report", 8, { bold: true });
  push(r.title, 19, { bold: true, gapBefore: 6 });
  if (r.subtitle) push(r.subtitle, 10.5, { gapBefore: 4 });
  push(
    `Edition: ${r.slot_label} | Report date: ${r.report_date} | Reference session: ${r.reference_session ?? "-"} | Revision: ${r.revision} | Status: ${r.status}`,
    8.5,
    { gapBefore: 4 },
  );
  if (r.missing_inputs.length) {
    push("Inputs not included in this edition", 11, { bold: true, gapBefore: 10 });
    for (const m of r.missing_inputs) push(`- ${m.label} (${m.status})`, 9);
  }
  for (const sec of r.sections) {
    push(`${sec.number}. ${sec.title}`, 13.5, { bold: true, gapBefore: 14 });
    if (sec.kicker) push(sec.kicker, 8.5, { italic: true });
    if (sec.summary) push(sec.summary, 10);
    for (const block of sec.blocks ?? []) blockLines(block, lines);
    if (sec.sources?.length) push(`Sources: ${sec.sources.join("; ")}`, 8, { italic: true, gapBefore: 4 });
  }
  push(
    "Deterministic assembly - every number is sourced from a stored dataset or calculated by code. " +
      "Personal research use only, not investment advice. PDF v1: text and tables only, no chart images.",
    8,
    { italic: true, gapBefore: 14 },
  );

  // Paginate.
  const pages: string[][] = [];
  let page: string[] = [];
  let y = PAGE_H - MARGIN;
  const fontName = (l: PdfLine) => (l.bold ? "F2" : l.italic ? "F3" : "F1");
  for (const l of lines) {
    const leading = l.size * 1.35;
    y -= (l.gapBefore ?? 0) + leading;
    if (y < MARGIN) {
      pages.push(page);
      page = [];
      y = PAGE_H - MARGIN - leading;
    }
    page.push(
      `BT /${fontName(l)} ${l.size} Tf ${MARGIN} ${y.toFixed(1)} Td (${esc(l.text)}) Tj ET`,
    );
  }
  if (page.length || pages.length === 0) pages.push(page);

  // Assemble objects: 1 catalog, 2 pages, 3-5 fonts, then page/content pairs.
  const objects: string[] = [];
  const pageObjNums = pages.map((_, i) => 6 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";
  objects[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>";
  pages.forEach((content, i) => {
    const stream = content.join("\n");
    objects[pageObjNums[i]] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${pageObjNums[i] + 1} 0 R >>`;
    objects[pageObjNums[i] + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
