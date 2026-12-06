// Set up a try-it campaign on TESTNET: a fresh developer account funds a campaign for a hosted demo app, and a few
// testers are created with their bond already staked, so visitors can try the tester flow without a wallet.
// Play money only: refuses to run on mainnet. Run on the machine that holds the testnet operator key.
//
//   APP_URL=https://try.example.com node apps/agent/scripts/create-demo-campaign.mjs
//   optional: TESTERS=5  BUDGET_USDC=20  HOURS=24  API_URL=http://127.0.0.1:18790
//
// Writes everything needed later (developer key and token, tester ids, keys and tester keys) to
// data/demo-campaign-testnet.json (mode 600). Prints only ids.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, OPERATOR_ID, makeClient, exec, approveToken, sleep, ContractFunctionParameters, Hbar } from '@qa-init/hedera';
import { dep, campaignCount } from '../src/chain.mjs';

if (NETWORK !== 'testnet') throw new Error('create-demo-campaign is for testnet only');
const APP = (process.env.APP_URL || '').replace(/\/$/, '');
if (!/^https:\/\//.test(APP)) throw new Error('set APP_URL to the https address of the hosted demo app');
const API = process.env.API_URL || 'http://127.0.0.1:18790';
const TESTERS = Number(process.env.TESTERS || 5);
const BUDGET = Math.round(Number(process.env.BUDGET_USDC || 20) * 1e6);
const SECONDS = Math.round(Number(process.env.HOURS || 24) * 3600);
const BOND = 500_000;

const operator = makeClient();
const token = TokenId.fromString(dep.usdcTokenId);
async function api(method, path, body) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(out)}`);
  return out;
}
async function newAccount(usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(15))
    .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId;
  await (await new TransferTransaction().addTokenTransfer(token, AccountId.fromString(OPERATOR_ID), -usdc).addTokenTransfer(token, id, usdc)
    .execute(operator)).getReceipt(operator);
  return { id: id.toString(), key, evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id.toString(), key) };
}

const file = fileURLToPath(new URL('../../../data/demo-campaign-testnet.json', import.meta.url));
const record = { network: NETWORK, appUrl: APP, createdAt: new Date().toISOString(), developer: null, campaign: null, testers: [] };
const save = () => writeFile(file, JSON.stringify(record, null, 2), { mode: 0o600 });

// Developer funds the campaign on-chain, then registers it with the API.
const dev = await newAccount(BUDGET);
record.developer = { accountId: dev.id, privateKeyDer: dev.key.toStringDer() };
await save();
await sleep(4000);
await approveToken(dev.client, token, dev.id, dep.escrowContractId, BUDGET);
const created = await exec(dev.client, dep.escrowContractId, 'createCampaign', new ContractFunctionParameters().addUint256(BUDGET).addUint64(SECONDS), 2_000_000);
if (created.status !== 'SUCCESS') throw new Error(`createCampaign failed: ${created.status}`);
await sleep(4000);
const chainCampaignId = await campaignCount();
const campaign = await api('POST', '/api/campaigns', { appUrl: APP + '/', chainCampaignId, developerAccountId: dev.id,
  payouts: { session: 0.25, bug: { low: 1, medium: 2, high: 3 } } });
record.campaign = { id: campaign.id, chainCampaignId, devToken: campaign.devToken, endsAt: campaign.endsAt, budgetUsdc: campaign.budgetUsdc, fundTx: created.txId };
await save();
console.log(`campaign ${campaign.id} (chain #${chainCampaignId}) for ${APP}, ${campaign.budgetUsdc} test USDC, ends ${campaign.endsAt}`);

// Testers with the bond already staked.
for (let i = 1; i <= TESTERS; i++) {
  const t = await newAccount(1_000_000);
  await sleep(4000);
  const { id: testerId, testerKey } = await api('POST', '/api/testers', { hederaAccountId: t.id, evmAddress: t.evm, github: `try-it-${i}` });
  await approveToken(t.client, token, t.id, dep.escrowContractId, BOND);
  const bonded = await exec(t.client, dep.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(BOND));
  record.testers.push({ testerId, testerKey, accountId: t.id, privateKeyDer: t.key.toStringDer(), bonded: bonded.status === 'SUCCESS' });
  await save();
  console.log(`tester ${i}: ${testerId} (${t.id}) bond ${bonded.status}`);
}
console.log(`saved to ${file} (mode 600)`);
process.exit(0);
