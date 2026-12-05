// The tester's id and key, kept in the browser per network. Versioned so a later schema can migrate or drop it.
// Pure functions over a Storage-like object, so it runs under `node --test`.
import type { Network } from "./public-api.ts";

export const STORE_KEY = "qa-init.tester";
export const STORE_VERSION = 1;

export type SavedTester = { id: string; key?: string; hederaAccountId?: string; evmAddress?: string; savedAt: string };
export type TesterStore = { v: typeof STORE_VERSION; testers: Partial<Record<Network, SavedTester>> };
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const empty = (): TesterStore => ({ v: STORE_VERSION, testers: {} });

function validTester(t: unknown): t is SavedTester {
  if (!t || typeof t !== "object") return false;
  const x = t as Record<string, unknown>;
  return typeof x.id === "string" && x.id.length > 0 && typeof x.savedAt === "string" && (x.key === undefined || typeof x.key === "string");
}

/** Reads the stored JSON. Anything unreadable, from another version, or malformed becomes an empty store. */
export function parseStore(raw: string | null): TesterStore {
  if (!raw) return empty();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return empty();
  }
  if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== STORE_VERSION) return empty();
  const testers = (data as { testers?: Record<string, unknown> }).testers ?? {};
  const out = empty();
  for (const n of ["mainnet", "testnet"] as const) if (validTester(testers[n])) out.testers[n] = testers[n] as SavedTester;
  return out;
}

export function loadTester(storage: StorageLike, network: Network): SavedTester | null {
  return parseStore(storage.getItem(STORE_KEY)).testers[network] ?? null;
}

export function saveTester(storage: StorageLike, network: Network, tester: Omit<SavedTester, "savedAt">, now = new Date()): SavedTester {
  const store = parseStore(storage.getItem(STORE_KEY));
  const saved: SavedTester = { ...tester, savedAt: now.toISOString() };
  store.testers[network] = saved;
  storage.setItem(STORE_KEY, JSON.stringify(store));
  return saved;
}

export function forgetTester(storage: StorageLike, network: Network): void {
  const store = parseStore(storage.getItem(STORE_KEY));
  delete store.testers[network];
  if (Object.keys(store.testers).length === 0) storage.removeItem(STORE_KEY);
  else storage.setItem(STORE_KEY, JSON.stringify(store));
}
