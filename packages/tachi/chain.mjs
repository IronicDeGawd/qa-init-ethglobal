// The agent's chain adapter for Tachi: the same function names and return shape ({ status, txId }) as
// apps/agent/src/chain.mjs uses for Hedera, so verdict -> money code maps one to one.
// Hedera's HCS topics have no Tachi counterpart: logVerdict / logLedger keep an offchain journal instead
// (the verdict hash itself is on-chain in every Payout and Slashed event).
import { readFileSync } from 'node:fs';
import {
  escrowIface, tokenIface, toMicro, b32, txLink, REPORT_FEE_USDC, SLASH_USDC, BOND_USDC, FEE_RATE, NETWORK,
} from './index.mjs';
import { makeTachi } from './client.mjs';

export const DEPLOYMENT_FILE = new URL('../../contracts/deployments/tachi-signet.json', import.meta.url);
export const loadDeployment = (file = DEPLOYMENT_FILE) => JSON.parse(readFileSync(file, 'utf8'));

const fault = (what) => { if (process.env.FAULT_INJECT === what) throw new Error(`injected fault: ${what}`); };
const ok = (r, what) => { if (r.status !== 'SUCCESS') throw new Error(`${what} failed: ${r.revert || r.status} (${r.link})`); return r; };

/**
 * deployment: { escrow, token } addresses (contracts/deployments/tachi-signet.json).
 * agent: the signer of the key that deployed the escrow (only it may charge, pay or slash).
 */
export function createTachiChain({ deployment, agent, tachi = makeTachi() }) {
  if (!deployment?.escrow || !deployment?.token) throw new Error('Tachi deployment needs escrow and token addresses');
  const escrow = deployment.escrow;
  const token = deployment.token;
  const journal = [];

  const view = async (fn, args = []) => escrowIface.decodeFunctionResult(fn, await tachi.read(escrow, escrowIface.encodeFunctionData(fn, args)));
  const tokenView = async (fn, args = []) => tokenIface.decodeFunctionResult(fn, await tachi.read(token, tokenIface.encodeFunctionData(fn, args)));
  const callEscrow = (signer, fn, args, opts = {}) => tachi.send(signer, { to: escrow, data: escrowIface.encodeFunctionData(fn, args) }, { what: fn, ...opts });
  const callToken = (signer, fn, args, opts = {}) => tachi.send(signer, { to: token, data: tokenIface.encodeFunctionData(fn, args) }, { what: `token.${fn}`, ...opts });
  const needAgent = () => { if (!agent) throw new Error('no agent signer: set TACHI_MNEMONIC or TACHI_PRIVATE_KEY'); return agent; };

  /** On-chain campaign: { developer, remaining, paidOut, fees, endsAt, status } (micro USDC; status 1 = Active, 2 = Ended). */
  async function onchainCampaign(id) {
    const c = await view('campaigns', [id]);
    return { developer: c.developer.toLowerCase(), remaining: Number(c.remaining), paidOut: Number(c.paidOut), fees: Number(c.fees),
      endsAt: Number(c.endsAt), status: Number(c.status) };
  }

  return {
    dep: { network: NETWORK, ...deployment },
    view,
    onchainCampaign,
    campaignCount: async () => Number((await view('campaignCount'))[0]),
    bondOf: async (evm) => Number((await view('bonds', [evm]))[0]),
    hasBond: async (evm) => (await view('hasBond', [evm]))[0],
    tokenBalance: async (evm) => Number((await tokenView('balanceOf', [evm]))[0]),

    // ---- agent actions (same signatures as apps/agent/src/chain.mjs)
    chargeReportFee: async (chainId, reportHash) => fault('fee') ?? ok(await callEscrow(needAgent(), 'chargeReportFee', [chainId, b32(reportHash)]), 'chargeReportFee'),
    payout: async (chainId, testerEvm, usdc, verdictHash) => fault('payout') ?? ok(await callEscrow(needAgent(), 'payout', [chainId, testerEvm, toMicro(usdc), b32(verdictHash)]), 'payout'),
    slash: async (testerEvm, verdictHash) => fault('slash') ?? ok(await callEscrow(needAgent(), 'slash', [testerEvm, b32(verdictHash)]), 'slash'),
    logVerdict: async (msg) => journal.push({ topic: 'verdicts', at: new Date().toISOString(), msg }),
    logLedger: async (msg) => journal.push({ topic: 'ledger', at: new Date().toISOString(), msg }),
    journal,

    // ---- developer / tester / owner actions, each signed by that party's own key
    /** Approve the budget, then fund a campaign. Returns both transactions and the new campaign id. */
    async createCampaign(developer, budgetMicro, durationSec) {
      const approve = ok(await callToken(developer, 'approve', [escrow, budgetMicro]), 'approve');
      const create = ok(await callEscrow(developer, 'createCampaign', [budgetMicro, durationSec]), 'createCampaign');
      const ev = create.events.find((e) => e.event === 'CampaignCreated');
      return { approve, create, campaignId: ev ? Number(ev.args.id) : null };
    },
    async stakeBond(tester, micro = toMicro(BOND_USDC)) {
      const approve = ok(await callToken(tester, 'approve', [escrow, micro]), 'approve');
      const stake = ok(await callEscrow(tester, 'stakeBond', [micro]), 'stakeBond');
      return { approve, stake };
    },
    withdrawBond: async (tester, micro) => ok(await callEscrow(tester, 'withdrawBond', [micro]), 'withdrawBond'),
    refund: async (signer, id) => ok(await callEscrow(signer, 'refund', [id]), 'refund'),
    mint: async (owner, to, micro, opts) => ok(await callToken(owner, 'mint', [to, micro], opts), 'mint'),
    /** Send an escrow call that must be refused on-chain; resolves with the REVERTED receipt (it still costs gas). */
    async rejected(signer, fn, args) {
      const r = await callEscrow(signer, fn, args, { expectRevert: true });
      if (r.status !== 'REVERTED') throw new Error(`${fn} by ${signer.evm} was expected to revert but succeeded (${r.link})`);
      return r;
    },

    txLink,
    toMicro,
    REPORT_FEE_USDC,
    SLASH_USDC,
    FEE_RATE,
  };
}
