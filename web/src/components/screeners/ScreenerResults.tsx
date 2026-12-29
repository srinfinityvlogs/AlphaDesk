"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  LayoutGrid,
  Table2,
} from "lucide-react";
import type { ScreenerResultRow } from "@/lib/stocks";
import { screenerCsv, setupTone, tradingViewList } from "@/lib/stocks";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Sparkline } from "./Sparkline";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

export function CapBadge({ tier }: { tier: string | null }) {
  if (!tier) return <span className="text-subtle">—</span>;
  const tone = tier === "Large" ? "brand" : tier === "Mid" ? "info" : "neutral";
  return (
    <Badge tone={tone} title={`${tier} cap — NSE index proxy (Nifty 100 / Midcap 150 / Smallcap 250 membership)`}>
      {tier}
    </Badge>
  );
}

const STAGE_TONE: Record<string, "pos" | "brand" | "warn" | "neutral" | "neg"> = {
  Breakout: "pos",
  Uptrend: "brand",
  Pullback: "warn",
  Sideways: "neutral",
  Downtrend: "neg",
};

export function StageBadge({ stage }: { stage: string | null }) {
  if (!stage) return <span className="text-[11px] text-subtle" title="Needs 200 sessions of adjusted history">warm-up</span>;
  return <Badge tone={STAGE_TONE[stage] ?? "neutral"}>{stage}</Badge>;
}

