// qa-init agent worker. Jobs:
//  verify_report    report fee -> replay + judge -> dedupe -> pay / slash / wait for developer -> HCS
//  review_session   participation payout for a genuine tester session (once per tester per campaign)
//  review_decision  developer's call on an INCONCLUSIVE report -> pay / slash -> HCS
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { q, one, sha256, claimJob, finishJob, migrate } from '@qa-init/db';
import { mirror, sleep } from '@qa-init/hedera';
import { verifyReport, findDuplicate, reviewSession } from './verify.mjs';
import * as chain from './chain.mjs';
import { railFor, railOf, railEnabled } from './rails.mjs';
import * as secondOpinion from './second-opinion.mjs';
import { ledgerRows } from './llm-pay.mjs';
import { joinErrors, failedVerifyOutcome, chargesReportFee, EMPTY_SESSION_REASON, restartedVerifyOutcome,
  RESTARTED_DECISION_ERROR, RESTARTED_SESSION_REASON } from './outcome.mjs';

const POLL_MS = 2000;
const HCS_MSG_USD = 0.0008; // fixed HCS submit fee (USD-pegged), two messages per job

async function ledger(kind, amountUsd, { campaignId, reportId, txId, note } = {}) {
  await q('INSERT INTO ledger (kind, amount_usd, campaign_id, report_id, tx_id, note) VALUES ($1,$2,$3,$4,$5,$6)',
    [kind, amountUsd, campaignId ?? null, reportId ?? null, txId ?? null, note ?? null]);
  return { kind, amountUsd, txId };
}

/** Book a job's Claude calls as LLM_COST rows; calls paid to the LLM treasury carry their Hedera tx id. */
async function bookLlm(calls, note, ctx, opts) {
  const out = [];
  for (const r of ledgerRows(calls, note, opts)) out.push(await ledger('LLM_COST', r.amountUsd, { ...ctx, txId: r.txId, note: r.note }));
  return out;
}

/** When a job fails part-way, its treasury payments already happened on-chain: book them, then fail as before. */
const bookPaidThenThrow = (calls, note, ctx) => async (e) => {
  if (e?.paidCall) calls.push(e.paidCall); // the treasury was paid but sent no answer
  await bookLlm(calls, `${note} (job failed)`, ctx, { paidOnly: true }).catch((err) => console.error(`could not book paid LLM calls: ${err.message}`));
  throw e;
};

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
/** Budget left, in micro-USDC. The mirror node lags a few seconds behind our own transactions, so take the
 *  lower of the chain's view and our own books (budget minus everything this agent has spent from it). */
async function budgetLeft(campaign, rail) {
  const oc = await rail.onchainCampaign(campaign.chain_campaign_id);
  const books = rail.toMicro(Number(campaign.budget_usdc) - Number(campaign.spent_usdc));
  return { oc, left: Math.min(oc.remaining, books) };
}

const emptySettle = () => ({ payoutTx: null, spent: 0, paid: 0, entries: [], txIds: [], note: null });

