#!/usr/bin/env node
// The Tachi rail's wallet steps from the command line: Tachi signs with Bitcoin keys, so no browser wallet can.
// Usage: node --env-file=.env packages/tachi/bin/qa-init-tachi.mjs help
import { parseCli, describe, USAGE } from '../cli.mjs';
import { createTachiChain, loadDeployment } from '../chain.mjs';
import { makeTachi } from '../client.mjs';
import { signerFromMnemonic, ROLE_INDEX } from '../signer.mjs';
import { toMicro, fromMicro, spendable, txLink, evmAddressLink, contractLink, accountLink } from '../index.mjs';

let c;
try { c = parseCli(process.argv.slice(2)); } catch (e) { console.error(`${e.message}\n\n${USAGE}`); process.exit(2); }
if (c.cmd === 'help') { console.log(USAGE); process.exit(0); }
if (!process.env.TACHI_MNEMONIC) { console.error('TACHI_MNEMONIC is not set: run with node --env-file=<repo root>/.env'); process.exit(2); }

const dep = loadDeployment();
const signer = signerFromMnemonic(process.env.TACHI_MNEMONIC, ROLE_INDEX[c.role], { label: c.role });
const tachi = makeTachi();
const chain = createTachiChain({ deployment: dep, agent: c.role === 'agent' ? signer : undefined, tachi });
const evm = signer.evm.toLowerCase();

async function status() {
  const [sats, usdc, bond] = await Promise.all([
    tachi.client.getAddressVtxos(signer.pubKey).then((r) => spendable(r.vtxos).total),
    chain.tokenBalance(evm), chain.bondOf(evm),
  ]);
  console.log(`${c.role.padEnd(9)} ${evm}  ${sats} spendable sats  ${fromMicro(usdc)} tUSDC  bond ${fromMicro(bond)} tUSDC`);
  console.log(`          ${evmAddressLink(evm)}\n          ${accountLink(signer.pubKey)}`);
}

await status();
if (c.cmd === 'address') process.exit(0);
if (c.cmd === 'mint' && evm !== dep.agent.toLowerCase()) { console.error(`this key is not the token owner ${dep.agent}`); process.exit(1); }

console.log(`\nwill: ${describe(c, evm, dep)}`);
if (!c.yes) { console.log('dry run: add --yes to send'); process.exit(0); }

const show = (r) => console.log(`  ${r.what.padEnd(16)} ${r.status}  ${txLink(r.hash)}`);
if (c.cmd === 'mint') show(await chain.mint(signer, c.to, toMicro(c.usdc)));
else if (c.cmd === 'stake') { const r = await chain.stakeBond(signer); show(r.approve); show(r.stake); }
else if (c.cmd === 'refund') show(await chain.refund(signer, c.id));
else if (c.cmd === 'fund') {
  const r = await chain.createCampaign(signer, toMicro(c.usdc), Math.round(c.hours * 3600));
  show(r.approve); show(r.create);
  console.log(`\ncampaign #${r.campaignId} on ${contractLink(dep.escrow)}`);
  console.log(`register it: POST /api/campaigns { "rail": "tachi", "chainCampaignId": ${r.campaignId}, "developerAccountId": "${evm}", "appUrl": ..., "payouts": ... }`);
}
await status();
