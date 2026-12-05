// Phase 0 Hedera spike (testnet). Checks, in order:
//  1. create a test token (stand-in for USDC) and a tester account
//  2. deploy SpikeEscrow; contract associates the token itself
//  3. developer approves + funds escrow (HTS allowance + transferFrom)
//  4. agent pays the tester from escrow
//  5. contract schedules its own refund via HIP-1215 and the network runs it
//  6. HCS: create topic, submit a verdict, read it back from the mirror node
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import solc from 'solc';
import {
  Client, PrivateKey, AccountId, AccountCreateTransaction, Hbar,
  TokenCreateTransaction, TokenType, ContractCreateFlow, ContractExecuteTransaction,
  ContractFunctionParameters, ContractCallQuery, AccountAllowanceApproveTransaction,
  AccountBalanceQuery, TopicCreateTransaction, TopicMessageSubmitTransaction,
} from '@hashgraph/sdk';

dotenv.config({ path: path.join(os.homedir(), '.tester-agent', '.env') });
const net = process.env.HEDERA_NETWORK || 'testnet';
if (net !== 'testnet') throw new Error('spike runs on testnet only');
const mirror = 'https://testnet.mirrornode.hedera.com/api/v1';
const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID);
const rawKey = process.env.HEDERA_OPERATOR_KEY.trim();
// Portal gives a DER key (starts with 303); also accept raw hex.
const operatorKey = rawKey.startsWith('303') ? PrivateKey.fromStringDer(rawKey) : PrivateKey.fromStringECDSA(rawKey);
const client = Client.forTestnet().setOperator(operatorId, operatorKey)
  .setDefaultMaxTransactionFee(new Hbar(100)).setDefaultMaxQueryPayment(new Hbar(2));

const results = {};
const step = (k, v) => { results[k] = v; console.log(`✔ ${k}:`, v); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. tester account + test token
const testerKey = PrivateKey.generateECDSA();
const testerId = (await (await new AccountCreateTransaction()
  .setECDSAKeyWithAlias(testerKey).setInitialBalance(new Hbar(2))
  .setMaxAutomaticTokenAssociations(-1).execute(client)).getReceipt(client)).accountId;
step('tester account', testerId.toString());

const tokenId = (await (await new TokenCreateTransaction()
  .setTokenName('Spike USD').setTokenSymbol('sUSD').setTokenType(TokenType.FungibleCommon)
  .setDecimals(6).setInitialSupply(1_000_000_000).setTreasuryAccountId(operatorId)
  .setAdminKey(operatorKey.publicKey).execute(client)).getReceipt(client)).tokenId;
step('test token', tokenId.toString());

// 2. compile + deploy escrow
const source = await readFile(new URL('./SpikeEscrow.sol', import.meta.url), 'utf8');
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources: { 'SpikeEscrow.sol': { content: source } },
  settings: { evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
})));
if (out.errors?.some((e) => e.severity === 'error')) throw new Error(JSON.stringify(out.errors, null, 2));
const bytecode = out.contracts['SpikeEscrow.sol'].SpikeEscrow.evm.bytecode.object;

const contractId = (await (await new ContractCreateFlow().setBytecode(bytecode).setGas(3_000_000)
  .setInitialBalance(new Hbar(5)) // HBAR for its own scheduled gas
  .setConstructorParameters(new ContractFunctionParameters().addAddress(tokenId.toSolidityAddress()))
  .execute(client)).getReceipt(client)).contractId;
step('escrow contract', contractId.toString());

const call = async (fn, rtype) => {
  const r = await new ContractCallQuery().setContractId(contractId).setGas(100_000).setFunction(fn).execute(client);
  return rtype === 'address' ? r.getAddress(0) : r.getInt64(0).toString();
};
const exec = async (fn, params, gas = 1_000_000) =>
  (await (await new ContractExecuteTransaction().setContractId(contractId).setGas(gas)
    .setFunction(fn, params).execute(client)).getReceipt(client)).status.toString();

step('contract associated token (22 = ok)', await call('associateRc'));

// 3. approve + fund 50 sUSD
await (await new AccountAllowanceApproveTransaction()
  .approveTokenAllowance(tokenId, operatorId, AccountId.fromString(contractId.toString()), 50_000_000)
  .execute(client)).getReceipt(client);
step('fund', await exec('fund', new ContractFunctionParameters().addUint256(50_000_000)));

// 4. agent pays tester 5 sUSD
step('payout', await exec('payout', new ContractFunctionParameters()
  .addAddress(testerKey.publicKey.toEvmAddress()).addUint256(5_000_000)));
await sleep(6_000); // mirror node lag
const tb = await (await fetch(`${mirror}/accounts/${testerId}/tokens?token.id=${tokenId}`)).json();
step('tester balance after payout (expect 5000000)', String(tb.tokens?.[0]?.balance));

// 5. schedule refund in 20s
step('scheduleRefund tx', await exec('scheduleRefund', new ContractFunctionParameters()
  .addUint256(20).addUint256(300_000), 2_000_000));
step('schedule response code (22 = ok)', await call('lastScheduleRc'));
step('schedule address', await call('lastSchedule', 'address'));
console.log('… waiting 35s for the network to run the scheduled refund');
await sleep(35_000);
step('refundedAmount (expect 45000000)', await call('refundedAmount'));

// 6. HCS round trip
const topicId = (await (await new TopicCreateTransaction().setTopicMemo('tester-agent spike verdicts')
  .execute(client)).getReceipt(client)).topicId;
await (await new TopicMessageSubmitTransaction().setTopicId(topicId)
  .setMessage(JSON.stringify({ v: 1, report: 'spike-1', verdict: 'REPRODUCED' })).execute(client)).getReceipt(client);
await sleep(6_000);
const msgs = await (await fetch(`${mirror}/topics/${topicId}/messages?limit=1`)).json();
const decoded = msgs.messages?.[0] ? Buffer.from(msgs.messages[0].message, 'base64').toString() : null;
step('HCS topic', topicId.toString());
step('HCS message read back', decoded);

console.log('\nSUMMARY', JSON.stringify(results, null, 2));
client.close();
