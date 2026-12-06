// TestUSDC + TachiCampaignEscrow on Tachi (EVM on Bitcoin Signet). Record: contracts/deployments/tachi-signet.json.
//   node --env-file=../.env scripts/deploy-tachi.mjs                    # dry run (default): sends nothing
//   node --env-file=../.env scripts/deploy-tachi.mjs --send --redeploy  # deploy again and replace the record
// The recorded pair was deployed on 2026-12-06 by spikes/tachi/core.mjs --send and is the one the agent uses;
// a redeploy is only for a changed contract. Keys: TACHI_MNEMONIC (agent = m/84'/1'/0'/0/0, treasury = /2) or
// TACHI_PRIVATE_KEY. The dry run needs no key: it compiles, checks code size and the 1,000,000 gas cap by
// simulating both deploys on the public RPC, and checks the recorded contracts on-chain.
import { existsSync, writeFileSync } from 'node:fs';
import { AbiCoder, keccak256 } from 'ethers';
import { compileEscrow, compileTestUsdc, maskImmutables, SOLC_SETTINGS } from '@qa-init/tachi/compile';
import { makeTachi } from '@qa-init/tachi/client';
import { rolesFromEnv } from '@qa-init/tachi/signer';
import { DEPLOYMENT_FILE, loadDeployment } from '@qa-init/tachi/chain';
import {
  escrowIface, tokenIface, decodeRevert, gasLimitFor, gasReserveSats, spendable, txLink, contractLink, accountLink,
  contractAddress, RPC_URL, EXPLORER, NETWORK, CHAIN_ID, MAX_GAS,
} from '@qa-init/tachi';

const SEND = process.argv.includes('--send');
const REDEPLOY = process.argv.includes('--redeploy');
const EIP170 = 24_576; // max runtime code
const EIP3860 = 49_152; // max init code
const lower = (a) => String(a).toLowerCase();

const roles = process.env.TACHI_MNEMONIC || process.env.TACHI_PRIVATE_KEY ? rolesFromEnv() : null;
if (SEND && !roles) throw new Error('--send needs TACHI_MNEMONIC or TACHI_PRIVATE_KEY (run with node --env-file=<repo root>/.env)');
const record = existsSync(DEPLOYMENT_FILE) ? loadDeployment() : null;
if (SEND && record && !REDEPLOY) throw new Error(`${DEPLOYMENT_FILE.pathname} already records a deployment; add --redeploy to replace it`);
const tachi = makeTachi();

// 1. compile + size limits
const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
console.log(`solc ${t.solcVersion}, ${JSON.stringify(SOLC_SETTINGS)}`);
for (const [n, c] of [['TestUSDC', t], ['TachiCampaignEscrow', e]]) {
  const runtime = (c.deployedBytecode.length - 2) / 2;
  const init = (c.bytecode.length - 2) / 2;
  if (runtime > EIP170 || init > EIP3860) throw new Error(`${n} is too big: runtime ${runtime} B (max ${EIP170}), init ${init} B (max ${EIP3860})`);
  console.log(`  ${n.padEnd(20)} runtime ${runtime} B, init ${init} B (limits ${EIP170} / ${EIP3860})`);
}

// 2. the recorded deployment, checked on-chain (read-only)
const view = async (iface, addr, fn, args = []) => iface.decodeFunctionResult(fn, await tachi.read(addr, iface.encodeFunctionData(fn, args)))[0];
if (record) {
  console.log(`\nRecorded deployment (${DEPLOYMENT_FILE.pathname.split('/contracts/')[1]})`);
  const checks = [];
  const check = (name, ok, detail) => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  ${detail}` : ''}`); };
  const tokenCode = (await tachi.client.getEvmCode(record.token)).code;
  const escrowCode = (await tachi.client.getEvmCode(record.escrow)).code;
  // On-chain code = this compile byte for byte, apart from the immutable slots (TestUSDC owner; escrow token,
  // agent, treasury), which the getter checks below cover.
  const same = (onchain, c) => onchain.length === c.deployedBytecode.length
    && keccak256(maskImmutables(onchain, c.immutableRanges)) === keccak256(maskImmutables(c.deployedBytecode, c.immutableRanges));
  check('TestUSDC code matches this source (immutables aside)', same(tokenCode, t), contractLink(record.token));
  check('TachiCampaignEscrow code matches this source (immutables aside)', same(escrowCode, e), contractLink(record.escrow));
  check('escrow.token() is the recorded token', lower(await view(escrowIface, record.escrow, 'token')) === lower(record.token));
  check('escrow.agent() is the recorded agent', lower(await view(escrowIface, record.escrow, 'agent')) === lower(record.agent), record.agent);
  check('escrow.treasury() is the recorded treasury', lower(await view(escrowIface, record.escrow, 'treasury')) === lower(record.treasury), record.treasury);
  check('token.owner() (who may mint) is the agent', lower(await view(tokenIface, record.token, 'owner')) === lower(record.agent));
  console.log(`  campaigns so far: ${await view(escrowIface, record.escrow, 'campaignCount')}`);
  for (const [n, d] of Object.entries(record.deployTx || {})) console.log(`  deploy ${n}: ${d.link}`);
  if (roles) {
    const same = lower(roles.agent.evm) === lower(record.agent);
    check(`this env's agent key (${roles.source}) is the escrow's agent`, same, roles.agent.evm);
    if (lower(roles.treasury.evm) !== lower(record.treasury)) console.log(`  note: this env's treasury key ${roles.treasury.evm} is not the recorded treasury`);
  }
  if (!checks.every(Boolean)) process.exitCode = 1;
}

