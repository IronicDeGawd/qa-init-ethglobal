// The agent adapter (createTachiChain) over the local anvil stand-in: the same calls the e2e sends on Signet.
// Plain role addresses, no keys (anvil --auto-impersonate). Skips when anvil (Foundry) is not installed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startLocalTachi } from '../local.mjs';
import { createTachiChain } from '../chain.mjs';
import { compileEscrow, compileTestUsdc } from '../compile.mjs';
import { escrowIface, toMicro } from '../index.mjs';

const hasAnvil = spawnSync(process.env.ANVIL_BIN || 'anvil', ['--version']).status === 0;
const role = (label, n) => ({ label, pubKey: `local-${label}`, evm: `0x${String(n).repeat(40)}` });
const agent = role('agent', 1); const developer = role('developer', 2); const tester = role('tester', 3); const treasury = role('treasury', 4);
let local;
after(() => local?.stop());

test('createTachiChain drives the escrow end to end on the local stand-in', { skip: hasAnvil ? false : 'anvil (Foundry) not installed' }, async () => {
  local = await startLocalTachi();
  await local.fund([agent, developer, tester].map((r) => r.evm));
  const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
  const tok = await local.tachi.send(agent, { initCode: t.bytecode }, { what: 'deploy token' });
  const esc = await local.tachi.send(agent, { initCode: e.bytecode + escrowIface.encodeDeploy([tok.contractAddress, treasury.evm]).slice(2) }, { what: 'deploy escrow' });
  const chain = createTachiChain({ deployment: { token: tok.contractAddress, escrow: esc.contractAddress }, agent, tachi: local.tachi });

  await chain.mint(agent, developer.evm, toMicro(10));
  await chain.mint(agent, tester.evm, toMicro(0.5));
  const { campaignId, create } = await chain.createCampaign(developer, toMicro(10), 3600);
  assert.equal(campaignId, 1);
  assert.deepEqual(create.events.map((x) => x.event), ['Transfer', 'CampaignCreated']);
  await chain.stakeBond(tester);
  assert.equal(await chain.bondOf(tester.evm), 500_000);

  const fee = await chain.chargeReportFee(campaignId, 'ab'.repeat(32));
  assert.equal(fee.events.find((x) => x.event === 'ReportFee').args.fee, 50_000n);
  const pay = await chain.payout(campaignId, tester.evm, 3, 'cd'.repeat(32));
  assert.equal(pay.events.find((x) => x.event === 'Payout').args.fee, 300_000n);
  await chain.chargeReportFee(campaignId, 'ef'.repeat(32));
  await chain.slash(tester.evm, '12'.repeat(32));

  const rejected = await chain.rejected(tester, 'payout', [campaignId, tester.evm, toMicro(1), `0x${'34'.repeat(32)}`]);
  assert.equal(rejected.status, 'REVERTED');
  assert.equal(rejected.revert, 'NotAgent');

  assert.equal(await chain.tokenBalance(tester.evm), 3_000_000);
  assert.equal(await chain.tokenBalance(treasury.evm), 50_000 * 2 + 300_000 + 100_000);
  assert.equal(await chain.bondOf(tester.evm), 400_000);
  const c = await chain.onchainCampaign(campaignId);
  assert.equal(c.remaining, 10_000_000 - 100_000 - 3_300_000);
  assert.equal(c.developer, developer.evm);
  // a non-agent cannot use the agent actions through the adapter either: the simulation refuses before sending
  await assert.rejects(createTachiChain({ deployment: chain.dep, agent: tester, tachi: local.tachi }).slash(tester.evm, '00'), /NotAgent/);
});
