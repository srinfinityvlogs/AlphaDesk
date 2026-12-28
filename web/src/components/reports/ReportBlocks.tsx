import type { ReactNode } from "react";
import { cn } from "@/lib/format";
import { TONE_CLASSES, freshnessMeta } from "@/lib/ui";
import { fmtHeadlineTime } from "@/lib/reports";
import type {
  ReportBlock,
  ReportColumn,
  ReportKpi,
  ReportLinkItem,
  ReportSparkPoint,
} from "@/lib/reports-server";

/**
 * Renders typed report_v1.0 blocks as a print-friendly editorial layout.
 * All text sizes are em-relative so the reader's A−/A+ control scales the whole article.
 */

const VALUE_TONE: Record<string, string> = {
  pos: "text-pos",
  neg: "text-neg",
  warn: "text-warn",
  brand: "text-brand",
  info: "text-info",
  neutral: "text-ink",
};

function isQuietValue(value: string | null | undefined): boolean {
  const v = (value ?? "").trim().toLowerCase();
  return v === "unavailable" || v === "pending update" || v === "—" || v === "";
}

export function StatusPill({ status, className }: { status?: string | null; className?: string }) {
  if (!status) return null;
  const meta = freshnessMeta(status);
  return (
    <span
      title={meta.hint}
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-[0.12em] text-[0.68em] font-medium leading-[1.5]",
        TONE_CLASSES[meta.tone],
        className,
      )}
    >
      {meta.label}
    </span>
  );
}

