"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { cn, fmtNum } from "@/lib/format";

interface SearchResult {
  symbol: string;
  company_name: string;
  series: string;
  amfi_category: string | null;
  sector_name: string | null;
  latest_close: number | null;
  latest_date: string | null;
}

export function SymbolSearch({ autoFocus = false }: { autoFocus?: boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults([]);
      setLoading(false);
      setError(false);
      setActiveIdx(-1);
      return;
    }
    setLoading(true);
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, {
          signal: ctrl.signal,
          cache: "no-store",
        });
        if (!res.ok) {
          setError(true);
          setResults([]);
        } else {
          const json = (await res.json()) as { results?: SearchResult[] };
          setResults(json.results ?? []);
          setError(false);
          setActiveIdx(-1);
        }
        setOpen(true);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError(true);
          setResults([]);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  const go = (symbol: string) => {
    setOpen(false);
    setQ("");
    setResults([]);
    inputRef.current?.blur();
    router.push(`/stocks?symbol=${encodeURIComponent(symbol)}`);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? results.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = results[activeIdx] ?? results[0];
      if (pick) go(pick.symbol);
    }
  };

  const showPanel = open && q.trim().length > 0;

  return (
    <div ref={wrapRef} className="relative w-full">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
          aria-hidden
        />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => {
            if (q.trim()) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          type="text"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="symbol-search-results"
          aria-autocomplete="list"
          aria-label="Search stocks by symbol or company name"
          placeholder="Search a stock — e.g. RELIANCE, TCS"
          autoComplete="off"
          autoFocus={autoFocus}
          spellCheck={false}
          className="focus-ring w-full rounded-full border border-line bg-surface py-2 pl-9 pr-14 text-[13px] text-ink placeholder:text-subtle transition-colors hover:border-line-strong"
        />
        {q.trim().length === 0 ? (
          <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-subtle sm:block">
            ⌘K
          </kbd>
        ) : loading ? (
          <Loader2
            className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-subtle"
            aria-hidden
          />
        ) : null}
      </div>

      {showPanel && (
        <div
          id="symbol-search-results"
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl shadow-black/10 dark:shadow-black/50"
        >
          {error ? (
            <div className="px-4 py-3 text-xs text-muted">
              Search is unavailable right now. Check that Postgres is connected and initialized.
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="px-4 py-3 text-xs text-muted">
              No stock matches “{q.trim()}” in the equity master.
            </div>
          ) : (
            <ul className="max-h-[340px] overflow-y-auto py-1.5">
              {results.map((r, i) => (
                <li key={r.symbol} role="option" aria-selected={i === activeIdx}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(i)}
                    onClick={() => go(r.symbol)}
                    className={cn(
                      "flex w-full items-center gap-3 px-3.5 py-2 text-left transition-colors",
                      i === activeIdx ? "bg-surface-muted" : "hover:bg-surface-muted",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-baseline gap-2">
                        <span className="text-[13px] font-semibold tracking-wide text-ink">
                          {r.symbol}
                        </span>
                        <span className="rounded border border-line px-1 text-[9px] font-medium uppercase text-subtle">
                          {r.series}
                        </span>
                      </span>
                      <span className="truncate text-[11px] text-muted">{r.company_name}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className="tabular-nums text-[12px] font-medium text-ink">
                        {r.latest_close !== null ? `₹${fmtNum(r.latest_close)}` : "—"}
                      </span>
                      <span className="text-[10px] text-subtle">
                        {r.sector_name ?? r.amfi_category ?? "Unclassified"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-line bg-surface-2 px-3.5 py-2 text-[10px] text-subtle">
            ↑↓ to browse · Enter to open the stock card · Esc to close
          </div>
        </div>
      )}
    </div>
  );
}
