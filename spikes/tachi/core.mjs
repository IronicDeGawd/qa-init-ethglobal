// The smallest core flow of the qa-init escrow on Tachi, with ONE key playing agent, developer and tester:
// deploy TestUSDC + TachiCampaignEscrow, mint, fund a campaign, stake a bond, charge the report fee, pay a
// tester, slash, two REJECTED actions (a non-agent payout refused in simulation, an overspend refused
// on-chain with a failed receipt), and the refund after the end time.
//
//   node --env-file=../../.env core.mjs            # dry run (default): sends nothing
//   node --env-file=../../.env core.mjs --send     # real Signet transactions, paid in sats from VTXOs
//
// Dry run: 1) compiles both contracts and checks code size limits, 2) simulates both deploys against the
// public Tachi RPC (tachi_evmCall, no key needed) and checks them against the 1,000,000 gas cap, 3) replays
// the whole step list on a local anvil (Cancun, Tachi's chain id) when Foundry is installed, with the same
// calldata and the same end-state checks the --send run makes.
// --send writes core-run.json (every tx hash with its explorer link, gas, fee, and the final balances).
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { JsonRpcProvider, AbiCoder, id as keccakId } from 'ethers';
import { contractAddress } from '@tachibtc/tachi-sdk-ts';
import { compileEscrow, compileTestUsdc } from '../../packages/tachi/compile.mjs';
import {
  escrowIface, tokenIface, decodeRevert, decodeLogs, gasLimitFor, gasReserveSats, txLink, contractLink, accountLink,
  CHAIN_ID, MAX_GAS,
} from '../../packages/tachi/index.mjs';
import { makeTachi } from '../../packages/tachi/client.mjs';
import { RPC, getJson, vtxosOf, loadWallet } from './wallet.mjs';

const SEND = process.argv.includes('--send');
const OUT = new URL('./core-run.json', import.meta.url);
const USDC = (n) => BigInt(Math.round(n * 1e6));
const MINT = USDC(20);
const BUDGET = USDC(10);
const BOND = USDC(0.5);
const PAY = USDC(1);
const DURATION = 120; // seconds: the refund step waits for this on Signet
const MIN_SATS = 3_000; // ~2.3M gas over the run at 1 millisat/gas, plus the largest single gas reserve
const EIP170 = 24_576; // max deployed code size
const EIP3860 = 49_152; // max init code size
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hashOf = (label) => keccakId(`qa-init/tachi-core/${label}`);

// ------------------------------------------------------------------ backends
// A backend sends as the one "owner" key and simulates as anyone. Both return the same record shape.

function tachiBackend(w) {
  const tachi = makeTachi({ rpcUrl: RPC });
  const signer = w.evmSigner;
  const rec = (r) => ({ hash: r.hash, link: r.link, status: r.status, gasUsed: r.gasUsed, gasLimit: r.gasLimit, feeSats: r.feeSats,
    refundSats: r.refundSats, height: r.height, revert: r.revert, contractAddress: r.contractAddress, events: r.events });
  return {
    name: 'tachi-signet',
    owner: signer.evm,
    deploy: async (what, initCode) => rec(await tachi.send(signer, { initCode }, { what })),
    call: async (what, to, data, { expectRevert = false } = {}) => rec(await tachi.send(signer, { to, data }, { what, expectRevert })),
    simulate: async (from, to, data) => {
      const r = await tachi.evmCall({ from, to, data });
      return { status: r.status === 1 ? 'SUCCESS' : 'REVERTED', gasUsed: r.gas_used, revert: r.status === 1 ? null : decodeRevert(r.return_data), returnData: r.return_data };
    },
    read: (to, data) => tachi.read(to, data),
    waitFor: (ms) => sleep(ms),
    link: txLink,
  };
}

