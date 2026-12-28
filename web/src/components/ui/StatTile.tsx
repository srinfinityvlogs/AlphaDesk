import type { ReactNode } from "react";
import { cn } from "@/lib/format";

export function StatTile({
  label,
  value,
  sub,
  tone = "neutral",
  hint,
  className,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "neutral" | "pos" | "neg" | "warn" | "brand" | "info";
  hint?: string;
  className?: string;
}) {
  const toneClass: Record<string, string> = {
    neutral: "text-ink",
    pos: "text-pos",
    neg: "text-neg",
    warn: "text-warn",
    brand: "text-brand",
    info: "text-info",
  };
  return (
    <div title={hint} className={cn("card-muted px-3.5 py-3", className)}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-[21px] font-semibold leading-none tracking-tight tabular-nums",
          toneClass[tone],
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[11px] leading-snug text-muted">{sub}</div>}
    </div>
  );
}

export function MiniBar({
  pct,
  className,
  tone = "brand",
}: {
  pct: number | null | undefined;
  className?: string;
  tone?: "brand" | "pos" | "neg" | "info";
}) {
  const toneClass: Record<string, string> = {
    brand: "bg-brand",
    pos: "bg-pos",
    neg: "bg-neg",
    info: "bg-info",
  };
  const w = pct === null || pct === undefined || Number.isNaN(pct) ? 0 : Math.min(100, Math.max(0, pct));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-muted", className)}>
      <div className={cn("h-full rounded-full", toneClass[tone])} style={{ width: `${w}%` }} />
    </div>
  );
}
