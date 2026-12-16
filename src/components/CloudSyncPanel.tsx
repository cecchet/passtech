"use client";

import { useState, useSyncExternalStore } from "react";
import { TechSheetSignIn } from "@/components/TechSheetSignIn";
import { getSyncState, setSyncEnabled, subscribeSync, syncNow, SyncResult } from "@/lib/cloudSync";
import { PASSTECH_PRO_URL, signOut } from "@/lib/techSheetServer";

const buttonClass = "rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50";

function mb(bytes: number): string {
  const v = bytes / 1048576;
  return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + " MB";
}
function summary(r: SyncResult): string {
  const parts = [
    r.up ? `${r.up} uploaded` : "",
    r.down ? `${r.down} downloaded` : "",
    r.deletedHere ? `${r.deletedHere} deleted here (deleted on another device)` : "",
    r.deletedOnline ? `${r.deletedOnline} deleted online (deleted here)` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") + "." : "Everything was already in sync.";
}

/** My gear's cloud sync box: sign in, what the plan allows, when it last synced (see lib/cloudSync.ts). */
export function CloudSyncPanel() {
  const s = useSyncExternalStore(subscribeSync, getSyncState, getSyncState);
  const [signingIn, setSigningIn] = useState(false);
  const box = "mb-4 rounded-lg border border-sky-900 bg-sky-950/30 p-3 text-xs text-sky-100";

  if (!s.email) {
    return (
      <div className={box}>
        <p>
          <span className="font-semibold">☁️ Cloud sync</span> — with a Pro plan (Pro user, $9.99 a year), My gear and your tech sheets are the same on
          every device you sign in on. Without it, everything stays on this device, as now. Signed in (any plan), your cars&apos; digital logbooks also show here, under My logbooks.
        </p>
        {signingIn ? (
          <div className="mt-2">
            <TechSheetSignIn intro="Sign in with your PassTech Pro account." onSignedIn={() => setSigningIn(false)} />
          </div>
        ) : (
          <button type="button" className={buttonClass + " mt-2"} onClick={() => setSigningIn(true)}>
            Sign in
          </button>
        )}
      </div>
    );
  }
  const st = s.status;
  return (
    <div className={box}>
      <p>
        <span className="font-semibold">☁️ Cloud sync</span> · signed in as {s.email}{" "}
        <button type="button" className="ml-1 text-sky-300 underline hover:text-sky-200" onClick={() => void signOut()}>
          Sign out
        </button>
      </p>
      {st && !st.canSync ? (
        <p className="mt-1 text-sky-200">
          Your plan doesn&apos;t include cloud sync, so My gear stays on this device. It comes with Pro user ($9.99 a year), Fabricator Pro and Club Pro:{" "}
          <a className="text-amber-400 underline" href={`${PASSTECH_PRO_URL}/`} target="_blank" rel="noopener noreferrer">
            see My account on PassTech Pro
          </a>
          .{st.count ? ` What was synced before (${st.count}) is still downloaded here.` : ""}
        </p>
      ) : st ? (
        <p className="mt-1 text-sky-200">
          My gear and your tech sheets are kept the same on every device you sign in on (photos included); the newest change wins. Online: {st.count} item
          {st.count === 1 ? "" : "s"}, {mb(st.bytes)} of {mb(st.quotaBytes)}.
        </p>
      ) : null}
      <p className="mt-1 text-sky-300">
        {s.running
          ? "Syncing…"
          : !s.enabled
            ? "Cloud sync is off on this device."
            : s.last
              ? `Last synced ${new Date(s.last).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. ${s.result ? summary(s.result) : ""}`
              : ""}
      </p>
      {s.error && <p className="mt-1 text-red-300">{s.error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {s.enabled && (
          <button type="button" className={buttonClass} disabled={s.running} onClick={() => void syncNow()}>
            {s.running ? "Syncing…" : "Sync now"}
          </button>
        )}
        <button type="button" className={buttonClass} onClick={() => setSyncEnabled(!s.enabled)}>
          {s.enabled ? "Turn off on this device" : "Turn on on this device"}
        </button>
      </div>
    </div>
  );
}
