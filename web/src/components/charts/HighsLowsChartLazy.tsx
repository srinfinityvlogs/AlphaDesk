"use client";

import dynamic from "next/dynamic";
import type { HighsLowsItem } from "./HighsLowsChart";

// Client wrapper so Recharts splits out of the dashboard's First Load JS
// (next/dynamic in a server component does not split the initial bundle).
const HighsLowsChart = dynamic(
  () => import("./HighsLowsChart").then((m) => m.HighsLowsChart),
  {
    loading: () => (
      <div className="h-[236px] w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />
    ),
  },
);

export function HighsLowsChartLazy({ items }: { items: HighsLowsItem[] }) {
  return <HighsLowsChart items={items} />;
}
