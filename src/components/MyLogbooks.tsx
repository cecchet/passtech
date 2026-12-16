"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { getAccountState, getServerAccountState, subscribeAccount } from "@/lib/account";
import { DIGITAL_LOGBOOKS_URL, fetchMyLogbooks, MyLogbook } from "@/lib/techSheetServer";

const linkButton = "rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-200 hover:bg-neutral-800";
const LEVEL = { paper: "paper copy", design: "design", verified: "verified in person" } as const;

function carLine(l: MyLogbook): string {
  const v = l.vehicle;
  return (v && ([v.year, v.make || v.manufacturer, v.model].filter(Boolean).join(" ") || v.name)) || "Car";
}

/**
 * My gear's "My logbooks": the signed-in owner's cars with a digital logbook (issued by a
 * scrutineer with this email as the owner) -- each with its number and endorsements, its public
 * view (when its owner turned the public link on), and a way to manage it on Digital logbooks.
 */
export function MyLogbooks() {
  const account = useSyncExternalStore(subscribeAccount, getAccountState, getServerAccountState);
  const [logbooks, setLogbooks] = useState<MyLogbook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!account.email) return;
    let cancelled = false;
    fetchMyLogbooks().then(
      (l) => {
        if (!cancelled) {
          setLogbooks(l);
          setError(null);
        }
      },
      (e) => !cancelled && setError(e instanceof Error ? e.message : String(e))
    );
    return () => {
      cancelled = true;
    };
  }, [account.email]);

  if (!account.email) return null;
  const shown = logbooks ?? [];
  return (
    <div className="mb-4 rounded-lg border border-neutral-700 bg-neutral-900 p-3 text-sm text-neutral-200">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-left font-semibold">
        <span>📘 My logbooks{logbooks ? ` (${logbooks.length})` : ""}</span>
        <span className="text-neutral-500">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {error && <p className="text-xs text-red-400">{error}</p>}
          {!logbooks && !error && <p className="text-xs text-neutral-400">Loading…</p>}
          {logbooks && !shown.length && (
            <p className="text-xs text-neutral-400">
              No digital logbooks yet. A car&apos;s logbook shows here once a scrutineer issues it with {account.email} as the owner. Ask for one from the
              Rollcage assessment tool (Design reviews, logbook request).
            </p>
          )}
          {shown.map((l) => {
            const active = (l.endorsements || []).filter((e) => e.status === "active");
            return (
              <div key={l.id} className="rounded border border-neutral-700 bg-neutral-950 p-2">
                <p className="font-semibold">
                  {carLine(l)} <span className="font-mono text-xs text-neutral-400">· {l.digitalNumber}</span>
                </p>
                <p className="text-xs text-neutral-400">
                  {[l.vin ? `VIN ${l.vin}` : "No VIN", active.length ? "Endorsed by " + active.map((e) => `${e.bodyName}${e.number ? ` (${e.number})` : ""}, ${LEVEL[e.level] ?? e.level}`).join("; ") : "Not endorsed yet", l.status]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {l.publicEnabled ? (
                    <a className={linkButton} href={`${DIGITAL_LOGBOOKS_URL}/?logbook=${encodeURIComponent(l.publicToken)}`} target="_blank" rel="noopener noreferrer">
                      Open its public view ↗
                    </a>
                  ) : (
                    <span className="text-xs text-neutral-500">Public link off</span>
                  )}
                  <a className={linkButton} href={`${DIGITAL_LOGBOOKS_URL}/`} target="_blank" rel="noopener noreferrer" title="The whole logbook, its log and its privacy settings: sign in there with the same account">
                    Manage on Digital logbooks ↗
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
