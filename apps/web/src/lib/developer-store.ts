// The developer's Hedera account id, remembered in the browser per network so "My campaigns" is pre-filled. Not a
// secret: anyone can see which account funded a campaign on HashScan. Pure functions over a Storage-like object.
import type { Net } from "./network.ts";
import type { StorageLike } from "./tester-store.ts";

export const DEV_STORE_KEY = "qa-init.developer";
const VERSION = 1;

type DeveloperStore = { v: typeof VERSION; accounts: Partial<Record<Net, string>> };

const ACCOUNT = /^0\.0\.\d{1,12}$/;

function parse(raw: string | null): DeveloperStore {
  const out: DeveloperStore = { v: VERSION, accounts: {} };
  if (!raw) return out;
  try {
    const data = JSON.parse(raw) as { v?: unknown; accounts?: Record<string, unknown> } | null;
    if (!data || data.v !== VERSION) return out;
    for (const n of ["mainnet", "testnet"] as const) {
      const a = data.accounts?.[n];
      if (typeof a === "string" && ACCOUNT.test(a)) out.accounts[n] = a;
    }
  } catch {
    // Unreadable: start empty.
  }
  return out;
}

export function loadDeveloper(storage: StorageLike, network: Net): string | null {
  return parse(storage.getItem(DEV_STORE_KEY)).accounts[network] ?? null;
}

/** Remembers the account for this network. Anything that is not an account id is ignored. */
export function saveDeveloper(storage: StorageLike, network: Net, account: string): void {
  const v = account.trim();
  if (!ACCOUNT.test(v)) return;
  const store = parse(storage.getItem(DEV_STORE_KEY));
  store.accounts[network] = v;
  storage.setItem(DEV_STORE_KEY, JSON.stringify(store));
}