async function anvilBackend() {
  const port = 18545 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.env.ANVIL_BIN || 'anvil', ['--port', String(port), '--hardfork', 'cancun', '--chain-id', String(CHAIN_ID), '--silent'], { stdio: 'ignore' });
  const provider = new JsonRpcProvider(`http://127.0.0.1:${port}`, Number(CHAIN_ID), { pollingInterval: 50, staticNetwork: true });
  for (let i = 0; i < 100; i++) { try { await provider.getBlockNumber(); break; } catch { await sleep(100); } }
  const signer = await provider.getSigner(0); // anvil's unlocked dev account: no key in this file
  const owner = await signer.getAddress();
  const revertData = (e) => e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  async function send(what, tx, expectRevert) {
    // A fixed gas limit for an expected revert, so the node mines it (as Tachi does) instead of refusing at estimation.
    const sent = await signer.sendTransaction(expectRevert ? { ...tx, gasLimit: 300_000n } : tx);
    const r = await provider.waitForTransaction(sent.hash);
    let revert = null;
    if (r.status !== 1) { try { await provider.call({ ...tx, from: owner, blockTag: r.blockNumber - 1 }); } catch (e) { revert = decodeRevert(revertData(e)); } }
    return { hash: r.hash, link: `(local anvil) ${r.hash}`, status: r.status === 1 ? 'SUCCESS' : 'REVERTED', gasUsed: Number(r.gasUsed),
      revert, contractAddress: r.contractAddress, events: decodeLogs(r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data }))) };
  }
  return {
    name: 'local-anvil',
    owner,
    deploy: (what, initCode) => send(what, { data: initCode }, false),
    call: (what, to, data, { expectRevert = false } = {}) => send(what, { to, data }, expectRevert),
    simulate: async (from, to, data) => {
      try { const out = await provider.call({ from, to, data }); return { status: 'SUCCESS', returnData: out, revert: null }; } catch (e) { return { status: 'REVERTED', revert: decodeRevert(revertData(e)) }; }
    },
    read: (to, data) => provider.call({ to, data }),
    waitFor: async (ms) => { await provider.send('evm_increaseTime', [Math.ceil(ms / 1000)]); await provider.send('evm_mine', []); },
    link: (h) => `(local anvil) ${h}`,
    close: () => proc.kill(),
  };
}

// ------------------------------------------------------------------ the flow

async function runFlow(be, { tester, treasury, steps = [], log = console.log }) {
  const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
  const add = (step, r, extra = {}) => {
    steps.push({ step, ...r, ...extra });
    const gas = r.gasUsed != null ? ` gas ${r.gasUsed}${r.feeSats != null ? `, fee ${r.feeSats} sats` : ''}` : '';
    log(`  ${step.padEnd(34)} ${r.status}${r.revert ? ` (${r.revert})` : ''}${gas}\n  ${' '.repeat(34)} ${r.link || ''}`);
    return r;
  };
  const must = (r, step) => { if (r.status !== 'SUCCESS') throw new Error(`${step} failed: ${r.revert || r.status} ${r.link || ''}`); return r; };

  const token = must(add('deploy TestUSDC', await be.deploy('deploy TestUSDC', t.bytecode)), 'deploy TestUSDC').contractAddress;
  const escrowInit = e.bytecode + AbiCoder.defaultAbiCoder().encode(['address', 'address'], [token, treasury]).slice(2);
  const escrow = must(add('deploy TachiCampaignEscrow', await be.deploy('deploy TachiCampaignEscrow', escrowInit)), 'deploy escrow').contractAddress;
  log(`  token ${token}\n  escrow ${escrow}`);
  const T = (fn, args) => tokenIface.encodeFunctionData(fn, args);
  const E = (fn, args) => escrowIface.encodeFunctionData(fn, args);
  const call = async (step, to, data, opts) => add(step, await be.call(step, to, data, opts));

  must(await call('mint 20 tUSDC to owner', token, T('mint', [be.owner, MINT])), 'mint');
  must(await call('approve budget + bond', token, T('approve', [escrow, BUDGET + BOND])), 'approve');
  const created = must(await call('createCampaign 10 tUSDC', escrow, E('createCampaign', [BUDGET, DURATION])), 'createCampaign');
  const id = Number(created.events.find((x) => x.event === 'CampaignCreated')?.args.id ?? 1);
  must(await call('stakeBond 0.5 tUSDC', escrow, E('stakeBond', [BOND])), 'stakeBond');
  must(await call('chargeReportFee 0.05 tUSDC', escrow, E('chargeReportFee', [id, hashOf('report-1')])), 'chargeReportFee');
  must(await call('payout 1 tUSDC to tester (+10%)', escrow, E('payout', [id, tester, PAY, hashOf('verdict-reproduced')])), 'payout');
  must(await call('slash owner bond 0.10 tUSDC', escrow, E('slash', [be.owner, hashOf('verdict-not-reproduced')])), 'slash');

  // Rejected 1: a key that is not the agent asks for a payout. Refused by the contract (simulation, no key needed).
  const notAgent = await be.simulate(tester, escrow, E('payout', [id, tester, PAY, hashOf('forged')]));
  steps.push({ step: 'REJECTED: non-agent payout (simulated)', from: tester, ...notAgent });
  log(`  ${'REJECTED: non-agent payout (sim)'.padEnd(34)} ${notAgent.status} (${notAgent.revert})`);
  if (notAgent.status !== 'REVERTED' || notAgent.revert !== 'NotAgent') throw new Error(`non-agent payout was not refused with NotAgent: ${notAgent.status} ${notAgent.revert}`);

  // Rejected 2: the agent tries to pay out more than the campaign has left. Sent for real: a failed receipt on-chain.
  const left = BUDGET - USDC(0.05) - PAY - PAY / 10n;
  const over = await call('REJECTED: overspend payout (sent)', escrow, E('payout', [id, tester, left, hashOf('overspend')]), { expectRevert: true });
  if (over.status !== 'REVERTED' || over.revert !== 'InsufficientBudget') throw new Error(`overspend was not refused with InsufficientBudget: ${over.status} ${over.revert}`);

  // Refund: anyone may call it once endsAt has passed; the leftover goes to the developer.
  for (let i = 0; ; i++) {
    const sim = await be.simulate(be.owner, escrow, E('refund', [id]));
    if (sim.status === 'SUCCESS') break;
    if (i === 0) log(`  waiting for the campaign end (${DURATION} s) before the refund: ${sim.revert}`);
    if (i > 40) throw new Error(`refund still refused after waiting: ${sim.revert}`);
    await be.waitFor(15_000);
  }
  must(await call('refund leftover to developer', escrow, E('refund', [id])), 'refund');

  // End state, checked against the rules.
  const u = async (to, data, iface, fn) => iface.decodeFunctionResult(fn, await be.read(to, data))[0];
  const bal = (who) => u(token, T('balanceOf', [who]), tokenIface, 'balanceOf');
  const c = escrowIface.decodeFunctionResult('campaigns', await be.read(escrow, E('campaigns', [id])));
  const final = {
    owner: await bal(be.owner), tester: await bal(tester), treasury: await bal(treasury), escrow: await bal(escrow),
    ownerBond: await u(escrow, E('bonds', [be.owner]), escrowIface, 'bonds'),
    campaign: { remaining: c.remaining, paidOut: c.paidOut, fees: c.fees, status: Number(c.status) },
  };
  const expect = {
    owner: MINT - BUDGET - BOND + left, tester: PAY, treasury: USDC(0.05) + PAY / 10n + USDC(0.1), escrow: BOND - USDC(0.1),
    ownerBond: BOND - USDC(0.1), campaign: { remaining: 0n, paidOut: PAY, fees: USDC(0.05) + PAY / 10n, status: 2 },
  };
  const checks = [];
  const eq = (name, got, want) => checks.push({ name, ok: got === want, got: String(got), want: String(want) });
  for (const k of ['owner', 'tester', 'treasury', 'escrow', 'ownerBond']) eq(k, final[k], expect[k]);
  for (const k of Object.keys(expect.campaign)) eq(`campaign.${k}`, final.campaign[k], expect.campaign[k]);
  return { token, escrow, campaignId: id, steps, final, checks };
}

