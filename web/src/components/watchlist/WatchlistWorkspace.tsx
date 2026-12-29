"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  BookOpen,
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import {
  WATCHLIST_NOTE_MAX,
  summarizeWatchlist,
  type WatchlistRow,
} from "@/lib/watchlist";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { EmptyState } from "@/components/ui/StateViews";
import {
  BTN_ICON,
  BTN_ICON_DANGER,
  BTN_PRIMARY,
  ERROR_BOX,
  INPUT_CLASS,
  INPUT_MONO_CLASS,
  LABEL_CLASS,
} from "@/components/ui/form";
import { StageBadge } from "@/components/screeners/ScreenerResults";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

function ChangeCell({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return <span className="text-subtle">—</span>;
  }
  const v = Number(value);
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium tabular-nums", toneText(v))}>
      {v > 0 && <ArrowUpRight className="h-3 w-3" aria-hidden />}
      {v < 0 && <ArrowDownRight className="h-3 w-3" aria-hidden />}
      {fmtPct(v, 2)}
    </span>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Inline note editor                                                                       */
/* --------------------------------------------------------------------------------------- */

function NoteCell({
  item,
  onSaved,
}: {
  item: WatchlistRow;
  onSaved: (row: WatchlistRow) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (draft.trim().length > WATCHLIST_NOTE_MAX) {
      setError(`Note is too long (max ${WATCHLIST_NOTE_MAX} characters).`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/watchlist/${encodeURIComponent(item.symbol)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: draft.trim() ? draft : null }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; item?: WatchlistRow };
      if (!res.ok || !body.item) throw new Error(body.error ?? "Could not save the note.");
      onSaved(body.item);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-[180px] max-w-[280px] items-start gap-1.5">
        <span
          className={cn(
            "min-w-0 flex-1 whitespace-normal text-[11.5px] leading-snug",
            item.note ? "text-muted" : "text-subtle",
          )}
        >
          {item.note ?? "No note yet"}
        </span>
        <button
          type="button"
          onClick={() => {
            setDraft(item.note ?? "");
            setError(null);
            setEditing(true);
          }}
          className={BTN_ICON}
          aria-label={`Edit note for ${item.symbol}`}
          title="Edit note"
        >
          <Pencil className="h-3 w-3" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <div className="min-w-[220px] space-y-1.5 whitespace-normal">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={2}
        maxLength={WATCHLIST_NOTE_MAX}
        disabled={busy}
        placeholder="Why are you watching this?"
        className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-[11.5px] leading-snug text-ink outline-none placeholder:text-subtle focus:border-brand/50 disabled:opacity-60"
      />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className={cn(BTN_ICON, "text-pos hover:border-pos/40")}
          aria-label={`Save note for ${item.symbol}`}
          title="Save note"
        >
          <Check className="h-3.5 w-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
          disabled={busy}
          className={BTN_ICON}
          aria-label="Cancel note edit"
          title="Cancel"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
        <span className="text-[10px] text-subtle">{draft.trim().length}/{WATCHLIST_NOTE_MAX}</span>
      </div>
      {error && <span className="block text-[11px] leading-snug text-neg">{error}</span>}
    </div>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Workspace                                                                                */
/* --------------------------------------------------------------------------------------- */

export function WatchlistWorkspace({ initialItems }: { initialItems: WatchlistRow[] }) {
  const [items, setItems] = useState<WatchlistRow[]>(initialItems);
  const [symbol, setSymbol] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const summary = useMemo(() => summarizeWatchlist(items), [items]);

  async function addSymbol(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    if (!sym) {
      setAddError("Enter an NSE symbol, e.g. RELIANCE.");
      return;
    }
    setAdding(true);
    setAddError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: sym, note: note.trim() ? note : undefined }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        item?: WatchlistRow;
        created?: boolean;
      };
      if (!res.ok || !body.item) throw new Error(body.error ?? "Could not add the symbol.");
      const saved = body.item;
      setItems((prev) => {
        const without = prev.filter((p) => p.symbol !== saved.symbol);
        return body.created === false && prev.some((p) => p.symbol === saved.symbol)
          ? prev.map((p) => (p.symbol === saved.symbol ? saved : p))
          : [saved, ...without];
      });
      setNotice(
        body.created === false
          ? `${saved.symbol} was already on your watchlist${note.trim() ? " — note updated" : ""}.`
          : `Added ${saved.symbol} to your watchlist.`,
      );
      setSymbol("");
      setNote("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Could not add the symbol.");
    } finally {
      setAdding(false);
    }
  }

  async function removeSymbol(sym: string) {
    if (!window.confirm(`Remove ${sym} from your watchlist?`)) return;
    setRemoving(sym);
    setRemoveError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/watchlist/${encodeURIComponent(sym)}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not remove the symbol.");
      setItems((prev) => prev.filter((p) => p.symbol !== sym));
      setNotice(`Removed ${sym} from your watchlist.`);
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : "Could not remove the symbol.");
    } finally {
      setRemoving(null);
    }
  }

  function replaceItem(row: WatchlistRow) {
    setItems((prev) => prev.map((p) => (p.watchlist_id === row.watchlist_id ? row : p)));
    setNotice(`Note saved for ${row.symbol}.`);
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile
          label="Tracked symbols"
          value={fmtNum(summary.tracked, 0)}
          tone={summary.tracked > 0 ? "brand" : "neutral"}
          sub="Stored in watchlists · one row per symbol"
        />
        <StatTile
          label="Advancing today"
          value={summary.tracked > 0 ? fmtNum(summary.advancing, 0) : "—"}
          tone={summary.advancing > 0 ? "pos" : "neutral"}
          sub={
            summary.tracked > 0
              ? `${summary.declining} down · ${summary.unchanged} flat${summary.noQuote > 0 ? ` · ${summary.noQuote} without a quote` : ""}`
              : "Add a symbol to see its latest session move"
          }
        />
        <StatTile
          label="Average 1-day move"
          value={summary.avgChangePct !== null ? fmtPct(summary.avgChangePct, 2) : "—"}
          tone={
            summary.avgChangePct === null || summary.avgChangePct === 0
              ? "neutral"
              : summary.avgChangePct > 0
                ? "pos"
                : "neg"
          }
          sub="Equal-weighted across tracked symbols with a latest return"
        />
        <StatTile
          label="Stale / unpriced"
          value={fmtNum(summary.noQuote, 0)}
          tone={summary.noQuote > 0 ? "warn" : "neutral"}
          sub="Tracked symbols with no stored indicator yet (warm-up)"
        />
      </div>

      <Panel>
        <PanelHeader
          eyebrow="Personal workspace · watchlists"
          title="Add a stock to track"
          subtitle="Symbols must exist in the stored NSE equity master. You can also star any stock from its detail page."
        />
        <form onSubmit={addSymbol} className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-[200px_1fr_auto] md:items-end">
          <label className="block">
            <span className={LABEL_CLASS}>NSE symbol</span>
            <input
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              placeholder="e.g. RELIANCE"
              maxLength={24}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              disabled={adding}
              className={`${INPUT_MONO_CLASS} mt-1`}
            />
          </label>
          <label className="block">
            <span className={LABEL_CLASS}>Note (optional)</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why are you watching it?"
              maxLength={WATCHLIST_NOTE_MAX}
              disabled={adding}
              className={`${INPUT_CLASS} mt-1`}
            />
          </label>
          <button type="submit" disabled={adding} className={BTN_PRIMARY}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {adding ? "Adding…" : "Add to watchlist"}
          </button>
        </form>
        {(addError || removeError) && (
          <div className="px-5 pb-4">
            <div className={ERROR_BOX} role="alert">
              {addError ?? removeError}
            </div>
          </div>
        )}
        {notice && (
          <div className="px-5 pb-4" role="status">
            <div className="rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-[12px] leading-relaxed text-ink">
              {notice}
            </div>
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeader
          eyebrow="Watchlist"
          title="Tracked stocks"
          subtitle="Latest stored NSE EOD close and ind_v1.1 indicators for each tracked symbol. Nothing here is a live quote; a symbol shows “—” until a price and indicator session are stored."
          right={
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={items.length > 0 ? "brand" : "neutral"} dot>
                {items.length} tracked
              </Badge>
              <Link
                href="/stocks"
                className="focus-ring inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Browse stocks
              </Link>
              <Link
                href="/journal"
                className="focus-ring inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                Journal
              </Link>
            </div>
          }
        />
        {items.length === 0 ? (
          <EmptyState
            icon={Star}
            title="No stocks on your watchlist yet"
            message={
              <>
                Add a symbol above, or open any stock from{" "}
                <Link href="/stocks" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
                  Stocks
                </Link>{" "}
                or{" "}
                <Link href="/screeners" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
                  Screeners
                </Link>{" "}
                and press <span className="font-medium text-ink">Add to watchlist</span>. This list is stored in
                your Neon database, so it appears on every device and is included in local backups.
              </>
            }
          />
        ) : (
          <div className="thin-scroll overflow-x-auto px-5 py-2">
            <table className="w-full min-w-[1080px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Stock</th>
                  <th className={cn(TH, "text-right")}>Last close</th>
                  <th className={cn(TH, "text-right")}>1D</th>
                  <th className={cn(TH, "text-right")}>RSI-14</th>
                  <th className={cn(TH, "text-right")}>RS rank</th>
                  <th className={TH}>Stage</th>
                  <th className={TH}>Note</th>
                  <th className={TH}>Added</th>
                  <th className={cn(TH, "text-right")}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.watchlist_id} className="border-b border-line/70 last:border-0 hover:bg-surface-muted/40">
                    <td className="px-3 py-2.5">
                      <div className="flex flex-col">
                        <Link
                          href={`/stocks?symbol=${encodeURIComponent(item.symbol)}`}
                          className="focus-ring w-fit rounded font-mono text-[12.5px] font-semibold text-ink hover:text-brand"
                        >
                          {item.symbol}
                        </Link>
                        <span className="max-w-[220px] truncate text-[11px] text-muted" title={item.company_name ?? item.symbol}>
                          {item.company_name ?? "Not in equity master"}
                        </span>
                        <span className="text-[10.5px] text-subtle">
                          {item.sector_name ?? "Sector not mapped"}
                          {item.is_active === false ? " · inactive" : ""}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {item.close !== null ? (
                        <>
                          <div className="text-[12px] font-medium tabular-nums text-ink">₹{fmtNum(item.close, 2)}</div>
                          <div className="text-[10.5px] text-subtle">{item.trade_date ? fmtDateIN(item.trade_date) : "—"}</div>
                        </>
                      ) : (
                        <span className="text-[11.5px] text-subtle">No price stored</span>
                      )}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      <ChangeCell value={item.ret_1d} />
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {item.rsi_14 !== null ? (
                        <span
                          className={cn(
                            Number(item.rsi_14) >= 70 ? "text-warn" : Number(item.rsi_14) <= 30 ? "text-info" : "text-ink",
                          )}
                        >
                          {fmtNum(item.rsi_14, 1)}
                        </span>
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                    <td className={cn(TD, "text-right")}>
                      {item.rs_rank !== null ? fmtNum(item.rs_rank, 1) : <span className="text-subtle">—</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <StageBadge stage={item.stage} />
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <NoteCell item={item} onSaved={replaceItem} />
                    </td>
                    <td className={cn(TD, "text-[11px] text-muted")}>{item.created_at}</td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/journal?symbol=${encodeURIComponent(item.symbol)}&new=1`}
                          className={BTN_ICON}
                          title={`Log a trade idea for ${item.symbol} in the journal`}
                          aria-label={`Log a journal entry for ${item.symbol}`}
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                        <Link
                          href={`/alerts?symbol=${encodeURIComponent(item.symbol)}`}
                          className={BTN_ICON}
                          title={`Set an alert for ${item.symbol}`}
                          aria-label={`Set an alert for ${item.symbol}`}
                        >
                          <BellPlus className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                        <button
                          type="button"
                          onClick={() => removeSymbol(item.symbol)}
                          disabled={removing === item.symbol}
                          className={BTN_ICON_DANGER}
                          title={`Remove ${item.symbol} from watchlist`}
                          aria-label={`Remove ${item.symbol} from watchlist`}
                        >
                          {removing === item.symbol ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-subtle">
          <span className="font-medium text-muted">Sourced:</span> symbols, notes, latest NSE EOD close from{" "}
          <code className="rounded bg-surface-muted px-1 text-[10.5px]">daily_prices</code>.{" "}
          <span className="font-medium text-muted">Calculated:</span> 1D return, RSI-14, RS rank and 5-stage trend
          from <code className="rounded bg-surface-muted px-1 text-[10.5px]">stock_indicators_daily</code> (ind_v1.1).
          Freshness for both lives in{" "}
          <Link href="/data-health" className="text-brand underline decoration-brand/30 underline-offset-2">
            Data Health
          </Link>
          . Not investment advice.
        </div>
      </Panel>
    </div>
  );
}
