/**
 * Who's signed in on this device (the PassTech Pro account), and their plan -- for the header's
 * account button, the PassTech Pro logo, and the photo readers' stronger model (Pro plans: the
 * page sends its sign-in token, see fetchWithTimeout; the server checks the plan itself).
 */
import { setGearOwner } from "@/lib/garage";
import { getSupabase } from "@/lib/techSheetServer";

export type PlanId = "free" | "pro_user" | "fabricator_pro" | "organization";
export const PLAN_NAME: Record<PlanId, string> = { free: "Free", pro_user: "Pro user", fabricator_pro: "Fabricator Pro", organization: "Club Pro" };

export interface AccountState {
  /** Still finding out (the stored session, then the plan). */
  loading: boolean;
  email: string | null;
  plan: PlanId | null;
  /** The plan includes Pro features: cloud sync, the advanced AI vision model for tag recognition, the PassTech Pro logo. */
  pro: boolean;
}

let state: AccountState = { loading: true, email: null, plan: null, pro: false };
const listeners = new Set<() => void>();
function set(patch: Partial<AccountState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function subscribeAccount(listener: () => void): () => void {
  startAccount();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getAccountState = () => state;
const SERVER_STATE: AccountState = { loading: true, email: null, plan: null, pro: false };
export const getServerAccountState = () => SERVER_STATE;

async function loadPlan() {
  try {
    const { data, error } = await getSupabase().rpc("my_sync_status");
    if (error) throw error;
    const d = data as { plan?: string; canSync?: boolean };
    set({ plan: (d.plan as PlanId) ?? "free", pro: !!d.canSync, loading: false });
  } catch {
    set({ plan: "free", pro: false, loading: false });
  }
}

let started = false;
function startAccount() {
  if (started || typeof window === "undefined") return;
  started = true;
  getSupabase().auth.onAuthStateChange((event, session) => {
    // (My gear is each account's own: see garage.ts)
    setGearOwner(session?.user.id ?? null, session?.user.email ?? null);
    const email = session?.user.email ?? null;
    if (!email) return set({ email: null, plan: null, pro: false, loading: false });
    const changed = email !== state.email;
    set({ email, loading: changed || state.plan === null });
    // (Not awaited inside the auth callback: a Supabase call made there can wait on the callback itself.)
    if (changed || event === "SIGNED_IN" || event === "USER_UPDATED") setTimeout(() => void loadPlan(), 0);
  });
}

/** Looks the plan up again (after subscribing on PassTech Pro, say). */
export function refreshPlan() {
  if (state.email) void loadPlan();
}

/** The sign-in token for the photo readers, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}
