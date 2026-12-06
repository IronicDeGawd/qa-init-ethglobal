import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bugCost,
  budgetCoverage,
  CAMPAIGN_CREATED_TOPIC,
  campaignIdFromLogs,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeCreateCampaign,
  encodeStakeBond,
  BOND_GAS,
  SELECTOR,
  stakeAccountProblem,
  isPrivateAddress,
  longZeroAddress,
  readInstallCheck,
  registerErrorText,
  toMicroUsdc,
  validateCampaignForm,
  type CampaignForm,
  appHost,
  HEDERA_EVM,
  listSentence,
  mineSentence,
  parseAccountId,
  campaignsOf,
  sortCampaigns,
  durationText,
  hashscanTxId,
  isLive,
  isStuck,
  STUCK_AFTER_MS,
  pairSteps,
  paidToTesters,
  reportPaidUsdc,
  reportTableUsdc,
  reportFeeUsdc,
  readReport,
  cappedPaidUsdc,
  reviewErrorText,
  sessionLength,
  sessionOutcome,
  statusSentence,
  stepText,
  timelineText,
  type Campaign,
  type Report,
  type Session,
} from "./developer-api.ts";

const campaign: Campaign = {
  id: "c1",
  appUrl: "https://shop.example",
  status: "FUNDED",
  budgetUsdc: 10,
  spentUsdc: 4.825,
  payouts: { session: 0.25, bug: { low: 1, medium: 2, high: 3 } },
  endsAt: "2026-12-05T15:33:08.000Z",
  chainCampaignId: 17,
};
const NOW_LIVE = Date.parse("2026-12-05T15:00:00Z");
const report = (over: Partial<Report>): Report => ({ id: "r", sessionId: "s", title: "t", expected: "", actual: "", verdict: "PENDING", ...over });
const session = (over: Partial<Session>): Session => ({ id: "s", campaignId: "c1", testerId: "t", startedAt: "2026-12-05T14:33:50.000Z", eventCount: 0, ...over });

test("paidToTesters matches the live testnet run: high bug + reviewed low bug + one session reward", () => {
  const reports = [
    report({ verdict: "REPRODUCED", severity: "high", payoutTx: "x" }),
    report({ verdict: "REPRODUCED", severity: "low", payoutTx: "y", reviewedBy: "developer" }),
    report({ verdict: "NOT_REPRODUCED" }),
    report({ verdict: "REPRODUCED", severity: "medium" }), // no payout went through
  ];
  const sessions = [session({ verdict: "ACCEPTED", payoutTx: "z" }), session({ verdict: "REJECTED" }), session({ verdict: "ACCEPTED" })];
  assert.equal(paidToTesters(campaign, reports, sessions), 4.25);
  assert.equal(reportPaidUsdc(campaign, reports[3]), 0);
});

test("reportPaidUsdc uses what was really paid: the API field, else the budget-low note, else the table", () => {
  const capped = report({
    verdict: "REPRODUCED",
    severity: "high",
    payoutTx: "x",
    reason: "Checkout is broken. (budget low: paid 0.863636 of 3 USDC)",
  });
  assert.equal(cappedPaidUsdc(capped.reason), 0.863636);
  assert.equal(cappedPaidUsdc("The agent saw it."), null);
  assert.equal(reportPaidUsdc(campaign, capped), 0.863636);
  assert.equal(reportPaidUsdc(campaign, { ...capped, paidUsdc: 0.5 }), 0.5);
  assert.equal(reportPaidUsdc(campaign, { ...capped, reason: "ok" }), 3);
  assert.equal(reportPaidUsdc(campaign, report({ verdict: "DUPLICATE", paidUsdc: 0 })), 0);
  assert.equal(reportTableUsdc(campaign, capped), 3);
  assert.equal(reportTableUsdc(campaign, report({ verdict: "NOT_REPRODUCED", severity: "high" })), 0);
  assert.equal(paidToTesters(campaign, [capped], []), 0.863636);
});

