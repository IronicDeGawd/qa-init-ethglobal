import test from "node:test";
import assert from "node:assert/strict";
import { forgetTester, loadTester, parseStore, saveTester, STORE_KEY, type StorageLike } from "./tester-store.ts";

function memory(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(initial ? [[STORE_KEY, initial]] : []);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

test("saves and loads a tester per network", () => {
  const s = memory();
  saveTester(s, "testnet", { id: "t_1", key: "k1", hederaAccountId: "0.0.5" }, new Date("2026-12-05T00:00:00Z"));
  assert.deepEqual(loadTester(s, "testnet"), { id: "t_1", key: "k1", hederaAccountId: "0.0.5", savedAt: "2026-12-05T00:00:00.000Z" });
  assert.equal(loadTester(s, "mainnet"), null);
  assert.equal(JSON.parse(s.data.get(STORE_KEY)!).v, 1);
});

test("keeps the other network's tester when one is saved or forgotten", () => {
  const s = memory();
  saveTester(s, "testnet", { id: "t_test" });
  saveTester(s, "mainnet", { id: "t_main" });
  forgetTester(s, "testnet");
  assert.equal(loadTester(s, "testnet"), null);
  assert.equal(loadTester(s, "mainnet")?.id, "t_main");
  forgetTester(s, "mainnet");
  assert.equal(s.data.has(STORE_KEY), false);
});

test("ignores broken JSON, other versions and malformed entries", () => {
  assert.deepEqual(parseStore("{not json"), { v: 1, testers: {} });
  assert.deepEqual(parseStore(JSON.stringify({ v: 0, testers: { testnet: { id: "t", savedAt: "x" } } })), { v: 1, testers: {} });
  const mixed = parseStore(JSON.stringify({ v: 1, testers: { testnet: { id: "t", savedAt: "x" }, mainnet: { id: 4 } } }));
  assert.deepEqual(Object.keys(mixed.testers), ["testnet"]);
  assert.equal(loadTester(memory("null"), "testnet"), null);
});
