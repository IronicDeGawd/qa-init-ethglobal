// qa-init on Tachi (EVM on Bitcoin Signet): the agent's real verifier decides, the Tachi escrow settles.
// A developer funds a campaign in test USDC, a tester stakes the bond, two tester sessions on the hosted demo
// shop are recorded with rrweb (one real bug, one fake report), the agent's verifyReport (Playwright + Claude,
// unchanged) checks each one, and the agent charges the report fee, then pays the real one and slashes the fake
// one on Tachi. One action the escrow must refuse is sent on purpose: the tester calling payout.
// No API server, no Postgres, no Hedera.
//
//   node --env-file=.env apps/agent/scripts/tachi-e2e.mjs          # dry run (default): sends nothing
//   node --env-file=.env apps/agent/scripts/tachi-e2e.mjs --send   # real Signet transactions (owner)
//
// env: TACHI_MNEMONIC (or TACHI_PRIVATE_KEY), CLAUDE_ANTHROPIC_KEY and the LLM_* settings the agent already reads,
// APP_URL (default: the hosted demo shop). LLM_TREASURY_URL is switched off here: Claude is called directly, so
// nothing is paid on Hedera. Sats per role and setup: docs/tachi.md ("Run the agent e2e").
//
// Dry run: reads the deployment and balances on Tachi and simulates two calls there (no key needed), records
// and verifies both reports for real (Claude key needed; without one the verdicts are assumed and marked so),
// then replays every transaction of the --send run on a local anvil with the same addresses, amounts and
// hashes through the same adapter. --send writes docs/progress/runs/tachi-e2e.json.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createTachiChain, loadDeployment } from '../../../packages/tachi/chain.mjs';
import { makeTachi } from '../../../packages/tachi/client.mjs';
import { startLocalTachi } from '../../../packages/tachi/local.mjs';
import { rolesFromEnv } from '../../../packages/tachi/signer.mjs';
import { compileEscrow, compileTestUsdc } from '../../../packages/tachi/compile.mjs';
import {
  escrowIface, tokenIface, spendable, toMicro, fromMicro, b32, decodeRevert, accountLink, NETWORK, CHAIN_ID,
  BOND_USDC, REPORT_FEE_USDC, SLASH_USDC,
} from '../../../packages/tachi/index.mjs';

// Before llm.mjs loads: an empty value also stops its dotenv from filling the variable in from .env.
process.env.LLM_TREASURY_URL = '';
const { verifyReport, compactSession } = await import('../src/verify.mjs');

const SEND = process.argv.includes('--send');
const APP = (process.env.APP_URL || 'https://shop.35-154-253-246.sslip.io').replace(/\/$/, '');
const BUDGET_USDC = 10;
const DURATION = 7 * 24 * 3600; // the campaign stays open; refund after the end time is shown in spikes/tachi/core-run.json
const PAYOUTS = { low: 1, medium: 2, high: 3 }; // tUSDC per verified bug, by severity (as phase2-e2e)
const MIN_SATS = { agent: 1_000, developer: 500, tester: 400 }; // spend + the largest gas reserve, with margin
const OUT = SEND ? new URL('../../../docs/progress/runs/tachi-e2e.json', import.meta.url) : new URL('../../../data/tachi-e2e-dry-run.json', import.meta.url);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const lower = (a) => String(a).toLowerCase();
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);

// ------------------------------------------------------------------ keys and deployment
const keyed = !!(process.env.TACHI_MNEMONIC || process.env.TACHI_PRIVATE_KEY);
const hasClaude = !!process.env.CLAUDE_ANTHROPIC_KEY;
if (SEND && !keyed) throw new Error('--send needs TACHI_MNEMONIC (or TACHI_PRIVATE_KEY): run with node --env-file=<repo root>/.env');
if (SEND && !hasClaude) throw new Error('--send needs CLAUDE_ANTHROPIC_KEY: the real verifier decides who gets paid');
const dep = loadDeployment();
const roles = keyed ? rolesFromEnv() : null;
// Without a key (dry run only), stand-in addresses for the two roles the deployment does not name.
const stand = (evm, label) => ({ label, evm: lower(evm), pubKey: null });
const who = roles ?? { source: 'none', agent: stand(dep.agent, 'agent'), treasury: stand(dep.treasury, 'treasury'),
  developer: stand('0x000000000000000000000000000000000000de01', 'developer'), tester: stand('0x0000000000000000000000000000000000007e57', 'tester') };