test("reportFeeUsdc: charged once the replay ran, whatever the verdict, unless the agent says otherwise", () => {
  const ev = { evidence: { runLog: ["ok"] } };
  assert.equal(reportFeeUsdc(report({ verdict: "DUPLICATE", ...ev })), 0.05);
  assert.equal(reportFeeUsdc(report({ verdict: "INCONCLUSIVE", ...ev }), 0.07), 0.07);
  assert.equal(reportFeeUsdc(report({ verdict: "DUPLICATE", ...ev, feeChargedUsdc: 0 })), 0);
  assert.equal(reportFeeUsdc(report({ verdict: "DUPLICATE", feeChargedUsdc: 0.05 })), 0.05);
  assert.equal(reportFeeUsdc(report({ verdict: "PENDING", ...ev })), 0);
  assert.equal(reportFeeUsdc(report({ verdict: "INCONCLUSIVE", reason: "Not verified: campaign budget is used up. No fee charged." })), 0);
  assert.equal(reportFeeUsdc(report({ verdict: "REPRODUCED", ...ev, moneyError: "report fee: CONTRACT_REVERT_EXECUTED" })), 0);
  // A developer decision replaces the reason; a report the agent never replayed has no evidence and was never charged.
  assert.equal(reportFeeUsdc(report({ verdict: "REPRODUCED", reason: "Developer review: REPRODUCED", reviewedBy: "developer" })), 0);
  const read = readReport(campaign, report({ verdict: "REPRODUCED", severity: "high", payoutTx: "x", ...ev }));
  assert.deepEqual([read.paidUsdc, read.tableUsdc, read.feeUsdc], [3, 3, 0.05]);
});

test("isStuck: a pending check on an ended campaign, or older than 15 minutes, will not finish", () => {
  const pending = report({ verdict: "PENDING" });
  assert.equal(isStuck(pending, false, NOW_LIVE), true);
  assert.equal(isStuck(pending, true, NOW_LIVE), false);
  assert.equal(isStuck(pending, true, null), false);
  assert.equal(isStuck({ ...pending, createdAt: "2026-12-05T14:44:00Z" }, true, NOW_LIVE), true);
  assert.equal(isStuck({ ...pending, createdAt: "2026-12-05T14:50:00Z" }, true, NOW_LIVE), false);
  assert.equal(isStuck(pending, true, NOW_LIVE, "2026-12-05T14:40:00Z"), true);
  assert.equal(isStuck(pending, true, NOW_LIVE, "2026-12-05T14:59:00Z"), false);
  assert.equal(isStuck(report({ verdict: "REPRODUCED" }), false, NOW_LIVE), false);
  assert.equal(STUCK_AFTER_MS, 15 * 60_000);
  const sessions = [session({ id: "s", endedAt: "2026-12-05T14:00:00Z" })];
  assert.equal(readReport(campaign, pending, undefined, { live: true, now: NOW_LIVE, sessions }).stuck, true);
  assert.equal(readReport(campaign, pending).stuck, false);
  const stuck = readReport(campaign, pending, undefined, { live: false, now: NOW_LIVE });
  assert.equal(statusSentence(campaign, [stuck], NOW_LIVE), "Your campaign is live. 1 report so far, nothing needs you.");
});

test("isLive goes by the end time because the API keeps FUNDED until the refund runs", () => {
  assert.equal(isLive(campaign, NOW_LIVE), true);
  assert.equal(isLive(campaign, Date.parse("2026-12-05T16:00:00Z")), false);
  assert.equal(isLive({ ...campaign, status: "ENDED" }, NOW_LIVE), false);
});

test("statusSentence leads with what the developer must do", () => {
  assert.equal(
    statusSentence(campaign, [report({ verdict: "INCONCLUSIVE", evidence: {} }), report({ verdict: "PENDING" }), report({ verdict: "REPRODUCED" })], NOW_LIVE),
    "Your campaign is live. 3 reports so far, 1 needs your decision.",
  );
  const unchecked = report({ verdict: "INCONCLUSIVE", reason: "Not verified: campaign budget is used up. No fee charged." });
  assert.equal(statusSentence(campaign, [unchecked], NOW_LIVE), "Your campaign is live. 1 report so far, nothing needs you.");
  assert.equal(
    statusSentence(campaign, [report({ verdict: "INCONCLUSIVE", evidence: {} })], Date.parse("2026-12-06T00:00:00Z")),
    "Your campaign has ended. 1 report so far, nothing needs you.",
  );
  assert.equal(statusSentence(campaign, [report({ verdict: "PENDING" })], NOW_LIVE), "Your campaign is live. 1 report so far, 1 being checked by the agent.");
  assert.equal(
    statusSentence(campaign, [report({ verdict: "INCONCLUSIVE", reviewedBy: "developer" })], NOW_LIVE),
    "Your campaign is live. 1 report so far, nothing needs you.",
  );
  assert.match(statusSentence(campaign, [], NOW_LIVE), /No bug reports yet/);
  assert.equal(statusSentence(campaign, [], Date.parse("2026-12-06T00:00:00Z")), "Your campaign has ended. It received no bug reports.");
});