function BlockHeading({ title, status, right }: { title?: string | null; status?: string | null; right?: ReactNode }) {
  if (!title && !status && !right) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      {title ? (
        <h4 className="text-[0.78em] font-semibold uppercase tracking-[0.12em] text-muted">{title}</h4>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {right}
        <StatusPill status={status} />
      </div>
    </div>
  );
}

function isKpi(item: ReportKpi | ReportLinkItem | string): item is ReportKpi {
  return typeof item === "object" && item !== null && "value" in item;
}

function KpiGrid({ items }: { items: Array<ReportKpi | ReportLinkItem | string> }) {
  const list = items.filter(isKpi);
  if (list.length === 0) return null;
  return (
    <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
      {list.map((k, i) => {
        const quiet = isQuietValue(k.value);
        const deltaTone =
          (k.delta ?? "").trim().startsWith("-") ? "text-neg" : (k.delta ?? "").trim().startsWith("+") ? "text-pos" : "text-muted";
        return (
          <div key={`${k.label}-${i}`} className="break-inside-avoid rounded-xl border border-line bg-surface px-3.5 py-3">
            <div className="text-[0.66em] font-semibold uppercase tracking-[0.12em] text-subtle">{k.label}</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span
                className={cn(
                  "font-semibold leading-tight tracking-tight tabular-nums",
                  quiet ? "text-[1.02em] text-subtle" : "text-[1.3em]",
                  !quiet && VALUE_TONE[k.tone ?? "neutral"] ? VALUE_TONE[k.tone ?? "neutral"] : "text-ink",
                )}
              >
                {k.value ?? "—"}
              </span>
              {k.delta && (
                <span className={cn("text-[0.84em] font-medium tabular-nums", deltaTone)}>{k.delta}</span>
              )}
            </div>
            {k.sub && <div className="mt-1 text-[0.72em] leading-snug text-muted">{k.sub}</div>}
            {(k.status || k.source) && (
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.66em] text-subtle">
                <StatusPill status={k.status} />
                {k.source && <span>Source: {k.source}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function cellValue(row: Record<string, string | number | null | undefined>, col: ReportColumn): string {
  const raw = row[col.key];
  if (raw === null || raw === undefined || raw === "") return "—";
  return String(raw);
}

function DataTable({
  title,
  status,
  source,
  columns,
  rows,
  note,
}: {
  title?: string | null;
  status?: string | null;
  source?: string | null;
  columns?: ReportColumn[];
  rows?: Array<Record<string, string | number | null | undefined>>;
  note?: string | null;
}) {
  const cols = columns ?? [];
  const body = rows ?? [];
  if (cols.length === 0) return null;
  return (
    <div className="break-inside-avoid">
      <BlockHeading title={title} status={status} />
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-surface-2">
              {cols.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    "whitespace-nowrap px-3 py-2 text-[0.68em] font-semibold uppercase tracking-[0.1em] text-subtle",
                    c.align === "right" ? "text-right" : "text-left",
                  )}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, i) => (
              <tr key={i} className="border-b border-line/70 last:border-0">
                {cols.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      "whitespace-nowrap px-3 py-2 text-[0.82em] tabular-nums text-ink",
                      c.align === "right" ? "text-right" : "text-left",
                    )}
                  >
                    {cellValue(r, c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="mt-1.5 text-[0.7em] leading-relaxed text-subtle">{note}</p>}
      {source && <p className="mt-0.5 text-[0.66em] text-subtle">Source: {source}</p>}
    </div>
  );
}

function safeHttpUrl(raw: string | null | undefined): string | null {
  const u = (raw ?? "").trim();
  return /^https?:\/\//i.test(u) ? u : null;
}

function LinkList({
  title,
  items,
  note,
}: {
  title?: string | null;
  items?: Array<ReportKpi | ReportLinkItem | string>;
  note?: string | null;
}) {
  const links = (items ?? []).filter(
    (x): x is ReportLinkItem =>
      typeof x === "object" && x !== null && "url" in x && safeHttpUrl(x.url) !== null,
  );
  if (links.length === 0) return null;
  return (
    <div className="break-inside-avoid rounded-xl border border-line bg-surface-2 px-4 py-3">
      <BlockHeading title={title} />
      <ul className="divide-y divide-line/70">
        {links.map((l, i) => {
          const url = safeHttpUrl(l.url) as string;
          const when = fmtHeadlineTime(l.published_at);
          return (
            <li key={`${url}-${i}`} className="py-2 first:pt-0 last:pb-0">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="group block focus-ring rounded-sm"
              >
                <span className="block text-[0.86em] font-medium leading-snug text-ink transition-colors group-hover:text-brand group-hover:underline group-hover:underline-offset-2">
                  {l.title}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[0.68em] text-subtle">
                  {l.source && <span className="font-medium text-muted">{l.source}</span>}
                  {l.source && when && <span aria-hidden>·</span>}
                  {when && <span>{when}</span>}
                  {l.source && <span aria-hidden>·</span>}
                  <span>External link ↗</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {note && <p className="mt-2 text-[0.7em] leading-relaxed text-subtle">{note}</p>}
    </div>
  );
}

const CALLOUT_TONES: Record<string, string> = {
  info: "border-info/25 bg-info-soft",
  warn: "border-warn/30 bg-warn-soft",
  danger: "border-neg/30 bg-neg-soft",
  neg: "border-neg/30 bg-neg-soft",
  pos: "border-pos/30 bg-pos-soft",
  brand: "border-brand/25 bg-brand-soft",
};

function CalloutBlock({
  tone,
  title,
  text,
  items,
}: {
  tone?: string | null;
  title?: string | null;
  text?: string | null;
  items?: Array<ReportKpi | ReportLinkItem | string>;
}) {
  const lines = (items ?? []).filter((x): x is string => typeof x === "string" && x.trim().length > 0);
  if (!title && !text && lines.length === 0) return null;
  const cls = CALLOUT_TONES[tone ?? "info"] ?? "border-line bg-surface-2";
  return (
    <div className={cn("break-inside-avoid rounded-xl border px-4 py-3", cls)}>
      {title && <div className="text-[0.9em] font-semibold tracking-tight text-ink">{title}</div>}
      {text && <p className={cn("text-[0.86em] leading-relaxed text-muted", title && "mt-1")}>{text}</p>}
      {lines.length > 0 && (
        <ul className={cn("space-y-1", (title || text) && "mt-2")}>
          {lines.map((line, i) => (
            <li key={i} className="flex gap-2 text-[0.86em] leading-relaxed text-ink">
              <span className="mt-[0.55em] h-1 w-1 shrink-0 rounded-full bg-brand" aria-hidden />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SparklineBlock({
  title,
  points,
  changePct,
  note,
}: {
  title?: string | null;
  points?: ReportSparkPoint[];
  changePct?: number | null;
  note?: string | null;
}) {
  const pts = (points ?? []).filter((p) => Number.isFinite(Number(p.close)));
  if (pts.length < 2) return null;
  const W = 640;
  const H = 120;
  const padX = 6;
  const padY = 10;
  const closes = pts.map((p) => Number(p.close));
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const xy = pts.map((p, i) => {
    const x = padX + (i / (pts.length - 1)) * (W - padX * 2);
    const y = padY + (1 - (Number(p.close) - min) / span) * (H - padY * 2);
    return { x, y };
  });
  const line = xy.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const area = `${padX},${H - padY} ${line} ${W - padX},${H - padY}`;
  const up = (changePct ?? closes[closes.length - 1] - closes[0]) >= 0;
  const stroke = up ? "var(--pos)" : "var(--neg)";
  const first = pts[0];
  const last = pts[pts.length - 1];
  return (
    <div className="break-inside-avoid rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[0.86em] font-semibold text-ink">{title ?? "Trend"}</div>
        {changePct !== null && changePct !== undefined && Number.isFinite(Number(changePct)) && (
          <div className={cn("text-[0.8em] font-medium tabular-nums", up ? "text-pos" : "text-neg")}>
            {Number(changePct) >= 0 ? "+" : ""}
            {Number(changePct).toFixed(2)}% over {pts.length} sessions
          </div>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label={title ?? "Index trend"}>
        <polygon points={area} fill={stroke} opacity="0.08" />
        <polyline points={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <circle cx={xy[xy.length - 1].x} cy={xy[xy.length - 1].y} r="3" fill={stroke} />
      </svg>
      <div className="mt-1 flex items-center justify-between text-[0.68em] text-subtle">
        <span>
          {first.date} · {Number(first.close).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
        </span>
        <span>
          {last.date} · {Number(last.close).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
        </span>
      </div>
      {note && <p className="mt-1 text-[0.68em] leading-relaxed text-subtle">{note}</p>}
    </div>
  );
}

export function ReportBlockView({ block }: { block: ReportBlock }) {
  switch (block.type) {
    case "kpis":
      return <KpiGrid items={block.items ?? []} />;
    case "table":
      return (
        <DataTable
          title={block.title}
          status={block.status}
          source={block.source}
          columns={block.columns}
          rows={block.rows}
          note={block.note}
        />
      );
    case "paragraph": {
      const quiet = block.status === "Unavailable";
      return (
        <div className="break-inside-avoid">
          <p className={cn("text-[0.95em] leading-[1.72]", quiet ? "italic text-muted" : "text-ink")}>
            {block.text}
          </p>
          {(block.status || block.source) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[0.66em] text-subtle">
              <StatusPill status={block.status} />
              {block.source && <span>Source: {block.source}</span>}
            </div>
          )}
        </div>
      );
    }
    case "bullets": {
      const items = (block.items ?? []).filter((x): x is string => typeof x === "string" && x.trim().length > 0);
      if (items.length === 0) return null;
      return (
        <div className="break-inside-avoid">
          <BlockHeading title={block.title} status={block.status} />
          {block.note && <p className="mb-2 text-[0.82em] leading-relaxed text-muted">{block.note}</p>}
          <ul className="space-y-1.5">
            {items.map((line, i) => (
              <li key={i} className="flex gap-2.5 text-[0.9em] leading-relaxed text-ink">
                <span className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case "callout":
      return <CalloutBlock tone={block.tone} title={block.title} text={block.text} items={block.items} />;
    case "links":
      return <LinkList title={block.title} items={block.items} note={block.note} />;
    case "sparkline":
      return <SparklineBlock title={block.title} points={block.points} changePct={block.change_pct} note={block.note} />;
    default:
      return null;
  }
}

export function ReportSectionBlocks({ blocks }: { blocks: ReportBlock[] }) {
  if (!blocks || blocks.length === 0) return null;
  return (
    <div className="space-y-4">
      {blocks.map((b, i) => (
        <ReportBlockView key={`${b.type}-${i}`} block={b} />
      ))}
    </div>
  );
}
