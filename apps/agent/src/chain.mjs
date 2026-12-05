// On-chain actions the agent takes: CampaignEscrow calls + HCS logs.
import {
  HASHSCAN, makeClient, exec, hcsLog, deployment, escrowView, hasBond, bondOf, campaignCount, onchainCampaign,
  ContractFunctionParameters,
} from '@qa-init/hedera';

export const dep = deployment();
export { hasBond, bondOf, campaignCount, onchainCampaign };
export const view = escrowView;
const client = makeClient();
const GAS = 400_000; // measured: payout 82k, report fee 57k, slash 50k

export const toMicro = (usdc) => Math.round(Number(usdc) * 1e6);
const b32 = (hex) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, '').padStart(64, '0').slice(0, 64), 'hex'));
// Test hook: FAULT_INJECT=fee|payout|slash makes that call fail, to exercise the failure paths.
const fault = (what) => { if (process.env.FAULT_INJECT === what) throw new Error(`injected fault: ${what}`); };
const ok = (r, what) => { if (r.status !== 'SUCCESS') throw new Error(`${what} failed: ${r.status}`); return r; };

export const chargeReportFee = async (chainId, reportHash) => fault('fee') ?? ok(await exec(client, dep.escrowContractId, 'chargeReportFee',
  new ContractFunctionParameters().addUint256(chainId).addBytes32(b32(reportHash)), GAS), 'chargeReportFee');

export const payout = async (chainId, testerEvm, usdc, verdictHash) => fault('payout') ?? ok(await exec(client, dep.escrowContractId, 'payout',
  new ContractFunctionParameters().addUint256(chainId).addAddress(testerEvm).addUint256(toMicro(usdc)).addBytes32(b32(verdictHash)), GAS), 'payout');

export const slash = async (testerEvm, verdictHash) => fault('slash') ?? ok(await exec(client, dep.escrowContractId, 'slash',
  new ContractFunctionParameters().addAddress(testerEvm).addBytes32(b32(verdictHash)), GAS), 'slash');

export const logVerdict = (msg) => hcsLog(client, dep.verdictsTopicId, msg);
export const logLedger = (msg) => hcsLog(client, dep.ledgerTopicId, msg);
export const txLink = (txId) => `${HASHSCAN}/transaction/${txId}`;
export const REPORT_FEE_USDC = 0.05;
export const SLASH_USDC = 0.1;
export const FEE_RATE = 0.1;
