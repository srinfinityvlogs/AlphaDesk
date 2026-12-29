"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  BookOpen,
  CalendarDays,
  TrendingUp,
  Database,
  FileText,
  Filter,
  FlaskConical,
  HeartPulse,
  Home,
  Landmark,
  LayoutGrid,
  LineChart,
  Map,
  MoreHorizontal,
  Newspaper,
  Rocket,
  Settings2,
  Star,
  Waves,
  X,
  ArrowDown,
  ArrowUp,
  type LucideIcon,
} from "lucide-react";
import { NAV_ITEMS } from "@/lib/nav";
import { cn } from "@/lib/format";

/**
 * Mobile bottom "phone bar" (Wave C2): 4 user-chosen shortcuts + More.
 * Choice persists in localStorage (`alphadesk-phone-bar`, array of hrefs);
 * customise (choose 4 + reorder) inside the More sheet. Desktop unchanged —
 * the bar and sheet render only below the md breakpoint.
 */

const STORAGE_KEY = "alphadesk-phone-bar";
export const PHONE_BAR_DEFAULTS = ["/breadth", "/screeners", "/earnings", "/news"];
const SLOT_COUNT = 4;

const ICONS: Record<string, LucideIcon> = {
  "/": Home,
  "/breadth": Activity,
  "/sectors": LayoutGrid,
  "/stocks": TrendingUp,
  "/live-map": Map,
  "/portal": LineChart,
  "/watchlist": Star,
  "/journal": BookOpen,
  "/alerts": Bell,
  "/screeners": Filter,
  "/earnings": CalendarDays,
  "/ipos": Rocket,
  "/news": Newspaper,
  "/flows": Waves,
  "/reports": FileText,
  "/market-data": Database,
  "/studies": FlaskConical,
  "/data-sources": Landmark,
  "/data-health": HeartPulse,
};

const SHORT_LABELS: Record<string, string> = {
  "/": "Home",
  "/breadth": "Breadth",
  "/live-map": "Live Map",
  "/portal": "Portal",
  "/market-data": "Data",
  "/data-sources": "Sources",
  "/data-health": "Health",
};

function labelFor(href: string): string {
  return SHORT_LABELS[href] ?? NAV_ITEMS.find((i) => i.href === href)?.label ?? href;
}

function sanitize(raw: unknown): string[] {
  const valid = new Set(NAV_ITEMS.filter((i) => i.active).map((i) => i.href));
  const picked = Array.isArray(raw)
    ? raw.filter((h): h is string => typeof h === "string" && valid.has(h))
    : [];
  const unique = [...new Set(picked)];
  for (const d of PHONE_BAR_DEFAULTS) {
    if (unique.length >= SLOT_COUNT) break;
    if (!unique.includes(d)) unique.push(d);
  }
  return unique.slice(0, SLOT_COUNT);
}

