// Read-only access to the deployed CampaignEscrow (no keys needed): used by the API and the agent.
import { readFileSync } from 'node:fs';
import { Interface } from 'ethers';

const NET = process.env.HEDERA_NETWORK || 'testnet';
const MIRROR_BASE = NET === 'mainnet' ? 'https://mainnet-public.mirrornode.hedera.com/api/v1' : 'https://testnet.mirrornode.hedera.com/api/v1';
const depDir = new URL('../../contracts/deployments/', import.meta.url);

// Loaded lazily so scripts that run before a deployment exists (deploy.mjs) can still import this package.
let _dep; let _iface;
export const deployment = () => (_dep ??= JSON.parse(readFileSync(new URL(`${NET}.json`, depDir), 'utf8')));
const iface = () => (_iface ??= new Interface(JSON.parse(readFileSync(new URL('CampaignEscrow.abi.json', depDir), 'utf8'))));

export async function escrowView(fn, args = []) {
  const res = await fetch(`${MIRROR_BASE}/contracts/call`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: deployment().escrowEvm, data: iface().encodeFunctionData(fn, args), block: 'latest' }),
  });
  if (!res.ok) throw new Error(`contracts/call ${fn} ${res.status}: ${await res.text()}`);
  return iface().decodeFunctionResult(fn, (await res.json()).result);
}

/** On-chain campaign: { developer, remaining, paidOut, fees, endsAt, status } (USDC in micro units, status 1 = Active). */
export async function onchainCampaign(id) {
  const c = await escrowView('campaigns', [id]);
  return { developer: c.developer.toLowerCase(), remaining: Number(c.remaining), paidOut: Number(c.paidOut), fees: Number(c.fees),
    endsAt: Number(c.endsAt), status: Number(c.status) };
}

export const bondOf = async (evm) => Number((await escrowView('bonds', [evm]))[0]);
export const hasBond = async (evm) => (await escrowView('hasBond', [evm]))[0];
export const campaignCount = async () => Number((await escrowView('campaignCount'))[0]);

/** EVM address the escrow sees for a Hedera account (alias for ECDSA accounts, long-zero otherwise). */
export async function evmOf(accountId) {
  const res = await fetch(`${MIRROR_BASE}/accounts/${accountId}`);
  if (!res.ok) throw new Error(`account ${accountId} not found`);
  return (await res.json()).evm_address.toLowerCase();
}