test("durationText and sessionLength read like a person would say them", () => {
  assert.equal(durationText(30_000), "less than a minute");
  assert.equal(durationText(41 * 60_000), "41 min");
  assert.equal(durationText(185 * 60_000), "3 h 5 min");
  assert.equal(durationText(24 * 3600_000), "24 h");
  assert.equal(durationText(3 * 24 * 3600_000), "3 days");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50.436Z", endedAt: "2026-12-05T14:35:03.084Z" }), "1 min 13 s");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50Z", endedAt: "2026-12-05T14:34:38Z" }), "48 s");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50Z" }), null);
});

test("sessionOutcome explains every reward state", () => {
  assert.equal(sessionOutcome(session({ verdict: "ACCEPTED", payoutTx: "x" }), 0.25).label, "Reward paid");
  assert.equal(sessionOutcome(session({ verdict: "REJECTED", reviewReason: "too little activity" }), 0.25).detail, "too little activity");
  assert.equal(sessionOutcome(session({}), 0.25).label, "In progress");
  assert.equal(sessionOutcome(session({ endedAt: "2026-12-05T14:34:00Z", eventCount: 5 }), 0.25).label, "Too short to review");
  assert.equal(sessionOutcome(session({ endedAt: "2026-12-05T14:34:00Z", eventCount: 50 }), 0.25).label, "Being reviewed");
});

test("hashscanTxId converts the SDK form and leaves other ids alone", () => {
  assert.equal(hashscanTxId("0.0.11727648@1796481315.610884196"), "0.0.11727648-1796481315-610884196");
  assert.equal(hashscanTxId("0xabc"), "0xabc");
});

test("tester and agent steps read as plain actions", () => {
  assert.equal(timelineText("navigate /"), "Opened /");
  assert.equal(timelineText('click <button id="add" data-price="4">Add to cart'), 'Clicked "Add to cart"');
  assert.equal(timelineText('type "WELCOME5" into <input id="coupon" placeholder="code"> (inside "Coupon")'), 'Typed "WELCOME5" into "Coupon"');
  assert.equal(timelineText("scroll 400"), "scroll 400");
  assert.equal(stepText({ action: "goto", url: "/" }), "Opened /");
  assert.equal(stepText({ action: "fill", selector: "#coupon", value: "WELCOME5" }), 'Typed "WELCOME5" into #coupon');
});

test("pairSteps lines up both sides and flags agent steps that failed", () => {
  const rows = pairSteps({
    timeline: ["navigate /", 'click <button id="add">Add to cart', 'click <button id="pay">Pay'],
    steps: [{ action: "goto", url: "/" }, { action: "click", selector: "#add" }],
    runLog: ["ok: goto /", "failed: click #add (timeout)"],
  });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { tester: "Opened /", agent: "Opened /", agentOk: true, agentNote: undefined });
  assert.equal(rows[1].agentOk, false);
  assert.equal(rows[1].agentNote, "failed: click #add (timeout)");
  assert.deepEqual(rows[2], { tester: 'Clicked "Pay"', agent: undefined, agentOk: undefined, agentNote: undefined });
  assert.deepEqual(pairSteps(undefined), []);
});

