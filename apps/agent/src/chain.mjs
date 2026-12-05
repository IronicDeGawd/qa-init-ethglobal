// On-chain actions the agent takes: CampaignEscrow calls + HCS logs.
import { readFile } from 'node:fs/promises';
import { Interface } from 'ethers';
import { NETWORK, HASHSCAN, makeClient, exec, hcsLog, contractCall, ContractFunctionParameters } from '@qa-init/hedera';

const depDir = new URL('../../../contracts/deployments/', import.meta.url);
export const dep = JSON.parse(await readFile(new URL(`${NETWORK}.json`, depDir), 'utf8'));
const iface = new Interface(JSON.parse(await readFile(new URL('CampaignEscrow.abi.json', depDir), 'utf8')));
const client = makeClient();

export const toMicro = (usdc) => Math.round(Number(usdc) * 1e6);
const b32 = (hex) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, '').padStart(64, '0').slice(0, 64), 'hex'));
const ok = (r, what) => { if (r.status !== 'SUCCESS') throw new Error(`${what} failed: ${r.status}`); return r; };

export async function view(fn, args = []) {
  const out = await contractCall(dep.escrowEvm, iface.encodeFunctionData(fn, args));
  return iface.decodeFunctionResult(fn, out);
}

export const hasBond = async (evm) => (await view('hasBond', [evm]))[0];
export const campaignCount = async () => Number((await view('campaignCount'))[0]);

export const chargeReportFee = async (chainId, reportHash) => ok(await exec(client, dep.escrowContractId, 'chargeReportFee',
  new ContractFunctionParameters().addUint256(chainId).addBytes32(b32(reportHash))), 'chargeReportFee');

export const payout = async (chainId, testerEvm, usdc, verdictHash) => ok(await exec(client, dep.escrowContractId, 'payout',
  new ContractFunctionParameters().addUint256(chainId).addAddress(testerEvm).addUint256(toMicro(usdc)).addBytes32(b32(verdictHash))), 'payout');

export const slash = async (testerEvm, verdictHash) => ok(await exec(client, dep.escrowContractId, 'slash',
  new ContractFunctionParameters().addAddress(testerEvm).addBytes32(b32(verdictHash))), 'slash');

export const logVerdict = (msg) => hcsLog(client, dep.verdictsTopicId, msg);
export const logLedger = (msg) => hcsLog(client, dep.ledgerTopicId, msg);
export const txLink = (txId) => `${HASHSCAN}/transaction/${txId}`;
export const REPORT_FEE_USDC = 0.05;
export const SLASH_USDC = 0.1;
export const FEE_RATE = 0.1;
