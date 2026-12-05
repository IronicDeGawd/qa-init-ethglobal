// End-to-end escrow test on testnet against deployments/testnet.json.
// Developer funds a campaign, tester stakes a bond, agent charges a report fee,
// pays a bug, slashes a fake report, tester withdraws, network refunds the rest.
import { readFile } from 'node:fs/promises';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@hashgraph/sdk';
import {
  NETWORK, makeClient, exec, approveToken, tokenBalance, sleep, ContractFunctionParameters, Hbar,
} from '@qa-init/hedera';

if (NETWORK !== 'testnet') throw new Error('e2e runs on testnet only');
const d = JSON.parse(await readFile(new URL('../deployments/testnet.json', import.meta.url), 'utf8'));
const agent = makeClient();
const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID);
const token = TokenId.fromString(d.usdcTokenId);
const DURATION = Number(process.env.E2E_DURATION || 45);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok }); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
const h32 = (s) => '0x' + Buffer.from(s.padEnd(32, '\0')).toString('hex').slice(0, 64);

async function newAccount(usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(15))
    .setMaxAutomaticTokenAssociations(-1).execute(agent)).getReceipt(agent)).accountId;
  if (usdc) await (await new TransferTransaction().addTokenTransfer(token, operatorId, -usdc)
    .addTokenTransfer(token, id, usdc).execute(agent)).getReceipt(agent);
  return { id, key, evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id.toString(), key) };
}

const dev = await newAccount(10_000_000); // 10 tUSDC
const tester = await newAccount(1_000_000); // 1 tUSDC for the bond
console.log('developer', dev.id.toString(), 'tester', tester.id.toString());
await sleep(5000);
const treasury0 = await tokenBalance(d.treasuryAccountId, d.usdcTokenId);

// 1. developer funds a 10 USDC campaign
await approveToken(dev.client, token, dev.id, d.escrowContractId, 10_000_000);
const created = await exec(dev.client, d.escrowContractId, 'createCampaign',
  new ContractFunctionParameters().addUint256(10_000_000).addUint64(DURATION), 2_000_000);
check('developer funds campaign', created.status === 'SUCCESS', created.txId);
const campaignId = 1 + Number(process.env.E2E_PRIOR_CAMPAIGNS || 0);

// 2. tester stakes 0.5 USDC bond
await approveToken(tester.client, token, tester.id, d.escrowContractId, 500_000);
const bonded = await exec(tester.client, d.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(500_000));
check('tester stakes bond', bonded.status === 'SUCCESS', bonded.txId);

// 3. agent: report fee, payout 2 USDC (+10% fee), slash a fake report
const fee = await exec(agent, d.escrowContractId, 'chargeReportFee',
  new ContractFunctionParameters().addUint256(campaignId).addBytes32(Buffer.from(h32('report-1').slice(2), 'hex')));
check('agent charges report fee', fee.status === 'SUCCESS', fee.txId);
const paid = await exec(agent, d.escrowContractId, 'payout', new ContractFunctionParameters().addUint256(campaignId)
  .addAddress(tester.evm).addUint256(2_000_000).addBytes32(Buffer.from(h32('verdict-1').slice(2), 'hex')));
check('agent pays tester 2 USDC', paid.status === 'SUCCESS', paid.txId);
let selfPay = 'SUCCESS';
try {
  selfPay = (await exec(agent, d.escrowContractId, 'payout', new ContractFunctionParameters().addUint256(campaignId)
    .addAddress(dev.evm).addUint256(1_000_000).addBytes32(Buffer.from(h32('self').slice(2), 'hex')))).status;
} catch (e) { selfPay = 'REVERTED'; }
check('self-payout to developer is rejected', selfPay !== 'SUCCESS', selfPay);
const slashed = await exec(agent, d.escrowContractId, 'slash', new ContractFunctionParameters()
  .addAddress(tester.evm).addBytes32(Buffer.from(h32('verdict-2').slice(2), 'hex')));
check('agent slashes 0.10 for a fake report', slashed.status === 'SUCCESS', slashed.txId);

// 4. non-agent cannot pay out
let rogue = 'SUCCESS';
try {
  rogue = (await exec(tester.client, d.escrowContractId, 'payout', new ContractFunctionParameters().addUint256(campaignId)
    .addAddress(tester.evm).addUint256(1_000_000).addBytes32(Buffer.from(h32('rogue').slice(2), 'hex')))).status;
} catch { rogue = 'REVERTED'; }
check('tester cannot call payout', rogue !== 'SUCCESS', rogue);

// 5. tester withdraws remaining bond (0.40)
const withdrew = await exec(tester.client, d.escrowContractId, 'withdrawBond', new ContractFunctionParameters().addUint256(400_000));
check('tester withdraws remaining bond', withdrew.status === 'SUCCESS', withdrew.txId);

// 6. wait for the scheduled refund
console.log(`… waiting ${DURATION + 15}s for the network to run the scheduled refund`);
await sleep((DURATION + 15) * 1000);
const devBal = await tokenBalance(dev.id, d.usdcTokenId);
const testerBal = await tokenBalance(tester.id, d.usdcTokenId);
const treasuryGain = (await tokenBalance(d.treasuryAccountId, d.usdcTokenId)) - treasury0;
check('developer refunded 7.75 by scheduled call', devBal === 7_750_000, devBal);
check('tester ends with 2.90 (0.50 kept + 2.00 paid + 0.40 bond back)', testerBal === 2_900_000, testerBal);
check('treasury earned 0.35 (0.20 fee + 0.05 report + 0.10 slash)', treasuryGain === 350_000, treasuryGain);

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
agent.close(); dev.client.close(); tester.client.close();
process.exit(failed.length ? 1 : 0);
