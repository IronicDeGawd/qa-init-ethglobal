// qa-init agent worker. Jobs:
//  verify_report    report fee -> replay + judge -> dedupe -> pay / slash / wait for developer -> HCS
//  review_session   participation payout for a genuine tester session (once per tester per campaign)
//  review_decision  developer's call on an INCONCLUSIVE report -> pay / slash -> HCS
import { chromium } from 'playwright';
import { q, one, sha256, claimJob, finishJob } from '@qa-init/db';
import { mirror, sleep } from '@qa-init/hedera';
import { verifyReport, findDuplicate, reviewSession } from './verify.mjs';
import * as chain from './chain.mjs';

const POLL_MS = 2000;
const HCS_MSG_USD = 0.0008; // fixed HCS submit fee (USD-pegged), two messages per job

async function ledger(kind, amountUsd, { campaignId, reportId, txId, note } = {}) {
  await q('INSERT INTO ledger (kind, amount_usd, campaign_id, report_id, tx_id, note) VALUES ($1,$2,$3,$4,$5,$6)',
    [kind, amountUsd, campaignId ?? null, reportId ?? null, txId ?? null, note ?? null]);
  return { kind, amountUsd, txId };
}

/** Real network cost of the agent's own transactions, from the mirror node, in USD. */
async function gasCostUsd(txIds) {
  if (!txIds.length) return 0;
  await sleep(5000);
  const { current_rate: r } = await mirror('/network/exchangerate');
  const usdPerTinybar = r.cent_equivalent / r.hbar_equivalent / 100 / 1e8;
  let tinybar = 0;
  for (const id of txIds) {
    const [acct, ts] = id.split('@');
    const j = await mirror(`/transactions/${acct}-${ts.replace('.', '-')}`).catch(() => null);
    tinybar += Number(j?.transactions?.[0]?.charged_tx_fee ?? 0);
  }
  return tinybar * usdPerTinybar;
}

async function load(reportId) {
  const report = await one('SELECT * FROM reports WHERE id=$1', [reportId]);
  const campaign = await one('SELECT * FROM campaigns WHERE id=$1', [report.campaign_id]);
  const tester = await one('SELECT * FROM testers WHERE id=$1', [report.tester_id]);
  return { report, campaign, tester };
}

async function sessionEvents(sessionId) {
  const batches = (await q('SELECT events, console_errors, failed_requests FROM session_events WHERE session_id=$1 ORDER BY seq', [sessionId])).rows;
  return { events: batches.flatMap((b) => b.events), consoleErrors: batches.flatMap((b) => b.console_errors),
    failedRequests: batches.flatMap((b) => b.failed_requests) };
}

/** Pay or slash on-chain according to a final verdict; returns { payoutTx, spent, entries, txIds }. */
async function settle({ campaign, tester, verdict, severity, verdictHash, ctx }) {
  const out = { payoutTx: null, spent: 0, entries: [], txIds: [] };
  if (verdict === 'REPRODUCED') {
    const amount = Number(campaign.payouts?.bug?.[severity] ?? 0);
    if (amount > 0) {
      const p = await chain.payout(campaign.chain_campaign_id, tester.evm_address, amount, verdictHash);
      out.payoutTx = p.txId; out.txIds.push(p.txId); out.spent += amount * (1 + chain.FEE_RATE);
      out.entries.push(await ledger('PAYOUT', amount, { ...ctx, txId: p.txId, note: `${severity} bug to ${tester.hedera_account_id}` }));
      out.entries.push(await ledger('FEE', +(amount * chain.FEE_RATE).toFixed(6), { ...ctx, txId: p.txId, note: '10% payout fee' }));
      await q('UPDATE testers SET earned_usdc = earned_usdc + $2 WHERE id=$1', [tester.id, amount]);
    }
  } else if (verdict === 'NOT_REPRODUCED' && await chain.hasBond(tester.evm_address)) {
    const s = await chain.slash(tester.evm_address, verdictHash);
    out.txIds.push(s.txId);
    out.entries.push(await ledger('SLASH', chain.SLASH_USDC, { ...ctx, txId: s.txId, note: `bond slash ${tester.hedera_account_id}` }));
    await q('UPDATE testers SET bond_usdc = GREATEST(bond_usdc - $2, 0) WHERE id=$1', [tester.id, chain.SLASH_USDC]);
  }
  return out;
}

/** Book gas, then write the verdict and the money movements to HCS. */
async function publish({ verdictMsg, verdictHash, payoutTx, entries, txIds, ctx }) {
  const gas = await gasCostUsd(txIds) + 2 * HCS_MSG_USD;
  entries.push(await ledger('GAS_COST', -gas, { ...ctx, note: `${txIds.length} contract txs + 2 HCS messages` }));
  const hcsSeq = await chain.logVerdict({ ...verdictMsg, verdictHash, payoutTx });
  await chain.logLedger({ type: 'qa-init/ledger', v: 1, ...ctx, verdictSeq: hcsSeq, entries });
  if (ctx.reportId) await q('UPDATE ledger SET hcs_seq=$2 WHERE report_id=$1 AND hcs_seq IS NULL', [ctx.reportId, hcsSeq]);
  return hcsSeq;
}

