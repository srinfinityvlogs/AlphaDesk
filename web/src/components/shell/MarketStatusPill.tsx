"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/format";

interface MarketStatus {
  isoDate: string;
  istTime: string;
  isTradingDay: boolean;
  status: string;
  tone: "open" | "pre" | "closed";
}

export function MarketStatusPill() {
  const [data, setData] = useState<MarketStatus | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/market-status", { cache: "no-store" });
        if (!res.ok) throw new Error("status request failed");
        const json = (await res.json()) as MarketStatus;
        if (alive) {
          setData(json);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      }
    };
    load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const tone = data?.tone ?? "closed";
  const dotClass =
    tone === "open" ? "bg-pos" : tone === "pre" ? "bg-warn" : failed ? "bg-neg" : "bg-subtle";
  const shortLabel = !data
    ? failed
      ? "Offline"
      : "…"
    : !data.isTradingDay
      ? "Holiday"
      : tone === "open"
        ? "Open"
        : tone === "pre"
          ? "Pre-open"
          : "Closed";
  const fullLabel = failed ? "Status unavailable" : data?.status ?? "Checking…";
  const tooltip = data
    ? `${data.status} · ${data.isoDate} · NSE trading calendar (Asia/Kolkata)`
    : "Checking NSE market status";

  return (
    <div
      title={tooltip}
      className="flex items-center gap-2 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-muted"
    >
      <span
        className={cn("h-2 w-2 shrink-0 rounded-full", dotClass, tone === "open" && !failed && "animate-pulse-dot")}
        aria-hidden
      />
      <span className="text-ink sm:hidden">{shortLabel}</span>
      <span className="hidden max-w-[180px] truncate text-ink sm:inline">{fullLabel}</span>
      <span className="h-3 w-px bg-line" aria-hidden />
      <span className="tabular-nums whitespace-nowrap">{data?.istTime ?? "--:--"} IST</span>
    </div>
  );
}
