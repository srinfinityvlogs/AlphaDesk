"use client";

import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { SectorBenchmarkSnapshot, SectorOverviewRow } from "@/lib/queries";
import { cn, fmtDateIN, fmtNum, fmtPct, fmtSignedInt } from "@/lib/format";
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

function signedTone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  if (v > 0) return "text-pos";
  if (v < 0) return "text-neg";
  return "text-muted";
}

interface ShiftRow {
  row: SectorOverviewRow;
  oldRank: number | null;
  change: number | null;
}

function MoverTile({
  label,
  sector,
  oldRank,
  newRank,
  change,
  ret4w,
  direction,
}: {
  label: string;
  sector: string | null;
  oldRank: number | null;
  newRank: number | null;
  change: number | null;
  ret4w: number | null;
  direction: "up" | "down";
}) {
  const up = direction === "up";
  return (
    <div className="card-muted px-3.5 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
        {label}
      </div>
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
              {up ? (
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              ) : (
                <ArrowDownRight className="h-3 w-3" aria-hidden />
              )}
              {fmtSignedInt(change)}
            </span>{" "}
            · #{oldRank} → #{newRank} · 4W{" "}
            <span className={signedTone(ret4w)}>{fmtPct(ret4w)}</span>
          </>
        ) : up ? (
          "No sector climbed over the last 15 sessions."
        ) : (
          "No sector slipped over the last 15 sessions."
        )}
      </div>
    </div>
  );
}

