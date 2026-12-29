"use client";

import { useEffect, useState } from "react";
import { Check, Download, Minus, Moon, Plus, Printer, Share2, Sun } from "lucide-react";
import { cn } from "@/lib/format";

const FONT_STEPS = [0.9, 1, 1.1, 1.22, 1.36];
const DEFAULT_FONT_INDEX = 1;
const SCALE_KEY = "alphadesk-report-scale";
const THEME_KEY = "alphadesk-theme";

/**
 * Reader controls: White/Black theme, A−/A+ article text size and Print / Save PDF.
 * Theme shares the global `alphadesk-theme` preference; text size is stored separately.
 */
export function ReportReaderControls({
  reportId,
  title,
}: {
  reportId?: number;
  title?: string;
}) {
  const [dark, setDark] = useState(false);
  const [shared, setShared] = useState(false);

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: title ?? "AlphaDesk report", url });
        return;
      }
      throw new Error("no native share");
    } catch {
      try {
        await navigator.clipboard.writeText(url);
        setShared(true);
        setTimeout(() => setShared(false), 2000);
      } catch {
        // clipboard unavailable; link is in the address bar
      }
    }
  };
  const [fontIndex, setFontIndex] = useState(DEFAULT_FONT_INDEX);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    try {
      const raw = localStorage.getItem(SCALE_KEY);
      const saved = raw === null ? NaN : Number(raw);
      if (Number.isInteger(saved) && saved >= 0 && saved < FONT_STEPS.length) {
        setFontIndex(saved);
        document.documentElement.style.setProperty("--reader-scale", String(FONT_STEPS[saved]));
      } else {
        document.documentElement.style.setProperty("--reader-scale", String(FONT_STEPS[DEFAULT_FONT_INDEX]));
      }
    } catch {
      // ignore storage restrictions
    }
    setReady(true);
  }, []);

  const applyTheme = (nextDark: boolean) => {
    setDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    try {
      localStorage.setItem(THEME_KEY, nextDark ? "dark" : "light");
    } catch {
      // ignore storage restrictions
    }
  };

  const applyFont = (next: number) => {
    const clamped = Math.max(0, Math.min(FONT_STEPS.length - 1, next));
    setFontIndex(clamped);
    document.documentElement.style.setProperty("--reader-scale", String(FONT_STEPS[clamped]));
    try {
      localStorage.setItem(SCALE_KEY, String(clamped));
    } catch {
      // ignore storage restrictions
    }
  };

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2">
      {/* White / Black */}
      <div
        role="group"
        aria-label="Reader theme"
        className="inline-flex items-center rounded-full border border-line bg-surface p-0.5"
      >
        <button
          type="button"
          onClick={() => applyTheme(false)}
          aria-pressed={ready && !dark}
          className={cn(
            "focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors",
            ready && !dark ? "bg-ink text-bg" : "text-muted hover:text-ink",
          )}
        >
          <Sun className="h-3.5 w-3.5" aria-hidden />
          White
        </button>
        <button
          type="button"
          onClick={() => applyTheme(true)}
          aria-pressed={ready && dark}
          className={cn(
            "focus-ring inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors",
            ready && dark ? "bg-ink text-bg" : "text-muted hover:text-ink",
          )}
        >
          <Moon className="h-3.5 w-3.5" aria-hidden />
          Black
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Text size */}
        <div
          role="group"
          aria-label="Article text size"
          className="inline-flex items-center rounded-full border border-line bg-surface p-0.5"
        >
          <button
            type="button"
            onClick={() => applyFont(fontIndex - 1)}
            disabled={ready && fontIndex <= 0}
            aria-label="Decrease article text size"
            title="Decrease text size"
            className="focus-ring flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <span className="text-[11px] font-semibold">A</span>
            <Minus className="h-2.5 w-2.5" aria-hidden />
          </button>
          <span className="w-11 text-center text-[11px] font-medium tabular-nums text-muted" aria-live="polite">
            {Math.round(FONT_STEPS[fontIndex] * 100)}%
          </span>
          <button
            type="button"
            onClick={() => applyFont(fontIndex + 1)}
            disabled={ready && fontIndex >= FONT_STEPS.length - 1}
            aria-label="Increase article text size"
            title="Increase text size"
            className="focus-ring flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <span className="text-[13px] font-semibold">A</span>
            <Plus className="h-2.5 w-2.5" aria-hidden />
          </button>
        </div>

        {/* Print / PDF */}
        <button
          type="button"
          onClick={() => window.print()}
          className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-muted"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden />
          Print
        </button>
        {reportId !== undefined && (
          <a
            href={`/api/reports/${reportId}/pdf`}
            download
            className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-muted"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            PDF
          </a>
        )}
        <button
          type="button"
          onClick={share}
          className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-muted"
        >
          {shared ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Share2 className="h-3.5 w-3.5" aria-hidden />}
          {shared ? "Link copied" : "Share"}
        </button>
      </div>
    </div>
  );
}
