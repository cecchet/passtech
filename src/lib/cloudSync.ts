/**
 * Cloud sync for Pro accounts (Pro user, Fabricator Pro, Club Pro): My gear's pieces of gear and
 * gear sets, and the tech sheet drafts, kept the same on every device the PassTech Pro account
 * signs in on. Each one goes online as its own JSON file (photos inside, as stored here).
 * Server: logbook-app's supabase/migrations/20261217000000_cloud_sync.sql (sync_items, the
 * 'cloud-sync' bucket, at <user id>/<kind>/<id>.json).
 *
 * How two copies are matched up: everything here has its updatedAt. This device remembers, per
 * account, the updatedAt each one had when the two copies last agreed (the base). Then:
 *   - on both sides: the newer one wins (copied over the other);
 *   - only here: uploaded -- unless deleted online since (then deleted here, if unchanged here);
 *   - only online: downloaded -- unless deleted here since (then deleted online, if unchanged there).
 * Without a Pro plan (one that ended), it only downloads: what was synced stays readable.
 *
 * garage.ts announces each local save ("passtech-local-change"); a pass runs a few seconds later.
 * A pass that changed something here announces "passtech-sync-changed": the screens holding My
 * gear or the drafts reload them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSession, getSupabase } from "@/lib/techSheetServer";
import { deleteTechSheetDraft, GarageProfile, gearOwner, GearItem, loadMyGear, setGearOwner, loadTechSheetDrafts, saveMyGear, saveTechSheetDraft } from "@/lib/garage";
import type { TechSheetDraft } from "@/lib/techSheet";

const BUCKET = "cloud-sync";
const BASE_KEY = "passtech:sync-base:v1:";
const ON_KEY = "passtech:sync-on:v1";
export const LOCAL_CHANGE_EVENT = "passtech-local-change";
export const SYNC_CHANGED_EVENT = "passtech-sync-changed";

type Kind = "gear_item" | "gear_set" | "tech_sheet";
const KINDS: Kind[] = ["gear_item", "gear_set", "tech_sheet"];
interface Row {
  kind: Kind;
  item_id: string;
  name: string | null;
  updated_at: string;
  deleted: boolean;
}
interface LocalThing {
  id: string;
  updatedAt: string;
  name: string;
  record: unknown;
}
export interface SyncStatus {
  canSync: boolean;
  plan: string;
  count: number;
  bytes: number;
  quotaBytes: number;
}
export interface SyncResult {
  up: number;
  down: number;
  deletedHere: number;
  deletedOnline: number;
}
export interface SyncState {
  email: string | null;
  running: boolean;
  last: string | null;
  error: string | null;
  status: SyncStatus | null;
  result: SyncResult | null;
  enabled: boolean;
}

let state: SyncState = { email: null, running: false, last: null, error: null, status: null, result: null, enabled: true };
const listeners = new Set<() => void>();
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getSyncState = () => state;

const ms = (t: string | null | undefined) => (t ? Date.parse(t) || 0 : 0);
const label = (k: Kind) => (k === "gear_item" ? "piece of gear" : k === "gear_set" ? "gear set" : "tech sheet");

function baseOf(uid: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(BASE_KEY + uid) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
function saveBase(uid: string, base: Record<string, string>) {
  try {
    localStorage.setItem(BASE_KEY + uid, JSON.stringify(base));
  } catch {
    // Storage full: it just compares more next time.
  }
}
function isEnabled(): boolean {
  try {
    return localStorage.getItem(ON_KEY) !== "0";
  } catch {
    return true;
  }
}
export function setSyncEnabled(on: boolean) {
  try {
    localStorage.setItem(ON_KEY, on ? "1" : "0");
  } catch {
    // Storage blocked.
  }
  set({ enabled: on });
  if (on) syncSoon(0);
}

async function loadStatus(sb: SupabaseClient): Promise<SyncStatus> {
  const { data, error } = await sb.rpc("my_sync_status");
  if (error) throw new Error(/my_sync_status/.test(error.message) ? "Cloud sync isn't set up on the server yet." : error.message);
  set({ status: data as SyncStatus });
  return data as SyncStatus;
}

/** What's on this device, by kind and id. */
async function localThings(): Promise<Record<Kind, Map<string, LocalThing>>> {
  const [gear, drafts] = await Promise.all([loadMyGear(), loadTechSheetDrafts<TechSheetDraft>()]);
  return {
    gear_item: new Map(gear.items.map((i) => [i.id, { id: i.id, updatedAt: i.updatedAt, name: i.name || i.category, record: i }])),
    gear_set: new Map(gear.profiles.map((p) => [p.id, { id: p.id, updatedAt: p.updatedAt, name: p.name, record: p }])),
    tech_sheet: new Map(drafts.map((d) => [d.id, { id: d.id, updatedAt: d.updatedAt, name: d.event?.name || d.template?.title || "Tech sheet", record: d }])),
  };
}