// 3. deploy gas, simulated from the agent (or a placeholder when no key is set)
const from = roles?.agent.evm || record?.agent || '0x000000000000000000000000000000000000dEaD';
const nonce = roles ? await tachi.client.getEvmNonce(roles.agent.pubKey) : 0n;
const treasury = roles?.treasury.evm || record?.treasury || from;
const escrowInit = (token) => e.bytecode + AbiCoder.defaultAbiCoder().encode(['address', 'address'], [token, treasury]).slice(2);
console.log(`\nDeploy gas, simulated on ${RPC_URL} from ${from} (cap ${MAX_GAS} per transaction)`);
let reserveTotal = 0n;
for (const [n, code] of [['TestUSDC', t.bytecode], ['TachiCampaignEscrow', escrowInit(contractAddress(from, BigInt(nonce)))]]) {
  const sim = await tachi.evmCall({ from, data: code });
  if (sim.status !== 1) throw new Error(`${n} deploy simulation failed: ${sim.error || decodeRevert(sim.return_data)}`);
  const limit = gasLimitFor(sim.gas_used); // throws above the cap
  reserveTotal += gasReserveSats(limit);
  console.log(`  ${n.padEnd(20)} gas_used ${sim.gas_used}, limit ${limit}, ${Number(MAX_GAS) - sim.gas_used} under the cap, reserves ${gasReserveSats(limit)} sats`);
}
if (roles) {
  const coins = spendable((await tachi.client.getAddressVtxos(roles.agent.pubKey)).vtxos);
  console.log(`  agent ${roles.agent.evm} holds ${coins.total} spendable sats; a deploy needs at most ${reserveTotal} set aside (about ${reserveTotal * 85n / 100n} is spent)`);
}

if (!SEND) {
  console.log(`\nDry run: nothing sent.${record ? ' The recorded deployment is the one to use; --send --redeploy replaces it.' : ' Add --send to deploy.'}`);
  process.exit();
}

// 4. deploy (owner only)
const a = roles.agent;
const tok = await tachi.send(a, { initCode: t.bytecode }, { what: 'deploy TestUSDC' });
if (tok.status !== 'SUCCESS') throw new Error(`TestUSDC deploy ${tok.status}: ${tok.revert} (${tok.link})`);
console.log(`TestUSDC            ${tok.contractAddress}  ${tok.link}`);
const esc = await tachi.send(a, { initCode: escrowInit(tok.contractAddress) }, { what: 'deploy TachiCampaignEscrow' });
if (esc.status !== 'SUCCESS') throw new Error(`escrow deploy ${esc.status}: ${esc.revert} (${esc.link})`);
console.log(`TachiCampaignEscrow ${esc.contractAddress}  ${esc.link}`);
const tx = (r) => ({ hash: r.hash, link: txLink(r.hash), height: r.height, gasUsed: r.gasUsed, feeSats: r.feeSats });
const out = {
  network: NETWORK, chainId: String(CHAIN_ID), rpc: RPC_URL, explorer: EXPLORER,
  token: lower(tok.contractAddress), escrow: lower(esc.contractAddress), agent: lower(a.evm), agentPubKey: a.pubKey, treasury: lower(treasury),
  keys: roles.source === 'mnemonic' ? "seed phrase TACHI_MNEMONIC: agent m/84'/1'/0'/0/0 (deployer, token owner), treasury m/84'/1'/0'/0/2" : 'TACHI_PRIVATE_KEY (agent); treasury derived (deriveRoleSigner)',
  deployTx: { token: tx(tok), escrow: tx(esc) },
  links: { token: contractLink(tok.contractAddress), escrow: contractLink(esc.contractAddress), agent: accountLink(a.pubKey) },
  compiler: { solc: t.solcVersion.split('+')[0], ...SOLC_SETTINGS },
  deployedAt: new Date().toISOString(), deployedBy: 'contracts/scripts/deploy-tachi.mjs --send',
};
writeFileSync(DEPLOYMENT_FILE, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${DEPLOYMENT_FILE.pathname}`);