// ------------------------------------------------------------------ main

const json = (x) => JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
const size = (hex) => (hex.length - 2) / 2;
console.log(`Contracts (solc ${t.solcVersion}, evmVersion cancun, optimizer 200)`);
for (const [n, c] of [['TestUSDC', t], ['TachiCampaignEscrow', e]]) {
  const ok = size(c.deployedBytecode) <= EIP170 && size(c.bytecode) <= EIP3860;
  console.log(`  ${n.padEnd(20)} runtime ${size(c.deployedBytecode)} bytes (limit ${EIP170}), init ${size(c.bytecode)} bytes (limit ${EIP3860}) ${ok ? 'OK' : 'TOO BIG'}`);
}

if (SEND && !process.env.TACHI_MNEMONIC) throw new Error('--send needs TACHI_MNEMONIC (run with node --env-file=../../.env)');
const w = process.env.TACHI_MNEMONIC ? loadWallet() : null;

// Deploy gas measured by simulation on the public Tachi Signet RPC (tachi_evmCall accepts any `from`).
const from = w?.evm || '0x000000000000000000000000000000000000dEaD';
const nonce = w ? BigInt((await getJson(`${RPC}/tachi_nonce?address=${w.pubKey}`)).nonce ?? 0) : 0n;
const predictedToken = contractAddress(from, nonce);
const escrowInit = e.bytecode + AbiCoder.defaultAbiCoder().encode(['address', 'address'], [predictedToken, w?.treasury.evm || from]).slice(2);
const tachi = makeTachi({ rpcUrl: RPC });
console.log(`\nDeploy gas, simulated on ${RPC} from ${from} (cap ${MAX_GAS} per transaction)`);
const measured = {};
for (const [n, code] of [['TestUSDC', t.bytecode], ['TachiCampaignEscrow', escrowInit]]) {
  const sim = await tachi.evmCall({ from, data: code });
  if (sim.status !== 1) throw new Error(`${n} deploy simulation failed: ${sim.error || decodeRevert(sim.return_data)}`);
  const limit = gasLimitFor(sim.gas_used); // throws if above the cap
  measured[n] = { gasUsed: sim.gas_used, gasLimit: Number(limit), reserveSats: Number(gasReserveSats(limit)), headroomToCap: Number(MAX_GAS) - sim.gas_used };
  console.log(`  ${n.padEnd(20)} gas_used ${sim.gas_used}, limit ${limit} (${sim.gas_used <= Number(MAX_GAS) ? 'fits' : 'DOES NOT FIT'}, ${Number(MAX_GAS) - sim.gas_used} under the cap), reserves ${gasReserveSats(limit)} sats`);
}