/** One pass: see the top of this file. */
async function syncOnce(): Promise<SyncResult | null> {
  const session = await getSession();
  set({ email: session?.user.email ?? null });
  if (!session) return null;
  const sb = getSupabase();
  const uid = session.user.id;
  // (My gear here must be this account's own -- never someone else's who signed out on this browser)
  setGearOwner(uid, session.user.email ?? null);
  if ((await gearOwner()) !== uid) return null;
  const path = (k: Kind, id: string) => `${uid}/${k}/${id}.json`;
  const write = (await loadStatus(sb)).canSync;
  const { data: rows, error } = await sb.from("sync_items").select("kind,item_id,name,updated_at,deleted").in("kind", KINDS);
  if (error) throw new Error(error.message);
  const local = await localThings();
  const base = baseOf(uid);
  const done: SyncResult = { up: 0, down: 0, deletedHere: 0, deletedOnline: 0 };
  // Changes to make here, applied together at the end (My gear is one record).
  const downloads: { kind: Kind; row: Row; record: unknown }[] = [];
  const deletes: { kind: Kind; id: string }[] = [];

  const upload = async (k: Kind, t: LocalThing) => {
    if (!write) return false;
    const text = JSON.stringify(t.record);
    const up = await sb.storage.from(BUCKET).upload(path(k, t.id), new Blob([text], { type: "application/json" }), { upsert: true, contentType: "application/json" });
    if (up.error) throw new Error(`Couldn't upload ${label(k)} "${t.name}": ${up.error.message}`);
    const { error: e } = await sb
      .from("sync_items")
      .upsert({ owner: uid, kind: k, item_id: t.id, name: t.name.slice(0, 200), updated_at: t.updatedAt, deleted: false, size: text.length }, { onConflict: "owner,kind,item_id" });
    if (e) throw new Error(/row-level security/i.test(e.message) ? "Your account is full, or its plan no longer includes cloud sync." : e.message);
    done.up++;
    return true;
  };
  const download = async (k: Kind, row: Row) => {
    const { data: blob, error: e } = await sb.storage.from(BUCKET).download(path(k, row.item_id));
    if (e || !blob) throw new Error(`Couldn't download ${label(k)} "${row.name ?? row.item_id}": ${e?.message ?? "missing"}`);
    downloads.push({ kind: k, row, record: JSON.parse(await blob.text()) });
  };
  const removeOnline = async (k: Kind, id: string) => {
    const { error: e } = await sb
      .from("sync_items")
      .upsert({ owner: uid, kind: k, item_id: id, updated_at: new Date().toISOString(), deleted: true, size: 0 }, { onConflict: "owner,kind,item_id" });
    if (e) throw new Error(e.message);
    await sb.storage.from(BUCKET).remove([path(k, id)]);
    done.deletedOnline++;
  };

  // The base, once each decision has landed (downloads and local deletes: once applied below).
  const settled: Record<string, string | null> = {};
  for (const k of KINDS) {
    const remote = new Map(((rows ?? []) as Row[]).filter((r) => r.kind === k).map((r) => [r.item_id, r]));
    const here = local[k];
    const ids = new Set([...remote.keys(), ...here.keys(), ...Object.keys(base).filter((key) => key.startsWith(k + ":")).map((key) => key.slice(k.length + 1))]);
    for (const id of ids) {
      const key = `${k}:${id}`;
      const L = here.get(id), R = remote.get(id), B = base[key];
      if (L && R && !R.deleted) {
        if (ms(L.updatedAt) > ms(R.updated_at)) { if (await upload(k, L)) base[key] = L.updatedAt; }
        else if (ms(R.updated_at) > ms(L.updatedAt)) { await download(k, R); settled[key] = R.updated_at; }
        else base[key] = L.updatedAt;
      } else if (L && R && R.deleted) {
        if (B && ms(L.updatedAt) <= ms(B)) { deletes.push({ kind: k, id }); settled[key] = null; }
        else if (await upload(k, L)) base[key] = L.updatedAt;
      } else if (L) {
        if (await upload(k, L)) base[key] = L.updatedAt;
      } else if (R && !R.deleted) {
        if (B && ms(R.updated_at) <= ms(B)) { if (write) { await removeOnline(k, id); delete base[key]; } }
        else { await download(k, R); settled[key] = R.updated_at; }
      } else delete base[key];
      saveBase(uid, base);
    }
  }

  if (downloads.length || deletes.length) {
    applying = true;
    try {
      const gearChanged = downloads.some((d) => d.kind !== "tech_sheet") || deletes.some((d) => d.kind !== "tech_sheet");
      if (gearChanged) {
        // Read again right before writing, so a save made during the pass isn't lost.
        const fresh = await loadMyGear();
        const items = new Map(fresh.items.map((i) => [i.id, i]));
        const sets = new Map(fresh.profiles.map((p) => [p.id, p]));
        for (const d of downloads) {
          if (d.kind === "gear_item") items.set(d.row.item_id, d.record as GearItem);
          if (d.kind === "gear_set") sets.set(d.row.item_id, d.record as GarageProfile);
        }
        for (const d of deletes) {
          if (d.kind === "gear_item") items.delete(d.id);
          if (d.kind === "gear_set") sets.delete(d.id);
        }
        if (!(await saveMyGear({ items: [...items.values()], profiles: [...sets.values()] }))) throw new Error("Couldn't save the synced gear: browser storage is full.");
      }
      for (const d of downloads) {
        if (d.kind === "tech_sheet" && !(await saveTechSheetDraft(d.record as TechSheetDraft))) throw new Error("Couldn't save a synced tech sheet: browser storage is full.");
      }
      for (const d of deletes) if (d.kind === "tech_sheet") await deleteTechSheetDraft(d.id);
    } finally {
      applying = false;
    }
    for (const [key, v] of Object.entries(settled)) {
      if (v === null) delete base[key];
      else base[key] = v;
    }
    saveBase(uid, base);
    done.down = downloads.length;
    done.deletedHere = deletes.length;
    window.dispatchEvent(new Event(SYNC_CHANGED_EVENT));
  }
  if (done.up || done.deletedOnline) await loadStatus(sb).catch(() => undefined);
  return done;
}

