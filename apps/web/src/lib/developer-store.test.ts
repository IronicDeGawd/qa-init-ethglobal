import test from "node:test";
import assert from "node:assert/strict";
import { DEV_STORE_KEY, loadDeveloper, saveDeveloper } from "./developer-store.ts";
import type { StorageLike } from "./tester-store.ts";

function memory(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(initial ? [[DEV_STORE_KEY, initial]] : []);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

test("remembers one developer account per network", () => {
  const s = memory();
  saveDeveloper(s, "testnet", " 0.0.123 ");
  saveDeveloper(s, "mainnet", "0.0.9");
  assert.equal(loadDeveloper(s, "testnet"), "0.0.123");
  assert.equal(loadDeveloper(s, "mainnet"), "0.0.9");
  saveDeveloper(s, "testnet", "0.0.456");
  assert.equal(loadDeveloper(s, "testnet"), "0.0.456");
  assert.equal(loadDeveloper(s, "mainnet"), "0.0.9");
});

test("ignores anything that is not an account id, and broken storage", () => {
  const s = memory();
  saveDeveloper(s, "testnet", "0x1234");
  assert.equal(s.data.has(DEV_STORE_KEY), false);
  assert.equal(loadDeveloper(memory("{nope"), "testnet"), null);
  assert.equal(loadDeveloper(memory(JSON.stringify({ v: 2, accounts: { testnet: "0.0.1" } })), "testnet"), null);
  assert.equal(loadDeveloper(memory(JSON.stringify({ v: 1, accounts: { testnet: "<script>" } })), "testnet"), null);
});
