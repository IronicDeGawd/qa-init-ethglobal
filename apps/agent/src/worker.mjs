// qa-init agent worker: claims verify_report jobs, verifies, pays or slashes, logs to HCS.
import { chromium } from 'playwright';
import { q, one, sha256, claimJob, finishJob } from '@qa-init/db';
import { verifyReport } from './verify.mjs';
import * as chain from './chain.mjs';

const POLL_MS = 2000;

async function ledger(kind, amountUsd, { campaignId, reportId, txId, note } = {}) {
  await q('INSERT INTO ledger (kind, amount_usd, campaign_id, report_id, tx_id, note) VALUES ($1,$2,$3,$4,$5,$6)',
    [kind, amountUsd, campaignId ?? null, reportId ?? null, txId ?? null, note ?? null]);
  return { kind, amountUsd, txId };
}

export async function handleVerifyReport(browser, { reportId }) {
  const report = await one('SELECT * FROM reports WHERE id=$1', [reportId]);
  if (!report || report.verdict !== 'PENDING') return;
  const campaign = await one('SELECT * FROM campaigns WHERE id=$1', [report.campaign_id]);
  const tester = await one('SELECT * FROM testers WHERE id=$1', [report.tester_id]);
  const batches = (await q('SELECT events, console_errors, failed_requests FROM session_events WHERE session_id=$1 ORDER BY seq',
    [report.session_id])).rows;
  const events = batches.flatMap((b) => b.events);
  const consoleErrors = batches.flatMap((b) => b.console_errors);
  const failedRequests = batches.flatMap((b) => b.failed_requests);
  const ctx = { campaignId: campaign.id, reportId };
  const entries = [];

  // 1. Flat verification fee, whatever the verdict
  const reportHash = sha256(`${report.id}|${report.title}|${report.actual}`);
  const fee = await chain.chargeReportFee(campaign.chain_campaign_id, reportHash);
  entries.push(await ledger('FEE', chain.REPORT_FEE_USDC, { ...ctx, txId: fee.txId, note: 'report fee' }));

  // 2. Verify
  const t0 = Date.now();
  const v = await verifyReport({ browser, appUrl: campaign.app_url, events, consoleErrors, failedRequests, report });
  entries.push(await ledger('LLM_COST', -v.llmCostUsd, { ...ctx, note: 'Sonnet plan + Haiku judge' }));
  const verdictMsg = {
    type: 'qa-init/verdict', v: 1, reportId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
    tester: tester.hedera_account_id, verdict: v.verdict, severity: v.severity ?? null, reason: v.reason,
    reportHash, evidenceHash: sha256(JSON.stringify(v.evidence)), ms: Date.now() - t0, at: new Date().toISOString(),
  };
  const verdictHash = sha256(JSON.stringify(verdictMsg));

  // 3. Act on the verdict
  let payoutTx = null; let spent = chain.REPORT_FEE_USDC;
  if (v.verdict === 'REPRODUCED') {
    const amount = Number(campaign.payouts?.bug?.[v.severity] ?? 0);
    if (amount > 0) {
      const p = await chain.payout(campaign.chain_campaign_id, tester.evm_address, amount, verdictHash);
      payoutTx = p.txId; spent += amount * (1 + chain.FEE_RATE);
      entries.push(await ledger('PAYOUT', amount, { ...ctx, txId: p.txId, note: `${v.severity} bug to ${tester.hedera_account_id}` }));
      entries.push(await ledger('FEE', +(amount * chain.FEE_RATE).toFixed(6), { ...ctx, txId: p.txId, note: '10% payout fee' }));
      await q('UPDATE testers SET earned_usdc = earned_usdc + $2 WHERE id=$1', [tester.id, amount]);
    }
  } else if (v.verdict === 'NOT_REPRODUCED' && await chain.hasBond(tester.evm_address)) {
    const s = await chain.slash(tester.evm_address, verdictHash);
    entries.push(await ledger('SLASH', chain.SLASH_USDC, { ...ctx, txId: s.txId, note: `bond slash ${tester.hedera_account_id}` }));
    await q('UPDATE testers SET bond_usdc = GREATEST(bond_usdc - $2, 0) WHERE id=$1', [tester.id, chain.SLASH_USDC]);
  }

  // 4. Public record on HCS
  const hcsSeq = await chain.logVerdict({ ...verdictMsg, verdictHash, payoutTx });
  await chain.logLedger({ type: 'qa-init/ledger', v: 1, reportId, campaign: campaign.id, verdictSeq: hcsSeq, entries });
  await q('UPDATE ledger SET hcs_seq=$2 WHERE report_id=$1', [reportId, hcsSeq]);
  await q(`UPDATE reports SET verdict=$2, severity=$3, reason=$4, evidence=$5, payout_tx=$6, hcs_seq=$7 WHERE id=$1`,
    [reportId, v.verdict, v.severity ?? null, v.reason, v.evidence, payoutTx, hcsSeq]);
  await q('UPDATE sessions SET verdict=$2 WHERE id=$1', [report.session_id, v.verdict]);
  await q('UPDATE campaigns SET spent_usdc = spent_usdc + $2 WHERE id=$1', [campaign.id, spent]);
  console.log(`[${reportId}] ${v.verdict}${v.severity ? ` (${v.severity})` : ''} — ${v.reason} | hcs #${hcsSeq} | llm $${v.llmCostUsd.toFixed(4)}`);
}

async function main() {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  console.log(`qa-init agent on ${chain.dep.network}: escrow ${chain.dep.escrowContractId}, verdicts ${chain.dep.verdictsTopicId}`);
  let stop = false;
  process.on('SIGTERM', () => { stop = true; });
  process.on('SIGINT', () => { stop = true; });
  while (!stop) {
    const job = await claimJob().catch((e) => { console.error('claim', e.message); return null; });
    if (!job) { await new Promise((r) => setTimeout(r, POLL_MS)); continue; }
    try {
      if (job.kind === 'verify_report') await handleVerifyReport(browser, job.payload);
      else throw new Error(`unknown job ${job.kind}`);
      await finishJob(job.id);
    } catch (e) {
      console.error(`job ${job.id} failed:`, e.message);
      // No automatic retry: a retry could charge or pay twice. Developer review handles failures.
      await finishJob(job.id, e.message);
      if (job.payload?.reportId) await q("UPDATE reports SET verdict='INCONCLUSIVE', reason=$2 WHERE id=$1 AND verdict='PENDING'",
        [job.payload.reportId, `agent error: ${e.message.slice(0, 200)}`]);
    }
  }
  await browser.close();
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
