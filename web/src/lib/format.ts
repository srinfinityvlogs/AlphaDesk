export function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return Number(val).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtInt(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return Math.round(Number(val)).toLocaleString("en-IN");
}

export function fmtPct(val: number | null | undefined, digits = 2, signed = true): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Number(val);
  const sign = signed && n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}

export function fmtDateIN(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

export function fmtDateShortIN(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
  }).format(d);
}

export function fmtDateTimeIST(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " IST"
  );
}

export function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val);
  return s.slice(0, 10);
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Format an already-IST timestamp string ("2026-12-23 21:58:36") as "23 Dec, 21:58 IST". */
export function fmtIstStamp(stamp: string | null | undefined, withSeconds = false): string {
  if (!stamp) return "—";
  const m = String(stamp).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return String(stamp);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months[Number(m[2]) - 1] ?? m[2];
  const time = withSeconds && m[6] ? `${m[4]}:${m[5]}:${m[6]}` : `${m[4]}:${m[5]}`;
  return `${Number(m[3])} ${mon} ${m[1]}, ${time} IST`;
}

/** Compact Indian-format count: 12,34,567 -> "12.35 L", 2,45,67,890 -> "2.46 Cr". */
export function fmtIndianCompact(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Number(val);
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${(n / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr`;
  if (abs >= 1e5) return `${(n / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 2 })} L`;
  if (abs >= 1e3) return `${(n / 1e3).toLocaleString("en-IN", { maximumFractionDigits: 1 })} K`;
  return fmtInt(n);
}

export function fmtCr(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  return `₹${Number(val).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })} Cr`;
}

export function fmtSignedInt(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Math.round(Number(val));
  return `${n > 0 ? "+" : ""}${n.toLocaleString("en-IN")}`;
}

export function fmtRatio(num: number, den: number, digits = 2): string {
  if (!Number.isFinite(num) || !Number.isFinite(den)) return "—";
  if (den === 0) return num === 0 ? "—" : "no declines";
  return `${(num / den).toFixed(digits)}×`;
}

export function fmtPp(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Number(val);
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)} pp`;
}
