import test from "node:test";
import assert from "node:assert/strict";
import {
  agentAccountFromUaid,
  appLabel,
  bondsCallData,
  bondStatus,
  booksSentence,
  budgetLeft,
  describeEntry,
  entryAmount,
  fmtUsd,
  hashscanTxUrl,
  isEvmAddress,
  isHederaAccountId,
  isLocalUrl,
  kindRows,
  margin,
  microToUsdc,
  onlyTeamDemoCampaign,
  openCampaigns,
  testerRouteUrl,
  timeLeft,
  type AgentPnl,
  type Campaign,
  type LedgerEntry,
} from "./public-api.ts";

// The mainnet figures as the live API returned them on 2026-12-05.
const pnl: AgentPnl = {
  revenueUsd: 0.35,
  costsUsd: 0.050208,
  profitUsd: 0.299792,
  paidToTestersUsd: 1.5,
  reportsVerified: 2,
  byKind: {
    LLM_COST: { kind: "LLM_COST", usd: -0.031542, n: 2 },
    GAS_COST: { kind: "GAS_COST", usd: -0.0186659594624, n: 2 },
    SLASH: { kind: "SLASH", usd: 0.1, n: 1 },
    FEE: { kind: "FEE", usd: 0.25, n: 3 },
    PAYOUT: { kind: "PAYOUT", usd: 1.5, n: 1 },
  },
};

const campaign = (over: Partial<Campaign>): Campaign => ({
  id: "c1",
  appUrl: "https://shop.example.com",
  status: "FUNDED",
  budgetUsdc: 10,
  spentUsdc: 4.825,
  payouts: { session: 0.25, bug: { low: 1, medium: 2, high: 3 } },
  endsAt: "2026-12-05T15:00:00.000Z",
  chainCampaignId: 17,
  ...over,
});
const NOW = new Date("2026-12-05T14:00:00.000Z").getTime();

test("booksSentence states earned, spent and profit in one line", () => {
  assert.equal(booksSentence(pnl, "mainnet"), "The agent has earned $0.35 and spent $0.05 on Hedera mainnet, a profit of $0.30.");
  assert.match(booksSentence({ ...pnl, revenueUsd: 0, profitUsd: -0.05 }, "testnet"), /testnet, a loss of \$0\.05\.$/);
});

test("fmtUsd never shows a non-zero amount as $0.00", () => {
  assert.equal(fmtUsd(0.0019), "<$0.01");
  assert.equal(fmtUsd(-0.0019, { sign: true }), "-<$0.01");
  assert.equal(fmtUsd(0), "$0.00");
  assert.equal(fmtUsd(0.1, { sign: true }), "+$0.10");
  assert.equal(fmtUsd(-0.0107, { sign: true }), "-$0.01");
});

test("kindRows orders revenue, then costs, then pass-through money, with bars relative to revenue", () => {
  const rows = kindRows(pnl);
  assert.deepEqual(rows.map((r) => r.kind), ["FEE", "SLASH", "LLM_COST", "GAS_COST", "PAYOUT"]);
  assert.ok(Math.abs(rows[0].share - 0.25 / 0.35) < 1e-9);
  assert.ok(rows[2].usd < 0);
  assert.equal(rows[4].share, 0);
  assert.deepEqual(kindRows({ ...pnl, byKind: {} }), []);
});

test("margin is profit over revenue, or null without revenue", () => {
  assert.equal(margin(pnl), 86);
  assert.equal(margin({ ...pnl, revenueUsd: 0 }), null);
});

