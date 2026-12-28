"use client";

import { useState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { BTN_PRIMARY, ERROR_BOX, INPUT_CLASS, LABEL_CLASS } from "@/components/ui/form";

export function LoginForm({ nextPath }: { nextPath: string }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pin.trim()) {
      setError("Enter the access PIN.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, next: nextPath }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; next?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not unlock AlphaDesk.");
      // Full navigation so the middleware sees the new cookie on the very next request.
      window.location.assign(body.next || nextPath || "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unlock AlphaDesk.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 px-5 py-5" noValidate>
      <label className="block">
        <span className={LABEL_CLASS}>Access PIN</span>
        <input
          type="password"
          name="pin"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="Enter APP_ACCESS_PIN"
          autoComplete="current-password"
          autoFocus
          disabled={busy}
          maxLength={200}
          className={`${INPUT_CLASS} mt-1.5`}
          aria-invalid={error ? true : undefined}
        />
      </label>
      {error && (
        <div className={ERROR_BOX} role="alert">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>
          <LockKeyhole className="h-3.5 w-3.5" aria-hidden />
          {busy ? "Checking…" : "Unlock AlphaDesk"}
          {!busy && <ArrowRight className="h-3.5 w-3.5" aria-hidden />}
        </button>
        <span className="text-[11px] text-subtle">
          Unlocks this browser for 30 days. The PIN is verified on the server and never stored in the cookie.
        </span>
      </div>
    </form>
  );
}
