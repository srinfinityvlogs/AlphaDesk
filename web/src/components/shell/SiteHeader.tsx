"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_ITEMS } from "@/lib/nav";
import { cn } from "@/lib/format";
import { MarketStatusPill } from "./MarketStatusPill";
import { ThemeToggle } from "./ThemeToggle";
import { SymbolSearch } from "./SymbolSearch";

function LogoMark() {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-ink text-bg">
      <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
        <rect x="3" y="13" width="3.6" height="8" rx="1" fill="currentColor" opacity="0.5" />
        <rect x="8.2" y="9.5" width="3.6" height="11.5" rx="1" fill="currentColor" opacity="0.75" />
        <rect x="13.4" y="6" width="3.6" height="15" rx="1" fill="var(--brand)" />
        <rect x="18.6" y="2.5" width="2.4" height="18.5" rx="1" fill="currentColor" opacity="0.35" />
      </svg>
    </span>
  );
}

export function SiteHeader() {
  const pathname = usePathname() ?? "/";

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <header className="no-print sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur-xl supports-[backdrop-filter]:bg-bg/70">
      <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="focus-ring flex items-center gap-2.5 rounded-lg" aria-label="AlphaDesk home">
          <LogoMark />
          <span className="flex flex-col leading-none">
            <span className="font-serif text-[25px] tracking-tight text-ink">AlphaDesk</span>
            <span className="mt-1 hidden text-[9px] font-semibold uppercase tracking-[0.2em] text-subtle sm:block">
              Indian equity · research
            </span>
          </span>
        </Link>

        <div className="mx-auto hidden w-full max-w-md flex-1 justify-center md:flex">
          <SymbolSearch />
        </div>

        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <MarketStatusPill />
          <ThemeToggle />
        </div>
      </div>

      <div className="border-t border-line px-4 py-2 sm:px-6 md:hidden">
        <SymbolSearch />
      </div>

      <nav aria-label="Primary" className="border-t border-line">
        <div className="no-scrollbar mx-auto flex max-w-[1320px] items-center gap-1 overflow-x-auto px-3 py-2 sm:px-5 lg:px-7">
          {NAV_ITEMS.map((item) => {
            const active = item.active && isActive(item.href);
            const phase = item.phase ? `P${item.phase.replace(/^P/i, "")}` : null;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={
                  item.active
                    ? item.label
                    : `${item.label} — Planned for Phase ${item.phase?.replace(/^P/i, "") ?? ""}`
                }
                title={item.active ? item.label : `Planned — Phase ${item.phase?.replace(/^P/i, "") ?? ""}`}
                className={cn(
                  "focus-ring flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition-colors",
                  active
                    ? "bg-ink font-medium text-bg"
                    : item.active
                      ? "text-muted hover:bg-surface-muted hover:text-ink"
                      : "text-subtle hover:bg-surface-muted/70 hover:text-muted",
                )}
              >
                {item.label}
                {phase && !item.active && (
                  <span className="text-[10px] font-medium tracking-wide text-subtle/80">
                    · {phase}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
