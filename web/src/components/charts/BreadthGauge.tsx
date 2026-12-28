import { fmtNum } from "@/lib/format";

/**
 * Pure-SVG semicircle gauge for % of stocks above 50 DMA.
 * Zones: Weak < 40 (red), Mixed 40-60 (amber), Strong >= 60 (green).
 * Server-renderable (no hooks).
 */
export function BreadthGauge({
  pct,
  weakThreshold = 40,
  strongThreshold = 60,
}: {
  pct: number | null;
  weakThreshold?: number;
  strongThreshold?: number;
}) {
  const cx = 150;
  const cy = 132;
  const r = 100;
  const stroke = 16;
  const polar = (angle: number, radius = r) => {
    const rad = (angle * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy - radius * Math.sin(rad) };
  };
  const arc = (startPct: number, endPct: number) => {
    const a1 = 180 - startPct * 1.8;
    const a2 = 180 - endPct * 1.8;
    const s = polar(a1);
    const e = polar(a2);
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 0 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  };

  const gap = 0.8;
  const weakPath = arc(0, weakThreshold - gap);
  const mixedPath = arc(weakThreshold + gap, strongThreshold - gap);
  const strongPath = arc(strongThreshold + gap, 100);
  const clamped = pct === null ? null : Math.min(100, Math.max(0, pct));
  const needleAngle = clamped === null ? null : 180 - clamped * 1.8;
  const tip = needleAngle === null ? null : polar(needleAngle, r - 26);
  const tail = needleAngle === null ? null : polar(needleAngle, -10);

  return (
    <div className="w-full max-w-[300px]">
      <svg viewBox="0 0 300 160" className="h-auto w-full" role="img" aria-label={pct === null ? "Breadth gauge: no data" : `Breadth gauge: ${fmtNum(pct, 1)} percent of stocks above 50 DMA`}>
        {/* base track */}
        <path d={arc(0, 100)} fill="none" stroke="var(--surface-muted)" strokeWidth={stroke} strokeLinecap="round" />
        <path d={weakPath} fill="none" stroke="var(--neg)" strokeWidth={stroke} opacity={pct === null ? 0.35 : 0.9} />
        <path d={mixedPath} fill="none" stroke="var(--warn)" strokeWidth={stroke} opacity={pct === null ? 0.35 : 0.9} />
        <path d={strongPath} fill="none" stroke="var(--pos)" strokeWidth={stroke} opacity={pct === null ? 0.35 : 0.9} />

        {/* threshold ticks */}
        {[weakThreshold, strongThreshold].map((t) => {
          const a = 180 - t * 1.8;
          const p1 = polar(a, r - stroke / 2 - 2);
          const p2 = polar(a, r + stroke / 2 + 2);
          return (
            <line
              key={t}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke="var(--surface)"
              strokeWidth={2}
            />
          );
        })}

        {tip && tail && (
          <>
            <line
              x1={tail.x}
              y1={tail.y}
              x2={tip.x}
              y2={tip.y}
              stroke="var(--ink)"
              strokeWidth={2.6}
              strokeLinecap="round"
            />
            <circle cx={cx} cy={cy} r={6.5} fill="var(--ink)" stroke="var(--surface)" strokeWidth={2} />
          </>
        )}

        <text x={30} y={153} textAnchor="middle" fontSize={10.5} fill="var(--subtle)" fontWeight={600}>
          Weak
        </text>
        <text x={150} y={153} textAnchor="middle" fontSize={10.5} fill="var(--subtle)" fontWeight={600}>
          Mixed
        </text>
        <text x={270} y={153} textAnchor="middle" fontSize={10.5} fill="var(--subtle)" fontWeight={600}>
          Strong
        </text>
      </svg>
      <div className="-mt-1.5 text-center">
        <div className="text-[30px] font-semibold leading-none tracking-tight tabular-nums text-ink">
          {pct === null ? "—" : `${pct.toFixed(1)}%`}
        </div>
        <div className="mt-1 text-[11px] text-muted">of eligible stocks above 50 DMA</div>
      </div>
    </div>
  );
}