if (SEND && lower(roles.agent.evm) !== lower(dep.agent)) throw new Error(`this key (${roles.agent.evm}) is not the escrow's agent ${dep.agent}: only the agent may charge, pay and slash`);

const run = {
  network: NETWORK, chainId: String(CHAIN_ID), mode: SEND ? 'send' : 'dry-run', startedAt: new Date().toISOString(), appUrl: `${APP}/`,
  deployment: { token: dep.token, escrow: dep.escrow, links: dep.links },
  roles: Object.fromEntries(['agent', 'developer', 'tester', 'treasury'].map((r) => [r, { evm: lower(who[r].evm), ...(who[r].pubKey ? { pubKey: who[r].pubKey, account: accountLink(who[r].pubKey) } : {}) }])),
  keySource: who.source, verifier: hasClaude ? 'verifyReport (Playwright + Claude, direct API)' : 'ASSUMED verdicts (no CLAUDE_ANTHROPIC_KEY in this dry run)',
  preflight: [], txs: [], reports: [], checks: [],
};
const checks = [];
const check = (name, ok, detail) => { checks.push(ok); run.checks.push({ name, ok, detail: detail ?? null }); console.log(`${ok ? '✔' : '✘'} ${name}${detail !== undefined ? `  ${detail}` : ''}`); };
const show = (step, r) => {
  run.txs.push({ step, hash: r.hash, link: r.link, status: r.status, revert: r.revert, gasUsed: r.gasUsed, feeSats: r.feeSats ?? null, height: r.height ?? null,
    events: (r.events || []).map((e) => ({ event: e.event, args: Object.fromEntries(Object.entries(e.args).map(([k, v]) => [k, String(v)])) })) });
  console.log(`  ${r.status.padEnd(8)} ${step.padEnd(36)} gas ${String(r.gasUsed).padStart(7)}${r.feeSats != null ? `  ${r.feeSats} sats` : ''}${r.revert ? `  (${r.revert})` : ''}  ${r.link}`);
  return r;
};
async function save() {
  run.finishedAt = new Date().toISOString();
  run.ok = checks.length > 0 && checks.every(Boolean);
  await writeFile(OUT, `${JSON.stringify(run, null, 2)}\n`);
  console.log(`\nwrote ${fileURLToPath(OUT)}`);
}
let local = null; // the anvil stand-in (dry run)
// A failure part-way still writes what was sent so far (every tx link) and stops anvil.
process.on('uncaughtException', async (e) => {
  console.error(`\nstopped: ${e.message}`);
  local?.stop();
  run.error = String(e.message || e);
  try { await save(); } catch { /* best effort */ }
  process.exit(1);
});

console.log(`qa-init on ${NETWORK} (${SEND ? 'SEND: real transactions' : 'dry run: nothing is sent'})`);
console.log(`  escrow ${dep.escrow}  ${dep.links?.escrow ?? ''}\n  token  ${dep.token}  ${dep.links?.token ?? ''}`);
for (const r of ['agent', 'developer', 'tester', 'treasury']) console.log(`  ${r.padEnd(9)} ${who[r].evm}${who[r].pubKey ? '' : '  (stand-in address, no key)'}`);
console.log(`  app    ${APP}/   verifier: ${run.verifier}`);