export async function handleVerifyReport(browser, { reportId }) {
  const { report, campaign, tester } = await load(reportId);
  if (!report || report.verdict !== 'PENDING') return;
  const { events, consoleErrors, failedRequests } = await sessionEvents(report.session_id);
  const ctx = { campaignId: campaign.id, reportId };
  const entries = []; const txIds = [];

  // 1. Flat verification fee, whatever the verdict
  const reportHash = sha256(`${report.id}|${report.title}|${report.actual}`);
  const fee = await chain.chargeReportFee(campaign.chain_campaign_id, reportHash);
  txIds.push(fee.txId);
  entries.push(await ledger('FEE', chain.REPORT_FEE_USDC, { ...ctx, txId: fee.txId, note: 'report fee' }));

  // 2. Verify, then dedupe against bugs already paid in this campaign
  const t0 = Date.now();
  const v = await verifyReport({ browser, appUrl: campaign.app_url, events, consoleErrors, failedRequests, report });
  let verdict = v.verdict; let reason = v.reason; let duplicateOf = null; let llm = v.llmCostUsd;
  if (verdict === 'REPRODUCED') {
    const priors = (await q("SELECT id, title, actual, reason FROM reports WHERE campaign_id=$1 AND verdict='REPRODUCED' AND id<>$2",
      [campaign.id, reportId])).rows;
    const d = await findDuplicate(report, v.expect, priors);
    llm += d.costUsd;
    if (d.duplicateOf) { verdict = 'DUPLICATE'; duplicateOf = d.duplicateOf; reason = `Real, but already paid as ${d.duplicateOf}: ${d.reason}`; }
  }
  entries.push(await ledger('LLM_COST', -llm, { ...ctx, note: 'Sonnet plan + Haiku judge' }));
  const verdictMsg = {
    type: 'qa-init/verdict', v: 1, agent: chain.dep.uaid ?? null, reportId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
    tester: tester.hedera_account_id, verdict, severity: v.severity ?? null, reason, duplicateOf, reviewedBy: 'agent',
    reportHash, evidenceHash: sha256(JSON.stringify(v.evidence)), ms: Date.now() - t0, at: new Date().toISOString(),
  };
  const verdictHash = sha256(JSON.stringify(verdictMsg));

  // 3. Act: pay, slash, or (INCONCLUSIVE / DUPLICATE) move no money
  const s = await settle({ campaign, tester, verdict, severity: v.severity, verdictHash, ctx });
  entries.push(...s.entries); txIds.push(...s.txIds);

  // 4. Public record
  const hcsSeq = await publish({ verdictMsg, verdictHash, payoutTx: s.payoutTx, entries, txIds, ctx });
  await q(`UPDATE reports SET verdict=$2, severity=$3, reason=$4, evidence=$5, payout_tx=$6, hcs_seq=$7, screenshot=$8, duplicate_of=$9,
    reviewed_by='agent' WHERE id=$1`, [reportId, verdict, v.severity ?? null, reason, v.evidence, s.payoutTx, hcsSeq, v.screenshot, duplicateOf]);
  await q('UPDATE campaigns SET spent_usdc = spent_usdc + $2 WHERE id=$1', [campaign.id, chain.REPORT_FEE_USDC + s.spent]);
  console.log(`[${reportId}] ${verdict}${v.severity ? ` (${v.severity})` : ''} — ${reason} | hcs #${hcsSeq} | llm $${llm.toFixed(4)}`);
}

export async function handleReviewDecision({ reportId, decision, severity, note }) {
  const { report, campaign, tester } = await load(reportId);
  if (report.verdict !== 'INCONCLUSIVE') return;
  const ctx = { campaignId: campaign.id, reportId };
  const reason = `Developer review: ${decision}${note ? ` — ${note}` : ''}`;
  const verdictMsg = { type: 'qa-init/verdict', v: 1, agent: chain.dep.uaid ?? null, reportId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
    tester: tester.hedera_account_id, verdict: decision, severity, reason, reviewedBy: 'developer', previous: 'INCONCLUSIVE', at: new Date().toISOString() };
  const verdictHash = sha256(JSON.stringify(verdictMsg));
  const s = await settle({ campaign, tester, verdict: decision, severity, verdictHash, ctx });
  const hcsSeq = await publish({ verdictMsg, verdictHash, payoutTx: s.payoutTx, entries: s.entries, txIds: s.txIds, ctx });
  await q('UPDATE reports SET verdict=$2, severity=$3, reason=$4, payout_tx=$5, hcs_seq=$6 WHERE id=$1',
    [reportId, decision, severity, reason, s.payoutTx, hcsSeq]);
  await q('UPDATE campaigns SET spent_usdc = spent_usdc + $2 WHERE id=$1', [campaign.id, s.spent]);
  console.log(`[${reportId}] developer review -> ${decision} | hcs #${hcsSeq}`);
}

