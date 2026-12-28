"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { cn, fmtNum } from "@/lib/format";

interface SearchResult {
  symbol: string;
  company_name: string;
  series: string;
  sector_name: string | null;
  latest_close: number | string | null;
  latest_date: string | null;
}

export function SymbolPicker({
  placeholder = "Search symbol or company — e.g. RELIANCE, Infosys…",
  autoFocus = false,
  className,
  compact = false,
}: {
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  compact?: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 1) {
      setResults([]);
      setLoading(false);
      return;
    }
    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        const data = (await res.json()) as { results?: SearchResult[] };
        setResults(Array.isArray(data.results) ? data.results : []);
        setActive(0);
      } catch {
        /* aborted or offline — keep previous list */
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const onDoc = (ev: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  return (
    <div ref={boxRef} className={cn("relative w-full", compact ? "max-w-xs" : "max-w-xl", className)}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
        <input
          type="search"
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && results[active]) {
              window.location.href = `/stocks?symbol=${encodeURIComponent(results[active].symbol)}`;
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          aria-label="Search for a stock"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="symbol-picker-list"
          className={cn(
            "focus-ring w-full rounded-full border border-line bg-surface pl-9 pr-8 text-ink placeholder:text-subtle shadow-sm",
            compact ? "py-1.5 text-[12px]" : "py-2.5 text-[13px]",
          )}
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQ("");
              setResults([]);
            }}
            className="focus-ring absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-subtle hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && q.trim().length > 0 && (
        <div
          id="symbol-picker-list"
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        >
          {loading && results.length === 0 ? (
            <div className="px-4 py-3 text-[12px] text-muted">Searching…</div>
          ) : results.length === 0 ? (
            <div className="px-4 py-3 text-[12px] text-muted">
              No stored stock matches “{q.trim()}”. Try a symbol like <span className="font-medium text-ink">TCS</span> or a
              company name.
            </div>
          ) : (
            <ul className="thin-scroll max-h-[320px] overflow-y-auto py-1">
              {results.map((r, i) => (
                <li key={r.symbol} role="option" aria-selected={i === active}>
                  <Link
                    href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                    onClick={() => setOpen(false)}
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      "flex items-center justify-between gap-3 px-3.5 py-2 transition-colors",
                      i === active ? "bg-surface-muted" : "hover:bg-surface-2",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold text-ink">{r.symbol}</span>
                      <span className="block truncate text-[11px] text-muted">{r.company_name}</span>
                    </span>
                    <span className="shrink-0 text-right text-[11px] text-muted">
                      {r.latest_close !== null ? (
                        <span className="block tabular-nums text-ink">₹{fmtNum(Number(r.latest_close), 2)}</span>
                      ) : null}
                      <span className="block text-[10px] text-subtle">{r.sector_name ?? r.series}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
