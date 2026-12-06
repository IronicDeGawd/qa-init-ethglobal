// Buy a second opinion for one report that the agent already left undecided, over x402, from the agent's own
// Hedera account. Records it the same way the worker does: ledger row, HCS ledger message, report evidence.
// This spends real money on mainnet (about 0.003 USDC per call).
//
//   X402_SECOND_OPINION_URL=https://api.rhizo.reza.dev/v1/chat/completions node scripts/x402-second-opinion.mjs <reportId>
//   add --any to allow a report whose verdict is not INCONCLUSIVE (smoke test)
import { q, one } from '@qa-init/db';
import { NETWORK, OPERATOR_ID } from '@qa-init/hedera';
import * as chain from '../src/chain.mjs';
import * as secondOpinion from '../src/second-opinion.mjs';

const [reportId, flag] = process.argv.slice(2);
if (!reportId) { console.error('usage: x402-second-opinion.mjs <reportId> [--any]'); process.exit(2); }
if (!secondOpinion.enabled()) { console.error('X402_SECOND_OPINION_URL is not set'); process.exit(2); }

const report = await one('SELECT * FROM reports WHERE id=$1', [reportId]);
if (!report) { console.error(`no report ${reportId}`); process.exit(1); }
if (report.verdict !== 'INCONCLUSIVE' && flag !== '--any') { console.error(`report is ${report.verdict}, not INCONCLUSIVE (pass --any to buy anyway)`); process.exit(1); }
if (report.evidence?.secondOpinion?.txId) { console.error(`already bought: ${report.evidence.secondOpinion.txId}`); process.exit(1); }

const spent = -Number((await one("SELECT coalesce(sum(amount_usd),0) AS usd FROM ledger WHERE kind='INPUT_COST'")).usd);
if (spent >= secondOpinion.BUDGET_USD) { console.error(`x402 budget of $${secondOpinion.BUDGET_USD} is used up ($${spent.toFixed(4)} spent)`); process.exit(1); }

console.log(`${NETWORK}: ${OPERATOR_ID} buys a second opinion for ${reportId}`);
const o = await secondOpinion.buySecondOpinion({ report, reason: report.reason, steps: report.evidence?.runLog ?? [], errors: report.evidence?.errors ?? [] });

const note = `second opinion from ${o.sellerHost} over x402 (${o.amount} of ${o.asset})`;
const ctx = { campaignId: report.campaign_id, reportId };
const row = await one('INSERT INTO ledger (kind, amount_usd, campaign_id, report_id, tx_id, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
  ['INPUT_COST', -o.costUsd, ctx.campaignId, reportId, o.txId, note]);
const hcsSeq = await chain.logLedger({ type: 'qa-init/ledger', v: 1, ...ctx, entries: [{ kind: 'INPUT_COST', amountUsd: -o.costUsd, txId: o.txId, note }] });
await q('UPDATE ledger SET hcs_seq=$2 WHERE id=$1', [row.id, hcsSeq]);
await q("UPDATE reports SET evidence = coalesce(evidence, '{}'::jsonb) || $2::jsonb WHERE id=$1",
  [reportId, JSON.stringify({ secondOpinion: { text: o.text, model: o.model, seller: o.sellerHost, payTo: o.seller, txId: o.txId, costUsd: o.costUsd } })]);

console.log(`paid $${o.costUsd.toFixed(4)} to ${o.seller}: ${chain.txLink(o.txId)}`);
console.log(`ledger topic message #${hcsSeq}`);
console.log(`opinion: ${o.text ?? '(the seller sent no usable text)'}`);
process.exit(0);
