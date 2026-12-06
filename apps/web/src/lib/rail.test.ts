import test from "node:test";
import assert from "node:assert/strict";
import {
  isTachiTxId,
  railOf,
  showRailTag,
  tachiAddressUrl,
  tachiFundCommand,
  tachiRail,
  tachiTesterHint,
  txExplorerName,
  txUrl,
} from "./rail.ts";

const HASH = "a".repeat(32) + "0123456789abcdef0123456789ABCDEF";

test("railOf reads tachi and treats everything else as hedera", () => {
  assert.equal(railOf({ rail: "tachi" }), "tachi");
  assert.equal(railOf({ rail: "hedera" }), "hedera");
  for (const x of [{}, { rail: "bitcoin" }, { rail: null }, null, undefined]) assert.equal(railOf(x), "hedera");
});

test("tachiRail finds the tachi rail on testnet only", () => {
  const agent = { rails: [{ id: "hedera" }, { id: "tachi", escrow: "0x" + "1".repeat(40) }] };
  assert.equal(tachiRail(agent)?.escrow, "0x" + "1".repeat(40));
  assert.equal(tachiRail(agent, "testnet")?.id, "tachi");
  assert.equal(tachiRail(agent, "mainnet"), null);
  assert.equal(tachiRail({ rails: [{ id: "hedera" }] }), null);
  assert.equal(tachiRail({}), null);
  assert.equal(tachiRail(null), null);
});

test("isTachiTxId accepts 64 hex with or without 0x, nothing else", () => {
  assert.equal(isTachiTxId(HASH), true);
  assert.equal(isTachiTxId(`0x${HASH}`), true);
  assert.equal(isTachiTxId(` 0X${HASH} `), true);
  for (const s of ["0.0.11727648@1796481315.610884196", HASH.slice(1), `${HASH}0`, "0x" + "g".repeat(64), ""]) assert.equal(isTachiTxId(s), false);
});

test("txUrl sends Tachi ids to the Tachi explorer without the 0x", () => {
  assert.equal(txUrl("testnet", `0x${HASH}`), `https://signet.tachibtcscan.com/tx/${HASH}`);
  assert.equal(txUrl("testnet", HASH), `https://signet.tachibtcscan.com/tx/${HASH}`);
});

test("txUrl keeps Hedera ids on HashScan in its dash form", () => {
  assert.equal(txUrl("mainnet", "0.0.10978013@1796474031.394861201"), "https://hashscan.io/mainnet/transaction/0.0.10978013-1796474031-394861201");
  assert.equal(txUrl("testnet", "0.0.1-2-3"), "https://hashscan.io/testnet/transaction/0.0.1-2-3");
});

test("txUrl follows an explicit rail over the shape of the id", () => {
  // A Hedera wallet transaction hash has the same shape as a Tachi id.
  assert.equal(txUrl("testnet", `0x${HASH}`, "hedera"), `https://hashscan.io/testnet/transaction/0x${HASH}`);
  assert.equal(txUrl("testnet", `0x${HASH}`, "tachi"), `https://signet.tachibtcscan.com/tx/${HASH}`);
  assert.equal(txExplorerName(HASH), "Tachi explorer");
  assert.equal(txExplorerName(HASH, "hedera"), "HashScan");
  assert.equal(txExplorerName("0.0.1@2.3"), "HashScan");
});

test("tachiAddressUrl uses the rail's explorer when given", () => {
  const a = "0x" + "b".repeat(40);
  assert.equal(tachiAddressUrl(null, a), `https://signet.tachibtcscan.com/address/${a}`);
  assert.equal(tachiAddressUrl({ id: "tachi", explorer: "https://x.example/" }, a), `https://x.example/address/${a}`);
});

test("showRailTag stays hidden until the API sends a rail, and for Hedera on mainnet", () => {
  assert.equal(showRailTag("testnet", {}), false);
  assert.equal(showRailTag("mainnet", {}), false);
  assert.equal(showRailTag("testnet", { rail: "hedera" }), true);
  assert.equal(showRailTag("mainnet", { rail: "hedera" }), false);
  assert.equal(showRailTag("testnet", { rail: "tachi" }), true);
});

test("tachiFundCommand carries the budget and the duration in hours", () => {
  assert.equal(tachiFundCommand(10), "node packages/tachi/bin/qa-init-tachi.mjs fund --role developer --usdc 10 --hours 24 --yes");
  assert.equal(tachiFundCommand(2.5, 3 * 24 * 3600), "node packages/tachi/bin/qa-init-tachi.mjs fund --role developer --usdc 2.5 --hours 72 --yes");
  assert.match(tachiFundCommand(1, 1800), /--hours 0\.5 /);
});

test("tachiTesterHint says what is missing, in order", () => {
  assert.match(tachiTesterHint(null)!, /Register/);
  assert.match(tachiTesterHint({})!, /Tachi address/);
  assert.match(tachiTesterHint({ tachiAddress: "0x1", tachiBonded: false })!, /Stake/);
  assert.equal(tachiTesterHint({ tachiAddress: "0x1", tachiBonded: true }), null);
});
