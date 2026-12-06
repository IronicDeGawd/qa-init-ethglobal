// Shared Hedera helpers for contracts scripts, the API and the agent.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import solc from 'solc';
import {
  Client, PrivateKey, AccountId, ContractId, Hbar, ContractCreateFlow, ContractExecuteTransaction,
  ContractFunctionParameters, TopicCreateTransaction, TopicMessageSubmitTransaction,
  AccountAllowanceApproveTransaction, TokenAssociateTransaction,
} from '@hashgraph/sdk';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

export const NETWORK = process.env.HEDERA_NETWORK || 'testnet';
export const MIRROR = NETWORK === 'mainnet'
  ? 'https://mainnet-public.mirrornode.hedera.com/api/v1'
  : 'https://testnet.mirrornode.hedera.com/api/v1';
export const HASHSCAN = `https://hashscan.io/${NETWORK}`;

/**
 * Accepts DER (starts with 302e = ED25519, 3030 = ECDSA; the type is inside the encoding) or raw hex.
 * Raw hex doesn't say its type: pass type, or set HEDERA_KEY_TYPE / HEDERA_MAINNET_KEY_TYPE (ed25519|ecdsa).
 * Mainnet's HashPack account 0.0.10977610 is ED25519.
 */
export function parseKey(raw, type) {
  const k = raw.trim().replace(/^0x/, '');
  if (k.startsWith('30')) return PrivateKey.fromStringDer(k);
  const t = (type || (NETWORK === 'mainnet' ? process.env.HEDERA_MAINNET_KEY_TYPE : process.env.HEDERA_KEY_TYPE) || 'ecdsa').toLowerCase();
  return t === 'ed25519' ? PrivateKey.fromStringED25519(k) : PrivateKey.fromStringECDSA(k);
}

/** Check that a key really controls an account (compares with the mirror node's public key). */
export async function verifyOperatorKey(accountId = OPERATOR_ID, key = OPERATOR_KEY) {
  const pk = (typeof key === 'string' ? parseKey(key) : key).publicKey;
  const a = await mirror(`/accounts/${accountId}?transactions=false`);
  const want = String(a.key?.key || '').toLowerCase();
  const have = [pk.toStringRaw(), pk.toStringDer()].map((x) => x.toLowerCase());
  return { ok: have.some((h) => h.endsWith(want) || want.endsWith(h)), accountKeyType: a.key?._type };
}

/** Client for any account (defaults to the operator from the repo-root .env). */
// Mainnet uses its own operator vars so a testnet key can never sign mainnet transactions by accident.
export const OPERATOR_ID = NETWORK === 'mainnet' ? process.env.HEDERA_MAINNET_OPERATOR_ID : process.env.HEDERA_OPERATOR_ID;
const OPERATOR_KEY = NETWORK === 'mainnet' ? process.env.HEDERA_MAINNET_OPERATOR_KEY : process.env.HEDERA_OPERATOR_KEY;

/** The operator's private key, DER-encoded, for signing inside this process (x402 payments). Never log it. */
export function operatorKeyDer() {
  if (!OPERATOR_KEY) throw new Error(`operator for ${NETWORK} not set in the repo-root .env`);
  return parseKey(OPERATOR_KEY).toStringDer();
}

export function makeClient(accountId = OPERATOR_ID, key = OPERATOR_KEY) {
  if (!accountId || !key) throw new Error(`operator for ${NETWORK} not set in the repo-root .env`);
  const c = NETWORK === 'mainnet' ? Client.forMainnet() : Client.forTestnet();
  return c.setOperator(AccountId.fromString(accountId), typeof key === 'string' ? parseKey(key) : key)
    .setDefaultMaxTransactionFee(new Hbar(100)).setDefaultMaxQueryPayment(new Hbar(2));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function compile(file, contractName) {
  const content = await readFile(file, 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources: { [path.basename(file)]: { content } },
    settings: { evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  })));
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts[path.basename(file)][contractName];
  return { abi: c.abi, bytecode: c.evm.bytecode.object };
}

export async function deploy(client, bytecode, params, { gas = 4_000_000, initialHbar = 10 } = {}) {
  const r = await (await new ContractCreateFlow().setBytecode(bytecode).setGas(gas)
    .setInitialBalance(new Hbar(initialHbar)).setConstructorParameters(params).execute(client)).getReceipt(client);
  return r.contractId;
}

/** Execute a contract function; returns { status, txId }. */
export async function exec(client, contractId, fn, params, gas = 1_500_000) {
  const tx = await new ContractExecuteTransaction().setContractId(ContractId.fromString(String(contractId)))
    .setGas(gas).setFunction(fn, params).execute(client);
  const r = await tx.getReceipt(client);
  return { status: r.status.toString(), txId: tx.transactionId.toString() };
}

export async function approveToken(client, tokenId, ownerId, contractId, amount) {
  const tx = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(tokenId, ownerId, AccountId.fromString(String(contractId)), amount).execute(client);
  return (await tx.getReceipt(client)).status.toString();
}

export async function associate(client, accountId, key, tokenIds) {
  const tx = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds(tokenIds)
    .freezeWith(client).sign(typeof key === 'string' ? parseKey(key) : key);
  return (await (await tx.execute(client)).getReceipt(client)).status.toString();
}

export async function createTopic(client, memo) {
  return (await (await new TopicCreateTransaction().setTopicMemo(memo).execute(client)).getReceipt(client)).topicId;
}

/** Submit a JSON message to HCS; returns its sequence number. */
export async function hcsLog(client, topicId, obj) {
  const r = await (await new TopicMessageSubmitTransaction().setTopicId(topicId)
    .setMessage(JSON.stringify(obj)).execute(client)).getReceipt(client);
  return Number(r.topicSequenceNumber);
}

export async function mirror(pathname) {
  const res = await fetch(`${MIRROR}${pathname}`);
  if (!res.ok) throw new Error(`mirror ${res.status} ${pathname}`);
  return res.json();
}

export async function tokenBalance(accountId, tokenId) {
  const j = await mirror(`/accounts/${accountId}/tokens?token.id=${tokenId}`);
  return Number(j.tokens?.[0]?.balance ?? 0);
}

/** Read a contract view via the mirror node's eth_call-style endpoint. */
export async function contractCall(contractEvmOrId, data) {
  const res = await fetch(`${MIRROR}/contracts/call`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: contractEvmOrId, data, block: 'latest' }),
  });
  if (!res.ok) throw new Error(`contracts/call ${res.status}: ${await res.text()}`);
  return (await res.json()).result;
}

export * from './escrow.mjs';
export { ContractFunctionParameters, Hbar, AccountId, ContractId, PrivateKey };
// Scripts must take SDK classes from here: a second SDK copy elsewhere in node_modules does not recognise these keys.
export { AccountCreateTransaction, TransferTransaction, TokenId } from '@hashgraph/sdk';
