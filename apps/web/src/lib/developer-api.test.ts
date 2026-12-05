import test from "node:test";
import assert from "node:assert/strict";
import { apiBase, parseNet, withNet } from "./developer-api.ts";

test("parseNet only returns mainnet for the exact value, so a typo never points at real money", () => {
  assert.equal(parseNet("mainnet"), "mainnet");
  assert.equal(parseNet(["mainnet", "testnet"]), "mainnet");
  for (const v of ["testnet", "Mainnet", "", undefined, null, 3]) assert.equal(parseNet(v), "testnet");
});

test("withNet keeps testnet out of the URL and keeps other query values", () => {
  assert.equal(withNet("/campaigns", "testnet"), "/campaigns");
  assert.equal(withNet("/campaigns", "mainnet"), "/campaigns?net=mainnet");
  assert.equal(withNet("/campaigns?net=mainnet&x=1", "testnet"), "/campaigns?x=1");
  assert.equal(withNet("/campaigns?x=1", "mainnet"), "/campaigns?x=1&net=mainnet");
});

test("apiBase falls back to the live hosts without a trailing slash", () => {
  assert.equal(apiBase("testnet"), "https://testnet.35-154-253-246.sslip.io");
  assert.equal(apiBase("mainnet"), "https://api.35-154-253-246.sslip.io");
});
