"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { IndexPeChart as IndexPeChartType } from "./IndexPeChart";

// Client wrapper so Recharts splits out of the index detail page's First Load
// JS (next/dynamic in a server component does not split the initial bundle).
const IndexPeChart = dynamic(
  () => import("./IndexPeChart").then((m) => m.IndexPeChart),
  {
    loading: () => (
      <div className="h-[300px] w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />
    ),
  },
);

export function IndexPeChartLazy(props: ComponentProps<typeof IndexPeChartType>) {
  return <IndexPeChart {...props} />;
}
