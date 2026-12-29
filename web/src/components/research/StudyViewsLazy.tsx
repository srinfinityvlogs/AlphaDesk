"use client";

import dynamic from "next/dynamic";

// Client wrappers so the Recharts-heavy study views split out of
// /market-data First Load JS (next/dynamic in a server component
// does not split the initial bundle).
const StudyPlaceholder = () => (
  <div className="h-[420px] w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />
);

export const DataPointsPanelLazy = dynamic(
  () => import("./DataPointsPanel").then((m) => m.DataPointsPanel),
  { loading: StudyPlaceholder },
);

export const MultibaggersViewLazy = dynamic(
  () => import("./MultibaggersView").then((m) => m.MultibaggersView),
  { loading: StudyPlaceholder },
);

export const ComebacksViewLazy = dynamic(
  () => import("./ComebacksView").then((m) => m.ComebacksView),
  { loading: StudyPlaceholder },
);