let applying = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Runs a pass now, or right after the one running. */
export async function syncNow(): Promise<void> {
  if (state.running) {
    again = true;
    return;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  set({ running: true, error: null });
  try {
    const result = await syncOnce();
    if (result) set({ last: new Date().toISOString(), result });
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  }
  set({ running: false });
  if (again) {
    again = false;
    syncSoon(1000);
  }
}
export function syncSoon(delay: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    if (state.enabled && state.email) void syncNow();
  }, delay);
}

let started = false;
/** Starts syncing in the background (once per page): on start, after local saves, back online, back to the tab, after signing in. */
export function startCloudSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  set({ enabled: isEnabled() });
  window.addEventListener(LOCAL_CHANGE_EVENT, () => {
    if (!applying) syncSoon(4000);
  });
  window.addEventListener("online", () => syncSoon(1000));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (!state.last || Date.now() - ms(state.last) > 60000)) syncSoon(500);
  });
  getSupabase().auth.onAuthStateChange((event, session) => {
    setGearOwner(session?.user.id ?? null, session?.user.email ?? null);
    set({ email: session?.user.email ?? null });
    if (event === "SIGNED_OUT") set({ status: null, result: null, last: null, error: null });
    if (event === "SIGNED_IN" || event === "INITIAL_SESSION") syncSoon(1500);
  });
}
