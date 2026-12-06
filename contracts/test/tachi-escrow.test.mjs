// TachiCampaignEscrow rules on a local EVM (anvil, Cancun rules and Tachi's chain id): no Signet, no sats.
// Anvil's built-in unlocked dev accounts sign, so no private key appears here.
// Skips with a note when anvil (Foundry) is not installed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { JsonRpcProvider, ContractFactory, Contract, id as keccakId } from 'ethers';
import { compileEscrow, compileTestUsdc } from '@qa-init/tachi/compile';
import { CHAIN_ID, MAX_GAS } from '@qa-init/tachi';

const ANVIL = process.env.ANVIL_BIN || 'anvil';
const hasAnvil = spawnSync(ANVIL, ['--version']).status === 0;
const PORT = 18545 + Math.floor(Math.random() * 1000);
const USDC = (n) => BigInt(Math.round(n * 1e6));
const HASH = keccakId('verdict');

let anvil; let provider; let agent; let developer; let tester; let other; let treasury;
let token; let escrow; const gas = {};

async function deployAll() {
  const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
  const tokenTx = await new ContractFactory(t.abi, t.bytecode, agent).getDeployTransaction();
  const tokenRcpt = await (await agent.sendTransaction(tokenTx)).wait();
  token = new Contract(tokenRcpt.contractAddress, t.abi, agent);
  const escrowTx = await new ContractFactory(e.abi, e.bytecode, agent).getDeployTransaction(tokenRcpt.contractAddress, await treasury.getAddress());
  const escrowRcpt = await (await agent.sendTransaction(escrowTx)).wait();
  escrow = new Contract(escrowRcpt.contractAddress, e.abi, agent);
  gas.deployToken = tokenRcpt.gasUsed; gas.deployEscrow = escrowRcpt.gasUsed;
}

const as = (signer) => escrow.connect(signer);
const bal = async (who) => token.balanceOf(typeof who === 'string' ? who : await who.getAddress());
const mined = async (p, name) => { const r = await (await p).wait(); if (name) gas[name] = r.gasUsed; return r; };
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
async function fund(budget = USDC(10), duration = 3600) {
  await mined(token.connect(developer).approve(await escrow.getAddress(), budget));
  const r = await mined(as(developer).createCampaign(budget, duration), 'createCampaign');
  return Number(escrow.interface.parseLog(r.logs.find((l) => l.address === escrow.target && l.topics[0] === escrow.interface.getEvent('CampaignCreated').topicHash)).args.id);
}
async function bond(amount = USDC(0.5), who = tester) {
  await mined(token.connect(who).approve(await escrow.getAddress(), amount));
  await mined(as(who).stakeBond(amount), 'stakeBond');
}
// "Not allowed" checks run as eth_call on the latest block: the exact on-chain rule, without sending.
// (anvil's gas estimate for a sent transaction sometimes passes a call that then reverts on-chain.)
async function fails(contract, fn, ...args) {
  try { await contract[fn].staticCall(...args); } catch (e) {
    return escrow.interface.parseError(e.data)?.name ?? token.interface.parseError(e.data)?.name ?? e.shortMessage;
  }
  return 'did not revert';
}

