"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { cn } from "@/lib/format";
import { Panel } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";

/**
 * Compact tuple per source: [id, code, name, baseUrl, classification,
 * schedule, termsNote, personalOnly]. The cards render a summary (name,
 * class, cadence, use badge); URL + terms expand on click so the initial
 * HTML doesn't carry 25 full cards duplicated in the RSC flight payload.
 */
export type SourceTuple = [
  number,
  string,
  string,
  string,
  string,
  string,
  string | null,
  boolean,
];

function ClassBadges({ value }: { value: string }) {
  const codes = value
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <>
      {codes.map((c) => (
        <Badge key={c} tone={c === "E" ? "brand" : c === "C" || c === "D" ? "warn" : "info"}>
          Class {c}
        </Badge>
      ))}
    </>
  );
}

function SourceCard({ row }: { row: SourceTuple }) {
  const [id, code, name, baseUrl, classification, schedule, terms, personalOnly] = row;
  const [open, setOpen] = useState(false);
  const isHttp = /^https?:\/\//.test(baseUrl);
  const panelId = `source-detail-${id}`;
  return (
    <Panel className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold leading-snug tracking-tight text-ink">
            {name}
          </h3>
          <div className="mt-1 font-mono text-[10.5px] text-subtle">{code}</div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          <ClassBadges value={classification} />
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-[84px_1fr] gap-x-3 gap-y-1.5 text-[11.5px] leading-relaxed">
        <dt className="text-subtle">Cadence</dt>
        <dd className="text-ink">{schedule}</dd>
      </dl>

      {open && (
        <div id={panelId}>
          <div className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
            {isHttp ? (
              <a
                href={baseUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="focus-ring inline-flex max-w-full items-center gap-1.5 rounded text-[11px] text-muted underline decoration-line underline-offset-2 transition-colors hover:text-ink"
              >
                <span className="truncate">{baseUrl}</span>
                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
              </a>
            ) : (
              <span className="block truncate font-mono text-[11px] text-muted">{baseUrl}</span>
            )}
          </div>
          <dl className="mt-3 grid grid-cols-[84px_1fr] gap-x-3 gap-y-1.5 text-[11.5px] leading-relaxed">
            <dt className="text-subtle">Terms</dt>
            <dd className="text-muted">{terms ?? "—"}</dd>
          </dl>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
        <Badge tone="neutral" dot>
          Registered
        </Badge>
        {personalOnly ? (
          <Badge tone="warn" title="Permitted for personal research use only — not for redistribution">
            Personal use only
          </Badge>
        ) : (
          <Badge tone="brand" title="Derived inside AlphaDesk from the listed sources">
            Internal calculation
          </Badge>
        )}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={panelId}
          className="focus-ring ml-auto inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
        >
          {open ? "Hide terms & URL" : "Terms & URL"}
          <ChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </button>
      </div>
    </Panel>
  );
}

export function SourceCards({ rows }: { rows: SourceTuple[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {rows.map((row) => (
        <SourceCard key={row[0]} row={row} />
      ))}
    </div>
  );
}