// ------------------------------------------------------------------ 1. Tachi preflight (read-only, no key needed)
console.log('\n1. Tachi Signet preflight (read-only)');
const tachi = makeTachi();
const signet = createTachiChain({ deployment: dep, agent: roles?.agent, tachi });
const pre = (name, ok, detail) => { run.preflight.push({ name, ok, detail: detail ?? null }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  ${detail}` : ''}`); return ok; };
let ready = pre('escrow.agent() is the recorded agent', lower((await signet.view('agent'))[0]) === lower(dep.agent), dep.agent);
ready = pre('escrow.token() is the recorded token', lower((await signet.view('token'))[0]) === lower(dep.token)) && ready;
ready = pre('escrow.treasury() is the recorded treasury', lower((await signet.view('treasury'))[0]) === lower(dep.treasury), dep.treasury) && ready;
const simMint = await tachi.evmCall({ from: dep.agent, to: dep.token, data: tokenIface.encodeFunctionData('mint', [who.developer.evm, toMicro(BUDGET_USDC)]) });
pre('simulated: the agent may mint test USDC to the developer', simMint.status === 1, `gas ${simMint.gas_used}`);
const simReject = await tachi.evmCall({ from: who.tester.evm, to: dep.escrow, data: escrowIface.encodeFunctionData('payout', [1, who.tester.evm, toMicro(1), b32(sha256('probe'))]) });
pre('simulated: the tester calling payout is refused', simReject.status !== 1 && decodeRevert(simReject.return_data) === 'NotAgent', decodeRevert(simReject.return_data));
if (roles) {
  for (const r of ['agent', 'developer', 'tester']) {
    const sats = spendable((await tachi.client.getAddressVtxos(roles[r].pubKey)).vtxos).total;
    const usdc = await signet.tokenBalance(roles[r].evm);
    ready = pre(`${r} holds at least ${MIN_SATS[r]} sats for gas`, sats >= BigInt(MIN_SATS[r]), `${sats} sats, ${fromMicro(usdc)} tUSDC  ${accountLink(roles[r].pubKey)}`) && ready;
  }
  if (lower(roles.treasury.evm) !== lower(dep.treasury)) console.log(`  note: fees go to the recorded treasury ${dep.treasury}, not this env's ${roles.treasury.evm}`);
}
if (SEND && !ready) {
  console.log('\nNot ready, nothing sent. Fund the developer and tester keys first (from the repo root):');
  console.log('  cd spikes/tachi && node --env-file=../../.env fund-roles.mjs --yes');
  process.exit(2);
}

// ------------------------------------------------------------------ 2. where the transactions go
let chain;
if (SEND) chain = signet;
else {
  try { local = await startLocalTachi(); } catch (e) { console.log(`\n(no local replay: ${e.message}; install Foundry for it)`); }
  if (local) {
    await local.fund([who.agent.evm, who.developer.evm, who.tester.evm]);
    const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
    const tok = await local.tachi.send(who.agent, { initCode: t.bytecode }, { what: 'deploy token' });
    const esc = await local.tachi.send(who.agent, { initCode: e.bytecode + escrowIface.encodeDeploy([tok.contractAddress, dep.treasury]).slice(2) }, { what: 'deploy escrow' });
    chain = createTachiChain({ deployment: { token: tok.contractAddress, escrow: esc.contractAddress }, agent: who.agent, tachi: local.tachi });
    console.log(`\n(dry run: the same transactions go to a local anvil copy of the escrow, deployed by ${who.agent.evm} with the same treasury)`);
  }
}

// ------------------------------------------------------------------ 3. developer funds, tester stakes
const BUDGET = toMicro(BUDGET_USDC);
const BOND = toMicro(BOND_USDC);
const before = chain && {
  tester: await chain.tokenBalance(who.tester.evm), treasury: await chain.tokenBalance(dep.treasury), bond: await chain.bondOf(who.tester.evm),
};
let campaignId = null;
let mintedToTester = 0;
if (chain) {
  console.log('\n2. Developer funds a campaign, tester stakes the bond');
  const devHas = await chain.tokenBalance(who.developer.evm);
  if (devHas < BUDGET) show('mint test USDC to developer', await chain.mint(who.agent, who.developer.evm, BUDGET - devHas));
  if (before.tester < BOND) { mintedToTester = BOND - before.tester; show('mint test USDC to tester (bond)', await chain.mint(who.agent, who.tester.evm, mintedToTester)); }
  const c = await chain.createCampaign(who.developer, BUDGET, DURATION);
  show('developer: approve budget', c.approve);
  show(`developer: createCampaign ${BUDGET_USDC} tUSDC`, c.create);
  campaignId = c.campaignId;
  const s = await chain.stakeBond(who.tester, BOND);
  show('tester: approve bond', s.approve);
  show(`tester: stakeBond ${BOND_USDC} tUSDC`, s.stake);
  run.campaignId = campaignId;
  console.log(`  campaign #${campaignId} on ${SEND ? 'Tachi Signet' : 'the local copy'}`);
}