test("sortCampaigns puts running campaigns first, soonest ending first, then the most recently ended", () => {
  const c = (id: string, endsAt: string) => ({ ...campaign, id, endsAt });
  const sorted = sortCampaigns(
    [c("old", "2026-12-04T00:00:00Z"), c("late", "2026-12-07T00:00:00Z"), c("recent", "2026-12-05T10:00:00Z"), c("soon", "2026-12-05T16:00:00Z")],
    NOW_LIVE,
  );
  assert.deepEqual(sorted.map((x) => x.id), ["soon", "late", "recent", "old"]);
});

test("listSentence counts running and ended campaigns and waiting reports", () => {
  const ended = { ...campaign, endsAt: "2026-12-01T00:00:00Z" };
  assert.equal(listSentence([], 0, NOW_LIVE, "mainnet"), "There are no campaigns on mainnet yet.");
  assert.equal(listSentence([campaign, ended, ended], 1, NOW_LIVE, "testnet"), "1 campaign is running on testnet, 2 ended. 1 report is waiting for a developer's decision.");
  assert.equal(listSentence([ended], 0, NOW_LIVE, "testnet"), "No campaign is running on testnet right now; 1 campaign has ended.");
  assert.equal(listSentence([], 0, NOW_LIVE, "mainnet", 1), "There are no campaigns on mainnet yet. 1 test run is listed separately at the bottom.");
  assert.equal(
    listSentence([campaign], 0, NOW_LIVE, "testnet", 15),
    "1 campaign is running on testnet. 15 test runs are listed separately at the bottom.",
  );
  assert.equal(appHost("https://shop.example.com/"), "shop.example.com");
  assert.equal(appHost("not a url"), "not a url");
});

test("My campaigns: account ids, filtering on the funder, and the sentence on top", () => {
  assert.equal(parseAccountId(" 0.0.1234567 "), "0.0.1234567");
  for (const bad of ["", "0.0.", "1.0.5", "0x12", "0.0.12a", undefined, ["0.0.1"]]) assert.equal(parseAccountId(bad), null);
  const mine = { ...campaign, id: "a", developerAccountId: "0.0.5" };
  const theirs = { ...campaign, id: "b", developerAccountId: "0.0.6" };
  assert.deepEqual(campaignsOf([mine, theirs], "0.0.5"), { list: [mine], filtered: true });
  assert.deepEqual(campaignsOf([], "0.0.5"), { list: [], filtered: true });
  // Rows without the funder: filtered by the API only if shorter than the full list; else it is every campaign.
  assert.deepEqual(campaignsOf([campaign], "0.0.5"), { list: [campaign], filtered: false });
  assert.deepEqual(campaignsOf([campaign], "0.0.5", 1), { list: [campaign], filtered: false });
  assert.deepEqual(campaignsOf([campaign], "0.0.5", 20), { list: [campaign], filtered: true });
  const ended = { ...campaign, endsAt: "2026-12-01T00:00:00Z" };
  assert.equal(mineSentence("0.0.5", [], 0, NOW_LIVE, "testnet"), "No campaign on testnet was funded by 0.0.5.");
  assert.equal(
    mineSentence("0.0.5", [campaign, ended], 1, NOW_LIVE, "testnet"),
    "Showing the 2 campaigns funded by 0.0.5 on testnet: 1 running, 1 ended. 1 report is waiting for a developer's decision.",
  );
  assert.equal(mineSentence("0.0.5", [ended], 0, NOW_LIVE, "mainnet", 2), "Showing the one campaign funded by 0.0.5 on mainnet: 1 ended. 2 test runs are listed separately at the bottom.");
});

const FEES = { payoutFeeRate: 0.1, reportFeeUsdc: 0.05, bondUsdc: 0.5, slashUsdc: 0.1 };
const form: CampaignForm = {
  appUrl: "https://shop.example.com/",
  username: "",
  password: "",
  session: "0.25",
  low: "1",
  medium: "2",
  high: "3.00",
  budget: "10",
  durationSec: 24 * 3600,
};

test("validateCampaignForm turns a good form into a plan", () => {
  const { errors, plan } = validateCampaignForm(form, FEES);
  assert.deepEqual(errors, {});
  assert.deepEqual(plan, {
    appUrl: "https://shop.example.com",
    payouts: { session: 0.25, bug: { low: 1, medium: 2, high: 3 } },
    budgetUsdc: 10,
    durationSec: 86400,
    testAccount: undefined,
  });
  assert.deepEqual(validateCampaignForm({ ...form, username: "qa", password: "pw" }, FEES).plan?.testAccount, { username: "qa", password: "pw" });
});