/** out is filled as each step lands, so a caller still sees a payout that went through if a later step throws. */
async function settle({ rail, campaign, tester, verdict, severity, verdictHash, ctx, leftMicro, out = emptySettle() }) {
  if (verdict === 'REPRODUCED') {
    let amount = Number(campaign.payouts?.bug?.[severity] ?? 0);
    // Never ask the escrow for more than it holds: pay what is left (minus the 10% fee) and say so.
    const remaining = (leftMicro ?? (await budgetLeft(campaign, rail)).left) / 1e6;
    if (amount * (1 + rail.FEE_RATE) > remaining) {
      const capped = Math.floor((remaining / (1 + rail.FEE_RATE)) * 1e6) / 1e6;
      out.note = capped > 0 ? `budget low: paid ${capped} of ${amount} USDC` : 'campaign budget used up: verified but unpaid';
      amount = capped;
    }
    if (amount > 0) {
      const p = await rail.payout(campaign.chain_campaign_id, rail.testerAddress(tester), amount, verdictHash);
      out.payoutTx = p.txId; out.txIds.push(p.txId); out.spent += amount * (1 + rail.FEE_RATE); out.paid = amount;
      out.entries.push(await ledger('PAYOUT', amount, { ...ctx, txId: p.txId, note: `${severity} bug to ${tester.hedera_account_id}` }));
      out.entries.push(await ledger('FEE', +(amount * rail.FEE_RATE).toFixed(6), { ...ctx, txId: p.txId, note: '10% payout fee' }));
      await q('UPDATE testers SET earned_usdc = earned_usdc + $2 WHERE id=$1', [tester.id, amount]);
    }
  } else if (verdict === 'NOT_REPRODUCED') {
    const addr = rail.testerAddress(tester);
    if (await rail.hasBond(addr)) {
      const s = await rail.slash(addr, verdictHash);
      out.txIds.push(s.txId);
      out.entries.push(await ledger('SLASH', rail.SLASH_USDC, { ...ctx, txId: s.txId, note: `bond slash ${tester.hedera_account_id}${rail.id === 'tachi' ? ' (Tachi)' : ''}` }));
      // testers.bond_usdc mirrors the Hedera bond only; a Tachi bond is read live from the Tachi escrow.
      if (rail.id === 'hedera') await q('UPDATE testers SET bond_usdc = GREATEST(bond_usdc - $2, 0) WHERE id=$1', [tester.id, rail.SLASH_USDC]);
    } else {
      // The escrow lets a tester withdraw the bond at any time, so the slash can be dodged. The tester is blocked instead.
      out.note = 'bond was withdrawn before the verdict: nothing to slash, tester blocked';
      await q('UPDATE testers SET blocked_reason=$2 WHERE id=$1 AND blocked_reason IS NULL',
        [tester.id, `bond withdrawn before a NOT_REPRODUCED verdict (report ${ctx.reportId})`]);
    }
  }
  return out;
}

/**
 * Book gas, then write the verdict and the money movements to HCS. Never throws: callers store the outcome in the
 * database first, so a mirror-node or HCS failure here is only recorded. Returns { hcsSeq, error }.
 */
async function publish({ railId, verdictMsg, verdictHash, payoutTx, entries, txIds, ctx }) {
  const errors = [];
  try {
    // Tachi Signet gas is paid in test sats with no value: only the two Hedera HCS messages are a real cost there.
    const onHedera = railId === 'hedera';
    const contractGas = onHedera ? await gasCostUsd(txIds).catch((e) => { errors.push(`gas cost unknown: ${e.message}`); return null; }) : 0;
    const note = onHedera
      ? `${txIds.length} contract txs + 2 HCS messages${contractGas === null ? ' (contract tx fees unknown: mirror node error)' : ''}`
      : `2 HCS messages (${txIds.length} Tachi Signet txs, gas in test sats, not booked)`;
    entries.push(await ledger('GAS_COST', -((contractGas ?? 0) + 2 * HCS_MSG_USD), { ...ctx, note }));
  } catch (e) { errors.push(`gas booking: ${e.message}`); }
  let hcsSeq = null;
  try {
    // One public log: verdicts and ledger entries of every rail go to the Hedera topics.
    hcsSeq = await chain.logVerdict({ ...verdictMsg, verdictHash, payoutTx });
    await chain.logLedger({ type: 'qa-init/ledger', v: 1, rail: railId, ...ctx, verdictSeq: hcsSeq, entries });
    if (ctx.reportId) await q('UPDATE ledger SET hcs_seq=$2 WHERE report_id=$1 AND hcs_seq IS NULL', [ctx.reportId, hcsSeq]);
  } catch (e) { errors.push(`HCS: ${e.message}`); }
  const error = errors.length ? `publish failed: ${errors.join('; ')}` : null;
  if (error) console.error(`[${ctx.reportId ?? ctx.sessionId}] ${error}`);
  return { hcsSeq, error };
}

