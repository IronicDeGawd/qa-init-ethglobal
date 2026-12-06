// Which chain settles a campaign: Hedera (default) or Tachi Signet. The worker asks railFor(campaign) for the money
// calls; verdicts and ledger entries always go to the Hedera topics (chain.mjs logVerdict / logLedger).
import { railOf, railEnabled, RAIL_OFF, agentTachiChain } from '../../../packages/tachi/rail.mjs';

export { railOf, railEnabled };
const NO_TACHI_ADDRESS = 'tester has no Tachi address (PUT /api/testers/:id/tachi-address)';

/** Rail object from a chain module: the functions the worker uses, plus the rail id and where a tester is paid. */
export function railObject(id, c) {
  const pick = ({ onchainCampaign, hasBond, chargeReportFee, payout, slash, toMicro, txLink, REPORT_FEE_USDC, SLASH_USDC, FEE_RATE }) =>
    ({ onchainCampaign, hasBond, chargeReportFee, payout, slash, toMicro, txLink, REPORT_FEE_USDC, SLASH_USDC, FEE_RATE });
  return Object.freeze({
    id, ...pick(c),
    /** The tester's address on this rail; throws when a Tachi tester has not set one (recorded as a money error). */
    testerAddress: id === 'hedera' ? (t) => t.evm_address : (t) => { if (!t.tachi_address) throw new Error(NO_TACHI_ADDRESS); return t.tachi_address; },
  });
}

/**
 * hedera(): the Hedera chain module. tachi(env): the agent's Tachi chain object, built once and only when a tachi
 * campaign shows up with TACHI_RAIL=1. A tachi campaign with the rail off is refused.
 */
export function makeRails({ env = process.env, hedera, tachi }) {
  let h = null; let t = null;
  return async function railFor(campaign) {
    const id = railOf(campaign);
    if (id === 'hedera') return (h ??= railObject('hedera', await hedera()));
    if (!railEnabled(env)) throw new Error(`campaign ${campaign.id ?? ''} settles on Tachi, but ${RAIL_OFF}`);
    t ??= Promise.resolve().then(() => tachi(env)).then((c) => railObject('tachi', c)).catch((e) => { t = null; throw e; });
    return t;
  };
}

export const railFor = makeRails({ hedera: () => import('./chain.mjs'), tachi: agentTachiChain });
