"use client";

import { useState } from "react";
import type { IpoPayload, IpoRow } from "@/lib/ipo-server";
import { fmtDateShortIN, fmtNum, fmtPct } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";

const TABS = [
  { key: "live", label: "Live" },
  { key: "upcoming", label: "Upcoming" },
  { key: "listed", label: "Recently listed" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

function x(v: number | null): string {
  return v === null ? "—" : `${fmtNum(v, 2)}×`;
}

function IpoTable({ rows, tab }: { rows: IpoRow[]; tab: TabKey }) {
  if (!rows.length) {
    return <p className="px-5 py-6 text-sm text-muted">No {tab} IPOs right now.</p>;
  }
  return (
    <div className="thin-scroll overflow-x-auto">
      <table className="w-full min-w-[980px] border-collapse text-[12.5px]">
        <thead>
          <tr className="border-b border-line text-left text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
            <th className="px-4 py-2.5">IPO</th>
            <th className="px-3 py-2.5">Open → Close</th>
            <th className="px-3 py-2.5">Listing</th>
            <th className="px-3 py-2.5 text-right">Price / Lot</th>
            <th className="px-3 py-2.5 text-right">GMP</th>
            <th className="px-3 py-2.5 text-right">Est. listing</th>
            <th className="px-3 py-2.5 text-right">Subscription (QIB / NII / Retail)</th>
            {tab === "listed" && <th className="px-3 py-2.5 text-right">Listed at</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-line/60">
              <td className="px-4 py-2.5">
                <div className="font-medium text-ink">{r.name}</div>
                <div className="text-[11px] text-subtle">
                  {[r.category, r.size].filter(Boolean).join(" · ")}
                  {r.status === "live" && r.biddingDay
                    ? ` · Day ${r.biddingDay} of ${r.totalDays ?? "—"}`
                    : ""}
                </div>
              </td>
              <td className="px-3 py-2.5 tabular-nums text-muted">
                {fmtDateShortIN(r.open)} → {fmtDateShortIN(r.close)}
              </td>
              <td className="px-3 py-2.5 tabular-nums text-muted">{fmtDateShortIN(r.listing)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                ₹{fmtNum(r.price, 0)}
                <span className="text-subtle"> / {r.lot ?? "—"}</span>
              </td>
              <td
                className={`px-3 py-2.5 text-right tabular-nums ${
                  (r.gmpPct ?? 0) > 0 ? "text-emerald-600" : (r.gmpPct ?? 0) < 0 ? "text-red-600" : "text-muted"
                }`}
              >
                {r.gmpRs === null ? "—" : `₹${fmtNum(r.gmpRs, 0)} (${fmtPct(r.gmpPct, 1)})`}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {r.estListing === null ? "—" : `₹${fmtNum(r.estListing, 0)}`}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                <span className="font-medium text-ink">{x(r.subTotal)}</span>
                <span className="text-subtle">
                  {" "}
                  ({x(r.subQib)} / {x(r.subNii)} / {x(r.subRetail)})
                </span>
                {r.subAsOf && <div className="text-[10px] text-subtle">as of {r.subAsOf}</div>}
              </td>
              {tab === "listed" && (
                <td
                  className={`px-3 py-2.5 text-right tabular-nums ${
                    (r.listingGainPct ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {r.listingPrice === null
                    ? "—"
                    : `₹${fmtNum(r.listingPrice, 2)} (${fmtPct(r.listingGainPct, 1)})`}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IposView({ payload }: { payload: IpoPayload }) {
  const [tab, setTab] = useState<TabKey>("live");
  const rows = payload.ipos.filter((r) =>
    tab === "listed" ? r.status === "listed" || r.status === "closed" : r.status === tab,
  );
  return (
    <Panel>
      <PanelHeader
        title="IPOs"
        subtitle="Live, upcoming and recently listed issues with grey-market premium and subscription by category."
        right={
          <div className="flex gap-1.5">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                aria-pressed={tab === t.key}
                className={`focus-ring rounded-full border px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                  tab === t.key
                    ? "border-ink bg-ink text-surface"
                    : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        }
      />
      {payload.error ? (
        <p className="px-5 py-6 text-sm text-muted">
          IPO source unavailable right now ({payload.error}). It refreshes automatically every
          10 minutes — check back shortly.
        </p>
      ) : (
        <IpoTable rows={rows} tab={tab} />
      )}
      <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-subtle">
        GMP (grey-market premium) is unofficial and indicative only — SEBI does not recognise it
        and bars brokers from reporting it. Estimated listing = issue price + GMP, not a forecast.
        Source: InvestorGain public reports, refreshed every 10 minutes (fetched{" "}
        {new Date(payload.fetchedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}{" "}
        IST).
      </p>
    </Panel>
  );
}