export function SetupBadges({
  flags,
  max = 2,
  extraInside = false,
}: {
  flags: string[] | null | undefined;
  max?: number;
  extraInside?: boolean;
}) {
  const list = flags ?? [];
  const shown = list.slice(0, max);
  const more = list.length - shown.length;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map((f) => (
        <Badge key={f} tone={setupTone(f)}>
          {f}
        </Badge>
      ))}
      {extraInside && (
        <Badge tone="plum" title="This week's high–low range sits inside the prior week's range">
          Inside bar
        </Badge>
      )}
      {more > 0 && (
        <span className="text-[10.5px] font-medium text-subtle" title={list.join(", ")}>
          +{more}
        </span>
      )}
      {list.length === 0 && !extraInside && <span className="text-subtle">—</span>}
    </span>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function ScreenerResults({
  rows,
  totalMatches,
  truncated,
  showAll,
  showAllHref,
  capHref,
  showMatched,
  tradeDate,
  rowCap,
}: {
  rows: ScreenerResultRow[];
  totalMatches: number;
  truncated: boolean;
  showAll: boolean;
  showAllHref: string;
  capHref: string;
  showMatched: boolean;
  tradeDate: string | null;
  rowCap: number;
}) {
  const [display, setDisplay] = useState<"table" | "charts">("table");
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  // Render only the first page of rows initially: each SSR table row (with
  // its sparkline SVG) is ~3.5 kB of HTML, so 100 rows dominated the page
  // payload. All rows are already in the client payload — "Show more"
  // reveals them instantly, and CSV/copy always use the full set.
  const PAGE = 30;
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => setVisible(PAGE), [rows]);
  const visibleRows = rows.slice(0, visible);

  const hasRows = rows.length > 0;

  const onCopy = async () => {
    const ok = await copyText(tradingViewList(rows));
    setCopied(ok ? "ok" : "fail");
    window.setTimeout(() => setCopied("idle"), 2200);
  };

  const onExport = () => {
    const csv = `\ufeff${screenerCsv(rows, tradeDate)}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alphadesk-screeners-${tradeDate ?? "latest"}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const countLine = useMemo(() => {
    if (!hasRows) return "No stocks match";
    if (truncated) return `Showing ${rows.length} of ${fmtNum(totalMatches, 0)} matches`;
    return `${fmtNum(rows.length, 0)} matching stock${rows.length === 1 ? "" : "s"}`;
  }, [hasRows, rows.length, totalMatches, truncated]);

  return (
    <div>
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
          <span className="font-medium text-ink">{countLine}</span>
          {tradeDate && (
            <span className="text-[11px] text-subtle">
              · session {fmtDateIN(tradeDate)} · sorted by RS rank
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {hasRows && (
            <>
              <div
                role="group"
                aria-label="Display mode"
                className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setDisplay("table")}
                  aria-pressed={display === "table"}
                  className={cn(
                    "focus-ring inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    display === "table" ? "bg-ink text-bg" : "text-muted hover:text-ink",
                  )}
                >
                  <Table2 className="h-3.5 w-3.5" aria-hidden /> Table
                </button>
                <button
                  type="button"
                  onClick={() => setDisplay("charts")}
                  aria-pressed={display === "charts"}
                  className={cn(
                    "focus-ring inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    display === "charts" ? "bg-ink text-bg" : "text-muted hover:text-ink",
                  )}
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden /> Charts
                </button>
              </div>
              <button
                type="button"
                onClick={onCopy}
                className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
                title="Copy the shown symbols as NSE:SYMBOL, comma-separated, for a TradingView watchlist"
              >
                {copied === "ok" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-pos" aria-hidden /> Copied {rows.length}
                  </>
                ) : copied === "fail" ? (
                  <>Copy blocked</>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden /> Copy for TradingView
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onExport}
                className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
                title={`Download the ${rows.length} shown row${rows.length === 1 ? "" : "s"} as CSV`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden /> CSV
              </button>
            </>
          )}
          {truncated && (
            <Link
              href={showAllHref}
              className="focus-ring inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              Show all {fmtNum(totalMatches, 0)} stocks
            </Link>
          )}
          {showAll && totalMatches > rowCap && (
            <Link
              href={capHref}
              className="focus-ring inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
            >
              Cap at {rowCap}
            </Link>
          )}
        </div>
      </div>

      {!hasRows ? (
        <div className="card px-6 py-10 text-center">
          <h3 className="text-sm font-semibold text-ink">No stocks match this screen</h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            Nothing in the liquid universe currently satisfies these rules. Select another preset,
            remove a filter or loosen a threshold — an empty result is shown as empty, never padded.
          </p>
        </div>
      ) : display === "table" ? (
        <div className="card thin-scroll max-h-[74vh] overflow-auto">
          <table className="w-full min-w-[1180px] border-collapse">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-line">
                <th className={TH}>Stock</th>
                <th className={TH}>Sector</th>
                <th className={TH}>Size</th>
                <th className={cn(TH, "text-right")}>Price</th>
                <th className={cn(TH, "text-right")}>1D</th>
                <th className={cn(TH, "text-right")}>1M</th>
                <th className={cn(TH, "text-right")}>3M</th>
                <th className={cn(TH, "text-right")} title="Relative-strength percentile rank (1–99, 99 = strongest)">RS</th>
                <th className={cn(TH, "text-right")} title="Wilder RSI-14">RSI</th>
                <th className={cn(TH, "text-right")} title="20-session median traded value, ₹ crore">AT20</th>
                <th className={cn(TH, "text-right")} title="Today's volume ÷ prior 20-session average volume">Vol×20d</th>
                <th className={cn(TH, "text-right")} title="Close vs 52-week (252-session) high">% from 52W high</th>
                <th className={TH}>Stage</th>
                <th className={TH}>Setup</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((r) => (
                <tr key={r.stock_id} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      <Sparkline values={r.sparkline} width={66} height={24} showArea={false} />
                      <div className="min-w-0">
                        <Link
                          href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                          className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                        >
                          {r.symbol}
                        </Link>
                        <div className="max-w-[190px] truncate text-[10.5px] text-muted" title={r.company_name}>
                          {r.company_name}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="max-w-[150px] truncate px-3 py-2 text-[11.5px] text-muted" title={r.sector_name ?? "Not mapped to a sector"}>
                    {r.sector_name ?? "—"}
                  </td>
                  <td className="px-3 py-2">
                    <CapBadge tier={r.cap_tier} />
                  </td>
                  <td className={cn(TD, "text-right font-medium")}>₹{fmtNum(r.close, 2)}</td>
                  <td className={cn(TD, "text-right font-medium", toneText(r.ret_1d))}>
                    <span className="inline-flex items-center justify-end gap-0.5">
                      {r.ret_1d !== null && r.ret_1d > 0 && <ArrowUpRight className="h-3 w-3" aria-hidden />}
                      {r.ret_1d !== null && r.ret_1d < 0 && <ArrowDownRight className="h-3 w-3" aria-hidden />}
                      {fmtPct(r.ret_1d, 2)}
                    </span>
                  </td>
                  <td className={cn(TD, "text-right", toneText(r.ret_1m))}>{fmtPct(r.ret_1m, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(r.ret_3m))}>{fmtPct(r.ret_3m, 1)}</td>
                  <td className={cn(TD, "text-right font-medium")}>{r.rs_rank !== null ? fmtNum(r.rs_rank, 1) : "—"}</td>
                  <td className={cn(TD, "text-right")}>{r.rsi_14 !== null ? fmtNum(r.rsi_14, 1) : "—"}</td>
                  <td className={cn(TD, "text-right")}>{r.at20_cr !== null ? `₹${fmtNum(r.at20_cr, 1)} Cr` : "—"}</td>
                  <td className={cn(TD, "text-right", (r.vol_ratio_20 ?? 0) >= 2 ? "font-semibold text-brand" : "")}>
                    {r.vol_ratio_20 !== null ? `${fmtNum(r.vol_ratio_20, 2)}×` : "—"}
                  </td>
                  <td className={cn(TD, "text-right", toneText(r.pct_from_52wh))}>{fmtPct(r.pct_from_52wh, 1)}</td>
                  <td className="px-3 py-2">
                    <StageBadge stage={r.stage} />
                  </td>
                  <td className="px-3 py-2">
                    <SetupBadges flags={r.setup_flags} max={2} />
                    {showMatched && r.matched_presets.length > 0 && (
                      <div className="mt-1 text-[10px] text-subtle" title={`Matched: ${r.matched_presets.join(", ")}`}>
                        {r.matched_presets.length} match{r.matched_presets.length === 1 ? "" : "es"}:{" "}
                        {r.matched_presets.slice(0, 2).join(", ")}
                        {r.matched_presets.length > 2 ? ` +${r.matched_presets.length - 2}` : ""}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleRows.map((r) => (
            <article key={r.stock_id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                    className="focus-ring rounded text-[14px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                  >
                    {r.symbol}
                  </Link>
                  <div className="truncate text-[11px] text-muted" title={r.company_name}>
                    {r.company_name}
                  </div>
                </div>
                <span className="shrink-0 text-right">
                  <span className="block text-[14px] font-semibold tabular-nums text-ink">₹{fmtNum(r.close, 2)}</span>
                  <span className={cn("block text-[11.5px] font-medium tabular-nums", toneText(r.ret_1d))}>
                    {fmtPct(r.ret_1d, 2)} 1D
                  </span>
                </span>
              </div>
              <div className="flex items-end justify-between gap-3">
                <Sparkline values={r.sparkline} width={190} height={46} strokeWidth={1.6} className="max-w-full" />
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <StageBadge stage={r.stage} />
                  <CapBadge tier={r.cap_tier} />
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 border-t border-line pt-2.5 text-[11px]">
                {[
                  ["RS", r.rs_rank !== null ? `${fmtNum(r.rs_rank, 1)} / 99` : "—"],
                  ["RSI-14", r.rsi_14 !== null ? fmtNum(r.rsi_14, 1) : "—"],
                  ["AT20", r.at20_cr !== null ? `₹${fmtNum(r.at20_cr, 1)} Cr` : "—"],
                  ["1M", fmtPct(r.ret_1m, 1)],
                  ["3M", fmtPct(r.ret_3m, 1)],
                  ["Vol×20d", r.vol_ratio_20 !== null ? `${fmtNum(r.vol_ratio_20, 2)}×` : "—"],
                  ["% from 52W high", fmtPct(r.pct_from_52wh, 1)],
                  ["Sector", r.sector_name ?? "—"],
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="truncate text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">{k}</dt>
                    <dd className="truncate font-medium tabular-nums text-ink" title={String(v)}>{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap items-center gap-1 border-t border-line pt-2.5">
                <SetupBadges flags={r.setup_flags} max={3} />
              </div>
            </article>
          ))}
        </div>
      )}

      {visible < rows.length && (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVisible((v) => v + PAGE)}
            className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
          >
            Show {Math.min(PAGE, rows.length - visible)} more rows
          </button>
          <button
            type="button"
            onClick={() => setVisible(rows.length)}
            className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
          >
            Show all {rows.length} rows
          </button>
          <span className="text-[11px] text-subtle">
            Rendering {visible} of {rows.length} rows — CSV and copy include all {rows.length}.
          </span>
        </div>
      )}

      {truncated && (
        <p className="mt-3 text-[11px] text-subtle">
          Showing the first {rows.length} of {fmtNum(totalMatches, 0)} matches. Copy, CSV export and the
          charts toggle apply to the rows currently shown ·{" "}
          <Link href={showAllHref} className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong">
            show all stocks
          </Link>
          .
        </p>
      )}
    </div>
  );
}
