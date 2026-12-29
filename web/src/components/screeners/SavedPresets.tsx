"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Bookmark,
  BookmarkPlus,
  Check,
  Loader2,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import {
  PRESET_MAX,
  PRESET_NAME_MAX,
  presetApplyHref,
  validatePresetName,
  type ScreenerPresetRow,
} from "@/lib/screener-presets";
import { describeCustomFilters, type CustomFilters } from "@/lib/stocks";
import { cn } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import {
  BTN_ICON,
  BTN_ICON_DANGER,
  BTN_PRIMARY,
  ERROR_BOX,
  INPUT_CLASS,
  SUCCESS_BOX,
} from "@/components/ui/form";

type SectorOption = { sector_id: number; name: string };

function readError(payload: unknown, status: number, fallback: string): string {
  if (typeof payload === "object" && payload !== null && typeof (payload as { error?: unknown }).error === "string") {
    return (payload as { error: string }).error;
  }
  return `${fallback} (HTTP ${status}).`;
}

/**
 * Saved custom-screener presets: save the current custom filters under a name, apply a saved
 * preset back into the custom builder, rename or delete it. All mutations go through
 * /api/screener-presets; results are always recomputed by the server on apply.
 */
export function SavedPresets({
  initialPresets,
  available,
  sectors,
  currentFilters = null,
  variant = "full",
}: {
  initialPresets: ScreenerPresetRow[];
  available: boolean;
  sectors: SectorOption[];
  currentFilters?: CustomFilters | null;
  variant?: "full" | "strip";
}) {
  const router = useRouter();
  const [items, setItems] = useState<ScreenerPresetRow[]>(initialPresets);
  useEffect(() => {
    setItems(initialPresets);
  }, [initialPresets]);

  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<{ id: number; message: string } | null>(null);

  const currentChips =
    variant === "full" && currentFilters ? describeCustomFilters(currentFilters, sectors) : [];
  const atLimit = items.length >= PRESET_MAX;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!currentFilters) return;
    const check = validatePresetName(name);
    if (check.error || !check.name) {
      setSaveError(check.error ?? "Enter a name for the preset.");
      setSaveMsg(null);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaveMsg(null);
    try {
      const res = await fetch("/api/screener-presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: check.name, filters: currentFilters }),
      });
      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setSaveError(readError(payload, res.status, "Could not save the preset"));
        return;
      }
      const item = (payload as { item?: ScreenerPresetRow } | null)?.item;
      if (!item) {
        setSaveError("The server did not return the saved preset.");
        return;
      }
      setItems((prev) => [item, ...prev]);
      setName("");
      setSaveMsg(`Saved “${item.name}”. It is now listed below and in the Preset screeners tab.`);
      router.refresh();
    } catch {
      setSaveError("Network error — could not save the preset.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(p: ScreenerPresetRow) {
    setEditingId(p.preset_id);
    setEditName(p.name);
    setRowError(null);
  }

  async function submitRename(p: ScreenerPresetRow) {
    const check = validatePresetName(editName);
    if (check.error || !check.name) {
      setRowError({ id: p.preset_id, message: check.error ?? "Enter a name for the preset." });
      return;
    }
    setBusyId(p.preset_id);
    setRowError(null);
    try {
      const res = await fetch(`/api/screener-presets/${p.preset_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: check.name }),
      });
      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setRowError({ id: p.preset_id, message: readError(payload, res.status, "Could not rename the preset") });
        return;
      }
      const item = (payload as { item?: ScreenerPresetRow } | null)?.item;
      if (item) {
        setItems((prev) => prev.map((x) => (x.preset_id === p.preset_id ? item : x)));
        setEditingId(null);
        setRowError(null);
        router.refresh();
      }
    } catch {
      setRowError({ id: p.preset_id, message: "Network error — could not rename the preset." });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(p: ScreenerPresetRow) {
    if (!window.confirm(`Delete saved preset “${p.name}”? This cannot be undone.`)) return;
    setBusyId(p.preset_id);
    setRowError(null);
    try {
      const res = await fetch(`/api/screener-presets/${p.preset_id}`, { method: "DELETE" });
      if (res.ok || res.status === 404) {
        setItems((prev) => prev.filter((x) => x.preset_id !== p.preset_id));
        if (editingId === p.preset_id) setEditingId(null);
        router.refresh();
        return;
      }
      const payload: unknown = await res.json().catch(() => null);
      setRowError({ id: p.preset_id, message: readError(payload, res.status, "Could not delete the preset") });
    } catch {
      setRowError({ id: p.preset_id, message: "Network error — could not delete the preset." });
    } finally {
      setBusyId(null);
    }
  }

  /* ---------------------------------------------------------------- unavailable */
  if (!available) {
    return (
      <Panel className={variant === "strip" ? "mb-4 px-4 py-3" : "mb-4 px-4 py-3"}>
        <div className="flex items-start gap-2 text-[12px] leading-relaxed text-muted">
          <Bookmark className="mt-0.5 h-4 w-4 shrink-0 text-subtle" aria-hidden />
          <span>
            <span className="font-semibold text-ink">Saved presets are unavailable.</span> The
            additive <code className="rounded bg-surface-muted px-1">screener_presets</code> table
            has not been created yet — run{" "}
            <code className="rounded bg-surface-muted px-1">alphadesk init-db</code> and reload.
            {variant === "full" ? " Your current filters are not lost." : ""}
          </span>
        </div>
      </Panel>
    );
  }

  /* ---------------------------------------------------------------- strip (presets tab) */
  if (variant === "strip") {
    if (items.length === 0) {
      return (
        <Panel className="mb-4 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
            <span className="inline-flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-subtle" aria-hidden />
              <span>
                <span className="font-semibold text-ink">Your saved presets</span> — none yet. Build
                a screen with the 10 custom filters and save it there.
              </span>
            </span>
            <Link
              href="/screeners?view=custom"
              className="focus-ring rounded text-[11.5px] font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
            >
              Open Custom screen
            </Link>
          </div>
        </Panel>
      );
    }
    return (
      <Panel className="mb-4">
        <PanelHeader
          eyebrow="Your workspace"
          title="Saved presets"
          subtitle="Custom filter sets you saved. Applying one reopens the Custom screen with those filters and recomputes results from the latest stored session."
          right={<Badge tone="info">{items.length} / {PRESET_MAX}</Badge>}
        />
        <div className="divide-y divide-line/70 px-4 sm:px-5">
          {items.map((p) => (
            <PresetRow
              key={p.preset_id}
              preset={p}
              sectors={sectors}
              editing={editingId === p.preset_id}
              editName={editName}
              setEditName={setEditName}
              busy={busyId === p.preset_id}
              error={rowError?.id === p.preset_id ? rowError.message : null}
              onStartEdit={() => startEdit(p)}
              onCancelEdit={() => {
                setEditingId(null);
                setRowError(null);
              }}
              onRename={() => submitRename(p)}
              onDelete={() => handleDelete(p)}
            />
          ))}
        </div>
      </Panel>
    );
  }

  /* ---------------------------------------------------------------- full (custom tab) */
  return (
    <Panel className="mb-4">
      <PanelHeader
        eyebrow="Your workspace · screener_presets"
        title="Saved presets"
        subtitle="Save the custom filters above under a name (not the results). Applying a preset opens the Custom screen pre-filled with those filters — results are always recomputed from the latest stored EOD session."
        right={<Badge tone={items.length > 0 ? "info" : "neutral"}>{items.length} / {PRESET_MAX} saved</Badge>}
      />
      <div className="space-y-3 px-4 pb-4 sm:px-5">
        {currentChips.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-surface-2 px-4 py-3 text-[12px] leading-relaxed text-muted">
            Set at least one filter above to save the screen as a preset. Blank filters are ignored
            and a preset always needs at least one active rule.
          </p>
        ) : atLimit ? (
          <p className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-[12px] leading-relaxed text-muted">
            You have reached the saved-preset limit ({PRESET_MAX}). Delete a preset below to save
            another.
          </p>
        ) : (
          <form onSubmit={handleSave} className="rounded-xl border border-line bg-surface-2 px-4 py-3">
            <p className="mb-2 text-[11px] leading-relaxed text-muted">
              Saves your <span className="font-semibold text-ink">{currentChips.length} active filter{currentChips.length === 1 ? "" : "s"}</span>{" "}
              shown above under a name. The preset stores filters only — applying it always recomputes
              results from the latest stored EOD session.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-[220px] flex-1">
                <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
                  Preset name
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={PRESET_NAME_MAX}
                  placeholder="e.g. Tight bases near 52W high, high RS"
                  className={INPUT_CLASS}
                  disabled={saving}
                  aria-label="Preset name"
                />
              </label>
              <button type="submit" className={BTN_PRIMARY} disabled={saving || name.trim().length === 0}>
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
                )}
                {saving ? "Saving…" : "Save current filters"}
              </button>
            </div>
            <p className="mt-1.5 text-[10.5px] text-subtle">
              Names are unique (case-insensitive) and limited to {PRESET_NAME_MAX} characters. Up to{" "}
              {PRESET_MAX} presets can be saved.
            </p>
            {saveError && (
              <div className={cn(ERROR_BOX, "mt-2")} role="alert">
                {saveError}
              </div>
            )}
            {saveMsg && (
              <div className={cn(SUCCESS_BOX, "mt-2")} role="status">
                {saveMsg}
              </div>
            )}
          </form>
        )}

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-4 py-5 text-center">
            <Bookmark className="mx-auto h-5 w-5 text-subtle" aria-hidden />
            <p className="mt-1.5 text-[12px] font-semibold text-ink">No saved presets yet</p>
            <p className="mx-auto mt-0.5 max-w-md text-[11.5px] leading-relaxed text-muted">
              Save a filter combination above and it will appear here (and in the Preset screeners
              tab) for one-click reuse.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line/70 rounded-xl border border-line">
            {items.map((p) => (
              <PresetRow
                key={p.preset_id}
                preset={p}
                sectors={sectors}
                editing={editingId === p.preset_id}
                editName={editName}
                setEditName={setEditName}
                busy={busyId === p.preset_id}
                error={rowError?.id === p.preset_id ? rowError.message : null}
                onStartEdit={() => startEdit(p)}
                onCancelEdit={() => {
                  setEditingId(null);
                  setRowError(null);
                }}
                onRename={() => submitRename(p)}
                onDelete={() => handleDelete(p)}
              />
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

function PresetRow({
  preset,
  sectors,
  editing,
  editName,
  setEditName,
  busy,
  error,
  onStartEdit,
  onCancelEdit,
  onRename,
  onDelete,
}: {
  preset: ScreenerPresetRow;
  sectors: SectorOption[];
  editing: boolean;
  editName: string;
  setEditName: (v: string) => void;
  busy: boolean;
  error: string | null;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const chips = describeCustomFilters(preset.filters, sectors);
  const summary = chips.map((c) => `${c.label} ${c.value}`).join(" · ");

  return (
    <div className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="flex max-w-md items-center gap-1.5">
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={PRESET_NAME_MAX}
                className={INPUT_CLASS}
                aria-label={`Rename preset ${preset.name}`}
                disabled={busy}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onRename();
                  }
                  if (e.key === "Escape") onCancelEdit();
                }}
              />
              <button
                type="button"
                className={BTN_ICON}
                onClick={onRename}
                disabled={busy}
                aria-label="Save new name"
                title="Save new name"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
              </button>
              <button
                type="button"
                className={BTN_ICON}
                onClick={onCancelEdit}
                disabled={busy}
                aria-label="Cancel rename"
                title="Cancel rename"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-[13px] font-semibold tracking-tight text-ink">{preset.name}</span>
              <span className="text-[10.5px] text-subtle">
                {preset.filterCount} filter{preset.filterCount === 1 ? "" : "s"} · updated {preset.updated_at} IST
              </span>
            </div>
          )}
          {chips.length > 0 ? (
            editing ? (
              <p className="mt-1 text-[11px] leading-relaxed text-muted" title={summary}>
                {summary}
              </p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1" title={summary}>
                {chips.map((c) => (
                  <span
                    key={`${c.label}-${c.value}`}
                    className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] text-muted"
                  >
                    {c.label} <span className="font-semibold text-ink">{c.value}</span>
                  </span>
                ))}
              </div>
            )
          ) : (
            <p className="mt-1 text-[11px] text-subtle">No active filters stored.</p>
          )}
        </div>
        {!editing && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href={presetApplyHref(preset.filters)}
              className="focus-ring inline-flex items-center gap-1 rounded-lg border border-brand/30 bg-brand-soft px-2.5 py-1.5 text-[11.5px] font-semibold text-brand transition-colors hover:border-brand/60"
              title="Open the Custom screen with this preset's filters"
            >
              Apply <ArrowUpRight className="h-3 w-3" aria-hidden />
            </Link>
            <button
              type="button"
              className={BTN_ICON}
              onClick={onStartEdit}
              disabled={busy}
              aria-label={`Rename preset ${preset.name}`}
              title="Rename preset"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button
              type="button"
              className={BTN_ICON_DANGER}
              onClick={onDelete}
              disabled={busy}
              aria-label={`Delete preset ${preset.name}`}
              title="Delete preset"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
            </button>
          </div>
        )}
      </div>
      {error && (
        <div className={cn(ERROR_BOX, "mt-2")} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
