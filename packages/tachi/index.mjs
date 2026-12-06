// Tachi (EVM on Bitcoin Signet) helpers for qa-init: pure parts only, no network and no keys.
// How Tachi differs from a normal EVM chain is written up in docs/tachi.md.
import { Interface, getAddress } from 'ethers';
import { maxGasFeeSats, MAX_GAS_PER_EVM_CALL, MIN_GAS_PRICE, EVM_CHAIN_ID } from '@tachibtc/tachi-sdk-ts';

export { contractAddress } from '@tachibtc/tachi-sdk-ts'; // address a deploy from (sender, nonce) creates

export const RPC_URL = (process.env.TACHI_RPC_URL || 'https://rpc-signet.tachibtc.com').replace(/\/$/, '');
export const EXPLORER = (process.env.TACHI_EXPLORER_URL || 'https://signet.tachibtcscan.com').replace(/\/$/, '');
export const NETWORK = 'tachi-signet';
export const CHAIN_ID = EVM_CHAIN_ID; // 0x54434849 ("TCHI")
export const MAX_GAS = MAX_GAS_PER_EVM_CALL; // 1,000,000 per transaction, deploys included
export const GAS_HEADROOM = 1.2; // what the Tachi docs use on top of a simulated gas_used
export const GAS_PRICE = BigInt(process.env.TACHI_GAS_PRICE || MIN_GAS_PRICE); // millisats per gas

// Same economics as CampaignEscrow on Hedera (apps/agent/src/chain.mjs).
export const REPORT_FEE_USDC = 0.05;
export const SLASH_USDC = 0.1;
export const BOND_USDC = 0.5;
export const FEE_RATE = 0.1;

// --------------------------------------------------------------------------------- explorer links
const bare = (h) => String(h).replace(/^0x/, '').toLowerCase();
export const txLink = (hash) => `${EXPLORER}/tx/${bare(hash)}`;
export const contractLink = (addr) => `${EXPLORER}/evm/contract/${String(addr).toLowerCase()}`;
export const evmAddressLink = (addr) => `${EXPLORER}/evm/address/${String(addr).toLowerCase()}`;
export const vtxoLink = (id) => `${EXPLORER}/vtxo/${bare(id)}`;
/** A Tachi account page: takes the x-only public key (hex) or a tb1p address. */
export const accountLink = (pubKeyOrAddress) => `${EXPLORER}/address/${String(pubKeyOrAddress).replace(/^0x/, '')}`;

// --------------------------------------------------------------------------------- amounts
/** USDC (number or numeric string) -> 6-decimal micro units, as the escrow counts. */
export function toMicro(usdc) {
  const n = Number(usdc);
  if (!Number.isFinite(n) || n < 0) throw new Error(`bad USDC amount: ${usdc}`);
  return Math.round(n * 1e6);
}
export const fromMicro = (micro) => Number(micro) / 1e6;
/** Payout plus the 10% fee the escrow takes on top, in micro units (the contract rounds the fee down). */
export const payoutCostMicro = (usdc) => { const a = toMicro(usdc); return a + Math.floor((a * 1000) / 10_000); };

/** A sha256 hex string (with or without 0x) as the bytes32 the escrow stores; same rule as chain.mjs's b32. */
export function b32(hex) {
  const h = String(hex).replace(/^0x/, '');
  if (!/^[0-9a-fA-F]*$/.test(h)) throw new Error('hash must be hex');
  return `0x${h.padStart(64, '0').slice(0, 64).toLowerCase()}`;
}

// --------------------------------------------------------------------------------- gas and VTXOs
/** Gas limit for a simulated gas_used: 20% headroom, a floor for tiny calls, never above Tachi's 1M cap. */
export function gasLimitFor(gasUsed, { headroom = GAS_HEADROOM, floor = 30_000 } = {}) {
  const used = Number(gasUsed);
  if (!Number.isFinite(used) || used <= 0) throw new Error(`bad gas_used: ${gasUsed}`);
  const limit = BigInt(Math.max(floor, Math.ceil(used * headroom)));
  if (BigInt(used) > MAX_GAS) throw new Error(`needs ${used} gas; Tachi allows at most ${MAX_GAS} per transaction`);
  return limit > MAX_GAS ? MAX_GAS : limit;
}

/** Sats a transaction must set aside for gas (gasLimit x gasPrice / 1000, rounded up). */
export const gasReserveSats = (gasLimit, gasPrice = GAS_PRICE) => maxGasFeeSats({ gasLimit: BigInt(gasLimit), gasPrice: BigInt(gasPrice) });