test("describeEntry reads the notes the agent writes", () => {
  const e = (kind: LedgerEntry["kind"], note: string): LedgerEntry => ({ at: "", kind, amountUsd: 0, note });
  assert.deepEqual(describeEntry(e("PAYOUT", "high bug to 0.0.10978025")), { what: "Paid a tester for a reproduced high-severity bug", who: "0.0.10978025" });
  assert.equal(describeEntry(e("SLASH", "bond slash 0.0.10978025")).who, "0.0.10978025");
  assert.match(describeEntry(e("FEE", "10% payout fee")).what, /10% fee/);
  assert.match(describeEntry(e("FEE", "report fee")).what, /checking a bug report/);
  assert.match(describeEntry(e("GAS_COST", "1 contract txs + 2 HCS messages")).what, /1 contract call and 2 public log messages/);
  assert.match(describeEntry(e("PAYOUT", "session reward s_0f9e")).what, /genuine session/);
  assert.match(describeEntry(e("LLM_COST", "Sonnet plan + Haiku judge")).what, /planned a replay/);
  assert.equal(describeEntry(e("FEE", "something new")).what, "something new");
});

test("describeEntry reads the inputs the agent pays for on Hedera", () => {
  const e = (kind: LedgerEntry["kind"], note: string): LedgerEntry => ({ at: "", kind, amountUsd: 0, note });
  assert.deepEqual(describeEntry(e("LLM_COST", "Sonnet plan + Haiku judge: claude-haiku-5-5 call paid to the LLM treasury 0.0.11756795 over x402 (20012008 of 0.0.0)")),
    { what: "Paid the team's LLM treasury on Hedera for a model call (checking a report, claude-haiku-5-5)", who: "LLM treasury 0.0.11756795" });
  assert.match(describeEntry(e("LLM_COST", "session review s_42b9: claude-haiku-5-5 call paid to the LLM treasury 0.0.11756795 over x402 (1 of 0.0.0)")).what, /reviewing a session/);
  assert.deepEqual(describeEntry(e("INPUT_COST", "second opinion from api.rhizo.reza.dev over x402 (6123675 of 0.0.0)")),
    { what: "Bought a second opinion on a report from another service, over x402", who: "api.rhizo.reza.dev" });
  assert.equal(describeEntry(e("INPUT_COST", "")).who, "other service");
});

test("kindRows lists bought inputs as a cost, after model calls", () => {
  const rows = kindRows({ ...pnl, byKind: { ...pnl.byKind, INPUT_COST: { kind: "INPUT_COST", usd: -0.00306, n: 1 } } });
  assert.deepEqual(rows.map((r) => r.kind), ["FEE", "SLASH", "LLM_COST", "INPUT_COST", "GAS_COST", "PAYOUT"]);
  const input = rows.find((r) => r.kind === "INPUT_COST");
  assert.equal(input?.group, "cost");
  assert.ok((input?.usd ?? 0) < 0);
});

test("entryAmount signs money from the agent's side and leaves pass-through unsigned", () => {
  assert.deepEqual(entryAmount({ at: "", kind: "SLASH", amountUsd: 0.1 }), { text: "+$0.10", tone: "ok" });
  assert.deepEqual(entryAmount({ at: "", kind: "GAS_COST", amountUsd: -0.0107 }), { text: "-$0.01", tone: "no" });
  assert.deepEqual(entryAmount({ at: "", kind: "PAYOUT", amountUsd: 1.5 }), { text: "$1.50", tone: "mute" });
});

test("hashscanTxUrl turns a Hedera transaction id into HashScan's form", () => {
  assert.equal(
    hashscanTxUrl("mainnet", "0.0.10978013@1796474031.394861201"),
    "https://hashscan.io/mainnet/transaction/0.0.10978013-1796474031-394861201",
  );
});

test("isLocalUrl spots addresses only the test machine can open", () => {
  for (const u of ["http://127.0.0.1:4173", "http://localhost:3000", "http://app.localhost", "http://10.0.0.5", "http://192.168.1.20:8080", "http://172.16.0.1", "http://[::1]:3000", "http://printer.local", "http://169.254.169.254", "not a url"]) {
    assert.equal(isLocalUrl(u), true, u);
  }
  for (const u of ["https://try.35-154-253-246.sslip.io", "https://shop.example.com", "http://8.8.8.8", "https://172.32.0.1"]) {
    assert.equal(isLocalUrl(u), false, u);
  }
});

