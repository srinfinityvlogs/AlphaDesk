"use client";

/**
 * Lazy detail tables for /data-health (anomalies, exception runs, recent
 * runs). These tables dominated the page's HTML (server-rendered markup
 * duplicated in the RSC flight payload), so the page now server-renders only
 * headers/badges/counts and each table loads on first expand from
 * /api/data-health?part=… as compact tuples:
 *   anomaly:   [action_id, ex_date, symbol, company_name, action_type, jump_pct, notes]
 *   exception: [run_id, started_at, job_name, target_date, status, rows_upserted, error_message]
 *   run:       [run_id, started_at, job_name, target_date, source_name, status,
 *               rows_in, rows_upserted, rows_rejected, duration_ms, error_message]
 */

import { useCallback, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { cn, fmtDateIN, fmtIstStamp, fmtNum, fmtPct } from "@/lib/format";
import { runStatusMeta } from "@/lib/ui";
import { Badge } from "@/components/ui/Badge";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

type AnomalyTuple = [number, string, string, string, string, number | null, string | null];
type ExceptionTuple = [number, string, string, string | null, string, number, string | null];
type RunTuple = [
  number,
  string,
  string,
  string | null,
  string | null,
  string,
  number,
  number,
  number,
  number | null,
  string | null,
];

interface AnomaliesPayload {
  counts: { total: number; active: number; inactive: number };
  active: AnomalyTuple[];
  inactive: AnomalyTuple[];
}

function fmtDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

function useLazyPart<T>(part: string) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/data-health?part=${part}`);
      const json = (await res.json()) as T & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
      setData(json);
    } catch (err) {
      startedRef.current = false;
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [part]);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      if (next && !startedRef.current) {
        startedRef.current = true;
        void load();
      }
      return next;
    });
  }, [load]);

  const retry = useCallback(() => {
    startedRef.current = true;
    void load();
  }, [load]);

  return { open, toggle, data, loading, error, retry };
}

function Expandable({
  id,
  label,
  open,
  onToggle,
  loading,
  error,
  onRetry,
  placeholderHeight,
  children,
}: {
  id: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  placeholderHeight: number;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="px-5 py-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
        >
          <ChevronRight
            className={cn("h-3.5 w-3.5 text-subtle transition-transform", open && "rotate-90")}
            aria-hidden
          />
          {open ? `Hide ${label}` : `Show ${label}`}
        </button>
      </div>
      {open && (
        <div id={id}>
          {loading ? (
            <div className="px-5 pb-4" aria-busy="true">
              <div
                style={{ height: placeholderHeight }}
                className="w-full animate-pulse rounded-xl bg-surface-muted/60"
                aria-hidden
              />
              <span className="sr-only">Loading {label}…</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-start gap-3 px-5 pb-4">
              <p className="text-[12.5px] text-muted">
                This table could not be loaded ({error}).
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
              >
                Retry
              </button>
            </div>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

function AnomalyTable({ rows, compact = false }: { rows: AnomalyTuple[]; compact?: boolean }) {
  return (
    <table className="w-full border-collapse">
      <thead className="sticky top-0 z-10 bg-surface">
        <tr className="border-b border-line">
          <th className={TH}>Ex-date</th>
          <th className={TH}>Symbol</th>
          {!compact && <th className={TH}>Flag</th>}
          <th className={cn(TH, "text-right")}>Observed 1D jump</th>
          <th className={TH}>Notes</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([actionId, exDate, symbol, companyName, actionType, jumpPct, notes]) => (
          <tr key={actionId} className="border-b border-line/70 last:border-0">
            <td className={TD}>{fmtDateIN(exDate)}</td>
            <td className="whitespace-nowrap px-3 py-2">
              <div className="text-[12px] font-semibold tabular-nums text-ink">{symbol}</div>
              <div className="max-w-[180px] truncate text-[10px] text-subtle" title={companyName}>
                {companyName}
              </div>
            </td>
            {!compact && (
              <td className="px-3 py-2">
                <Badge tone="warn">
                  {actionType === "ANOMALY_REVIEW" ? "Unverified jump" : actionType}
                </Badge>
              </td>
            )}
            <td
              className={cn(
                TD,
                "text-right font-semibold",
                (jumpPct ?? 0) < 0 ? "text-neg" : "text-pos",
              )}
            >
              {jumpPct !== null ? fmtPct(jumpPct, 1) : "—"}
            </td>
            <td className="min-w-[240px] whitespace-normal px-3 py-2 text-[11px] leading-snug text-muted">
              {notes ?? "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AnomaliesLazyTable({
  counts,
}: {
  counts: { total: number; active: number; inactive: number };
}) {
  const { open, toggle, data, loading, error, retry } =
    useLazyPart<AnomaliesPayload>("anomalies");
  const activeRows = data?.active ?? [];
  const inactiveRows = data?.inactive ?? [];
  return (
    <Expandable
      id="data-health-anomalies"
      label={`${fmtNum(counts.total, 0)} anomaly row${counts.total === 1 ? "" : "s"}`}
      open={open}
      onToggle={toggle}
      loading={loading}
      error={error}
      onRetry={retry}
      placeholderHeight={320}
    >
      {data && (
        <>
          {counts.active > 0 && (
            <>
              <div className="thin-scroll max-h-[420px] overflow-auto px-5 py-2">
                <AnomalyTable rows={activeRows} />
              </div>
              {counts.active > activeRows.length && (
                <div className="border-t border-line px-5 py-2.5 text-[11px] text-muted">
                  Showing the {activeRows.length} most recent of {fmtNum(counts.active, 0)}{" "}
                  unverified anomalies on active mainboard scrips.
                </div>
              )}
              <div className="flex items-start gap-2 border-t border-line px-5 py-3 text-[11px] leading-relaxed text-muted">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
                <span>
                  Common causes: demergers, schemes of arrangement, capital reductions or mergers
                  where the exchange price series has a genuine one-day discontinuity. If a
                  verified split/bonus circular is synced later, the matching row is removed from
                  this list automatically. The active universe only includes series EQ / BE / BZ
                  scrips that are still trading and not ETFs or REITs, so these rows can affect
                  breadth and indicators.
                </span>
              </div>
            </>
          )}
          {counts.inactive > 0 && (
            <details className="group border-t border-line px-5 py-3">
              <summary className="focus-ring cursor-pointer list-none text-[11.5px] font-medium text-muted transition-colors hover:text-ink">
                <span className="mr-1.5 inline-block text-subtle transition-transform group-open:rotate-90">
                  ▸
                </span>
                Show {counts.inactive} flagged row{counts.inactive === 1 ? "" : "s"} on inactive
                scrips outside the active universe (rights entitlements, suspended or delisted
                symbols)
              </summary>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                These symbols are kept in the price store and flagged for integrity, but they are
                excluded from breadth, indicators and the regime because they are not active
                mainboard stocks. Rights-entitlement symbols (e.g. <code>SYMBOL-RE</code>)
                routinely lapse or settle at large one-day discounts.
              </p>
              <div className="thin-scroll mt-2 max-h-[360px] overflow-auto">
                <AnomalyTable rows={inactiveRows} compact />
              </div>
              {counts.inactive > inactiveRows.length && (
                <p className="mt-2 text-[11px] text-muted">
                  Showing the {inactiveRows.length} most recent of {fmtNum(counts.inactive, 0)}{" "}
                  flagged rows.
                </p>
              )}
            </details>
          )}
        </>
      )}
    </Expandable>
  );
}

export function ExceptionsLazyTable({ count }: { count: number }) {
  const { open, toggle, data, loading, error, retry } =
    useLazyPart<{ rows: ExceptionTuple[] }>("exceptions");
  const rows = data?.rows ?? [];
  return (
    <Expandable
      id="data-health-exceptions"
      label={`${fmtNum(count, 0)} exception run${count === 1 ? "" : "s"}`}
      open={open}
      onToggle={toggle}
      loading={loading}
      error={error}
      onRetry={retry}
      placeholderHeight={240}
    >
      {data && (
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Started (IST)</th>
                <th className={TH}>Job</th>
                <th className={TH}>Target</th>
                <th className={TH}>Status</th>
                <th className={cn(TH, "text-right")}>Rows</th>
                <th className={TH}>Message</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([runId, startedAt, jobName, targetDate, status, rowsUpserted, message]) => {
                const meta = runStatusMeta(status);
                return (
                  <tr key={runId} className="border-b border-line/70 last:border-0">
                    <td className={cn(TD, "text-[11px]")}>{fmtIstStamp(startedAt)}</td>
                    <td className={cn(TD, "font-mono text-[11px]")}>{jobName}</td>
                    <td className={TD}>{targetDate ? fmtDateIN(targetDate) : "—"}</td>
                    <td className="px-3 py-2">
                      <Badge tone={meta.tone} dot>
                        {meta.label}
                      </Badge>
                    </td>
                    <td className={cn(TD, "text-right")}>{fmtNum(rowsUpserted, 0)}</td>
                    <td className="min-w-[220px] max-w-[520px] whitespace-normal px-3 py-2 text-[11px] leading-snug text-muted">
                      {!message ? (
                        "—"
                      ) : message.length > 240 ? (
                        <details className="group">
                          <summary className="focus-ring cursor-pointer list-none rounded">
                            <span className="line-clamp-2 break-words">
                              {message.slice(0, 240)}…
                            </span>
                            <span className="mt-1 inline-block text-[10.5px] font-medium text-brand group-open:hidden">
                              Show full message
                            </span>
                          </summary>
                          <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-muted px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-ink">
                            {message}
                          </pre>
                        </details>
                      ) : (
                        <span className="break-words">{message}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Expandable>
  );
}

export function RunsLazyTable({ count }: { count: number }) {
  const { open, toggle, data, loading, error, retry } =
    useLazyPart<{ rows: RunTuple[] }>("runs");
  const rows = data?.rows ?? [];
  return (
    <Expandable
      id="data-health-runs"
      label={`${fmtNum(count, 0)} ingestion run${count === 1 ? "" : "s"}`}
      open={open}
      onToggle={toggle}
      loading={loading}
      error={error}
      onRetry={retry}
      placeholderHeight={320}
    >
      {data && (
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={TH}>Started (IST)</th>
                <th className={TH}>Job</th>
                <th className={TH}>Target</th>
                <th className={TH}>Source</th>
                <th className={TH}>Status</th>
                <th className={cn(TH, "text-right")}>Rows in</th>
                <th className={cn(TH, "text-right")}>Upserted</th>
                <th className={cn(TH, "text-right")}>Rejected</th>
                <th className={cn(TH, "text-right")}>Duration</th>
                <th className={TH}>Message</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(
                ([
                  runId,
                  startedAt,
                  jobName,
                  targetDate,
                  sourceName,
                  status,
                  rowsIn,
                  rowsUpserted,
                  rowsRejected,
                  durationMs,
                  message,
                ]) => {
                  const meta = runStatusMeta(status);
                  return (
                    <tr key={runId} className="border-b border-line/70 last:border-0">
                      <td className={cn(TD, "text-[11px]")}>{fmtIstStamp(startedAt)}</td>
                      <td className={cn(TD, "font-mono text-[11px]")}>{jobName}</td>
                      <td className={TD}>{targetDate ? fmtDateIN(targetDate) : "—"}</td>
                      <td
                        className="max-w-[170px] truncate px-3 py-2 text-[11px] text-muted"
                        title={sourceName ?? undefined}
                      >
                        {sourceName ?? "—"}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={meta.tone} dot>
                          {meta.label}
                        </Badge>
                      </td>
                      <td className={cn(TD, "text-right")}>{fmtNum(rowsIn, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(rowsUpserted, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(rowsRejected, 0)}</td>
                      <td className={cn(TD, "text-right")}>{fmtDuration(durationMs)}</td>
                      <td
                        className="max-w-[220px] truncate px-3 py-2 text-[11px] text-muted"
                        title={message ?? undefined}
                      >
                        {message ?? "—"}
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        </div>
      )}
    </Expandable>
  );
}
