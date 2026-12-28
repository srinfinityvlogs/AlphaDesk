"use client";

export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
}

export function TooltipCard({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="min-w-[140px] rounded-xl border border-line bg-surface px-3 py-2 text-[11px] shadow-xl shadow-black/10 dark:shadow-black/50">
      <div className="mb-1.5 font-medium text-muted">{title}</div>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1.5 text-muted">
              {r.color && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: r.color }}
                />
              )}
              {r.label}
            </span>
            <span className="tabular-nums font-medium text-ink">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
