"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { DealsPayload } from "@/lib/flows";
import { cn, fmtDateIN, fmtInt, fmtNum } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";

const PAGE = 50;

export function DealsPanel({ deals }: { deals: DealsPayload }) {
  const [search, setSearch] = useState("");
  const [side, setSide] = useState<"ALL" | "BUY" | "SELL">("ALL");
  const [type, setType] = useState<"ALL" | "BULK" | "BLOCK">("ALL");
  const [shown, setShown] = useState(PAGE);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals.rows.filter(
      (r) =>
        (side === "ALL" || r.side === side) &&
        (type === "ALL" || r.deal_type === type) &&
        (!q ||
          r.symbol.toLowerCase().includes(q) ||
          r.client_name.toLowerCase().includes(q) ||
          (r.security_name ?? "").toLowerCase().includes(q)),
    );
  }, [deals.rows, search, side, type]);

  const reset = () => setShown(PAGE);

  if (deals.total === 0) {
    return (
      <Panel>
        <PanelHeader eyebrow="NSE disclosures" title="Bulk & block deals" />
        <p className="px-5 py-6 text-[12.5px] leading-relaxed text-muted">
          No deals stored yet. Run{" "}
          <code className="rounded bg-surface-muted px-1">alphadesk sync-deals --days 30</code>{" "}
          on the engine machine to backfill the last month of NSE bulk/block disclosures.
        </p>
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader
        eyebrow="NSE disclosures"
        title="Bulk & block deals"
        subtitle={`Client-level prints from NSE: bulk deals exceed 0.5% of a company's equity; block deals are large prints in the block window. Latest ${deals.latest_date ? fmtDateIN(deals.latest_date) : "—"} · ${fmtInt(deals.bulk_count)} bulk + ${fmtInt(deals.block_count)} block stored. % of equity is not published by NSE and is never estimated.`}
      />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            reset();
          }}
          placeholder="Search symbol or client…"
          className="focus-ring w-56 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] text-ink placeholder:text-subtle"
          aria-label="Search deals by symbol or client"
        />
        {(["ALL", "BUY", "SELL"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setSide(s);
              reset();
            }}
            className={cn(
              "focus-ring rounded-full border px-3 py-1 text-[12px] font-medium",
              side === s ? "border-ink bg-ink text-bg" : "border-line text-muted hover:text-ink",
            )}
          >
            {s === "ALL" ? "Buy + Sell" : s}
          </button>
        ))}
        {(["ALL", "BULK", "BLOCK"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setType(t);
              reset();
            }}
            className={cn(
              "focus-ring rounded-full border px-3 py-1 text-[12px] font-medium",
              type === t ? "border-ink bg-ink text-bg" : "border-line text-muted hover:text-ink",
            )}
          >
            {t === "ALL" ? "Bulk + Block" : t}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-subtle">
          Showing {Math.min(shown, filtered.length)} of {fmtInt(filtered.length)} matching
          {deals.rows.length < deals.total
            ? ` · latest ${fmtInt(deals.rows.length)} of ${fmtInt(deals.total)} stored loaded`
            : ""}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-[12.5px]">
          <thead>
            <tr className="border-y border-line text-[11px] uppercase tracking-wide text-subtle">
              <th className="px-5 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Symbol</th>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Side</th>
              <th className="px-3 py-2 text-right font-medium">Qty</th>
              <th className="px-3 py-2 text-right font-medium">Price ₹</th>
              <th className="px-5 py-2 text-right font-medium">Value ₹ Cr</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, shown).map((r, i) => (
              <tr key={`${r.trade_date}-${r.symbol}-${r.client_name}-${r.side}-${i}`} className="border-b border-line/60">
                <td className="whitespace-nowrap px-5 py-2 text-muted">{fmtDateIN(r.trade_date)}</td>
                <td className="px-3 py-2">
                  <Link
                    href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                    className="focus-ring font-medium text-brand underline-offset-2 hover:underline"
                  >
                    {r.symbol}
                  </Link>
                  <span className="ml-1.5">
                    <Badge tone="neutral">{r.deal_type}</Badge>
                  </span>
                </td>
                <td className="max-w-[320px] truncate px-3 py-2 text-muted" title={r.client_name}>
                  {r.client_name}
                </td>
                <td className={cn("px-3 py-2 font-medium", r.side === "BUY" ? "text-pos" : "text-neg")}>
                  {r.side}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtInt(r.quantity)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.price, 2)}</td>
                <td className="px-5 py-2 text-right font-medium tabular-nums">{fmtNum(r.value_cr, 2)}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-muted">
                  No deals match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {shown < filtered.length && (
        <div className="flex gap-2 px-5 py-3">
          <button
            type="button"
            onClick={() => setShown((s) => s + PAGE)}
            className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:border-line-strong"
          >
            Show {PAGE} more
          </button>
          <button
            type="button"
            onClick={() => setShown(filtered.length)}
            className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:border-line-strong"
          >
            Show all {fmtInt(filtered.length)}
          </button>
        </div>
      )}
    </Panel>
  );
}
