import test from "node:test";
import assert from "node:assert/strict";
import {
  apiBase,
  defaultNet,
  hashscanUrl,
  mirrorApi,
  NET_COOKIE,
  NET_INFO,
  netCookie,
  netFromCookieHeader,
  otherNet,
  parseNet,
  readNet,
  resolveNet,
  withNet,
} from "./network.ts";

test("readNet accepts only the two exact names", () => {
  assert.equal(readNet("mainnet"), "mainnet");
  assert.equal(readNet("testnet"), "testnet");
  assert.equal(readNet(["mainnet", "testnet"]), "mainnet");
  for (const v of ["Mainnet", "main", "", undefined, null, 3, []]) assert.equal(readNet(v), null);
});

test("defaultNet is testnet unless the env names a valid network", () => {
  assert.equal(defaultNet(undefined), "testnet");
  assert.equal(defaultNet(""), "testnet");
  assert.equal(defaultNet("nonsense"), "testnet");
  assert.equal(defaultNet("mainnet"), "mainnet");
  assert.equal(defaultNet(" mainnet "), "mainnet");
  assert.equal(defaultNet("testnet"), "testnet");
});

test("defaultNet reads NEXT_PUBLIC_DEFAULT_NET when no value is passed", () => {
  const before = process.env.NEXT_PUBLIC_DEFAULT_NET;
  try {
    delete process.env.NEXT_PUBLIC_DEFAULT_NET;
    assert.equal(defaultNet(), "testnet");
    process.env.NEXT_PUBLIC_DEFAULT_NET = "mainnet";
    assert.equal(defaultNet(), "mainnet");
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_DEFAULT_NET;
    else process.env.NEXT_PUBLIC_DEFAULT_NET = before;
  }
});

test("parseNet falls back to the default, so a typo never points at real money", () => {
  assert.equal(parseNet("mainnet"), "mainnet");
  assert.equal(parseNet("testnet", "mainnet"), "testnet");
  for (const v of ["Mainnet", "", undefined, null, 3]) assert.equal(parseNet(v, "testnet"), "testnet");
  assert.equal(parseNet(undefined, "mainnet"), "mainnet");
});

test("resolveNet: the URL wins, then the remembered choice, then the default", () => {
  assert.equal(resolveNet("mainnet", "testnet", "testnet"), "mainnet");
  assert.equal(resolveNet("testnet", "mainnet", "mainnet"), "testnet");
  assert.equal(resolveNet(undefined, "mainnet", "testnet"), "mainnet");
  assert.equal(resolveNet("bogus", "mainnet", "testnet"), "mainnet");
  assert.equal(resolveNet(null, "bogus", "testnet"), "testnet");
  assert.equal(resolveNet(null, null, "mainnet"), "mainnet");
  assert.equal(resolveNet(null, undefined, "testnet"), "testnet");
});

test("otherNet flips the network", () => {
  assert.equal(otherNet("testnet"), "mainnet");
  assert.equal(otherNet("mainnet"), "testnet");
});

test("withNet always writes the network and keeps other query values and the fragment", () => {
  assert.equal(withNet("/campaigns", "testnet"), "/campaigns?net=testnet");
  assert.equal(withNet("/campaigns", "mainnet"), "/campaigns?net=mainnet");
  assert.equal(withNet("/campaigns?net=mainnet&x=1", "testnet"), "/campaigns?net=testnet&x=1");
  assert.equal(withNet("/campaigns?x=1", "mainnet"), "/campaigns?x=1&net=mainnet");
  assert.equal(withNet("/#books", "mainnet"), "/?net=mainnet#books");
  assert.equal(withNet("/test?net=testnet#reports", "mainnet"), "/test?net=mainnet#reports");
  assert.equal(withNet("?a=b", "testnet"), "/?a=b&net=testnet");
});

test("netCookie remembers for a year across the whole site", () => {
  const c = netCookie("mainnet");
  assert.match(c, new RegExp(`^${NET_COOKIE}=mainnet;`));
  assert.match(c, /Path=\//);
  assert.match(c, /Max-Age=31536000/);
  assert.match(c, /SameSite=Lax/);
  assert.doesNotMatch(c, /Secure/);
  assert.match(netCookie("testnet", true), /; Secure$/);
});

test("netFromCookieHeader finds the remembered network among other cookies", () => {
  assert.equal(netFromCookieHeader(`a=1; ${NET_COOKIE}=mainnet; b=2`), "mainnet");
  assert.equal(netFromCookieHeader(`${NET_COOKIE}=testnet`), "testnet");
  assert.equal(netFromCookieHeader(`${NET_COOKIE}=evil`), null);
  assert.equal(netFromCookieHeader("a=1"), null);
  assert.equal(netFromCookieHeader(""), null);
  assert.equal(netFromCookieHeader(null), null);
});

test("NET_INFO carries the plain meaning and the Hedera chain id", () => {
  assert.equal(NET_INFO.testnet.meaning, "Test network: play money, nothing here costs anything");
  assert.equal(NET_INFO.mainnet.meaning, "Main network: real USDC and HBAR");
  assert.equal(NET_INFO.testnet.chainId, 296);
  assert.equal(NET_INFO.mainnet.chainId, 295);
  assert.equal(NET_INFO.testnet.escrow, "0.0.11741687");
  assert.equal(NET_INFO.mainnet.escrow, "0.0.10978020");
});

test("hashscanUrl and mirrorApi point at the chosen network", () => {
  assert.equal(hashscanUrl("testnet", "contract", "0.0.11741687"), "https://hashscan.io/testnet/contract/0.0.11741687");
  assert.equal(hashscanUrl("mainnet", "token", " 0.0.456858 "), "https://hashscan.io/mainnet/token/0.0.456858");
  assert.equal(mirrorApi("testnet"), "https://testnet.mirrornode.hedera.com/api/v1");
  assert.equal(mirrorApi("mainnet"), "https://mainnet-public.mirrornode.hedera.com/api/v1");
});

test("apiBase falls back to the live hosts without a trailing slash", () => {
  assert.equal(apiBase("testnet"), "https://testnet.35-154-253-246.sslip.io");
  assert.equal(apiBase("mainnet"), "https://api.35-154-253-246.sslip.io");
});
