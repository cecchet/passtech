"use client";

import { useState } from "react";
import { ensureProfile, PASSTECH_PRO_URL, sendSignInCode, signInWithPassword, signUpAccount, verifySignInCode } from "@/lib/techSheetServer";

const inputClass = "w-full rounded border border-neutral-500 bg-neutral-900 p-2 text-base text-neutral-100 sm:text-sm";
const primaryButtonClass = "rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50";
const linkClass = "w-fit text-xs text-amber-400 hover:text-amber-300";

/**
 * Inline sign-in with the PassTech Pro account: email and password, or creating an account (first
 * and last name, email, password -- on Free), or, as a fallback, a one-time code by email. A
 * forgotten password is set on PassTech Pro.
 */
export function TechSheetSignIn({ onSignedIn, intro }: { onSignedIn?: () => void; intro?: string }) {
  const [step, setStep] = useState<"signin" | "signup" | "code" | "confirm">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const signIn = () => run(async () => {
    const session = await signInWithPassword(email.trim(), password);
    setPassword("");
    await ensureProfile(session);
    onSignedIn?.();
  });
  const signUp = () => run(async () => {
    if (!first.trim() || !last.trim()) throw new Error("Enter your first and last name.");
    if (password.length < 8) throw new Error("Choose a password of at least 8 characters.");
    const session = await signUpAccount(first.trim(), last.trim(), email.trim(), password);
    setPassword("");
    if (!session) {
      setStep("confirm");
      return;
    }
    await ensureProfile(session);
    onSignedIn?.();
  });
  const sendCode = () => run(async () => {
    await sendSignInCode(email.trim());
    setStep("code");
  });
  const verify = () => run(async () => {
    const session = await verifySignInCode(email.trim(), code.trim());
    await ensureProfile(session);
    onSignedIn?.();
  });

  const emailInput = (
    <input type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
  );

  return (
    <div className="rounded-lg border border-neutral-700 bg-neutral-950 p-3">
      <p className="mb-2 text-sm text-neutral-300">{intro ?? "Sign in with your PassTech Pro account."}</p>
      {step === "signin" && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (email.includes("@") && password) signIn(); }}>
          <div className="flex flex-col gap-2 sm:flex-row">
            {emailInput}
            <input type="password" autoComplete="current-password" required placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
            <button type="submit" disabled={busy || !email.includes("@") || !password} className={`${primaryButtonClass} shrink-0`}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={() => { setError(null); setStep("signup"); }} className={linkClass}>No account? Create one (free)</button>
            <a href={PASSTECH_PRO_URL + "/?reset"} target="_blank" rel="noopener noreferrer" className={linkClass}>Forgot your password?</a>
            <button type="button" disabled={busy || !email.includes("@")} onClick={sendCode} className={linkClass}>Email me a sign-in code instead</button>
          </div>
        </form>
      )}
      {step === "signup" && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); signUp(); }}>
          <span className="text-xs text-neutral-400">One account for PassTech, PassTech Pro, the Rollcage tool and your car&apos;s logbook. Paid plans are on PassTech Pro.</span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input autoComplete="given-name" required placeholder="First name" value={first} onChange={(e) => setFirst(e.target.value)} className={inputClass} />
            <input autoComplete="family-name" required placeholder="Last name" value={last} onChange={(e) => setLast(e.target.value)} className={inputClass} />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {emailInput}
            <input type="password" autoComplete="new-password" required minLength={8} placeholder="Password (8 characters or more)" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy} className={primaryButtonClass}>{busy ? "Creating…" : "Create my account"}</button>
            <button type="button" onClick={() => { setError(null); setStep("signin"); }} className={linkClass}>I have an account</button>
          </div>
        </form>
      )}
      {step === "confirm" && (
        <div className="flex flex-col gap-2 text-sm text-neutral-300">
          <span>Almost done: we emailed a link to {email}. Open it to confirm your address, then sign in with your password.</span>
          <button type="button" onClick={() => setStep("signin")} className={linkClass}>Sign in</button>
        </div>
      )}
      {step === "code" && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) verify(); }}>
          <span className="text-xs text-neutral-400">Enter the code sent to {email}.</span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input inputMode="numeric" autoComplete="one-time-code" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} className={`${inputClass} tracking-widest`} />
            <button type="submit" disabled={busy || !code.trim()} className={`${primaryButtonClass} shrink-0`}>
              {busy ? "Checking…" : "Sign in"}
            </button>
          </div>
          <button type="button" onClick={() => { setStep("signin"); setCode(""); }} className={linkClass}>Back</button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}