export function SectorShift({
  snapshots,
  status,
}: {
  snapshots: SectorBenchmarkSnapshot[];
  status: string | null;
}) {
  const [benchmark, setBenchmark] = useState<string>(snapshots[0]?.symbol ?? "NIFTY_TOTAL_MARKET");
  const snapshot = snapshots.find((s) => s.symbol === benchmark) ?? snapshots[0];

  const { rows, climbers, fallers, unchanged, warmup, best, worst, maxAbs } = useMemo(() => {
    const list: ShiftRow[] = (snapshot?.rows ?? []).map((row) => ({
      row,
      change: row.rank_change_15d,
      oldRank:
        row.rank_pos !== null && row.rank_change_15d !== null
          ? row.rank_pos + row.rank_change_15d
          : null,
    }));
    const valid = list.filter((r) => r.change !== null);
    const sorted = [...list].sort((a, b) => {
      if (a.change === null && b.change === null) return (a.row.rank_pos ?? 99) - (b.row.rank_pos ?? 99);
      if (a.change === null) return 1;
      if (b.change === null) return -1;
      if (b.change !== a.change) return b.change - a.change;
      return (a.row.rank_pos ?? 99) - (b.row.rank_pos ?? 99);
    });
    const upList = valid.filter((r) => (r.change ?? 0) > 0).sort((a, b) => (b.change ?? 0) - (a.change ?? 0));
    const downList = valid.filter((r) => (r.change ?? 0) < 0).sort((a, b) => (a.change ?? 0) - (b.change ?? 0));
    const max = Math.max(1, ...valid.map((r) => Math.abs(r.change ?? 0)));
    return {
      rows: sorted,
      climbers: upList.length,
      fallers: downList.length,
      unchanged: valid.filter((r) => r.change === 0).length,
      warmup: list.length - valid.length,
      best: upList[0] ?? null,
      worst: downList[0] ?? null,
      maxAbs: max,
    };
  }, [snapshot]);

  if (!snapshot || snapshot.rows.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No sector snapshot yet"
          message="Sectoral Shift uses stored 15-session rank changes. Run `alphadesk recompute-sectors` after prices and benchmark index history are loaded."
        />
      </Panel>
    );
  }

  return (
    <Panel>
      <PanelHeader
        eyebrow="Calculated · daily · sector_v1.0"
        title="Sectoral Shift — 15-session rank rotation"
        subtitle={
          <>
            Who is climbing the relative-strength league table? Each sector&apos;s RS-Ratio rank is
            compared with its rank 15 trading sessions earlier, within the {snapshot.rows.length}{" "}
            sectors and against the chosen benchmark. Positive = moved up the ranking. Snapshot{" "}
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
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <MoverTile
            label="Biggest climber · 15D"
            sector={best?.row.name ?? null}
            oldRank={best?.oldRank ?? null}
            newRank={best?.row.rank_pos ?? null}
            change={best?.change ?? null}
            ret4w={best?.row.ret_4w ?? null}
            direction="up"
          />
          <MoverTile
            label="Biggest faller · 15D"
            sector={worst?.row.name ?? null}
            oldRank={worst?.oldRank ?? null}
            newRank={worst?.row.rank_pos ?? null}
            change={worst?.change ?? null}
            ret4w={worst?.row.ret_4w ?? null}
            direction="down"
          />
          <div className="card-muted px-3.5 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
              Climbers
            </div>
            <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-pos">
              {climbers} <span className="text-[12px] font-medium text-muted">of {rows.length}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-muted">
              Moved up at least one place · {unchanged} unchanged
            </div>
          </div>
          <div className="card-muted px-3.5 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
              Fallers
            </div>
            <div className="mt-1 text-[21px] font-semibold leading-none tabular-nums text-neg">
              {fallers} <span className="text-[12px] font-medium text-muted">of {rows.length}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-muted">
              Moved down at least one place
              {warmup > 0 ? ` · ${warmup} in warm-up` : " · 0 in warm-up"}
            </div>
          </div>
        </div>

        {climbers + fallers === 0 && unchanged === 0 ? (
          <EmptyState
            title="15-session rank change is still warming up"
            message="Rank change needs 15 prior daily sessions of RS-Ratio. It appears automatically once that history exists."
          />
        ) : (
          <div className="max-w-5xl">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-pos" aria-hidden /> Climbed in rank
              </span>
              <span>Rank 15 sessions ago → rank today</span>
              <span className="inline-flex items-center gap-1.5">
                Slipped in rank <span className="h-2 w-2 rounded-full bg-neg" aria-hidden />
              </span>
            </div>

            <ol className="rounded-xl border border-line bg-surface-2 px-4 py-1">
              {rows.map(({ row, oldRank, change }) => {
                const absPct = change === null ? 0 : (Math.abs(change) / maxAbs) * 50;
                const positive = (change ?? 0) > 0;
                const negative = (change ?? 0) < 0;
                return (
                  <li key={row.sector_id} className="border-b border-line/70 py-2.5 last:border-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate text-[12.5px] font-medium text-ink">{row.name}</span>
                        {row.quadrant && (
                          <span
                            className={cn(
                              "hidden shrink-0 text-[10px] font-medium sm:inline",
                              QUADRANT_TEXT[row.quadrant] ?? "text-muted",
                            )}
                          >
                            {row.quadrant}
                          </span>
                        )}
                        {row.members !== null && row.members < 5 && (
                          <span className="shrink-0 rounded border border-warn/30 bg-warn-soft px-1 text-[9px] font-semibold uppercase tracking-wide text-warn">
                            thin
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[10.5px] tabular-nums text-subtle">
                          {oldRank !== null && row.rank_pos !== null
                            ? `#${oldRank} → #${row.rank_pos}`
                            : "warm-up"}
                        </span>
                        {change === null ? (
                          <Badge tone="neutral">—</Badge>
                        ) : change > 0 ? (
                          <Badge tone="pos">
                            <ArrowUpRight className="h-3 w-3" aria-hidden />
                            {fmtSignedInt(change)}
                          </Badge>
                        ) : change < 0 ? (
                          <Badge tone="neg">
                            <ArrowDownRight className="h-3 w-3" aria-hidden />
                            {fmtSignedInt(change)}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">
                            <Minus className="h-3 w-3" aria-hidden />0
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div
                      className="relative mt-1.5 h-2 w-full rounded-full bg-surface-muted"
                      title={
                        change === null
                          ? "Warm-up: 15-session rank change not yet available"
                          : `${row.name}: rank #${oldRank} 15 sessions ago → #${row.rank_pos} now (${fmtSignedInt(change)}). 4-week composite return ${fmtPct(row.ret_4w)}.`
                      }
                    >
                      <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-line-strong" />
                      {positive && (
                        <div
                          className="absolute top-0 h-full rounded-r-full bg-pos"
                          style={{ left: "50%", width: `${Math.max(absPct, 1)}%` }}
                        />
                      )}
                      {negative && (
                        <div
                          className="absolute top-0 h-full rounded-l-full bg-neg"
                          style={{ right: "50%", width: `${Math.max(absPct, 1)}%` }}
                        />
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-subtle">
                      <span>
                        RS-Ratio {row.rs_ratio === null ? "—" : fmtNum(row.rs_ratio, 2)}
                        {row.rank_change_15d !== null && (
                          <>
                            {" "}
                            · 4W <span className={signedTone(row.ret_4w)}>{fmtPct(row.ret_4w)}</span>
                          </>
                        )}
                      </span>
                      <span>
                        {row.sector_id === best?.row.sector_id && best
                          ? `top climber · full bar = ${maxAbs} place${maxAbs === 1 ? "" : "s"}`
                          : ""}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        <Callout tone="neutral" title="How to read the shift">
          <p>
            A rise in rank means relative strength improved versus the other{" "}
            {snapshot.rows.length - 1} sectors; it does not by itself mean the sector posted a
            positive absolute return. Rank change is calculated only for daily rows (weekly rows
            carry no 15D shift) and needs 15 prior sessions. The sign shown is rank 15 sessions ago
            minus rank today, so +4 means the sector moved from e.g. #6 to #2.
          </p>
        </Callout>
      </div>
    </Panel>
  );
}