export async function handleReviewSession({ sessionId }) {
  const sess = await one('SELECT * FROM sessions WHERE id=$1', [sessionId]);
  if (!sess || sess.verdict) return;
  const campaign = await one('SELECT * FROM campaigns WHERE id=$1', [sess.campaign_id]);
  const tester = await one('SELECT * FROM testers WHERE id=$1', [sess.tester_id]);
  const amount = Number(campaign.payouts?.session ?? 0);
  const paid = await one("SELECT 1 FROM sessions WHERE campaign_id=$1 AND tester_id=$2 AND verdict='ACCEPTED'", [campaign.id, tester.id]);
  let accepted = false; let reason; let costUsd = 0; let stats = {};
  if (amount <= 0) reason = 'campaign pays no session reward';
  else if (paid) reason = 'session reward already paid to this tester in this campaign';
  else ({ accepted, reason, costUsd, stats } = await reviewSession((await sessionEvents(sessionId)).events, campaign.app_url));
  const ctx = { campaignId: campaign.id, sessionId };
  const entries = [];
  if (costUsd) entries.push(await ledger('LLM_COST', -costUsd, { campaignId: campaign.id, note: `session review ${sessionId}` }));
  let payoutTx = null; let hcsSeq = null;
  if (accepted) {
    const verdictMsg = { type: 'qa-init/session', v: 1, agent: chain.dep.uaid ?? null, sessionId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
      tester: tester.hedera_account_id, verdict: 'ACCEPTED', reason, stats, at: new Date().toISOString() };
    const verdictHash = sha256(JSON.stringify(verdictMsg));
    const p = await chain.payout(campaign.chain_campaign_id, tester.evm_address, amount, verdictHash);
    payoutTx = p.txId;
    entries.push(await ledger('PAYOUT', amount, { campaignId: campaign.id, txId: p.txId, note: `session reward ${sessionId}` }));
    entries.push(await ledger('FEE', +(amount * chain.FEE_RATE).toFixed(6), { campaignId: campaign.id, txId: p.txId, note: '10% payout fee' }));
    hcsSeq = await publish({ verdictMsg, verdictHash, payoutTx, entries, txIds: [p.txId], ctx });
    await q('UPDATE testers SET earned_usdc = earned_usdc + $2 WHERE id=$1', [tester.id, amount]);
    await q('UPDATE campaigns SET spent_usdc = spent_usdc + $2 WHERE id=$1', [campaign.id, amount * (1 + chain.FEE_RATE)]);
  }
  await q('UPDATE sessions SET verdict=$2, review_reason=$3, payout_tx=$4 WHERE id=$1', [sessionId, accepted ? 'ACCEPTED' : 'REJECTED', reason, payoutTx]);
  console.log(`[${sessionId}] session ${accepted ? 'ACCEPTED' : 'REJECTED'} — ${reason}${hcsSeq ? ` | hcs #${hcsSeq}` : ''}`);
}

async function main() {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  console.log(`qa-init agent on ${chain.dep.network}: escrow ${chain.dep.escrowContractId}, verdicts ${chain.dep.verdictsTopicId}`);
  let stop = false;
  process.on('SIGTERM', () => { stop = true; });
  process.on('SIGINT', () => { stop = true; });
  while (!stop) {
    const job = await claimJob().catch((e) => { console.error('claim', e.message); return null; });
    if (!job) { await sleep(POLL_MS); continue; }
    try {
      if (job.kind === 'verify_report') await handleVerifyReport(browser, job.payload);
      else if (job.kind === 'review_session') await handleReviewSession(job.payload);
      else if (job.kind === 'review_decision') await handleReviewDecision(job.payload);
      else throw new Error(`unknown job ${job.kind}`);
      await finishJob(job.id);
    } catch (e) {
      console.error(`job ${job.id} (${job.kind}) failed:`, e.message);
      // No automatic retry: a retry could charge or pay twice. Failed reports go to developer review.
      await finishJob(job.id, e.message);
      if (job.kind === 'verify_report' && job.payload?.reportId) {
        await q("UPDATE reports SET verdict='INCONCLUSIVE', reason=$2 WHERE id=$1 AND verdict='PENDING'",
          [job.payload.reportId, `agent error: ${e.message.slice(0, 200)}`]);
      }
    }
  }
  await browser.close();
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
