"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TechSheetSignIn } from "@/components/TechSheetSignIn";
import { getAccountState, getServerAccountState, PLAN_NAME, refreshPlan, subscribeAccount } from "@/lib/account";
import { PASSTECH_PRO_URL, signOut } from "@/lib/techSheetServer";

const headerButton = "rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800";

/**
 * The header's account button: "Sign in" when signed out; signed in, the account's email and plan,
 * opening a box with what the plan gives, a link to manage it on PassTech Pro, and Sign out.
 */
export function AccountButton() {
  const a = useSyncExternalStore(subscribeAccount, getAccountState, getServerAccountState);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Closes on a click outside it, or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (a.loading && !a.email) return null;
  const planName = a.plan ? PLAN_NAME[a.plan] ?? a.plan : "…";
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          if (!open) refreshPlan();
        }}
        className={headerButton + (a.email ? " max-w-[16rem] truncate" : "")}
        title={a.email ? `Signed in as ${a.email} (${planName})` : "Sign in with your PassTech Pro account"}
      >
        {a.email ? (
          <>
            👤 {a.email} <span className={a.pro ? "font-semibold text-amber-400" : "text-neutral-500"}>· {planName}</span>
          </>
        ) : (
          "Sign in"
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(28rem,92vw)] rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-xs text-neutral-200 shadow-xl">
          {a.email ? (
            <>
              <p>
                Signed in as <span className="font-semibold">{a.email}</span>
              </p>
              <p className="mt-1">
                Plan: <span className={a.pro ? "font-semibold text-amber-400" : ""}>{planName}</span>
              </p>
              <p className="mt-2 text-neutral-400">
                {a.pro
                  ? "Your plan includes the advanced AI vision model for tag recognition in every mode (buyer and scrutineer mode included), and cloud sync of My gear and your tech sheets."
                  : "Pro user ($9.99 a year) adds the advanced AI vision model for tag recognition in every mode, and cloud sync of My gear and your tech sheets across your devices."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a className={headerButton} href={`${PASSTECH_PRO_URL}/`} target="_blank" rel="noopener noreferrer">
                  {a.pro ? "My account on PassTech Pro" : "Get Pro on PassTech Pro"}
                </a>
                <button
                  type="button"
                  className={headerButton}
                  onClick={() => {
                    setOpen(false);
                    void signOut();
                  }}
                >
                  Sign out
                </button>
              </div>
            </>
          ) : (
            <TechSheetSignIn
              intro="Sign in with your PassTech Pro account. PassTech works without one; a Pro plan adds the advanced AI vision model for tag recognition and cloud sync."
              onSignedIn={() => setOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}