before(async () => {
  if (!hasAnvil) return;
  anvil = spawn(ANVIL, ['--port', String(PORT), '--hardfork', 'cancun', '--chain-id', String(CHAIN_ID), '--silent'], { stdio: 'ignore' });
  provider = new JsonRpcProvider(`http://127.0.0.1:${PORT}`, undefined, { pollingInterval: 50 });
  for (let i = 0; i < 100; i++) { try { await provider.getBlockNumber(); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  [agent, developer, tester, other, treasury] = await Promise.all([0, 1, 2, 3, 4].map((i) => provider.getSigner(i)));
  await deployAll();
  for (const who of [developer, tester, other]) await mined(token.mint(await who.getAddress(), USDC(100)));
});
after(() => { provider?.destroy(); anvil?.kill(); });

const t = (name, fn) => test(name, { skip: hasAnvil ? false : 'anvil (Foundry) not installed: https://getfoundry.sh' }, fn);

t('runs on Tachi chain id with Cancun rules; both deploys fit in one Tachi transaction', async () => {
  assert.equal((await provider.getNetwork()).chainId, CHAIN_ID);
  assert.ok(gas.deployEscrow < MAX_GAS && gas.deployToken < MAX_GAS, `deploy gas ${gas.deployEscrow} / ${gas.deployToken}`);
  assert.equal(await escrow.agent(), await agent.getAddress());
  assert.equal(await escrow.treasury(), await treasury.getAddress());
  assert.equal(await token.decimals(), 6n);
});

t('developer funds a campaign: budget moves into the escrow', async () => {
  const before = await bal(developer);
  const cid = await fund(USDC(10));
  const c = await escrow.campaigns(cid);
  assert.equal(c.developer, await developer.getAddress());
  assert.equal(c.remaining, USDC(10));
  assert.equal(c.status, 1n);
  assert.equal(before - (await bal(developer)), USDC(10));
});

t('tester stakes a bond and can withdraw part of it', async () => {
  const addr = await tester.getAddress();
  await bond(USDC(0.5));
  assert.equal(await escrow.bonds(addr), USDC(0.5));
  assert.equal(await escrow.hasBond(addr), true);
  const before = await bal(tester);
  await mined(as(tester).withdrawBond(USDC(0.1)), 'withdrawBond');
  assert.equal(await escrow.bonds(addr), USDC(0.4));
  assert.equal((await bal(tester)) - before, USDC(0.1));
});

t('agent charges the report fee: 0.05 from the budget to the treasury', async () => {
  const cid = await fund(USDC(1));
  const tBefore = await bal(treasury);
  await mined(escrow.chargeReportFee(cid, HASH), 'chargeReportFee');
  const c = await escrow.campaigns(cid);
  assert.equal(c.remaining, USDC(0.95));
  assert.equal(c.fees, USDC(0.05));
  assert.equal((await bal(treasury)) - tBefore, USDC(0.05));
});

t('agent pays a tester: amount to the tester, 10% fee on top to the treasury', async () => {
  const cid = await fund(USDC(10));
  const [tBefore, trBefore] = [await bal(tester), await bal(treasury)];
  const r = await mined(escrow.payout(cid, await tester.getAddress(), USDC(2), HASH), 'payout');
  assert.equal((await bal(tester)) - tBefore, USDC(2));
  assert.equal((await bal(treasury)) - trBefore, USDC(0.2));
  const c = await escrow.campaigns(cid);
  assert.equal(c.remaining, USDC(7.8));
  assert.equal(c.paidOut, USDC(2));
  assert.equal(c.fees, USDC(0.2));
  const ev = escrow.interface.parseLog(r.logs.find((l) => l.address === escrow.target));
  assert.equal(ev.name, 'Payout');
  assert.equal(ev.args.verdictHash, HASH);
});

t('agent slashes a bond: 0.10 to the treasury, and the slashed part cannot be withdrawn', async () => {
  const addr = await other.getAddress();
  await bond(USDC(0.1), other);
  const trBefore = await bal(treasury);
  await mined(escrow.slash(addr, HASH), 'slash');
  assert.equal(await escrow.bonds(addr), 0n);
  assert.equal((await bal(treasury)) - trBefore, USDC(0.1));
  assert.equal(await escrow.hasBond(addr), false);
  assert.equal(await fails(as(other), 'withdrawBond', USDC(0.1)), 'InsufficientBond');
  assert.equal(await fails(escrow, 'slash', addr, HASH), 'InsufficientBond');
});

t('refund: refused before the end, then anyone can return the leftover to the developer', async () => {
  const cid = await fund(USDC(5), 600);
  await mined(escrow.payout(cid, await tester.getAddress(), USDC(1), HASH));
  assert.equal(await fails(as(developer), 'refund', cid), 'NotAllowed');
  assert.equal(await fails(escrow, 'refund', cid), 'NotAllowed');
  await warp(601);
  const before = await bal(developer);
  await mined(as(other).refund(cid), 'refund'); // a stranger triggers it; the money still goes to the developer
  assert.equal((await bal(developer)) - before, USDC(3.9));
  const c = await escrow.campaigns(cid);
  assert.equal(c.status, 2n);
  assert.equal(c.remaining, 0n);
  assert.equal(await fails(as(developer), 'refund', cid), 'BadCampaign'); // only once
  assert.equal(await fails(escrow, 'payout', cid, await tester.getAddress(), 1n, HASH), 'BadCampaign'); // ended: no more money moves
  assert.equal(await fails(escrow, 'chargeReportFee', cid, HASH), 'BadCampaign');
});

t('only the agent key can charge, pay or slash', async () => {
  const cid = await fund(USDC(5));
  const testerAddr = await tester.getAddress();
  for (const s of [developer, tester, other, treasury]) {
    assert.equal(await fails(as(s), 'payout', cid, testerAddr, USDC(1), HASH), 'NotAgent');
    assert.equal(await fails(as(s), 'chargeReportFee', cid, HASH), 'NotAgent');
    assert.equal(await fails(as(s), 'slash', testerAddr, HASH), 'NotAgent');
  }
  assert.equal((await escrow.campaigns(cid)).remaining, USDC(5));
});

t('a non-agent payout sent on-chain reverts and moves nothing', async () => {
  const cid = await fund(USDC(5));
  const tBefore = await bal(tester);
  const tx = await as(developer).payout(cid, await tester.getAddress(), USDC(1), HASH, { gasLimit: 100_000 }); // skip the estimate: send it anyway
  await assert.rejects(tx.wait(), (e) => e.receipt?.status === 0);
  assert.equal(await bal(tester), tBefore);
  assert.equal((await escrow.campaigns(cid)).remaining, USDC(5));
});

t('a budget cannot be overspent, counting the fee', async () => {
  const cid = await fund(USDC(1.1));
  const testerAddr = await tester.getAddress();
  assert.equal(await fails(escrow, 'payout', cid, testerAddr, USDC(1.01), HASH), 'InsufficientBudget'); // 1.01 + 0.101 > 1.1
  await mined(escrow.payout(cid, testerAddr, USDC(1), HASH)); // exactly 1 + 0.1
  assert.equal((await escrow.campaigns(cid)).remaining, 0n);
  assert.equal(await fails(escrow, 'chargeReportFee', cid, HASH), 'InsufficientBudget');
  assert.equal(await fails(escrow, 'payout', cid, testerAddr, 1n, HASH), 'InsufficientBudget');
});

t('no self-payouts, no unknown campaigns, no empty campaigns or bonds, no bond withdrawal beyond the stake', async () => {
  const cid = await fund(USDC(2));
  assert.equal(await fails(escrow, 'payout', cid, await developer.getAddress(), USDC(1), HASH), 'NotAllowed');
  assert.equal(await fails(escrow, 'payout', 9999, await tester.getAddress(), USDC(1), HASH), 'BadCampaign');
  assert.equal(await fails(escrow, 'refund', 9999), 'BadCampaign');
  assert.equal(await fails(as(developer), 'createCampaign', 0, 3600), 'BadCampaign');
  assert.equal(await fails(as(developer), 'createCampaign', USDC(1), 0), 'BadCampaign');
  assert.equal(await fails(as(tester), 'stakeBond', 0), 'InsufficientBond');
  assert.equal(await fails(as(tester), 'withdrawBond', USDC(50)), 'InsufficientBond');
  assert.equal(await fails(as(tester), 'withdrawBond', 0), 'InsufficientBond');
});

t('funding needs an allowance and a balance, and only the token owner can mint', async () => {
  const fresh = await provider.getSigner(5);
  const escrowAddr = await escrow.getAddress();
  assert.equal(await fails(as(fresh), 'createCampaign', USDC(1), 60), 'InsufficientAllowance');
  assert.equal(await fails(as(fresh), 'stakeBond', USDC(0.5)), 'InsufficientAllowance');
  await mined(token.connect(fresh).approve(escrowAddr, USDC(1)));
  assert.equal(await fails(as(fresh), 'createCampaign', USDC(1), 60), 'InsufficientBalance');
  assert.equal(await fails(token.connect(fresh), 'mint', await fresh.getAddress(), USDC(1)), 'NotOwner');
});

t('gas per action stays far below the 1M per-transaction cap (printed for docs/tachi.md)', () => {
  for (const [k, v] of Object.entries(gas)) assert.ok(v < MAX_GAS, `${k} ${v}`);
  console.log('measured gas:', JSON.stringify(Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, Number(v)]))));
});