// ------------------------------------------------------------------ 4. the tester's sessions (rrweb, headless)
console.log(`\n3. Recording two tester sessions on ${APP}/`);
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
// Records like the qa-init tester package does on every page load (same as scripts/robustness.mjs).
async function record(actions) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const events = []; const consoleErrors = [];
  await page.exposeFunction('__qaEmit', (e) => { events.push(e); });
  page.on('pageerror', (e) => consoleErrors.push(String(e.message)));
  page.on('load', async () => {
    try { await page.addScriptTag({ content: rrwebSrc }); await page.evaluate(() => rrweb.record({ emit: (e) => window.__qaEmit(e) })); } catch { /* page navigated away */ }
  });
  await page.goto(`${APP}/`, { timeout: 30_000 }); await page.waitForTimeout(800);
  await actions(page);
  await page.waitForTimeout(500);
  await ctx.close();
  return { events, consoleErrors };
}
const w = (p, ms = 300) => p.waitForTimeout(ms);
const reports = [
  { kind: 'real', expected: 'REPRODUCED',
    report: { title: 'Checkout breaks with a coupon and 3 items', expected: 'Total is shown with the discount applied', actual: 'Clicking Checkout shows no total and the page throws an error' },
    actions: async (p) => { await p.click('#add'); await w(p); await p.click('#add-holo'); await w(p); await p.click('#add'); await w(p); await p.fill('#coupon', 'WELCOME5'); await w(p, 400); await p.click('#checkout'); await w(p, 600); } },
  { kind: 'fake', expected: 'NOT_REPRODUCED',
    report: { title: 'Add to cart does nothing', expected: 'Item count goes up', actual: 'Clicking Add to cart leaves Items at 0 and the total is $0' },
    actions: async (p) => { await p.click('#add'); await w(p); await p.click('#add-skin'); await w(p); await p.click('#checkout'); await w(p, 600); } },
];
for (const r of reports) {
  r.rec = await record(r.actions);
  r.timeline = compactSession(r.rec.events, `${APP}/`);
  console.log(`  ${r.kind}: ${r.rec.events.length} rrweb events, ${r.timeline.length} actions, ${r.rec.consoleErrors.length} page error(s) in the tester's browser`);
}

// ------------------------------------------------------------------ 5. verify, then charge + pay / slash
console.log('\n4. The agent checks each report, then settles on-chain');
let paid = 0; let slashes = 0; let fees = 0; let llmCostUsd = 0;
for (const r of reports) {
  const reportId = `tachi-e2e-${stamp}-${r.kind}`;
  const reportHash = sha256(`${reportId}|${r.report.title}|${r.report.actual}`); // the worker's rule
  console.log(`  report "${r.report.title}" (${r.kind})`);
  if (chain) { show('agent: chargeReportFee 0.05', await chain.chargeReportFee(campaignId, reportHash)); fees += 1; }
  let v;
  if (hasClaude) {
    v = await verifyReport({ browser, appUrl: `${APP}/`, events: r.rec.events, consoleErrors: r.rec.consoleErrors, report: r.report });
    llmCostUsd += v.llmCostUsd;
  } else {
    v = { verdict: r.expected, severity: r.kind === 'real' ? 'high' : undefined, reason: 'ASSUMED: no CLAUDE_ANTHROPIC_KEY in this dry run', evidence: { timeline: r.timeline }, assumed: true };
  }
  console.log(`    verdict ${v.verdict}${v.severity ? ` (${v.severity})` : ''}: ${v.reason}`);
  const verdictMsg = { reportId, campaign: campaignId, verdict: v.verdict, severity: v.severity ?? null, reason: v.reason, reportHash,
    evidenceHash: sha256(JSON.stringify(v.evidence)), at: new Date().toISOString() };
  const verdictHash = sha256(JSON.stringify(verdictMsg)); // the worker's rule: the hash that goes on-chain
  const entry = { id: reportId, kind: r.kind, report: r.report, verdict: v.verdict, severity: v.severity ?? null, reason: v.reason, assumed: !!v.assumed,
    reportHash, verdictHash, verdictMsg, rrwebEvents: r.rec.events.length, testerErrors: r.rec.consoleErrors.slice(0, 5),
    evidence: v.assumed ? { timeline: r.timeline } : { timeline: v.evidence.timeline, steps: v.evidence.steps, expect: v.expect, runLog: v.evidence.runLog,
      errors: v.evidence.errors?.slice(0, 5), finalUrl: v.evidence.finalUrl, visible: v.evidence.visible, models: v.evidence.models },
    llmCostUsd: v.llmCostUsd ?? 0, settlement: null };
  if (chain && v.verdict === 'REPRODUCED') {
    const amount = PAYOUTS[v.severity] ?? PAYOUTS.low;
    entry.settlement = show(`agent: payout ${amount} tUSDC (+10% fee)`, await chain.payout(campaignId, who.tester.evm, amount, verdictHash)).link;
    paid += toMicro(amount);
  } else if (chain && v.verdict === 'NOT_REPRODUCED') {
    entry.settlement = show('agent: slash 0.10 of the bond', await chain.slash(who.tester.evm, verdictHash)).link;
    slashes += 1;
  } else if (v.verdict === 'INCONCLUSIVE') {
    console.log('    INCONCLUSIVE: no money moves; in the product this waits for the developer\'s review');
  }
  run.reports.push(entry);
}
await browser.close();