if (w) {
  const v = await vtxosOf(w.pubKey);
  console.log(`\nOwner key ${w.pubKey.slice(0, 16)}… (EVM ${w.evm}) has ${v.total} spendable sats in VTXOs; the run needs about ${MIN_SATS}.`);
  console.log(`  tester ${w.tester.evm} (${w.tester.path}), treasury ${w.treasury.evm} (${w.treasury.path})`);
}

if (!SEND) {
  const hasAnvil = spawnSync(process.env.ANVIL_BIN || 'anvil', ['--version']).status === 0;
  if (!hasAnvil) { console.log('\nanvil not found: skipping the local replay of the flow. Nothing sent.'); process.exit(0); }
  console.log('\nLocal replay of the full flow on anvil (Cancun, chain id 0x54434849): same calldata, same checks');
  const be = await anvilBackend();
  try {
    const run = await runFlow(be, { tester: '0x00000000000000000000000000000000000bee01', treasury: '0x00000000000000000000000000000000000fee01' });
    const bad = run.checks.filter((c) => !c.ok);
    const maxGas = Math.max(...run.steps.filter((s) => s.gasUsed).map((s) => s.gasUsed));
    const total = run.steps.reduce((s, x) => s + (x.hash ? x.gasUsed : 0), 0);
    console.log(`\n  end-state checks: ${run.checks.length - bad.length}/${run.checks.length} pass${bad.length ? `; FAILED: ${json(bad)}` : ''}`);
    console.log(`  largest tx ${maxGas} gas (cap ${MAX_GAS}); whole run ${total} gas = about ${Math.ceil(total / 1000)} sats at 1 millisat/gas`);
    if (bad.length) process.exitCode = 1;
  } finally { be.close(); }
  console.log('\nDry run only: nothing was sent to Signet. Use --send for the real run.');
  process.exit(process.exitCode || 0);
}

// --send
const v = await vtxosOf(w.pubKey);
if (v.total < MIN_SATS) throw new Error(`owner key holds ${v.total} spendable sats in VTXOs, needs about ${MIN_SATS}: run deposit.mjs first`);
console.log(`\nSending on Tachi Signet as ${w.evm}`);
const record = { network: 'tachi-signet', chainId: CHAIN_ID, rpc: RPC, startedAt: new Date().toISOString(),
  owner: { pubKey: w.pubKey, evm: w.evm, account: accountLink(w.pubKey) }, tester: w.tester.evm, treasury: w.treasury.evm, measuredDeployGas: measured };
const save = (extra) => writeFileSync(OUT, `${json({ ...record, ...extra })}\n`);
const steps = [];
try {
  const run = await runFlow(tachiBackend(w), { tester: w.tester.evm, treasury: w.treasury.evm, steps });
  const bad = run.checks.filter((c) => !c.ok);
  save({ finishedAt: new Date().toISOString(), contracts: { token: run.token, escrow: run.escrow, tokenLink: contractLink(run.token), escrowLink: contractLink(run.escrow) },
    campaignId: run.campaignId, steps: run.steps, final: run.final, checks: run.checks, ok: bad.length === 0 });
  console.log(`\nend-state checks: ${run.checks.length - bad.length}/${run.checks.length} pass${bad.length ? `; FAILED: ${json(bad)}` : ''}`);
  console.log(`token  ${contractLink(run.token)}\nescrow ${contractLink(run.escrow)}\nwrote spikes/tachi/core-run.json`);
  if (bad.length) process.exitCode = 1;
} catch (err) {
  save({ failedAt: new Date().toISOString(), error: err.message, steps });
  console.error(`\nFAILED: ${err.message}\n(partial record in spikes/tachi/core-run.json)`);
  process.exitCode = 1;
}
