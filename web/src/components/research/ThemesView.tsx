"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cn, fmtDateIN, fmtIstStamp } from "@/lib/format";
import {
  fmtInrPrice,
  signedTone,
  type StudySnapshotMeta,
  type ThemeHolding,
  type ThemeView,
} from "@/lib/research";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout, EmptyState } from "@/components/ui/StateViews";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

const PERIODS: Array<{ key: "ytd" | "y1" | "y3" | "y5"; label: string; hint: string }> = [
  { key: "ytd", label: "YTD", hint: "From 31 Dec of the prior year" },
  { key: "y1", label: "1 year", hint: "From the same date one year earlier" },
  { key: "y3", label: "3 years", hint: "From the same date three years earlier" },
  { key: "y5", label: "5 years", hint: "From the same date five years earlier" },
];

const HOLDING_METRICS: Array<{ key: "ytd_pct" | "y1_pct" | "y3_pct" | "y5_pct"; label: string; baseKey: string }> = [
  { key: "ytd_pct", label: "YTD", baseKey: "ytd_base_date" },
  { key: "y1_pct", label: "1Y", baseKey: "y1_base_date" },
  { key: "y3_pct", label: "3Y", baseKey: "y3_base_date" },
  { key: "y5_pct", label: "5Y", baseKey: "y5_base_date" },
];

function ReturnCell({ n }: { n: number | null | undefined }) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return <span className="text-subtle">—</span>;
  const v = Number(n);
  return (
    <span className={cn("font-medium tabular-nums", v > 0 ? "text-pos" : v < 0 ? "text-neg" : "text-ink")}>
      {v > 0 ? "+" : ""}
      {v.toFixed(1)}%
    </span>
  );
}

function sortHoldings(holdings: ThemeHolding[]): ThemeHolding[] {
  return [...holdings].sort((a, b) => {
    const av = a.y1_pct;
    const bv = b.y1_pct;
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    return bv - av;
  });
}

