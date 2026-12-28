"use client";

import { useState } from "react";
import { Lock } from "lucide-react";

/** Footer control shown only when APP_ACCESS_PIN is configured: clears the access cookie. */
export function LockButton() {
  const [busy, setBusy] = useState(false);

  async function lock() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      /* even if the request fails the navigation below still lands on /login */
    }
    window.location.assign("/login");
  }

  return (
    <button
      type="button"
      onClick={lock}
      disabled={busy}
      className="focus-ring inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted transition-colors hover:border-brand/40 hover:text-ink disabled:opacity-50"
      title="Clear this browser's AlphaDesk unlock cookie and return to the login screen"
    >
      <Lock className="h-3 w-3" aria-hidden />
      {busy ? "Locking…" : "Lock app"}
    </button>
  );
}