test("validateCampaignForm explains every bad field", () => {
  const { errors, plan } = validateCampaignForm(
    { ...form, appUrl: "ftp://x", session: "-1", low: "0", medium: "abc", high: "1.1234567", budget: "0", username: "qa", durationSec: 5 },
    FEES,
  );
  assert.equal(plan, undefined);
  assert.deepEqual(Object.keys(errors).sort(), ["appUrl", "budget", "durationSec", "high", "low", "medium", "session", "username"]);
  assert.match(validateCampaignForm({ ...form, budget: "3" }, FEES).errors.budget ?? "", /3\.35 USDC/);
});

test("budgetCoverage counts payouts with the agent's fees included", () => {
  assert.equal(bugCost(3, FEES), 3.35);
  assert.equal(budgetCoverage(10, { session: 0.25, bug: { low: 1, medium: 2, high: 3 } }, FEES), "Covers about 2 high bugs, or 36 session rewards, including fees.");
  assert.equal(budgetCoverage(10, { session: 0, bug: { low: 1, medium: 2, high: 3 } }, FEES), "Covers about 2 high bugs, including fees.");
  assert.equal(budgetCoverage(0, { session: 0, bug: { low: 1, medium: 2, high: 3 } }, FEES), "");
});

test("isPrivateAddress blocks loopback, private and link-local ranges", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.80.130.21", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["35.154.253.246", "8.8.8.8", "2606:4700::1111", "172.32.0.1"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("readInstallCheck says plainly what was found at /tester", () => {
  assert.equal(readInstallCheck(200, "<title>qa-init tester</title>").state, "found");
  assert.equal(readInstallCheck(200, "<h1>Shop</h1>").state, "other-page");
  assert.match(readInstallCheck(404, "").message, /npx qa-init/);
  assert.equal(readInstallCheck(null, "").state, "unreachable");
  assert.match(readInstallCheck(301, "", "https://www.shop.example/tester").message, /www\.shop\.example/);
});

test("wallet calldata matches the escrow ABI and the deployed addresses", () => {
  const sigs = JSON.parse(readFileSync(new URL("../../../../contracts/deployments/CampaignEscrow.abi.json", import.meta.url), "utf8"));
  const abi = (Array.isArray(sigs) ? sigs : sigs.abi) as { type: string; name: string; inputs: { type: string }[] }[];
  const create = abi.find((x) => x.type === "function" && x.name === "createCampaign");
  assert.deepEqual(create?.inputs.map((i) => i.type), ["uint256", "uint64"]);
  const event = abi.find((x) => x.type === "event" && x.name === "CampaignCreated");
  assert.deepEqual(event?.inputs.map((i) => i.type), ["uint256", "address", "uint256", "uint64", "int64", "address"]);

  const dep = JSON.parse(readFileSync(new URL("../../../../contracts/deployments/testnet.json", import.meta.url), "utf8"));
  assert.equal(longZeroAddress(dep.escrowContractId), dep.escrowEvm.toLowerCase());
  assert.equal(longZeroAddress(dep.usdcTokenId), dep.usdcEvm.toLowerCase());
  assert.throws(() => longZeroAddress("0.0.x"));

  const TEN = BigInt(10_000_000);
  assert.equal(toMicroUsdc(10), TEN);
  assert.equal(toMicroUsdc(0.1 + 0.2), BigInt(300_000));
  assert.equal(
    encodeApprove(dep.escrowEvm, TEN),
    "0x095ea7b3" + "0".repeat(24) + "0000000000000000000000000000000000b329f7" + (10_000_000).toString(16).padStart(64, "0"),
  );
  assert.equal(encodeCreateCampaign(TEN, 3600), "0x99fd22f1" + (10_000_000).toString(16).padStart(64, "0") + (3600).toString(16).padStart(64, "0"));
  assert.equal(encodeBalanceOf("0xAbC").length, 10 + 64);
  assert.equal(encodeAllowance("0x1", "0x2").length, 10 + 128);
});