/** Store a report's HCS sequence number and any publish failure, after the outcome itself is stored. */
async function recordPublish(reportId, { hcsSeq, error }) {
  await q(`UPDATE reports SET hcs_seq = COALESCE($2, hcs_seq),
      money_error = CASE WHEN $3::text IS NULL THEN money_error ELSE left(concat_ws('; ', money_error, $3::text), 500) END
    WHERE id=$1`, [reportId, hcsSeq, error])
    .catch((e) => console.error(`[${reportId}] could not store the HCS result (${hcsSeq ?? 'none'}${error ? `, ${error}` : ''}): ${e.message}`));
}

export async function handleVerifyReport(browser, { reportId }) {
  const { report, campaign, tester } = await load(reportId);
  if (!report || report.verdict !== 'PENDING') return;
  const ctx = { campaignId: campaign.id, reportId };
  const entries = []; const txIds = []; const moneyErrors = [];
  // A tachi campaign while the rail is off throws here, before anything is spent: runJob closes it "Not verified".
  const rail = await railFor(campaign);

  // 0. Is the campaign still live and funded on-chain? If not, verify nothing and charge nothing.
  const { oc, left } = await budgetLeft(campaign, rail);
  let leftMicro = left;
  if (oc.status !== 1 || leftMicro < rail.toMicro(rail.REPORT_FEE_USDC)) {
    const why = oc.status !== 1 ? 'campaign has ended on-chain' : 'campaign budget is used up';
    await q("UPDATE reports SET verdict='INCONCLUSIVE', reason=$2, reviewed_by='agent', paid_usdc=0, fee_usdc=0 WHERE id=$1", [reportId, `Not verified: ${why}. No fee charged.`]);
    console.log(`[${reportId}] skipped — ${why}`);
    return;
  }

  // 1. Verify first. If the agent itself fails (browser, model, network), the developer is not charged.
  const { events, consoleErrors, failedRequests } = await sessionEvents(report.session_id);
  const t0 = Date.now();
  const calls = []; const LLM_NOTE = 'Sonnet plan + Haiku judge';
  const v = await verifyReport({ browser, appUrl: campaign.app_url, events, consoleErrors, failedRequests, report, testAccount: campaign.test_account, calls })
    .catch(bookPaidThenThrow(calls, LLM_NOTE, ctx));
  let verdict = v.verdict; let reason = v.reason; let duplicateOf = null; let llm = v.llmCostUsd;
  if (verdict === 'REPRODUCED') {
    const priors = (await q("SELECT id, title, actual, reason FROM reports WHERE campaign_id=$1 AND verdict='REPRODUCED' AND id<>$2",
      [campaign.id, reportId])).rows;
    const d = await findDuplicate(report, v.expect, priors, calls).catch(bookPaidThenThrow(calls, LLM_NOTE, ctx));
    llm += d.costUsd;
    if (d.duplicateOf) { verdict = 'DUPLICATE'; duplicateOf = d.duplicateOf; reason = `Real, but already paid as ${d.duplicateOf}: ${d.reason}`; }
  }
  entries.push(...await bookLlm(calls, LLM_NOTE, ctx, { keepZero: true }));

  // 1b. Undecided: the agent buys a second opinion for the developer, paid from its own account over x402.
  // Advice only. It never changes the verdict, and a failed purchase never blocks it.
  if (verdict === 'INCONCLUSIVE' && v.evidence?.runLog?.length && secondOpinion.enabled()) {
    try {
      const spent = -Number((await one("SELECT coalesce(sum(amount_usd),0) AS usd FROM ledger WHERE kind='INPUT_COST'")).usd);
      if (spent >= secondOpinion.BUDGET_USD) throw new Error(`x402 budget of $${secondOpinion.BUDGET_USD} is used up`);
      const o = await secondOpinion.buySecondOpinion({ report, reason, steps: v.evidence?.runLog ?? [], errors: v.evidence?.errors ?? [] });
      entries.push(await ledger('INPUT_COST', -o.costUsd, { ...ctx, txId: o.txId, note: `second opinion from ${o.sellerHost} over x402 (${o.amount} of ${o.asset})` }));
      v.evidence.secondOpinion = { text: o.text, model: o.model, seller: o.sellerHost, payTo: o.seller, txId: o.txId, costUsd: o.costUsd };
      console.log(`[${reportId}] bought a second opinion from ${o.sellerHost} for $${o.costUsd.toFixed(4)} (${o.txId})`);
    } catch (e) { console.error(`[${reportId}] no second opinion: ${e.message}`); }
  }

  // 2. The verification happened: charge the flat report fee. Not when nothing was recorded (no check ran).
  const reportHash = sha256(`${report.id}|${report.title}|${report.actual}`);
  let feeOk = false;
  if (!chargesReportFee(v)) reason = EMPTY_SESSION_REASON;
  else {
    try {
      const fee = await rail.chargeReportFee(campaign.chain_campaign_id, reportHash);
      txIds.push(fee.txId); feeOk = true; leftMicro -= rail.toMicro(rail.REPORT_FEE_USDC);
      entries.push(await ledger('FEE', rail.REPORT_FEE_USDC, { ...ctx, txId: fee.txId, note: 'report fee' }));
    } catch (e) { moneyErrors.push(`report fee: ${e.message}`); }
  }

  const verdictMsg = {
    type: 'qa-init/verdict', v: 1, agent: chain.dep.uaid ?? null, rail: rail.id, reportId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
    tester: tester.hedera_account_id, verdict, severity: v.severity ?? null, reason, duplicateOf, reviewedBy: 'agent',
    reportHash, evidenceHash: sha256(JSON.stringify(v.evidence)), ms: Date.now() - t0, at: new Date().toISOString(),
  };
  const verdictHash = sha256(JSON.stringify(verdictMsg));

  // 3. Pay or slash. A failure here is recorded (DB + HCS) and left for an operator, never retried automatically.
  const s = emptySettle();
  try { await settle({ rail, campaign, tester, verdict, severity: v.severity, verdictHash, ctx, leftMicro, out: s }); }
  catch (e) { moneyErrors.push(settleError(verdict, s, e)); }
  entries.push(...s.entries); txIds.push(...s.txIds);
  if (s.note) reason += ` (${s.note})`;
  const moneyError = joinErrors(moneyErrors);

  // 4. Store the outcome before anything else can fail: from here on the report is never PENDING again, so the
  // job's failure path cannot reopen it for a second payout. One statement, so the report and the campaign's
  // spent total change together.
  await q(`WITH r AS (UPDATE reports SET verdict=$2, severity=$3, reason=$4, evidence=$5, payout_tx=$6, screenshot=$7, duplicate_of=$8,
      reviewed_by='agent', money_error=$9, paid_usdc=$11, fee_usdc=$12 WHERE id=$1 RETURNING campaign_id)
    UPDATE campaigns SET spent_usdc = spent_usdc + $10 WHERE id = (SELECT campaign_id FROM r)`,
    [reportId, verdict, v.severity ?? null, reason, v.evidence, s.payoutTx, v.screenshot, duplicateOf, moneyError,
      (feeOk ? rail.REPORT_FEE_USDC : 0) + s.spent, s.paid, feeOk ? rail.REPORT_FEE_USDC : 0]);

  // 5. Public record. A failure is added to money_error, never thrown.
  const pub = await publish({ railId: rail.id, verdictMsg: { ...verdictMsg, reason, moneyError }, verdictHash, payoutTx: s.payoutTx, entries, txIds, ctx });
  await recordPublish(reportId, pub);
  const allErrors = joinErrors([pub.error], moneyError);
  console.log(`[${reportId}] ${verdict}${v.severity ? ` (${v.severity})` : ''} — ${reason} | hcs #${pub.hcsSeq ?? 'none'} | llm $${llm.toFixed(4)}${allErrors ? ` | MONEY ERROR: ${allErrors}` : ''}`);
}