/** The VTXOs a key can spend now: unspent and not locked to a vault. */
export function spendable(vtxos = []) {
  const coins = vtxos.filter((v) => !v.spent && !v.locked);
  return { ids: coins.map((v) => v.id), total: coins.reduce((sum, v) => sum + BigInt(v.amount), 0n), count: coins.length };
}

/**
 * Outputs for an EVM transaction: optional payments to other Tachi keys, then change back to the sender.
 * Inputs must cover outputs + the gas reserve; Tachi returns unused gas as a separate refund VTXO.
 */
export function planOutputs({ total, reserve, pubKey, pay = [] }) {
  const paid = pay.reduce((s, p) => s + BigInt(p.amount), 0n);
  const change = BigInt(total) - BigInt(reserve) - paid;
  if (change < 0n) throw new Error(`not enough sats: have ${total}, need ${BigInt(reserve) + paid} (gas reserve ${reserve} + payments ${paid})`);
  const outputs = pay.map((p) => ({ owner: p.owner, amount: BigInt(p.amount) }));
  if (change > 0n) outputs.push({ owner: pubKey, amount: change });
  return outputs;
}

// --------------------------------------------------------------------------------- ABIs
// Human-readable ABIs, kept equal to the compiled contracts by packages/tachi/test/abi.test.mjs.
export const ESCROW_ABI = [
  'constructor(address _token, address _treasury)',
  'function token() view returns (address)',
  'function agent() view returns (address)',
  'function treasury() view returns (address)',
  'function FEE_BPS() view returns (uint256)',
  'function REPORT_FEE() view returns (uint256)',
  'function BOND() view returns (uint256)',
  'function SLASH() view returns (uint256)',
  'function campaignCount() view returns (uint256)',
  'function campaigns(uint256) view returns (address developer, uint256 remaining, uint256 paidOut, uint256 fees, uint64 endsAt, uint8 status)',
  'function bonds(address) view returns (uint256)',
  'function hasBond(address tester) view returns (bool)',
  'function createCampaign(uint256 budget, uint64 duration) returns (uint256 id)',
  'function refund(uint256 id)',
  'function stakeBond(uint256 amount)',
  'function withdrawBond(uint256 amount)',
  'function payout(uint256 id, address tester, uint256 amount, bytes32 verdictHash)',
  'function chargeReportFee(uint256 id, bytes32 reportHash)',
  'function slash(address tester, bytes32 verdictHash)',
  'event CampaignCreated(uint256 indexed id, address indexed developer, uint256 budget, uint64 endsAt)',
  'event Payout(uint256 indexed id, address indexed tester, uint256 amount, uint256 fee, bytes32 verdictHash)',
  'event ReportFee(uint256 indexed id, uint256 fee, bytes32 reportHash)',
  'event BondStaked(address indexed tester, uint256 amount, uint256 total)',
  'event Slashed(address indexed tester, uint256 amount, bytes32 verdictHash)',
  'event BondWithdrawn(address indexed tester, uint256 amount)',
  'event Refunded(uint256 indexed id, address indexed developer, uint256 amount)',
  'error NotAgent()',
  'error NotAllowed()',
  'error BadCampaign()',
  'error InsufficientBudget()',
  'error InsufficientBond()',
  'error TransferFailed()',
];

export const TOKEN_ABI = [
  'constructor()',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function owner() view returns (address)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'error NotOwner()',
  'error InsufficientBalance()',
  'error InsufficientAllowance()',
];

export const escrowIface = new Interface(ESCROW_ABI);
export const tokenIface = new Interface(TOKEN_ABI);

/** Name of a revert (custom error or require string) from its return data, for logs. */
export function decodeRevert(data) {
  if (!data || data === '0x') return 'reverted (no reason)';
  for (const iface of [escrowIface, tokenIface]) {
    try { const e = iface.parseError(data); if (e) return e.name; } catch { /* next */ }
  }
  try { const [msg] = new Interface(['error Error(string)']).decodeErrorResult('Error', data); return msg; } catch { /* raw */ }
  return `reverted (${String(data).slice(0, 10)})`;
}

/** Decode the escrow/token events in a receipt's logs (unknown logs are skipped). */
export function decodeLogs(logs = []) {
  const out = [];
  for (const log of logs) {
    for (const iface of [escrowIface, tokenIface]) {
      try {
        const p = iface.parseLog({ topics: log.topics, data: log.data });
        if (p) { out.push({ address: getAddress(log.address), event: p.name, args: Object.fromEntries(p.fragment.inputs.map((inp, i) => [inp.name, p.args[i]])) }); break; }
      } catch { /* not this contract */ }
    }
  }
  return out;
}
