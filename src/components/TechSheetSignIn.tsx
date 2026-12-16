"use client";

import { useState } from "react";
import { ensureProfile, PASSTECH_PRO_URL, signInWithPassword } from "@/lib/techSheetServer";

const inputClass = "w-full rounded border border-neutral-500 bg-neutral-900 p-2 text-base text-neutral-100 sm:text-sm";
const primaryButtonClass = "rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50";
const linkClass = "w-fit text-xs text-amber-400 hover:text-amber-300";

/**
 * Inline sign-in with the PassTech Pro account: email and password. Creating an account (the plans
 * side by side) and setting a forgotten password happen on PassTech Pro.
 */
export function TechSheetSignIn({ onSignedIn, intro }: { onSignedIn?: () => void; intro?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await signInWithPassword(email.trim(), password);
      setPassword("");
      await ensureProfile(session);
      onSignedIn?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-neutral-700 bg-neutral-950 p-3">
      <p className="mb-2 text-sm text-neutral-300">{intro ?? "Sign in with your PassTech Pro account."}</p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.includes("@") && password) void signIn();
        }}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          <input type="password" autoComplete="current-password" required placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
          <button type="submit" disabled={busy || !email.includes("@") || !password} className={`${primaryButtonClass} shrink-0`}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <a href={PASSTECH_PRO_URL + "/?signup"} target="_blank" rel="noopener noreferrer" className={linkClass}>
            No account? Create one (see the plans)
          </a>
          <a href={PASSTECH_PRO_URL + "/?reset"} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Forgot your password?
          </a>
        </div>
      </form>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}