export function PhoneBar() {
  const pathname = usePathname() ?? "/";
  const [slots, setSlots] = useState<string[]>(PHONE_BAR_DEFAULTS);
  const [moreOpen, setMoreOpen] = useState(false);
  const [customising, setCustomising] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setSlots(sanitize(JSON.parse(raw)));
    } catch {
      /* private mode / corrupt value: defaults stand */
    }
  }, []);

  useEffect(() => {
    setMoreOpen(false);
    setCustomising(false);
  }, [pathname]);

  const persist = (next: string[]) => {
    const clean = sanitize(next);
    setSlots(clean);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      /* storage unavailable: choice lasts for this session only */
    }
  };

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const moreActive = useMemo(
    () => !slots.some((h) => isActive(h)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slots, pathname],
  );

  const togglePick = (href: string) => {
    if (slots.includes(href)) {
      if (slots.length <= 1) return;
      persist(slots.filter((h) => h !== href));
    } else if (slots.length < SLOT_COUNT) {
      persist([...slots, href]);
    } else {
      // Full: replace the last slot so tapping always does something visible.
      persist([...slots.slice(0, SLOT_COUNT - 1), href]);
    }
  };

  const move = (index: number, dir: -1 | 1) => {
    const next = [...slots];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    persist(next);
  };

  return (
    <div className="no-print md:hidden">
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40"
          role="presentation"
          onClick={() => setMoreOpen(false)}
        />
      )}
      {moreOpen && (
        <div
          role="dialog"
          aria-label="All sections"
          className="fixed inset-x-0 bottom-0 z-50 max-h-[82vh] overflow-y-auto rounded-t-2xl border-t border-line bg-bg px-4 pb-24 pt-4 shadow-xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">
              {customising ? "Customise phone bar" : "All sections"}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCustomising((v) => !v)}
                aria-pressed={customising}
                className={cn(
                  "focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium",
                  customising
                    ? "border-brand/30 bg-brand-soft text-brand"
                    : "border-line bg-surface text-muted",
                )}
              >
                <Settings2 className="h-3.5 w-3.5" aria-hidden />
                {customising ? "Done" : "Customise"}
              </button>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="focus-ring inline-flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface text-muted"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>

          {customising ? (
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Your 4 shortcuts — reorder
                </p>
                <ol className="space-y-1.5">
                  {slots.map((href, i) => {
                    const Icon = ICONS[href] ?? LayoutGrid;
                    return (
                      <li
                        key={href}
                        className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2"
                      >
                        <span className="text-[11px] font-semibold text-subtle">{i + 1}</span>
                        <Icon className="h-4 w-4 text-brand" aria-hidden />
                        <span className="flex-1 text-[13px] font-medium text-ink">
                          {labelFor(href)}
                        </span>
                        <button
                          type="button"
                          onClick={() => move(i, -1)}
                          disabled={i === 0}
                          aria-label={`Move ${labelFor(href)} earlier`}
                          className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-muted disabled:opacity-40"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(i, 1)}
                          disabled={i === slots.length - 1}
                          aria-label={`Move ${labelFor(href)} later`}
                          className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-muted disabled:opacity-40"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Tap to choose (replaces last slot when full)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {NAV_ITEMS.filter((i) => i.active).map((item) => {
                    const picked = slots.includes(item.href);
                    return (
                      <button
                        key={item.href}
                        type="button"
                        onClick={() => togglePick(item.href)}
                        aria-pressed={picked}
                        className={cn(
                          "focus-ring rounded-full border px-3 py-1.5 text-[12px] font-medium",
                          picked
                            ? "border-brand/40 bg-brand-soft text-brand"
                            : "border-line bg-surface text-muted",
                        )}
                      >
                        {picked ? `${slots.indexOf(item.href) + 1} · ` : ""}
                        {labelFor(item.href)}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => persist(PHONE_BAR_DEFAULTS)}
                  className="focus-ring mt-3 text-[12px] font-medium text-brand"
                >
                  Reset to Breadth · Screeners · Earnings · News
                </button>
              </div>
            </div>
          ) : (
            <nav aria-label="All sections" className="grid grid-cols-3 gap-2">
              {NAV_ITEMS.filter((i) => i.active).map((item) => {
                const Icon = ICONS[item.href] ?? LayoutGrid;
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "focus-ring flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-center text-[12px] font-medium",
                      active
                        ? "border-brand/40 bg-brand-soft text-brand"
                        : "border-line bg-surface text-muted",
                    )}
                  >
                    <Icon className="h-5 w-5" aria-hidden />
                    {labelFor(item.href)}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
      )}

      <nav
        aria-label="Phone bar"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        <div className="grid grid-cols-5">
          {slots.map((href) => {
            const Icon = ICONS[href] ?? LayoutGrid;
            const active = isActive(href) && !moreOpen;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-ring flex flex-col items-center gap-0.5 py-2 text-[10.5px] font-medium",
                  active ? "text-brand" : "text-muted",
                )}
              >
                <Icon className="h-5 w-5" aria-hidden />
                {labelFor(href)}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            className={cn(
              "focus-ring flex flex-col items-center gap-0.5 py-2 text-[10.5px] font-medium",
              moreOpen || moreActive ? "text-brand" : "text-muted",
            )}
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden />
            More
          </button>
        </div>
      </nav>
    </div>
  );
}
