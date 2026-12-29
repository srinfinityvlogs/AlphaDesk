"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Loader2, Minus } from "lucide-react";
import type {
  SectorBenchmarkSnapshot,
  SectorOverviewRow,
  SectorShiftSincePayload,
  SectorShiftSinceRow,
} from "@/lib/queries";
import { QUADRANT_META } from "@/lib/sectors";
import { cn, fmtDateIN, fmtNum, fmtPct, fmtSignedInt } from "@/lib/format";
import { sectorDetailHref } from "@/lib/sectors";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Callout, EmptyState } from "@/components/ui/StateViews";

const QUADRANT_TEXT: Record<string, string> = {
  Leading: "text-pos",
  Weakening: "text-warn",
  Lagging: "text-neg",
  Improving: "text-info",
};

type RankHorizon = 7 | 15 | 30;
const HORIZONS: Array<{ value: RankHorizon; label: string; short: string }> = [
  { value: 7, label: "7 sessions", short: "7D" },
  { value: 15, label: "15 sessions", short: "15D" },
  { value: 30, label: "30 sessions", short: "30D" },
];

function signedTone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  if (v > 0) return "text-pos";
  if (v < 0) return "text-neg";
  return "text-muted";
}

function oldRankOf(row: SectorOverviewRow, h: RankHorizon): number | null {
  return h === 7 ? row.rank_7d_ago : h === 15 ? row.rank_15d_ago : row.rank_30d_ago;
}

function changeOf(row: SectorOverviewRow, h: RankHorizon): number | null {
  return h === 7 ? row.rank_change_7d : h === 15 ? row.rank_change_15d : row.rank_change_30d;
}

function asOfOf(snapshot: SectorBenchmarkSnapshot, h: RankHorizon): string | null {
  return h === 7 ? snapshot.as_of.d7 : h === 15 ? snapshot.as_of.d15 : snapshot.as_of.d30;
}

function Delta({ change, horizon }: { change: number | null; horizon: RankHorizon }) {
  if (change === null) {
    return (
      <span className="text-[10.5px] tabular-nums text-subtle" title={`Needs ${horizon} prior daily sessions`}>
        warm-up
      </span>
    );
  }
  if (change > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums text-pos">
        <ArrowUpRight className="h-3 w-3" aria-hidden />
        {fmtSignedInt(change)}
      </span>
    );
  }
  if (change < 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums text-neg">
        <ArrowDownRight className="h-3 w-3" aria-hidden />
        {fmtSignedInt(change)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-muted">
      <Minus className="h-3 w-3" aria-hidden />0
    </span>
  );
}

function MoverTile({
  label,
  sector,
  oldRank,
  newRank,
  change,
  ret4w,
  direction,
  asOf,
}: {
  label: string;
  sector: string | null;
  oldRank: number | null;
  newRank: number | null;
  change: number | null;
  ret4w: number | null;
  direction: "up" | "down";
  asOf: string | null;
}) {
  const up = direction === "up";
  return (
    <div className="card-muted px-3.5 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">{label}</div>
      <div
        className={cn(
          "mt-1 truncate text-[15px] font-semibold leading-tight tracking-tight",
          sector ? (up ? "text-pos" : "text-neg") : "text-subtle",
        )}
        title={sector ?? undefined}
      >
        {sector ?? "None"}
      </div>
      <div className="mt-1 text-[11px] tabular-nums text-muted">
        {sector && oldRank !== null && newRank !== null && change !== null ? (
          <>
            <span className="inline-flex items-center gap-0.5 font-semibold">
              {up ? <ArrowUpRight className="h-3 w-3" aria-hidden /> : <ArrowDownRight className="h-3 w-3" aria-hidden />}
              {fmtSignedInt(change)}
            </span>{" "}
            · #{oldRank} → #{newRank}
            {asOf ? ` (${fmtDateIN(asOf)})` : ""} · 4W{" "}
            <span className={signedTone(ret4w)}>{fmtPct(ret4w)}</span>
          </>
        ) : (
          "Warm-up: not enough stored sessions for this window."
        )}
      </div>
    </div>
  );
}

