"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ConcallRow } from "@/lib/concalls";
import { fmtDateIN } from "@/lib/format";

const PAGE = 60;

function DocLinks({ row }: { row: ConcallRow }) {
  const links = [
    row.transcript_url && { label: "Transcript", href: row.transcript_url },
    row.presentation_url && { label: "Presentation", href: row.presentation_url },
    row.recording_url && { label: "Recording", href: row.recording_url },
  ].filter(Boolean) as Array<{ label: string; href: string }>;
  if (!links.length) return <span className="text-subtle">—</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {links.map((l) => (
        <a
          key={l.label}
          href={l.href}
          target="_blank"
          rel="noreferrer"
          className="text-brand underline-offset-2 hover:underline"
        >
          {l.label}
        </a>
      ))}
    </span>
  );
}

type ConcallsTab = "upcoming" | "past" | "summary";

export function ConcallsView({
  upcoming,
  past,
  withSummary,
}: {
  upcoming: ConcallRow[];
  past: ConcallRow[];
  withSummary: ConcallRow[];
}) {
  const [tab, setTab] = useState<ConcallsTab>(
    upcoming.length ? "upcoming" : past.length ? "past" : "summary",
  );
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);

  const rows = tab === "upcoming" ? upcoming : tab === "past" ? past : withSummary;
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!needle) return true;
      return (
        r.symbol.toLowerCase().includes(needle) ||
        r.company_name.toLowerCase().includes(needle) ||
        (r.sector_name ?? "").toLowerCase().includes(needle)
      );
    });
  }, [rows, q]);

  const visible = filtered.slice(0, shown);

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
        <div className="flex gap-1" role="tablist" aria-label="Con-call period">
          {(
            [
              ["upcoming", `Upcoming (${upcoming.length})`],
              ["past", `Past (${past.length})`],
              ["summary", `With summary (${withSummary.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              onClick={() => {
                setTab(key);
                setShown(PAGE);
              }}
              className={
                tab === key
                  ? "rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white"
                  : "rounded-full border border-line px-3 py-1 text-xs font-medium text-muted hover:text-ink"
              }
            >
              {label}
            </button>
          ))}
        </div>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setShown(PAGE);
          }}
          placeholder="Search symbol, company or sector…"
          className="min-w-52 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-brand"
        />
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-subtle">
              <th className="px-4 py-3 font-semibold">Call date</th>
              <th className="px-4 py-3 font-semibold">Company</th>
              <th className="px-4 py-3 font-semibold">Quarter</th>
              <th className="px-4 py-3 font-semibold">Sector</th>
              <th className="px-4 py-3 font-semibold">Documents</th>
              <th className="px-4 py-3 font-semibold">Summary</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr
                key={`${r.symbol}-${r.call_date}`}
                className="border-b border-line/60 last:border-0 hover:bg-surface-muted/50"
              >
                <td className="whitespace-nowrap px-4 py-2.5 text-muted">
                  {fmtDateIN(r.call_date)}
                  {r.call_time && <span className="block text-[11px]">{r.call_time}</span>}
                </td>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/earnings/con-calls/${encodeURIComponent(r.symbol)}?date=${r.call_date}`}
                    className="font-semibold text-ink underline-offset-2 hover:underline"
                  >
                    {r.symbol}
                  </Link>
                  <span className="block max-w-72 truncate text-xs text-muted">
                    {r.company_name}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-muted">{r.quarter ?? "—"}</td>
                <td className="px-4 py-2.5 text-muted">{r.sector_name ?? "—"}</td>
                <td className="px-4 py-2.5 text-xs">
                  <DocLinks row={r} />
                </td>
                <td className="px-4 py-2.5 text-xs">
                  {r.has_summary ? (
                    <span
                      className="rounded-full bg-brand-soft px-2 py-0.5 font-medium text-brand"
                      title={
                        r.summary_method === "llm"
                          ? "AI-generated summary from the transcript"
                          : "Extractive keyword quotes from the transcript"
                      }
                    >
                      {r.summary_method === "llm" ? "AI summary" : "Extractive"}
                    </span>
                  ) : (
                    <span className="text-subtle">—</span>
                  )}
                </td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted">
                  No {tab === "summary" ? "summarized" : tab} con-calls match. Run{" "}
                  <code className="rounded bg-surface-muted px-1">alphadesk sync-concalls</code>{" "}
                  on the engine to refresh from NSE announcements.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > shown && (
        <div className="flex items-center gap-3 text-xs text-muted">
          <span>
            Rendering {visible.length} of {filtered.length}
          </span>
          <button
            onClick={() => setShown((s) => s + PAGE)}
            className="rounded-full border border-line px-3 py-1 font-medium text-ink hover:border-brand"
          >
            Show {PAGE} more
          </button>
          <button
            onClick={() => setShown(filtered.length)}
            className="rounded-full border border-line px-3 py-1 font-medium text-ink hover:border-brand"
          >
            Show all {filtered.length}
          </button>
        </div>
      )}
    </div>
  );
}