test("bond staking calldata matches CampaignEscrow.sol and the ABI: approve 0.50 USDC, then stakeBond(500000)", () => {
  const sol = readFileSync(new URL("../../../../contracts/src/CampaignEscrow.sol", import.meta.url), "utf8");
  assert.match(sol, /function stakeBond\(uint256 amount\) external/);
  assert.match(sol, /uint256 public constant BOND = 500_000;/);
  const abi = JSON.parse(readFileSync(new URL("../../../../contracts/deployments/CampaignEscrow.abi.json", import.meta.url), "utf8")) as {
    type: string;
    name: string;
    inputs: { type: string }[];
  }[];
  assert.deepEqual(abi.find((x) => x.type === "function" && x.name === "stakeBond")?.inputs.map((i) => i.type), ["uint256"]);
  // keccak256("stakeBond(uint256)") starts 0x0f1c6ec6 (worked out with ethers; the audit lists the same selector).
  assert.equal(SELECTOR.stakeBond, "0x0f1c6ec6");
  const bond = toMicroUsdc(0.5);
  assert.equal(bond, BigInt(500_000));
  assert.equal(encodeStakeBond(bond), "0x0f1c6ec6" + (500_000).toString(16).padStart(64, "0"));
  const dep = JSON.parse(readFileSync(new URL("../../../../contracts/deployments/testnet.json", import.meta.url), "utf8"));
  assert.equal(encodeApprove(longZeroAddress(dep.escrowContractId), bond).slice(-64), (500_000).toString(16).padStart(64, "0"));
  assert.equal(BOND_GAS, 1_000_000);
});

test("stakeAccountProblem refuses a wallet on another account than the tester's", () => {
  assert.equal(stakeAccountProblem("0.0.5", "0.0.5"), null);
  assert.match(stakeAccountProblem("0.0.6", "0.0.5") ?? "", /registered to 0\.0\.5/);
  assert.match(stakeAccountProblem(null, "0.0.5") ?? "", /HBAR/);
});

test("campaignIdFromLogs reads the id from the escrow's CampaignCreated event only", () => {
  const escrow = "0x0000000000000000000000000000000000b329f7";
  const logs = [
    { address: "0x0000000000000000000000000000000000b329f3", topics: ["0xddf252ad", "0x01"] },
    { address: "0xother", topics: [CAMPAIGN_CREATED_TOPIC, "0x" + "0".repeat(62) + "63"] },
    { address: escrow.toUpperCase().replace("0X", "0x"), topics: [CAMPAIGN_CREATED_TOPIC, "0x" + "0".repeat(62) + "12"] },
  ];
  assert.equal(campaignIdFromLogs(logs, escrow), 18);
  assert.equal(campaignIdFromLogs([], escrow), null);
});

test("registerErrorText points at the fix", () => {
  assert.match(registerErrorText(403, "x"), /different account/);
  assert.match(registerErrorText(409, "x"), /already registered/);
  assert.match(registerErrorText(400, "campaign is not active on-chain"), /few seconds/);
});

test("reviewErrorText says what to do for each failure", () => {
  assert.match(reviewErrorText(401, "x"), /developer key/);
  assert.match(reviewErrorText(409, "only unreviewed INCONCLUSIVE reports can be reviewed"), /already decided/);
  assert.equal(
    reviewErrorText(409, "this campaign is no longer active, so its reports cannot be decided"),
    "This campaign is no longer active, so its reports cannot be decided. Nothing was paid or charged.",
  );
  assert.equal(reviewErrorText(409, "The agent never checked this report."), "The agent never checked this report. Nothing was paid or charged.");
  assert.match(reviewErrorText(500, "boom"), /Nothing was paid/);
});

test("HEDERA_EVM asks the wallet for chain 296 on testnet and 295 on mainnet", () => {
  assert.equal(parseInt(HEDERA_EVM.testnet.chainId, 16), 296);
  assert.equal(parseInt(HEDERA_EVM.mainnet.chainId, 16), 295);
  assert.equal(HEDERA_EVM.testnet.chainName, "Hedera Testnet");
  assert.equal(HEDERA_EVM.mainnet.explorer, "https://hashscan.io/mainnet");
});