const TH =
  "whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TH_R = cn(TH, "text-right");
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";
const TD_R = cn(TD, "text-right");

export function SectorShift({
  snapshots,
  status,
}: {
  snapshots: SectorBenchmarkSnapshot[];
  status: string | null;
}) {
  const [benchmark, setBenchmark] = useState<string>(
    snapshots.find((s) => s.symbol === "NIFTY_TOTAL_MARKET")?.symbol ??
      snapshots[0]?.symbol ??
      "NIFTY_TOTAL_MARKET",
  );
  const snapshot = snapshots.find((s) => s.symbol === benchmark) ?? snapshots[0];
  const [horizon, setHorizon] = useState<RankHorizon>(15);
  const [since, setSince] = useState<string>("");
  const [sinceData, setSinceData] = useState<SectorShiftSincePayload | null>(null);
  const [sinceLoading, setSinceLoading] = useState(false);
  const [sinceError, setSinceError] = useState<string | null>(null);

  // Default the "My view" date to the 30-session reference date when the snapshot changes.
  useEffect(() => {
    if (!snapshot) return;
    setSince(snapshot.as_of.d30 ?? snapshot.trade_date);
    setSinceData(null);
    setSinceError(null);
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot || !since) return;
    const ctrl = new AbortController();
    setSinceLoading(true);
    setSinceError(null);
    fetch(`/api/sectors/shift?benchmark=${encodeURIComponent(snapshot.symbol)}&since=${encodeURIComponent(since)}`, {
      signal: ctrl.signal,
      cache: "no-store",
    })
      .then(async (res) => {
        const body = (await res.json()) as SectorShiftSincePayload & { error?: string };
        if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
        return body;
      })
      .then((body) => {
        setSinceData(body);
        setSinceLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setSinceError(err instanceof Error ? err.message : "Could not load the comparison");
        setSinceLoading(false);
      });
    return () => ctrl.abort();
  }, [snapshot, since]);

  const computed = useMemo(() => {
    const rows = snapshot?.rows ?? [];
    const byRank = [...rows].sort((a, b) => (a.rank_pos ?? 99) - (b.rank_pos ?? 99) || a.name.localeCompare(b.name));
    const valid = rows.filter((r) => changeOf(r, horizon) !== null);
    const ups = valid
      .filter((r) => (changeOf(r, horizon) ?? 0) > 0)
      .sort((a, b) => (changeOf(b, horizon) ?? 0) - (changeOf(a, horizon) ?? 0));
    const downs = valid
      .filter((r) => (changeOf(r, horizon) ?? 0) < 0)
      .sort((a, b) => (changeOf(a, horizon) ?? 0) - (changeOf(b, horizon) ?? 0));
    const strongThemes = rows
      .filter((r) => (r.rank_change_30d ?? 0) >= 2 && (r.rank_pos ?? 99) > 5 && (r.rank_30d_ago ?? 99) > 5)
      .sort((a, b) => (b.rank_change_30d ?? 0) - (a.rank_change_30d ?? 0) || (a.rank_pos ?? 99) - (b.rank_pos ?? 99))
      .slice(0, 5);
    return {
      byRank,
      validCount: valid.length,
      climbers: ups.length,
      fallers: downs.length,
      unchanged: valid.length - ups.length - downs.length,
      best: ups[0] ?? null,
      worst: downs[0] ?? null,
      strongThemes,
    };
  }, [snapshot, horizon]);

  const sinceRows = useMemo(() => {
    const rows: SectorShiftSinceRow[] = sinceData?.rows ?? [];
    return [...rows].sort((a, b) => {
      if (a.change === null && b.change === null) return (a.rank_now ?? 99) - (b.rank_now ?? 99);
      if (a.change === null) return 1;
      if (b.change === null) return -1;
      if (b.change !== a.change) return b.change - a.change;
      return (a.rank_now ?? 99) - (b.rank_now ?? 99);
    });
  }, [sinceData]);

  if (!snapshot || snapshot.rows.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No sector snapshot yet"
          message="Sectoral Shift uses stored daily rank history. Run `alphadesk recompute-sectors` after prices and benchmark index history are loaded."
        />
      </Panel>
    );
  }

  const hMeta = HORIZONS.find((h) => h.value === horizon)!;

  return (
    <Panel>
      <PanelHeader
        eyebrow="Calculated · daily · sector_v1.0"
        title="Sectoral Shift — 7 / 15 / 30-session rank rotation"
        subtitle={
          <>
            Each sector&apos;s RS-Ratio rank is tracked against its rank 7, 15 and 30 trading sessions
            earlier within the {snapshot.rows.length} NSE industry sectors and versus the chosen
            benchmark. Positive = moved up the ranking. Snapshot{" "}
            <span className="font-medium text-ink">{fmtDateIN(snapshot.trade_date)}</span>.
          </>
        }
        right={
          <>
            <select
              aria-label="Sectoral Shift benchmark"
              value={snapshot.symbol}
              onChange={(e) => setBenchmark(e.target.value)}
              className="focus-ring rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] font-medium text-ink"
            >
              {snapshots.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  vs {s.name}
                </option>
              ))}
            </select>
            <FreshnessBadge status={status} />
          </>
        }
      />

      <div className="space-y-4 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Rank horizon"
            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 p-1"
          >
            {HORIZONS.map((h) => (
              <button
                key={h.value}
                type="button"
                aria-pressed={horizon === h.value}
                onClick={() => setHorizon(h.value)}
                className={cn(
                  "focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  horizon === h.value ? "bg-ink text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {h.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] tabular-nums text-subtle">
            Reference dates — 7D: {snapshot.as_of.d7 ? fmtDateIN(snapshot.as_of.d7) : "warm-up"} · 15D:{" "}
            {snapshot.as_of.d15 ? fmtDateIN(snapshot.as_of.d15) : "warm-up"} · 30D:{" "}
            {snapshot.as_of.d30 ? fmtDateIN(snapshot.as_of.d30) : "warm-up"}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <MoverTile
            label={`Biggest climber · ${hMeta.short}`}
            sector={computed.best?.name ?? null}
            oldRank={computed.best ? oldRankOf(computed.best, horizon) : null}
            newRank={computed.best?.rank_pos ?? null}
            change={computed.best ? changeOf(computed.best, horizon) : null}
            ret4w={computed.best?.ret_4w ?? null}
            direction="up"
            asOf={asOfOf(snapshot, horizon)}
          />
          <MoverTile
            label={`Biggest faller · ${hMeta.short}`}
            sector={computed.worst?.name ?? null}
            oldRank={computed.worst ? oldRankOf(computed.worst, horizon) : null}
            newRank={computed.worst?.rank_pos ?? null}
            change={computed.worst ? changeOf(computed.worst, horizon) : null}
            ret4w={computed.worst?.ret_4w ?? null}
            direction="down"
            asOf={asOfOf(snapshot, horizon)}
          />
          <div className="card-muted px-3.5 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
              Climbers · {hMeta.short}
            </div>
            <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-pos">
              {computed.climbers} <span className="text-[12px] font-medium text-muted">of {snapshot.rows.length}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-muted">
              Moved up at least one place · {computed.unchanged} unchanged ·{" "}
              {snapshot.rows.length - computed.validCount} warm-up
            </div>
          </div>
          <div className="card-muted px-3.5 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
              Fallers · {hMeta.short}
            </div>
            <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-neg">
              {computed.fallers} <span className="text-[12px] font-medium text-muted">of {snapshot.rows.length}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-muted">Moved down at least one place</div>
          </div>
        </div>

        {/* Full ranked table with all three horizons */}
        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
            Ranked now · rank {hMeta.label.toLowerCase()} ago → today
          </p>
          <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[980px] border-collapse">
              <thead className="bg-surface-2">
                <tr className="border-b border-line">
                  <th className={TH}>Rank</th>
                  <th className={TH}>Sector group</th>
                  <th className={cn(TH_R, horizon === 7 && "text-ink")}>7 sessions</th>
                  <th className={cn(TH_R, horizon === 15 && "text-ink")}>15 sessions</th>
                  <th className={cn(TH_R, horizon === 30 && "text-ink")}>30 sessions</th>
                  <th className={TH_R}>4W return</th>
                  <th className={TH_R}>RS-Ratio</th>
                  <th className={TH}>Quadrant</th>
                </tr>
              </thead>
              <tbody>
                {computed.byRank.map((row) => (
                  <tr
                    key={row.sector_id}
                    className="border-b border-line/70 transition-colors last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-3 py-2 text-[12px] font-semibold tabular-nums text-ink">
                      {row.rank_pos !== null ? `#${row.rank_pos}` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={sectorDetailHref(row.name)}
                        className="focus-ring rounded text-[12.5px] font-medium text-ink underline-offset-2 hover:text-brand hover:underline"
                      >
                        {row.name}
                      </Link>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-subtle">
                        <span>{row.members ?? 0} members</span>
                        {row.members !== null && row.members < 5 && (
                          <span className="rounded border border-warn/30 bg-warn-soft px-1 text-[9px] font-semibold uppercase tracking-wide text-warn">
                            thin
                          </span>
                        )}
                      </div>
                    </td>
                    {([7, 15, 30] as RankHorizon[]).map((h) => {
                      const oldRank = oldRankOf(row, h);
                      const change = changeOf(row, h);
                      return (
                        <td
                          key={h}
                          className={cn(
                            TD_R,
                            horizon === h && "bg-surface-2/70 font-medium",
                          )}
                        >
                          {oldRank !== null && row.rank_pos !== null ? (
                            <>
                              <div className="text-[11px] text-muted">
                                #{oldRank} → #{row.rank_pos}
                              </div>
                              <div className="mt-0.5 flex justify-end">
                                <Delta change={change} horizon={h} />
                              </div>
                            </>
                          ) : (
                            <Delta change={null} horizon={h} />
                          )}
                        </td>
                      );
                    })}
                    <td className={cn(TD_R, "font-medium", signedTone(row.ret_4w))}>{fmtPct(row.ret_4w)}</td>
                    <td className={TD_R}>{row.rs_ratio === null ? "—" : fmtNum(row.rs_ratio, 2)}</td>
                    <td className="px-3 py-2">
                      {row.quadrant ? (
                        <span className={cn("text-[11px] font-medium", QUADRANT_TEXT[row.quadrant] ?? "text-muted")}>
                          {row.quadrant}
                        </span>
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {/* Strong themes upcoming */}
          <div className="rounded-xl border border-line bg-surface-2/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold tracking-tight text-ink">Strong themes upcoming</h3>
              <Badge tone="info">Calculated · 30-session climbers</Badge>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Sectors still outside the current top 5 that gained at least 2 rank places over the last 30
              sessions, ranked by improvement. A price-based relative-strength screen, not a recommendation.
            </p>
            {computed.strongThemes.length === 0 ? (
              <p className="mt-3 rounded-lg border border-line bg-surface px-3 py-3 text-[12px] text-subtle">
                No sector outside the top 5 has gained 2 or more rank places over the last 30 sessions.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-line/70">
                {computed.strongThemes.map((r) => (
                  <li key={r.sector_id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <Link
                        href={sectorDetailHref(r.name)}
                        className="focus-ring rounded text-[12.5px] font-medium text-ink hover:text-brand"
                      >
                        {r.name}
                      </Link>
                      <div className="mt-0.5 text-[10.5px] tabular-nums text-subtle">
                        #{r.rank_30d_ago} → #{r.rank_pos} over 30 sessions · 4W{" "}
                        <span className={signedTone(r.ret_4w)}>{fmtPct(r.ret_4w)}</span>
                        {r.quadrant ? ` · ${r.quadrant}` : ""}
                      </div>
                    </div>
                    <Badge tone="pos">
                      <ArrowUpRight className="h-3 w-3" aria-hidden />
                      {fmtSignedInt(r.rank_change_30d)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* My view since date */}
          <div className="rounded-xl border border-line bg-surface-2/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold tracking-tight text-ink">
                My view — how the ranking changed since a date
              </h3>
              <Badge tone="neutral">Calculated from stored history</Badge>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Pick any stored session (history starts{" "}
              {snapshot.first_date ? fmtDateIN(snapshot.first_date) : "—"}) to see how far every sector has
              climbed or slipped in the RS-Ratio league table since then.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="text-[11px] font-medium text-muted" htmlFor="shift-since">
                Since
              </label>
              <input
                id="shift-since"
                type="date"
                value={since}
                min={snapshot.first_date}
                max={snapshot.trade_date}
                onChange={(e) => setSince(e.target.value)}
                className="focus-ring rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink"
              />
              {sinceData?.sinceDate && sinceData?.currentDate && (
                <span className="text-[11px] tabular-nums text-subtle">
                  closest stored session {fmtDateIN(sinceData.sinceDate)} → {fmtDateIN(sinceData.currentDate)}
                </span>
              )}
              {sinceLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-subtle">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading
                </span>
              )}
            </div>
            {sinceError ? (
              <p className="mt-3 rounded-lg border border-neg/30 bg-neg-soft px-3 py-2 text-[12px] text-neg">
                Could not load the comparison: {sinceError}
              </p>
            ) : !sinceData ? (
              <p className="mt-3 text-[12px] text-subtle">
                {sinceLoading ? "Comparing stored sessions…" : "Choose a date to compare."}
              </p>
            ) : !sinceData.sinceDate ? (
              <p className="mt-3 rounded-lg border border-line bg-surface px-3 py-3 text-[12px] text-subtle">
                No stored session exists on or before {since ? fmtDateIN(since) : "that date"}. Earliest stored
                session is {sinceData.firstDate ? fmtDateIN(sinceData.firstDate) : "—"}.
              </p>
            ) : (
              <div className="thin-scroll mt-3 max-h-[330px] overflow-y-auto rounded-lg border border-line bg-surface">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 bg-surface-2">
                    <tr className="border-b border-line">
                      <th className={TH}>Sector</th>
                      <th className={TH_R}>Rank then → now</th>
                      <th className={TH_R}>Change</th>
                      <th className={TH_R}>4W now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sinceRows.map((r) => (
                      <tr key={r.sector_id} className="border-b border-line/70 last:border-0">
                        <td className="px-3 py-1.5">
                          <Link
                            href={sectorDetailHref(r.name)}
                            className="focus-ring rounded text-[12px] font-medium text-ink hover:text-brand"
                          >
                            {r.name}
                          </Link>
                          {r.quadrant && (
                            <span className={cn("ml-1.5 text-[10px]", QUADRANT_TEXT[r.quadrant] ?? "text-muted")}>
                              {r.quadrant}
                            </span>
                          )}
                        </td>
                        <td className={TD_R}>
                          {r.rank_then !== null && r.rank_now !== null
                            ? `#${r.rank_then} → #${r.rank_now}`
                            : "—"}
                        </td>
                        <td className={cn(TD_R, "font-semibold", signedTone(r.change))}>
                          {r.change === null ? "—" : fmtSignedInt(r.change)}
                        </td>
                        <td className={cn(TD_R, signedTone(r.ret_4w))}>{fmtPct(r.ret_4w)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <Callout tone="neutral" title="How to read the shift">
          <p>
            A rise in rank means relative strength improved versus the other {snapshot.rows.length - 1}{" "}
            sectors; it does not by itself mean the sector posted a positive absolute return. Ranks come
            from stored daily <code className="rounded bg-surface-muted px-1">sector_metrics_daily</code>{" "}
            rows (RS-Ratio within the same benchmark) and need 7, 15 or 30 prior daily sessions before a
            window shows a value — windows in warm-up stay blank rather than estimated. The 4W return is
            the equal-weight mapped-member composite return over 20 sessions. &ldquo;My view&rdquo; is a
            calculated comparison between two stored sessions; no personal note is saved. Snapshot
            computed for <span className="font-medium text-ink">{fmtDateIN(snapshot.trade_date)}</span>.
          </p>
        </Callout>
      </div>
    </Panel>
  );
}
