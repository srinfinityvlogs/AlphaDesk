import Link from "next/link";
import { ArrowUpRight, CalendarDays, Sigma, Sparkles } from "lucide-react";
import { cn, fmtDateIN, fmtIstStamp } from "@/lib/format";
import type { DataPointCard, DataPointDay, StudySnapshotMeta } from "@/lib/research";
import { Badge } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import { Callout, EmptyState } from "@/components/ui/StateViews";
import { DataPointChart, DataPointLegendChips } from "./DataPointChart";

function SourceBadge({ label }: { label: string }) {
  const isSourced = label.toLowerCase() === "sourced";
  return (
    <Badge tone={isSourced ? "info" : "brand"} title={isSourced ? "Shown as published by the source" : "Computed by a documented AlphaDesk formula"}>
      {isSourced ? "Sourced" : "Calculated"}
    </Badge>
  );
}

function CardMeta({ card }: { card: DataPointCard }) {
  const d = card.data ?? {};
  const chips: string[] = [];
  if (card.kind === "drawdown_zone" && d.current_pct !== undefined) {
    chips.push(`Now ${d.current_pct > 0 ? "+" : ""}${Number(d.current_pct).toFixed(1)}% from ATH`);
    if (d.ath_date) chips.push(`ATH ${fmtDateIN(d.ath_date)}`);
    if (d.max_drawdown_pct !== undefined) chips.push(`Worst ${Number(d.max_drawdown_pct).toFixed(1)}%`);
  } else if (card.kind === "dma_line" && d.gap_pct !== undefined) {
    chips.push(`Gap to 200-DMA ${d.gap_pct >= 0 ? "+" : ""}${Number(d.gap_pct).toFixed(1)}%`);
    if (d.pct_above !== undefined) chips.push(`Above 200-DMA ${Number(d.pct_above).toFixed(0)}% of sessions`);
  } else if (card.kind === "ratio_line" && d.percentile !== undefined) {
    chips.push(`${Math.round(Number(d.percentile))}th percentile of 5-year range`);
    if (d.change_pct !== undefined) chips.push(`${d.change_pct >= 0 ? "+" : ""}${Number(d.change_pct).toFixed(1)}% over window`);
  } else if (card.kind === "hbar" && d.breadth_up !== undefined && d.total !== undefined) {
    chips.push(`${d.breadth_up} of ${d.total} positive`);
  } else if (card.kind === "column") {
    const items = d.items ?? [];
    const up = items.filter((i) => i.value >= 0).length;
    chips.push(`${up} of ${items.length} periods positive`);
  }
  if (chips.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <span
          key={c}
          className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted"
        >
          {c}
        </span>
      ))}
    </div>
  );
}

function DataPointCardView({ card }: { card: DataPointCard }) {
  const isLine = card.kind === "drawdown_zone" || card.kind === "dma_line" || card.kind === "ratio_line";
  const isHBar = card.kind === "hbar";
  return (
    <Panel className="flex flex-col overflow-hidden">
      <div className="border-b border-line px-5 pb-4 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">{card.rule}</span>
          <SourceBadge label={card.source_label} />
        </div>
        <h3 className="mt-2 font-serif text-[22px] leading-tight tracking-tight text-ink">{card.title}</h3>
        <p className="mt-1 text-[11.5px] leading-snug text-muted">{card.subtitle}</p>
      </div>
      <div className="px-4 pt-4">
        <div className={cn("w-full", isLine ? "h-[224px]" : isHBar ? "" : "h-[224px]")}>
          <DataPointChart card={card} />
        </div>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-3">
        <DataPointLegendChips card={card} />
        <CardMeta card={card} />
        <p className="mt-3 text-[13px] leading-relaxed text-ink">{card.insight}</p>
        <div className="mt-auto flex items-start gap-1.5 pt-3 text-[10.5px] leading-snug text-subtle">
          <Sigma className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          <span>
            <span className="font-medium text-muted">Formula:</span> {card.formula}
          </span>
        </div>
      </div>
    </Panel>
  );
}

export function DataPointsPanel({
  sessions,
  active,
  meta,
  baseHref = "/market-data",
}: {
  /** Session index only (date + card count); full cards ship for the active day alone. */
  sessions: Array<{ date: string; cards: number }>;
  active: DataPointDay | null;
  meta: StudySnapshotMeta | null;
  baseHref?: string;
}) {
  if (sessions.length === 0 || !active) {
    return (
      <Panel>
        <EmptyState
          icon={Sparkles}
          title="No Data Points generated yet"
          message={
            <>
              Data Points are computed deterministically from the local 20-year archive. Run{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">alphadesk backfill-history</code> once, then{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">alphadesk run-studies</code> on the Mac.
            </>
          }
        />
      </Panel>
    );
  }

  const ordered = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
  const latest = ordered[0];
  const generated = meta?.generated_at ? fmtIstStamp(meta.generated_at) : null;

  return (
    <div className="space-y-5">
      <Callout tone="brand" icon={<Sparkles className="h-4 w-4" />} title="What is a Data Point?">
        A deterministic chart story about the Indian market — selected by fixed rules, labelled
        Calculated, and computed only when its inputs exist. No LLM narration, no scraping of
        headlines, no forecasts. Each session carries 4–7 cards, reproduced exactly from the local
        20-year archive.{" "}
        <Link
          href={`${baseHref}?tab=points`}
          className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
        >
          Latest session
        </Link>
        {latest.date !== active.date ? (
          <>
            {" · "}
            <Link
              href={`${baseHref}?tab=points&date=${latest.date}`}
              className="font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
            >
              {fmtDateIN(latest.date)}
            </Link>
          </>
        ) : null}
      </Callout>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-subtle">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden /> Session
          </span>
          {ordered.map((d) => {
            const isActive = d.date === active.date;
            return (
              <Link
                key={d.date}
                href={`${baseHref}?tab=points&date=${d.date}`}
                title={`${d.cards} cards · ${fmtDateIN(d.date)}`}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium tabular-nums transition-colors",
                  isActive
                    ? "border-brand/40 bg-brand-soft text-ink"
                    : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
                )}
              >
                {fmtDateIN(d.date)}
              </Link>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-subtle">
          <span>
            {active.cards.length} cards · {sessions.length} session{sessions.length === 1 ? "" : "s"} stored
          </span>
          {generated && (
            <span className="inline-flex items-center gap-1">
              Computed {generated}
              <ArrowUpRight className="h-3 w-3" aria-hidden />
              study_v1.0
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {active.cards.map((card) => (
          <DataPointCardView key={`${active.date}-${card.id}`} card={card} />
        ))}
      </div>
    </div>
  );
}