/** money_error text for a pay or slash step that threw; says so when the transaction itself went through. */
function settleError(verdict, s, e) {
  const what = verdict === 'REPRODUCED' ? 'payout' : 'slash';
  return s.txIds.length ? `${what} went through (${s.txIds.join(', ')}) but was not fully booked: ${e.message}` : `${what}: ${e.message}`;
}

export async function handleReviewDecision({ reportId, decision, severity, note }) {
  const { report, campaign, tester } = await load(reportId);
  if (report.verdict !== 'INCONCLUSIVE') return;
  const ctx = { campaignId: campaign.id, reportId };
  const reason = `Developer review: ${decision}${note ? ` — ${note}` : ''}`;
  const railId = railOf(campaign);
  const verdictMsg = { type: 'qa-init/verdict', v: 1, agent: chain.dep.uaid ?? null, rail: railId, reportId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
    tester: tester.hedera_account_id, verdict: decision, severity, reason, reviewedBy: 'developer', previous: 'INCONCLUSIVE', at: new Date().toISOString() };
  const verdictHash = sha256(JSON.stringify(verdictMsg));
  // A failed payout or slash is recorded on the report for an operator, as in handleVerifyReport, never retried.
  // So is a tachi campaign while the rail is off: the API already marked the report as taken by the developer.
  const s = emptySettle();
  let moneyError = null;
  try { await settle({ rail: await railFor(campaign), campaign, tester, verdict: decision, severity, verdictHash, ctx, out: s }); }
  catch (e) { moneyError = settleError(decision, s, e); }
  // Store the decision and the money before publishing (see handleVerifyReport step 4).
  // The report fee (fee_usdc) was charged, or not, when the agent checked the report; a review only pays or slashes.
  await q(`WITH r AS (UPDATE reports SET verdict=$2, severity=$3, reason=$4, payout_tx=$5, paid_usdc=$8,
        money_error = CASE WHEN $6::text IS NULL THEN money_error ELSE left(concat_ws('; ', money_error, $6::text), 500) END
      WHERE id=$1 RETURNING campaign_id)
    UPDATE campaigns SET spent_usdc = spent_usdc + $7 WHERE id = (SELECT campaign_id FROM r)`,
    [reportId, decision, severity, reason, s.payoutTx, moneyError, s.spent, s.paid]);
  const pub = await publish({ railId, verdictMsg: moneyError ? { ...verdictMsg, moneyError } : verdictMsg, verdictHash, payoutTx: s.payoutTx, entries: s.entries, txIds: s.txIds, ctx });
  await recordPublish(reportId, pub);
  console.log(`[${reportId}] developer review -> ${decision} | hcs #${pub.hcsSeq ?? 'none'}${moneyError ? ` | MONEY ERROR: ${moneyError}` : ''}`);
}

