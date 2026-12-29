"use client";

import { useMemo, useState } from "react";
import type { NewsPayload } from "@/lib/news-server";
import { Panel, PanelHeader } from "@/components/ui/Panel";

function ago(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function NewsView({ payload }: { payload: NewsPayload }) {
  const [section, setSection] = useState("All");
  const [search, setSearch] = useState("");
  const sections = useMemo(
    () => ["All", ...Array.from(new Set(payload.items.map((i) => i.section)))],
    [payload.items],
  );
  const rows = payload.items.filter(
    (i) =>
      (section === "All" || i.section === section) &&
      (!search ||
        i.title.toLowerCase().includes(search.toLowerCase()) ||
        i.symbols.some((s) => s.toLowerCase().includes(search.toLowerCase()))),
  );
  return (
    <Panel>
      <PanelHeader
        title="Latest headlines"
        subtitle="RBI, SEBI, Business Standard, Mint and CNBC wires — headline link-outs only, refreshed every 15 minutes."
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            {sections.map((s) => (
              <button
                key={s}
                onClick={() => setSection(s)}
                aria-pressed={section === s}
                className={`focus-ring rounded-full border px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                  section === s
                    ? "border-ink bg-ink text-surface"
                    : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {s}
              </button>
            ))}
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search headline or symbol…"
              className="focus-ring w-48 rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] text-ink placeholder:text-subtle"
            />
          </div>
        }
      />
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">No headlines match right now.</p>
      ) : (
        <ul className="divide-y divide-line/60">
          {rows.map((item, i) => (
            <li key={`${item.link}-${i}`} className="px-5 py-3">
              <a
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[13.5px] font-medium leading-snug text-ink hover:underline"
              >
                {item.title}
              </a>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-subtle">
                <span>{item.source}</span>
                <span>·</span>
                <span>{item.section}</span>
                {item.publishedAt && (
                  <>
                    <span>·</span>
                    <span>{ago(item.publishedAt)}</span>
                  </>
                )}
                {item.symbols.map((s) => (
                  <span key={s} className="rounded bg-surface-muted px-1.5 py-0.5 font-medium text-muted">
                    {s}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {payload.failedFeeds.length > 0 && (
        <p className="border-t border-line px-5 py-3 text-[11px] text-subtle">
          Temporarily unavailable: {payload.failedFeeds.join(", ")}.
        </p>
      )}
    </Panel>
  );
}
