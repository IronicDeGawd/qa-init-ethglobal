import test from "node:test";
import assert from "node:assert/strict";
import { HandoffError, handoffError, handoffUrl, startHandoff } from "./handoff.ts";

test("handoffUrl puts the pass in the fragment of the app's tester page", () => {
  assert.equal(handoffUrl("https://shop.example.com", "abc123"), "https://shop.example.com/tester#qa-pass=abc123");
  assert.equal(handoffUrl("https://shop.example.com/", "abc"), "https://shop.example.com/tester#qa-pass=abc");
  assert.equal(handoffUrl("https://x.dev/app//", "abc"), "https://x.dev/app/tester#qa-pass=abc");
});

test("handoffUrl URL-encodes the pass", () => {
  assert.equal(handoffUrl("https://a.dev", "a+b/c=d&e#f"), "https://a.dev/tester#qa-pass=a%2Bb%2Fc%3Dd%26e%23f");
});

test("402 points at the bond and keeps the API text and code", () => {
  const e = handoffError(402, { error: "stake the 0.50 USDC tester bond in CampaignEscrow before testing" });
  assert.equal(e.kind, "bond");
  assert.equal(e.status, 402);
  assert.equal(e.apiError, "stake the 0.50 USDC tester bond in CampaignEscrow before testing");
  assert.match(e.message, /bond/);
});

test("409 Tachi codes point at the Tachi block", () => {
  const a = handoffError(409, { error: "set your Tachi address first", code: "TACHI_ADDRESS_REQUIRED" });
  assert.equal(a.kind, "tachi-address");
  assert.equal(a.code, "TACHI_ADDRESS_REQUIRED");
  assert.equal(a.apiError, "set your Tachi address first");
  const b = handoffError(409, { error: "stake on Tachi", code: "TACHI_BOND_REQUIRED" });
  assert.equal(b.kind, "tachi-bond");
  assert.equal(b.code, "TACHI_BOND_REQUIRED");
});

test("403 bot check failed asks for a new check", () => {
  assert.equal(handoffError(403, { error: "bot check failed" }).kind, "bot");
  assert.equal(handoffError(403, { error: "campaign is not open" }).kind, "other");
});

test("anything else shows the API's own text", () => {
  const e = handoffError(401, { error: "wrong tester key", code: "X" });
  assert.equal(e.kind, "other");
  assert.equal(e.message, "wrong tester key");
  assert.equal(e.code, "X");
  assert.equal(handoffError(500, null).message, "The API refused the session (500).");
  assert.equal(handoffError(0, null).kind, "unreachable");
});

async function withFetch(impl: typeof fetch, run: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    await run();
  } finally {
    globalThis.fetch = real;
  }
}

const input = { campaignId: "c1", testerId: "t1", testerKey: "k1", turnstileToken: "tok" };

test("startHandoff posts handoff: true and returns the pass", async () => {
  const ok = { sessionId: "s1", pass: "p1", passExpiresAt: "2026-12-06T15:00:00Z", appUrl: "https://shop.example.com" };
  let sent: { url: string; body: unknown } | null = null;
  await withFetch(
    (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify(ok), { status: 201 });
    }) as unknown as typeof fetch,
    async () => {
      assert.deepEqual(await startHandoff("testnet", input), ok);
    },
  );
  assert.ok(sent);
  const s = sent as { url: string; body: unknown };
  assert.match(s.url, /\/api\/tester-sessions$/);
  assert.deepEqual(s.body, { ...input, handoff: true });
});

test("startHandoff maps refusals, network failures and a pass-less answer", async () => {
  await withFetch((async () => new Response(JSON.stringify({ error: "bot check failed" }), { status: 403 })) as unknown as typeof fetch, async () => {
    await assert.rejects(startHandoff("mainnet", input), (e: unknown) => e instanceof HandoffError && e.kind === "bot");
  });
  await withFetch((async () => {
    throw new TypeError("network");
  }) as unknown as typeof fetch, async () => {
    await assert.rejects(startHandoff("testnet", input), (e: unknown) => e instanceof HandoffError && e.kind === "unreachable");
  });
  await withFetch((async () => new Response(JSON.stringify({ sessionId: "s", token: "t", expiresAt: "x" }), { status: 201 })) as unknown as typeof fetch, async () => {
    await assert.rejects(startHandoff("testnet", input), (e: unknown) => e instanceof HandoffError && e.kind === "other" && /pass/.test(e.message));
  });
});