export async function handleReviewSession({ sessionId }) {
  const sess = await one('SELECT * FROM sessions WHERE id=$1', [sessionId]);
  if (!sess || sess.verdict) return;
  const campaign = await one('SELECT * FROM campaigns WHERE id=$1', [sess.campaign_id]);
  const tester = await one('SELECT * FROM testers WHERE id=$1', [sess.tester_id]);
  const rail = await railFor(campaign);
  const amount = Number(campaign.payouts?.session ?? 0);
  const paid = await one("SELECT 1 FROM sessions WHERE campaign_id=$1 AND tester_id=$2 AND (verdict='ACCEPTED' OR payout_tx IS NOT NULL)", [campaign.id, tester.id]);
  let accepted = false; let reason; let stats = {};
  const calls = []; const llmNote = `session review ${sessionId}`;
  if (amount <= 0) reason = 'campaign pays no session reward';
  else if (paid) reason = 'session reward already paid to this tester in this campaign';
  else if ((await budgetLeft(campaign, rail)).left < rail.toMicro(amount * (1 + rail.FEE_RATE))) reason = 'campaign budget too low for a session reward';
  else ({ accepted, reason, stats } = await reviewSession((await sessionEvents(sessionId)).events, campaign.app_url, calls)
    .catch(bookPaidThenThrow(calls, llmNote, { campaignId: campaign.id })));
  const ctx = { campaignId: campaign.id, sessionId };
  const entries = [];
  entries.push(...await bookLlm(calls, llmNote, { campaignId: campaign.id }));
  let payoutTx = null; let hcsSeq = null;
  if (accepted) {
    const verdictMsg = { type: 'qa-init/session', v: 1, agent: chain.dep.uaid ?? null, rail: rail.id, sessionId, campaign: campaign.id, chainCampaignId: campaign.chain_campaign_id,
      tester: tester.hedera_account_id, verdict: 'ACCEPTED', reason, stats, at: new Date().toISOString() };
    const verdictHash = sha256(JSON.stringify(verdictMsg));
    const p = await rail.payout(campaign.chain_campaign_id, rail.testerAddress(tester), amount, verdictHash);
    payoutTx = p.txId;
    // Store the paid verdict first (one statement): the once-per-tester check reads it, so a later failure here
    // can never lead to a second reward.
    await q(`WITH s AS (UPDATE sessions SET verdict='ACCEPTED', review_reason=$2, payout_tx=$3 WHERE id=$1 RETURNING id),
        t AS (UPDATE testers SET earned_usdc = earned_usdc + $5 WHERE id=$4 RETURNING id)
      UPDATE campaigns SET spent_usdc = spent_usdc + $7 WHERE id=$6`,
      [sessionId, reason, payoutTx, tester.id, amount, campaign.id, amount * (1 + rail.FEE_RATE)]);
    entries.push(await ledger('PAYOUT', amount, { campaignId: campaign.id, txId: p.txId, note: `session reward ${sessionId}` }));
    entries.push(await ledger('FEE', +(amount * rail.FEE_RATE).toFixed(6), { campaignId: campaign.id, txId: p.txId, note: '10% payout fee' }));
    ({ hcsSeq } = await publish({ railId: rail.id, verdictMsg, verdictHash, payoutTx, entries, txIds: [p.txId], ctx }));
  } else {
    await q('UPDATE sessions SET verdict=$2, review_reason=$3, payout_tx=$4 WHERE id=$1', [sessionId, 'REJECTED', reason, null]);
  }
  console.log(`[${sessionId}] session ${accepted ? 'ACCEPTED' : 'REJECTED'} — ${reason}${hcsSeq ? ` | hcs #${hcsSeq}` : ''}`);
}

/** Run one job with the agent's error policy (shared by the worker loop and the failure tests). */
export async function runJob(browser, job) {
  try {
    if (job.kind === 'verify_report') await handleVerifyReport(browser, job.payload);
    else if (job.kind === 'review_session') await handleReviewSession(job.payload);
    else if (job.kind === 'review_decision') await handleReviewDecision(job.payload);
    else throw new Error(`unknown job ${job.kind}`);
    await finishJob(job.id);
  } catch (e) {
    console.error(`job ${job.id} (${job.kind}) failed:`, e.message);
    // No automatic retry: a retry could charge or pay twice. A report still PENDING here was never finished, so it
    // is closed as "Not verified" (which the review route refuses). The ledger decides what the reason says: if
    // escrow money already moved for it, it goes to an operator and is never offered for payment again.
    await finishJob(job.id, e.message);
    if (job.kind === 'verify_report' && job.payload?.reportId) {
      const id = job.payload.reportId;
      try {
        const rows = (await q('SELECT kind, amount_usd, tx_id, note FROM ledger WHERE report_id=$1', [id])).rows;
        const o = failedVerifyOutcome(e.message, rows);
        await q(`UPDATE reports SET verdict='INCONCLUSIVE', reason=$2, reviewed_by='agent', money_error=COALESCE($3, money_error),
            paid_usdc=$4, fee_usdc=$5
          WHERE id=$1 AND verdict='PENDING'`, [id, o.reason, o.moneyError, o.paidUsdc, o.feeUsdc]);
      } catch (err) { console.error(`[${id}] could not close the failed report: ${err.message}`); }
    }
  }
}

/**
 * On start: jobs still marked running belong to a worker that died mid-job (one agent per database). They are
 * marked failed and never re-run, because money may already have moved; what they touched goes to an operator.
 */
async function recoverInterrupted() {
  const jobs = (await q(`UPDATE jobs SET status='failed', error='agent restarted while this job was running; not re-run', updated_at=now()
    WHERE status='running' RETURNING id, kind, payload`)).rows;
  for (const job of jobs) {
    const { reportId, sessionId } = job.payload ?? {};
    if (job.kind === 'verify_report' && reportId) {
      const o = restartedVerifyOutcome((await q('SELECT kind, amount_usd, tx_id, note FROM ledger WHERE report_id=$1', [reportId])).rows);
      await q(`UPDATE reports SET verdict='INCONCLUSIVE', reason=$2, reviewed_by='agent', money_error=left(concat_ws('; ', money_error, $3::text), 500),
          paid_usdc=$4, fee_usdc=$5
        WHERE id=$1 AND verdict='PENDING'`, [reportId, o.reason, o.moneyError, o.paidUsdc, o.feeUsdc]);
    } else if (job.kind === 'review_decision' && reportId) {
      await q(`UPDATE reports SET money_error=left(concat_ws('; ', money_error, $2::text), 500) WHERE id=$1 AND verdict='INCONCLUSIVE'`,
        [reportId, RESTARTED_DECISION_ERROR]);
    } else if (job.kind === 'review_session' && sessionId) {
      await q("UPDATE sessions SET verdict='REJECTED', review_reason=$2 WHERE id=$1 AND verdict IS NULL", [sessionId, RESTARTED_SESSION_REASON]);
    }
    console.error(`job ${job.id} (${job.kind} ${reportId ?? sessionId ?? ''}) was running when the agent stopped: marked failed, needs an operator`);
  }
}

async function main() {
  // The worker writes reports.paid_usdc / fee_usdc. The API applies this migration at start too; applying it here
  // as well means the order the two units restart in cannot break the worker's writes (it is idempotent).
  await migrate(await readFile(new URL('../../api/sql/004_report_money.sql', import.meta.url), 'utf8'));
  await recoverInterrupted();
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  console.log(`qa-init agent on ${chain.dep.network}: escrow ${chain.dep.escrowContractId}, verdicts ${chain.dep.verdictsTopicId}${railEnabled() ? ', Tachi rail on' : ''}`);
  let stop = false;
  process.on('SIGTERM', () => { stop = true; });
  process.on('SIGINT', () => { stop = true; });
  // A crashed Chromium is never relaunched in-process. The job in hand finishes through its normal error path (no
  // kill in the middle of a payment), then the worker exits non-zero so systemd (Restart=on-failure) starts a fresh one.
  let browserGone = false;
  browser.on('disconnected', () => {
    if (stop) return;
    console.error('browser disconnected: stopping after the current job so the service restarts the agent');
    browserGone = true; stop = true;
  });
  while (!stop) {
    const job = await claimJob().catch((e) => { console.error('claim', e.message); return null; });
    if (!job) { await sleep(POLL_MS); continue; }
    await runJob(browser, job);
  }
  await browser.close().catch(() => {});
  process.exit(browserGone ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
