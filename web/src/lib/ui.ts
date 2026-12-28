export type BadgeTone = "pos" | "neg" | "warn" | "info" | "plum" | "brand" | "neutral";

export const TONE_CLASSES: Record<BadgeTone, string> = {
  pos: "bg-pos-soft text-pos border-pos/25",
  neg: "bg-neg-soft text-neg border-neg/25",
  warn: "bg-warn-soft text-warn border-warn/25",
  info: "bg-info-soft text-info border-info/25",
  plum: "bg-plum-soft text-plum border-plum/25",
  brand: "bg-brand-soft text-brand border-brand/25",
  neutral: "bg-surface-muted text-muted border-line",
};

export const TONE_DOT: Record<BadgeTone, string> = {
  pos: "bg-pos",
  neg: "bg-neg",
  warn: "bg-warn",
  info: "bg-info",
  plum: "bg-plum",
  brand: "bg-brand",
  neutral: "bg-subtle",
};

export const TONE_TEXT: Record<BadgeTone, string> = {
  pos: "text-pos",
  neg: "text-neg",
  warn: "text-warn",
  info: "text-info",
  plum: "text-plum",
  brand: "text-brand",
  neutral: "text-muted",
};

export interface FreshnessMeta {
  label: string;
  tone: BadgeTone;
  hint: string;
}

const FRESHNESS: Record<string, FreshnessMeta> = {
  current: {
    label: "Current",
    tone: "pos",
    hint: "Updated for the latest completed NSE trading session.",
  },
  "latest available": {
    label: "Latest Available",
    tone: "info",
    hint: "Showing the most recent data available; today's publish is not expected yet or has not arrived.",
  },
  delayed: {
    label: "Delayed",
    tone: "warn",
    hint: "Publishing later than the expected schedule.",
  },
  "pending update": {
    label: "Pending Update",
    tone: "warn",
    hint: "The session has closed but today's data has not been ingested yet.",
  },
  historical: {
    label: "Historical",
    tone: "plum",
    hint: "Backfilled or archival data, not a same-day value.",
  },
  "update failed": {
    label: "Update Failed",
    tone: "neg",
    hint: "The last scheduled run failed; values shown are from the last successful run.",
  },
  unavailable: {
    label: "Unavailable",
    tone: "neutral",
    hint: "No data has been ingested for this dataset yet.",
  },
};

export function freshnessMeta(status: string | null | undefined): FreshnessMeta {
  const raw = (status ?? "").trim();
  const key = raw.toLowerCase().replace(/_/g, " ");
  const found = FRESHNESS[key];
  if (found) return found;
  return {
    label: raw || "Unavailable",
    tone: "neutral",
    hint: "Freshness status reported by the ingestion pipeline.",
  };
}

export interface RunStatusMeta {
  label: string;
  tone: BadgeTone;
}

const RUN_STATUS: Record<string, RunStatusMeta> = {
  SUCCESS: { label: "Success", tone: "pos" },
  PARTIAL: { label: "Partial", tone: "warn" },
  FAILED: { label: "Failed", tone: "neg" },
  MISSING_SOURCE: { label: "Missing source", tone: "warn" },
  NOT_FOUND: { label: "Not found", tone: "warn" },
  SKIPPED_HOLIDAY: { label: "Skipped · holiday", tone: "neutral" },
  ALREADY_PRESENT: { label: "Already present", tone: "neutral" },
  RUNNING: { label: "Running", tone: "info" },
};

export function runStatusMeta(status: string | null | undefined): RunStatusMeta {
  const key = (status ?? "").toUpperCase();
  return RUN_STATUS[key] ?? { label: key ? key.replace(/_/g, " ") : "Unknown", tone: "neutral" };
}

export function breadthLabelTone(label: string | null | undefined): BadgeTone {
  switch ((label ?? "").toLowerCase()) {
    case "strong":
      return "pos";
    case "weak":
      return "neg";
    case "mixed":
      return "warn";
    default:
      return "neutral";
  }
}

export function regimeLabelTone(label: string | null | undefined): BadgeTone {
  switch ((label ?? "").toLowerCase()) {
    case "size big":
      return "pos";
    case "play small":
      return "warn";
    case "stay in cash":
      return "neg";
    default:
      return "neutral";
  }
}

export function capTierColor(tier: string): string {
  switch (tier) {
    case "Large":
      return "var(--brand)";
    case "Mid":
      return "var(--info)";
    case "Small":
      return "var(--warn)";
    default:
      return "var(--text-subtle)";
  }
}

export const STAGE_COLORS: Record<string, string> = {
  Breakout: "#10b981",
  Uptrend: "var(--brand)",
  Pullback: "#f59e0b",
  Sideways: "#94a3b8",
  Downtrend: "#f43f5e",
};

export const STAGE_DEFINITIONS: Array<{ key: string; name: string; rule: string }> = [
  {
    key: "stage_breakout",
    name: "Breakout",
    rule: "Within 3% of 52W high · close > 50 DMA > 200 DMA · positive day",
  },
  {
    key: "stage_uptrend",
    name: "Uptrend",
    rule: "Close > 50 DMA > 200 DMA and close ≥ 20 DMA",
  },
  {
    key: "stage_pullback",
    name: "Pullback",
    rule: "50 DMA > 200 DMA and close between 0.95× 200 DMA and 50 DMA",
  },
  {
    key: "stage_sideways",
    name: "Sideways",
    rule: "Has 200D history but none of the trend conditions above",
  },
  {
    key: "stage_downtrend",
    name: "Downtrend",
    rule: "Close < 50 DMA and (50 DMA < 200 DMA or close < 200 DMA)",
  },
];
