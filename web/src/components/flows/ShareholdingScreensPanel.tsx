"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ShareholdingScreenRow, ShareholdingScreensPayload } from "@/lib/flows";
import { cn, fmtDateIN, fmtInt, fmtNum, fmtPp } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";

const PAGE = 50;

type ScreenKey = "fii_buy" | "fii_sell" | "dii_buy" | "promoter_buy";

const SCREENS: Array<{
  key: ScreenKey;
  label: string;
  chg: (r: ShareholdingScreenRow) => number | null;
  dir: 1 | -1;
}> = [
  { key: "fii_buy", label: "FII buying", chg: (r) => r.fii_chg, dir: 1 },
  { key: "fii_sell", label: "FII selling", chg: (r) => r.fii_chg, dir: -1 },
  { key: "dii_buy", label: "DII buying", chg: (r) => r.dii_chg, dir: 1 },
  { key: "promoter_buy", label: "Promoter buying", chg: (r) => r.promoter_chg, dir: 1 },
];

export function ShareholdingScreensPanel({ data }: { data: ShareholdingScreensPayload }) {
  const [screen, setScreen] = useState<ScreenKey>("fii_buy");
  const [shown, setShown] = useState(PAGE);
  const active = SCREENS.find((s) => s.key === screen) ?? SCREENS[0];

  const rows = useMemo(() => {
    return data.rows
      .filter((r) => {
        const c = active.chg(r);
        return c !== null && c !== 0 && Math.sign(c) === active.dir;
      })
      .sort((a, b) => Math.abs(active.chg(b) ?? 0) - Math.abs(active.chg(a) ?? 0));
  }, [data.rows, active]);

  if (data.stocks_covered === 0) {
    return (
      <Panel>
        <PanelHeader eyebrow="Quarterly shareholding" title="Who bought, who sold" />
        <p className="px-5 py-6 text-[12.5px] leading-relaxed text-muted">
          No shareholding patterns stored yet. Run{" "}
          <code className="rounded bg-surface-muted px-1">alphadesk sync-shareholding</code>{" "}
          on the engine machine (resumable; covers the most liquid stocks first).
        </p>
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader
        eyebrow="Quarterly shareholding"
        title="Who bought, who sold"
        subtitle={`Quarter-on-quarter change in holding % (percentage points) across ${fmtInt(data.stocks_covered)} covered stocks, latest quarter ${data.latest_period_end ? fmtDateIN(data.latest_period_end) : "—"}. Source: Screener aggregation of exchange filings — DII includes mutual funds (no separate MF split published), pledge not published.`}
      />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        {SCREENS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => {
              setScreen(s.key);
              setShown(PAGE);
            }}
            className={cn(
              "focus-ring rounded-full border px-3 py-1 text-[12px] font-medium",
              screen === s.key
                ? "border-ink bg-ink text-bg"
                : "border-line text-muted hover:text-ink",
            )}
          >
            {s.label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-subtle">
          Showing {Math.min(shown, rows.length)} of {fmtInt(rows.length)}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-[12.5px]">
          <thead>
            <tr className="border-y border-line text-[11px] uppercase tracking-wide text-subtle">
              <th className="px-5 py-2 font-medium">Symbol</th>
              <th className="px-3 py-2 font-medium">Sector</th>
              <th className="px-3 py-2 text-right font-medium">Change (pp)</th>
              <th className="px-3 py-2 text-right font-medium">Promoter %</th>
              <th className="px-3 py-2 text-right font-medium">FII %</th>
              <th className="px-3 py-2 text-right font-medium">DII %</th>
              <th className="px-3 py-2 text-right font-medium">Close ₹</th>
              <th className="px-5 py-2 text-right font-medium">RS rank</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((r) => {
              const chg = active.chg(r);
              return (
                <tr key={r.symbol} className="border-b border-line/60">
                  <td className="px-5 py-2">
                    <Link
                      href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                      className="focus-ring font-medium text-brand underline-offset-2 hover:underline"
                    >
                      {r.symbol}
                    </Link>
                    <span className="ml-2 hidden text-[11px] text-subtle lg:inline">
                      {r.prev_period_end ? `${fmtDateIN(r.prev_period_end)} → ` : ""}
                      {fmtDateIN(r.period_end)}
                    </span>
                  </td>
                  <td className="max-w-[180px] truncate px-3 py-2 text-muted">
                    {r.sector_name ?? "—"}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 text-right font-medium tabular-nums",
                      (chg ?? 0) > 0 ? "text-pos" : "text-neg",
                    )}
                  >
                    {fmtPp(chg, 2)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.promoter_pct, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.fii_pct, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.dii_pct, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.close, 2)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{fmtNum(r.rs_rank, 0)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-6 text-muted">
                  No stocks match this screen in the latest quarter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {shown < rows.length && (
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
            onClick={() => setShown(rows.length)}
            className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:border-line-strong"
          >
            Show all {fmtInt(rows.length)}
          </button>
        </div>
      )}
    </Panel>
  );
}
