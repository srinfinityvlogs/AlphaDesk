"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Star } from "lucide-react";
import { cn } from "@/lib/format";

/**
 * Star toggle on the stock detail header. Adds/removes the symbol in the personal watchlist
 * through /api/watchlist and refreshes the server-rendered page so the state stays honest.
 */
export function WatchlistToggle({
  symbol,
  initialInList,
}: {
  symbol: string;
  initialInList: boolean;
}) {
  const router = useRouter();
  const [inList, setInList] = useState(initialInList);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const res = inList
        ? await fetch(`/api/watchlist/${encodeURIComponent(symbol)}`, { method: "DELETE" })
        : await fetch("/api/watchlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbol }),
          });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not update the watchlist.");
      setInList(!inList);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the watchlist.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1 md:items-end">
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={inList}
        aria-label={inList ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
        title={inList ? "Remove from watchlist" : "Add to watchlist"}
        className={cn(
          "focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors disabled:opacity-60",
          inList
            ? "border-brand/30 bg-brand-soft text-brand hover:border-brand/50"
            : "border-line bg-surface text-muted hover:border-brand/40 hover:text-ink",
        )}
      >
        <Star className={cn("h-3.5 w-3.5", inList && "fill-current")} aria-hidden />
        {busy ? "Saving…" : inList ? "In watchlist" : "Add to watchlist"}
      </button>
      {error && (
        <span className="max-w-xs text-[11px] leading-snug text-neg" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