function HoldingsTable({ holdings }: { holdings: ThemeHolding[] }) {
  const sorted = useMemo(() => sortHoldings(holdings), [holdings]);
  if (sorted.length === 0) {
    return <p className="px-5 py-6 text-xs text-muted">No computed holdings for this basket.</p>;
  }
  return (
    <div className="thin-scroll overflow-x-auto">
      <table className="w-full min-w-[860px] border-collapse">
        <thead>
          <tr className="border-b border-line">
            <th className={TH}>#</th>
            <th className={TH}>Stock</th>
            <th className={TH}>Sector</th>
            <th className={cn(TH, "text-right")}>Latest close</th>
            {HOLDING_METRICS.map((m) => (
              <th key={m.key} className={cn(TH, "text-right")}>
                {m.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((h, i) => (
            <tr key={h.symbol} className="border-b border-line/60 last:border-0 hover:bg-surface-muted/40">
              <td className="px-3 py-2 text-[11px] tabular-nums text-subtle">{i + 1}</td>
              <td className="px-3 py-2">
                <div className="flex items-baseline gap-1.5">
                  {h.available === false ? (
                    <span className="font-mono text-[12px] font-semibold text-muted">{h.symbol}</span>
                  ) : (
                    <Link
                      href={`/stocks/${encodeURIComponent(h.symbol)}`}
                      className="font-mono text-[12px] font-semibold text-ink hover:text-brand"
                    >
                      {h.symbol}
                    </Link>
                  )}
                  <span className="max-w-[200px] truncate text-[11px] text-muted" title={h.company_name ?? h.symbol}>
                    {h.company_name ?? h.symbol}
                  </span>
                </div>
              </td>
              <td className="px-3 py-2 text-[11px] text-muted">
                {h.sector && h.sector !== "Unclassified" ? h.sector : "—"}
              </td>
              <td className="px-3 py-2 text-right">
                {h.available === false ? (
                  <span className="text-[11px] text-subtle">{h.missing_reason ?? "Pending Update"}</span>
                ) : (
                  <>
                    <div className="text-[12px] font-medium tabular-nums text-ink">{fmtInrPrice(h.latest_close)}</div>
                    <div className="text-[10.5px] text-subtle">{h.latest_date ? fmtDateIN(h.latest_date) : "—"}</div>
                  </>
                )}
              </td>
              {HOLDING_METRICS.map((m) => {
                const base = (h as unknown as Record<string, unknown>)[m.baseKey];
                return (
                  <td key={m.key} className="px-3 py-2 text-right">
                    {h.available === false ? (
                      <span className="text-subtle">—</span>
                    ) : (
                      <span title={base ? `Base: ${fmtDateIN(String(base))}` : "Not enough history for this period"}>
                        <ReturnCell n={h[m.key]} />
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SelectedTheme({ theme, meta }: { theme: ThemeView; meta: StudySnapshotMeta | null }) {
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    if (!window.confirm(`Remove the custom theme "${theme.name}" and its computed snapshot?`)) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/research/themes/${encodeURIComponent(theme.slug)}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not remove the theme.");
      // Full navigation guarantees the deleted basket and its snapshot disappear from the server render.
      window.location.assign("/market-data?tab=themes");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not remove the theme.");
    } finally {
      setDeleting(false);
    }
  }

  const payload = theme.payload;
  const periods = payload?.periods ?? {};
  const computedAt = theme.generatedAt ? fmtIstStamp(theme.generatedAt) : null;
  const leaders = payload?.leaders ?? [];
  const laggards = payload?.laggards ?? [];

  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
                {theme.isPreset ? "Editorial preset basket" : "Custom basket"}
              </span>
              {theme.isPreset ? <Badge tone="neutral">Preset</Badge> : <Badge tone="plum">Custom</Badge>}
              {theme.computed ? <Badge tone="brand">Calculated · study_v1.0</Badge> : <FreshnessBadge status="Pending Update" />}
            </div>
            <h2 className="mt-2 font-serif text-[30px] leading-tight tracking-tight text-ink">{theme.name}</h2>
            {theme.description && <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{theme.description}</p>}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {theme.symbols.map((s) => (
                <Link
                  key={s}
                  href={`/stocks/${encodeURIComponent(s)}`}
                  className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                >
                  {s}
                </Link>
              ))}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
            {theme.computed && theme.asOfDate && (
              <div className="text-right text-[11px] leading-relaxed text-subtle">
                Snapshot as of <span className="font-medium text-ink">{fmtDateIN(theme.asOfDate)}</span>
                {computedAt && (
                  <>
                    <br />
                    Computed {computedAt}
                  </>
                )}
                {meta?.methodology_version && (
                  <>
                    <br />
                    <span className="font-mono text-[10px]">{meta.methodology_version}</span>
                  </>
                )}
              </div>
            )}
            {!theme.isPreset && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:border-neg/40 hover:text-neg disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                {deleting ? "Removing…" : "Remove custom theme"}
              </button>
            )}
            {deleteError && <div className="max-w-[240px] text-[11px] text-neg">{deleteError}</div>}
          </div>
        </div>

        {!theme.computed ? (
          <div className="px-5 py-6">
            <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-warn/40 bg-warn-soft/50 p-4">
              <div className="flex items-start gap-2.5">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-ink">Waiting for the next study run on the Mac</div>
                  <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-muted">
                    The basket is saved with {theme.symbols.length} symbol{theme.symbols.length === 1 ? "" : "s"}, but its
                    equal-weight returns are computed from the 20-year local Parquet archive by the DuckDB runner.
                    Nothing is estimated in the browser. Run{" "}
                    <code className="rounded bg-surface px-1 py-0.5 text-[11px] text-ink">.venv/bin/alphadesk run-studies --skip-multibaggers --skip-comebacks --skip-data-points</code>{" "}
                    on the Mac, then reload this page.
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 px-5 py-4 lg:grid-cols-4">
              {PERIODS.map((p) => {
                const stat = periods[p.key];
                const ret = stat?.return_pct ?? null;
                const coverage = stat?.coverage ?? 0;
                const total = stat?.total ?? theme.symbols.length;
                return (
                  <StatTile
                    key={p.key}
                    label={`${p.label} · equal-weight return`}
                    value={
                      ret === null ? (
                        <span className="text-subtle">—</span>
                      ) : (
                        `${ret > 0 ? "+" : ""}${ret.toFixed(2)}%`
                      )
                    }
                    tone={signedTone(ret) === "pos" ? "pos" : signedTone(ret) === "neg" ? "neg" : "neutral"}
                    sub={`${coverage} of ${total} symbols have history · ${p.hint.toLowerCase()}`}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-5 py-3 text-[11px] text-muted">
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="font-semibold uppercase tracking-[0.1em] text-subtle">1Y leaders</span>
                {leaders.length === 0
                  ? "—"
                  : leaders.map((l) => (
                      <span key={l.symbol} className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5">
                        <span className="font-mono text-ink">{l.symbol}</span>{" "}
                        <ReturnCell n={l.y1_pct} />
                      </span>
                    ))}
              </span>
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="font-semibold uppercase tracking-[0.1em] text-subtle">1Y laggards</span>
                {laggards.length === 0
                  ? "—"
                  : laggards.map((l) => (
                      <span key={l.symbol} className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5">
                        <span className="font-mono text-ink">{l.symbol}</span>{" "}
                        <ReturnCell n={l.y1_pct} />
                      </span>
                    ))}
              </span>
            </div>
          </>
        )}
      </Panel>

      {theme.computed && (
        <Panel>
          <PanelHeader
            eyebrow="Constituents"
            title="Holdings & period price returns"
            subtitle="Equal weight — each available symbol contributes the same weight, with no rebalancing. Returns are split/bonus-adjusted price returns; dividends, costs, taxes and liquidity are excluded. Sorted by 1-year return. Hover a return to see the base date."
            right={<span className="text-[11px] text-subtle">{theme.holdings.length} holdings stored</span>}
          />
          <HoldingsTable holdings={theme.holdings} />
        </Panel>
      )}

      {theme.isPreset && (
        <Callout tone="neutral" title="About preset baskets">
          These groups are an editorial curation of listed Indian companies with shared exposure (defence, power,
          IT services, EV &amp; mobility, pharma, consumer). They are not NSE indices, not model portfolios and not
          recommendations — a list is included so you can study a theme, and every return is reproducible from the
          archive.
        </Callout>
      )}
    </div>
  );
}

function CustomThemeForm() {
  const [name, setName] = useState("");
  const [symbols, setSymbols] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/research/themes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, symbols, description }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        slug?: string;
        updated?: boolean;
        symbols?: string[];
      };
      if (!res.ok || !body.slug) throw new Error(body.error ?? "Could not save the theme.");
      setSuccess(
        `${body.updated ? "Updated" : "Saved"} "${name.trim()}" (${body.symbols?.length ?? 0} symbols). ` +
          "Returns stay Pending Update until the study runner recomputes on the Mac.",
      );
      setName("");
      setSymbols("");
      setDescription("");
      // Full navigation guarantees the server list and the newly saved (pending) theme are loaded fresh.
      window.location.assign(`/market-data?tab=themes&theme=${encodeURIComponent(body.slug)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the theme.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <PanelHeader
        eyebrow="Curate"
        title="Create or replace a custom theme"
        subtitle="Type a name and comma-separated NSE symbols. The basket is stored immediately in theme_baskets; its returns are computed only from the local archive by `alphadesk run-studies` on the Mac, so a newly saved theme honestly shows Pending Update until then. Re-using an existing custom name replaces that basket and clears its old snapshot."
        right={<Badge tone="plum">Custom basket</Badge>}
      />
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-2">
        <label className="block">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Theme name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Data Centre & Power"
            maxLength={60}
            required
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-brand/50"
          />
        </label>
        <label className="block">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">NSE symbols (2–30)</span>
          <input
            value={symbols}
            onChange={(e) => setSymbols(e.target.value)}
            placeholder="POWERGRID, NTPC, TATAPOWER, JSWENERGY"
            required
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 font-mono text-[12.5px] text-ink outline-none placeholder:text-subtle focus:border-brand/50"
          />
        </label>
        <label className="block md:col-span-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">Description (optional)</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Why these companies belong together"
            maxLength={400}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-brand/50"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {busy ? "Saving…" : "Save custom theme"}
          </button>
          <span className="text-[11px] text-subtle">Symbols are validated against the active NSE stock master.</span>
        </div>
        {error && (
          <div className="rounded-lg border border-neg/30 bg-neg-soft px-3 py-2 text-[12px] text-neg md:col-span-2" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-[12px] text-ink md:col-span-2" role="status">
            {success}
          </div>
        )}
      </form>
    </Panel>
  );
}

export function ThemesView({
  themes,
  selectedSlug,
  meta,
}: {
  themes: ThemeView[];
  selectedSlug: string | null;
  meta: StudySnapshotMeta | null;
}) {
  const selected =
    themes.find((t) => t.slug === selectedSlug) ??
    themes.find((t) => t.computed) ??
    themes[0] ??
    null;

  return (
    <div className="space-y-5">
      <Callout tone="brand" icon={<Layers className="h-4 w-4" />} title="What is a thematic basket here?">
        An equal-weight group of listed companies chosen to study a shared theme. Returns are simple price
        returns from the 20-year archive (no rebalancing, dividends, costs or liquidity). Preset baskets are
        editorial groupings — not NSE indices, not recommendations. New custom baskets save instantly and show{" "}
        <span className="font-medium text-ink">Pending Update</span> until the DuckDB runner recomputes the
        snapshot on the Mac.
      </Callout>

      {themes.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title="No thematic baskets yet"
            message={
              <>
                Run <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">alphadesk run-studies</code> on the Mac to seed the
                six preset baskets, or create a custom one below.
              </>
            }
          />
        </Panel>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-subtle">Presets</span>
            {themes
              .filter((t) => t.isPreset)
              .map((t) => (
                <ThemeChip key={t.slug} theme={t} active={selected?.slug === t.slug} />
              ))}
          </div>
          {themes.some((t) => !t.isPreset) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-subtle">Custom</span>
              {themes
                .filter((t) => !t.isPreset)
                .map((t) => (
                  <ThemeChip key={t.slug} theme={t} active={selected?.slug === t.slug} />
                ))}
            </div>
          )}
          <div className="text-[11px] text-subtle">
            {themes.filter((t) => t.computed).length} of {themes.length} baskets have a computed snapshot
            {meta?.generated_at ? ` · last computed ${fmtIstStamp(meta.generated_at)}` : ""}.
          </div>
        </div>
      )}

      {selected && <SelectedTheme key={selected.slug} theme={selected} meta={meta} />}

      <CustomThemeForm />
    </div>
  );
}

function ThemeChip({ theme, active }: { theme: ThemeView; active: boolean }) {
  return (
    <Link
      href={`/market-data?tab=themes&theme=${encodeURIComponent(theme.slug)}`}
      title={theme.computed ? `${theme.name} · snapshot ${theme.asOfDate ?? ""}` : `${theme.name} · Pending Update`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
        active
          ? "border-brand/40 bg-brand-soft text-ink"
          : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
      )}
    >
      {theme.name}
      <span
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          theme.computed ? "bg-pos" : "bg-warn",
        )}
        aria-label={theme.computed ? "computed" : "pending update"}
      />
      {!theme.isPreset && <ArrowUpRight className="h-3 w-3 text-subtle" aria-hidden />}
    </Link>
  );
}