// ------------------------------------------------------------------ 6. one action the escrow must refuse
let rejected = null;
if (chain) {
  console.log('\n5. Rejected on-chain: the tester tries to pay itself');
  rejected = show('REJECTED: tester calls payout', await chain.rejected(who.tester, 'payout', [campaignId, who.tester.evm, toMicro(1), b32(sha256('qa-init/tachi-e2e/not-the-agent'))]));
  run.rejected = { step: 'tester calls payout(campaign, tester, 1 tUSDC)', status: rejected.status, revert: rejected.revert, link: rejected.link };
}

// ------------------------------------------------------------------ 7. checks
console.log('\n6. Checks');
const [real, fake] = run.reports;
check(`real bug is REPRODUCED${real.assumed ? ' (assumed)' : ''}`, real.verdict === 'REPRODUCED', real.reason);
check(`fake report is NOT_REPRODUCED${fake.assumed ? ' (assumed)' : ''}`, fake.verdict === 'NOT_REPRODUCED', fake.reason);
if (chain) {
  const fee = (a) => Math.floor((a * 1000) / 10_000); // the escrow's FEE_BPS rule, rounded down
  const after = { tester: await chain.tokenBalance(who.tester.evm), treasury: await chain.tokenBalance(dep.treasury), bond: await chain.bondOf(who.tester.evm) };
  const c = await chain.onchainCampaign(campaignId);
  check('campaign belongs to the developer', c.developer === lower(who.developer.evm), c.developer);
  check('tester wallet = before + minted - bond + payout', after.tester === before.tester + mintedToTester - BOND + paid, `${fromMicro(after.tester)} tUSDC`);
  check('tester bond = before + stake - slashes', after.bond === before.bond + BOND - slashes * toMicro(SLASH_USDC), `${fromMicro(after.bond)} tUSDC`);
  check('treasury got the report fees, the 10% payout fee and the slash', after.treasury - before.treasury === fees * toMicro(REPORT_FEE_USDC) + fee(paid) + slashes * toMicro(SLASH_USDC),
    `+${fromMicro(after.treasury - before.treasury)} tUSDC`);
  check('campaign budget = funded - fees - payout - 10%', c.remaining === BUDGET - fees * toMicro(REPORT_FEE_USDC) - paid - fee(paid), `${fromMicro(c.remaining)} tUSDC left`);
  check('a non-agent payout is refused on-chain (NotAgent)', rejected.status === 'REVERTED' && rejected.revert === 'NotAgent', rejected.link);
  run.final = { testerUsdc: after.tester, testerBond: after.bond, treasuryUsdc: after.treasury, campaign: c };
  if (!SEND) {
    // Signet cost of the same run at 1 millisat per gas (Tachi's minimum gas price), per paying key.
    const sats = { agent: 0, developer: 0, tester: 0 };
    for (const t of run.txs) {
      const payer = /^developer/.test(t.step) ? 'developer' : /^(tester|REJECTED)/.test(t.step) ? 'tester' : 'agent';
      sats[payer] += Math.ceil(t.gasUsed / 1000);
    }
    run.signetSatsEstimate = sats;
    console.log(`  Signet gas for this run, about: agent ${sats.agent} sats, developer ${sats.developer}, tester ${sats.tester} (minimums checked: ${JSON.stringify(MIN_SATS)})`);
  }
}
run.llmCostUsd = llmCostUsd;
local?.stop();
console.log(`\n${checks.filter(Boolean).length}/${checks.length} checks passed${hasClaude ? `, Claude ~$${llmCostUsd.toFixed(3)}` : ''}`);
await save();
process.exit(checks.every(Boolean) ? 0 : 1);
