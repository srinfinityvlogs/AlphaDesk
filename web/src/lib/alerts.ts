/**
 * Personal alerts (Wave C2) — shared pure types/helpers.
 * Safe for client + server imports (no DB / Node imports).
 * Evaluated by the engine (`alphadesk check-alerts`) on stored EOD data.
 */

export const ALERT_TYPES = [
  { value: "price_above", label: "Price at/above ₹", needsThreshold: true, hint: "Raw close ≥ threshold" },
  { value: "price_below", label: "Price at/below ₹", needsThreshold: true, hint: "Raw close ≤ threshold" },
  { value: "pct_move", label: "1-day move ≥ %", needsThreshold: true, hint: "Absolute move, either direction" },
  { value: "dma_cross", label: "Crosses DMA", needsThreshold: true, hint: "20, 50 or 200 DMA, either direction" },
  { value: "results_date", label: "Results within days", needsThreshold: true, hint: "Days ahead (0 = today)" },
] as const;

export type AlertType = (typeof ALERT_TYPES)[number]["value"];
export type AlertChannel = "telegram" | "email" | "both";

export const ALERT_CHANNELS: { value: AlertChannel; label: string }[] = [
  { value: "telegram", label: "Telegram" },
  { value: "email", label: "Email" },
  { value: "both", label: "Telegram + Email" },
];

export const ALERTS_MAX = 200;

export interface AlertRow {
  alert_id: number;
  symbol: string;
  company_name: string | null;
  alert_type: AlertType;
  threshold: number | null;
  channel: AlertChannel;
  active: boolean;
  cooldown_days: number;
  note: string | null;
  close: number | null;
  trade_date: string | null;
  last_triggered_at: string | null;
  last_message: string | null;
  created_at: string;
}

export function alertTypeLabel(type: string): string {
  return ALERT_TYPES.find((t) => t.value === type)?.label ?? type;
}

export function describeAlert(a: Pick<AlertRow, "alert_type" | "threshold">): string {
  const th = a.threshold;
  switch (a.alert_type) {
    case "price_above":
      return `Close ≥ ₹${th?.toLocaleString("en-IN")}`;
    case "price_below":
      return `Close ≤ ₹${th?.toLocaleString("en-IN")}`;
    case "pct_move":
      return `|1-day move| ≥ ${th}%`;
    case "dma_cross":
      return `Crosses ${th}-DMA`;
    case "results_date":
      return th === 0 ? "Results today" : `Results within ${th} day${th === 1 ? "" : "s"}`;
    default:
      return a.alert_type;
  }
}

/** Validate type+threshold; returns an error message or null. */
export function validateAlertInput(type: unknown, threshold: unknown): string | null {
  const known = ALERT_TYPES.some((t) => t.value === type);
  if (!known) return "Choose a valid alert type.";
  const th = typeof threshold === "number" ? threshold : Number(threshold);
  if (!Number.isFinite(th)) return "Enter a numeric threshold.";
  if ((type === "price_above" || type === "price_below") && th <= 0)
    return "Price threshold must be above ₹0.";
  if (type === "pct_move" && (th <= 0 || th > 50))
    return "Move threshold must be between 0 and 50%.";
  if (type === "dma_cross" && ![20, 50, 200].includes(th))
    return "DMA period must be 20, 50 or 200.";
  if (type === "results_date" && (!Number.isInteger(th) || th < 0 || th > 30))
    return "Results window must be 0–30 days.";
  return null;
}