test("openCampaigns keeps funded, running campaigns with budget that a browser can reach", () => {
  const list = [
    campaign({ id: "late", endsAt: "2026-12-06T00:00:00.000Z" }),
    campaign({ id: "soon" }),
    campaign({ id: "ended", endsAt: "2026-12-05T13:00:00.000Z" }),
    campaign({ id: "empty", spentUsdc: 9.99 }),
    campaign({ id: "local", appUrl: "http://127.0.0.1:4173" }),
    campaign({ id: "draft", status: "DRAFT" }),
  ];
  assert.deepEqual(openCampaigns(list, NOW).map((c) => c.id), ["soon", "late"]);
  assert.equal(budgetLeft(campaign({})), 5.175);
});

test("onlyTeamDemoCampaign is true only while every campaign is on-chain campaign 1", () => {
  assert.equal(onlyTeamDemoCampaign([campaign({ chainCampaignId: 1 })]), true);
  assert.equal(onlyTeamDemoCampaign([campaign({ chainCampaignId: 1 }), campaign({ chainCampaignId: 2 })]), false);
  assert.equal(onlyTeamDemoCampaign([]), false);
});

test("timeLeft reads naturally", () => {
  assert.equal(timeLeft("2026-12-05T14:41:00.000Z", NOW), "41 min");
  assert.equal(timeLeft("2026-12-06T12:00:00.000Z", NOW), "22 h");
  assert.equal(timeLeft("2026-12-09T14:00:00.000Z", NOW), "4 days");
  assert.equal(timeLeft("2026-12-05T13:00:00.000Z", NOW), "ended");
});

test("validation and labels", () => {
  assert.ok(isHederaAccountId("0.0.10978025"));
  assert.ok(!isHederaAccountId("10978025"));
  assert.ok(isEvmAddress("0x6e585d812f72df2443925000b3d7060e331201f5"));
  assert.ok(!isEvmAddress("0x6e58"));
  assert.deepEqual(appLabel("https://shop.35-154-253-246.sslip.io"), { name: "Demo shop", host: "shop.35-154-253-246.sslip.io" });
  assert.equal(appLabel("https://my.app.dev").name, "my.app.dev");
  assert.equal(testerRouteUrl("https://shop.example.com/"), "https://shop.example.com/tester");
});

test("agentAccountFromUaid reads the account out of the agent id", () => {
  assert.equal(agentAccountFromUaid("uaid:aid:97;uid=verifier;registry=qa-init;nativeId=hedera:mainnet:0.0.10978013"), "0.0.10978013");
  assert.equal(agentAccountFromUaid(undefined), null);
});

test("bondStatus follows the contract's rule: at least one slash's worth to test", () => {
  const fees = { bondUsdc: 0.5, slashUsdc: 0.1 };
  assert.deepEqual(bondStatus(0.4, fees), { canTest: true, sentence: "Your bond is 0.40 USDC. You can start sessions; it covers 4 reports the agent cannot reproduce." });
  assert.equal(bondStatus(0.1, fees).canTest, true);
  assert.equal(bondStatus(0.05, fees).canTest, false);
  assert.match(bondStatus(0, fees).sentence, /^No bond yet/);
});

test("bond reads: call data and the contract's micro-USDC result", () => {
  assert.equal(
    bondsCallData("0x6e585d812f72df2443925000b3d7060e331201f5"),
    "0xfe10d7740000000000000000000000006e585d812f72df2443925000b3d7060e331201f5",
  );
  assert.equal(microToUsdc("0x0000000000000000000000000000000000000000000000000000000000061a80"), 0.4);
  assert.equal(microToUsdc("0x"), 0);
  assert.throws(() => bondsCallData("0.0.1"));
});
