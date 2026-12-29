"use client";

import { useState } from "react";
import Link from "next/link";
import { BellPlus, X } from "lucide-react";
import { cn } from "@/lib/format";
import { AlertCreateForm } from "./AlertCreateForm";

/** "Set alert" button + inline form on the stock detail header. */
export function StockAlertButton({ symbol }: { symbol: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex flex-col items-start gap-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors",
          open
            ? "border-brand/30 bg-brand-soft text-brand"
            : "border-line bg-surface text-muted hover:border-brand/40 hover:text-ink",
        )}
      >
        {open ? <X className="h-3.5 w-3.5" aria-hidden /> : <BellPlus className="h-3.5 w-3.5" aria-hidden />}
        Set alert
      </button>
      {open && (
        <span className="block w-[min(92vw,560px)] rounded-xl border border-line bg-surface p-4 shadow-sm">
          <AlertCreateForm initialSymbol={symbol} lockSymbol />
          <Link
            href="/alerts"
            className="focus-ring mt-3 inline-block text-[12px] font-medium text-brand hover:text-brand-strong"
          >
            Manage all alerts →
          </Link>
        </span>
      )}
    </span>
  );
}
