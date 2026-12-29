import type { BadgeTone } from "./ui";

/** Pure presentation metadata for Phase 5 reports — safe to import from client components. */

export interface ReportStatusMeta {
  label: string;
  tone: BadgeTone;
  hint: string;
}

const STATUS_META: Record<string, ReportStatusMeta> = {
  MORNING: {
    label: "8AM Pre-Market",
    tone: "brand",
    hint: "08:30 IST pre-market brief built from the prior completed session, global closes and calendars.",
  },
  WEEKLY: {
    label: "Weekly Wrap",
    tone: "plum",
    hint: "Weekly edition covering the trading week just ended: index moves, breadth, sector rotation, flows and the week ahead.",
  },
  PRELIMINARY: {
    label: "Preliminary",
    tone: "info",
    hint: "16:15 IST first read. Official EOD inputs that are not stored yet are marked Pending Update.",
  },
  FINAL_VERIFIED: {
    label: "Full Day — Verified",
    tone: "pos",
    hint: "20:00 IST Full Day edition — every core input required for the final report was stored at generation time.",
  },
  FINAL_PARTIAL: {
    label: "Full Day — Inputs Pending",
    tone: "warn",
    hint: "20:00 IST edition generated while at least one input required for the final report was still missing. Missing inputs are listed inside.",
  },
};

export function reportStatusMeta(status: string | null | undefined): ReportStatusMeta {
  const key = (status ?? "").toUpperCase();
  return (
    STATUS_META[key] ?? {
      label: key ? key.replace(/_/g, " ") : "Report",
      tone: "neutral" as BadgeTone,
      hint: "Edition status reported by the report engine.",
    }
  );
}

export interface ReportTypeMeta {
  short: string;
  label: string;
  slot: string;
  time: string;
  tone: BadgeTone;
  blurb: string;
}

const TYPE_META: Record<string, ReportTypeMeta> = {
  MORNING: {
    short: "8AM",
    label: "8AM Pre-Market",
    slot: "08:30 IST Pre-Market",
    time: "08:30 IST",
    tone: "brand",
    blurb: "Overnight global cues, prior-session levels, sector map and the day's calendar before the bell.",
  },
  PRELIM: {
    short: "Preliminary",
    label: "Post-Market Preliminary",
    slot: "16:15 IST Preliminary",
    time: "16:15 IST",
    tone: "info",
    blurb: "First post-close read. Inputs not yet published by NSE are marked Pending Update, never estimated.",
  },
  FINAL: {
    short: "Full Day",
    label: "Full Day Report",
    slot: "20:00 IST Full Day",
    time: "20:00 IST",
    tone: "plum",
    blurb: "End-of-day edition verified against stored NSE EOD, breadth, sector metrics and flows.",
  },
  WEEKLY: {
    short: "Weekly",
    label: "Weekly Wrap",
    slot: "Weekly Wrap",
    time: "Sat 09:00 IST",
    tone: "plum",
    blurb: "The week in review: index moves, breadth, sector rotation, flows and the week ahead.",
  },
};

/** Product edition aliases (?type=8am|full-day|weekly) -> stored report_type. */
export const EDITION_ALIASES: Record<string, string> = {
  "8am": "MORNING",
  morning: "MORNING",
  prelim: "PRELIM",
  "full-day": "FINAL",
  fullday: "FINAL",
  final: "FINAL",
  weekly: "WEEKLY",
};

export function resolveEditionType(value: string | null | undefined): string | null {
  if (!value) return null;
  return EDITION_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function reportTypeMeta(type: string | null | undefined): ReportTypeMeta {
  const key = (type ?? "").toUpperCase();
  return (
    TYPE_META[key] ?? {
      short: key || "Edition",
      label: key || "Edition",
      slot: key || "Edition",
      time: "IST",
      tone: "neutral" as BadgeTone,
      blurb: "AlphaDesk automated report edition.",
    }
  );
}

const IST = "Asia/Kolkata";

/** "2026-12-24" -> "Thursday, 24 December 2026" (no timezone drift for date-only strings). */
export function fmtReportDate(iso: string | null | undefined, opts?: { weekday?: boolean; short?: boolean }): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return iso;
  const weekday = opts?.weekday ?? true;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: IST,
      ...(weekday ? { weekday: "long" as const } : {}),
      day: "numeric",
      month: opts?.short ? ("short" as const) : ("long" as const),
      year: "numeric",
    }).format(d);
  } catch {
    return iso;
  }
}

/** "2026-12-24" -> "24 Dec" / "24 Dec 2026". */
export function fmtReportDay(iso: string | null | undefined, withYear = false): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" as const } : {}),
  }).format(d);
}

/** ISO timestamp from Postgres (already offset +05:30) -> "24 Dec 2026, 20:00 IST". */
export function fmtReportStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${date}, ${time} IST`;
}

/** Headline timestamps arrive as ISO or RFC-822 strings; show a tidy IST stamp when parseable. */
export function fmtHeadlineTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.trim().slice(0, 40);
  const text = new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${text} IST`;
}
