import { fmtDateIN, fmtNum } from "@/lib/format";

const STOPS: Array<[number, [number, number, number]]> = [
  [20, [185, 28, 28]],
  [35, [220, 38, 38]],
  [40, [234, 88, 12]],
  [50, [202, 138, 4]],
  [60, [132, 204, 22]],
  [70, [34, 197, 94]],
  [85, [21, 128, 61]],
];

const LEGEND_GRADIENT =
  "linear-gradient(90deg, rgb(185,28,28) 0%, rgb(220,38,38) 20%, rgb(234,88,12) 32%, rgb(202,138,4) 45%, rgb(132,204,22) 58%, rgb(34,197,94) 72%, rgb(21,128,61) 100%)";

export function heatColor(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return "var(--surface-muted)";
  const v = Math.min(85, Math.max(20, pct));
  for (let i = 0; i < STOPS.length - 1; i++) {
    const [x0, c0] = STOPS[i];
    const [x1, c1] = STOPS[i + 1];
    if (v >= x0 && v <= x1) {
      const t = (v - x0) / (x1 - x0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return pct < 20 ? "rgb(185, 28, 28)" : "rgb(21, 128, 61)";
}

export interface HeatmapRow {
  trade_date: string;
  pct_above_50dma: number | null;
  n_elig_50dma: number;
}

function monthSpans(rows: HeatmapRow[]): Array<{ key: string; label: string; count: number }> {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const spans: Array<{ key: string; label: string; count: number }> = [];
  for (const r of rows) {
    const key = r.trade_date.slice(0, 7);
    const last = spans[spans.length - 1];
    if (last && last.key === key) {
      last.count += 1;
    } else {
      const m = Number(r.trade_date.slice(5, 7));
      const yy = r.trade_date.slice(2, 4);
      const name = months[m - 1] ?? "";
      // Show the year on the first span and on every January so the axis stays unambiguous.
      const label = spans.length === 0 || m === 1 ? `${name} ’${yy}` : name;
      spans.push({ key, label, count: 1 });
    }
  }
  return spans;
}

export function BreadthHeatmap({
  rows,
  maxCells = 125,
  showMonths = true,
  dense = false,
}: {
  rows: HeatmapRow[];
  maxCells?: number;
  showMonths?: boolean;
  dense?: boolean;
}) {
  const sliced = rows.slice(-maxCells);
  const empties = Math.max(0, maxCells - sliced.length);
  const spans = showMonths ? monthSpans(sliced) : [];
  const labelEvery = dense ? 3 : 1;
  // A partial first/last month only gets a label when its column is wide enough to read it.
  const minSpanForLabel = dense ? 8 : 5;
  const available = sliced.filter((r) => r.pct_above_50dma !== null);

  return (
    <div>
      {showMonths && spans.length > 0 && (
        <div className="mb-1.5 flex text-[10px] font-medium text-subtle">
          {spans.map((s, i) => (
            <span
              key={s.key}
              className="min-w-0 overflow-hidden whitespace-nowrap"
              style={{ width: `${(s.count / sliced.length) * 100}%` }}
            >
              {i % labelEvery === 0 && s.count >= minSpanForLabel ? s.label : ""}
            </span>
          ))}
        </div>
      )}

      <div
        className="grid grid-cols-[repeat(25,minmax(0,1fr))] gap-[3px]"
        role="img"
        aria-label={`Breadth heatmap: ${sliced.length} sessions, ${available.length} with 50 DMA data`}
      >
        {Array.from({ length: empties }).map((_, i) => (
          <span
            key={`empty-${i}`}
            title="No session data yet"
            className="aspect-square rounded-[2.5px] border border-dashed border-line/70"
            style={{ backgroundColor: "color-mix(in srgb, var(--surface-muted) 55%, transparent)" }}
          />
        ))}
        {sliced.map((r, idx) => {
          const pct = r.pct_above_50dma;
          const isLatest = idx === sliced.length - 1;
          return (
            <span
              key={r.trade_date}
              title={
                pct === null
                  ? `${fmtDateIN(r.trade_date)} · no stocks eligible for 50 DMA yet`
                  : `${fmtDateIN(r.trade_date)} · ${fmtNum(pct, 1)}% above 50 DMA (${fmtNum(r.n_elig_50dma, 0)} eligible)`
              }
              className={
                "aspect-square rounded-[2.5px] " +
                (isLatest ? "outline outline-2 outline-offset-[1px] outline-ink/70" : "")
              }
              style={{
                backgroundColor: pct === null ? "var(--surface-muted)" : heatColor(pct),
                opacity: pct === null ? 0.55 : 1,
              }}
            />
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-subtle">
        <div className="flex items-center gap-2">
          <span>Weak &lt;40%</span>
          <span
            className="inline-block h-2 w-24 rounded-full sm:w-32"
            style={{ background: LEGEND_GRADIENT }}
            aria-hidden
          />
          <span>Strong ≥60%</span>
        </div>
        <div>
          {available.length > 0
            ? `${Math.min(sliced.length, maxCells)} sessions shown · latest ${fmtNum(
                available[available.length - 1]?.pct_above_50dma ?? 0,
                1,
              )}% above 50 DMA`
            : `${sliced.length} session${sliced.length === 1 ? "" : "s"} loaded · no eligible 50 DMA data yet`}
        </div>
      </div>
    </div>
  );
}

export function heatDistribution(rows: HeatmapRow[]): { weak: number; mixed: number; strong: number; min: number | null; max: number | null; median: number | null } {
  const vals = rows
    .map((r) => r.pct_above_50dma)
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v))
    .sort((a, b) => a - b);
  if (vals.length === 0) return { weak: 0, mixed: 0, strong: 0, min: null, max: null, median: null };
  return {
    weak: vals.filter((v) => v < 40).length,
    mixed: vals.filter((v) => v >= 40 && v < 60).length,
    strong: vals.filter((v) => v >= 60).length,
    min: vals[0],
    max: vals[vals.length - 1],
    median: vals[Math.floor(vals.length / 2)],
  };
}
