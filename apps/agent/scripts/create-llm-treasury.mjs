// Create the LLM treasury account for the current network (HEDERA_NETWORK): a separate Hedera account that the
// agent pays for its Claude calls. Run once per network, on the machine that holds the operator key.
//
//   HEDERA_NETWORK=testnet node apps/agent/scripts/create-llm-treasury.mjs
//
// The operator pays the creation fee; the new account starts with 0 HBAR (nothing is transferred). Its key is
// written to data/llm-treasury-<network>.json (mode 600) and never printed: the owner needs it later to move
// funds out. The account is associated with the network's USDC token so it can be paid in USDC as well as HBAR.
import { writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PrivateKey, AccountCreateTransaction, Hbar } from '@hashgraph/sdk';
import { NETWORK, HASHSCAN, OPERATOR_ID, makeClient, associate } from '@qa-init/hedera';

const USDC = NETWORK === 'mainnet' ? '0.0.456858' : '0.0.429274';
const file = fileURLToPath(new URL(`../../../data/llm-treasury-${NETWORK}.json`, import.meta.url));
if (await access(file).then(() => true, () => false)) { console.error(`already created: ${file} exists`); process.exit(1); }

const client = makeClient();
const key = PrivateKey.generateECDSA();
const receipt = await (await new AccountCreateTransaction()
  .setECDSAKeyWithAlias(key)
  .setInitialBalance(new Hbar(0))
  .setAccountMemo('qa-init LLM treasury')
  .execute(client)).getReceipt(client);
const accountId = receipt.accountId.toString();

// Save the key before anything else can fail.
await writeFile(file, JSON.stringify({ network: NETWORK, accountId, createdBy: OPERATOR_ID, createdAt: new Date().toISOString(),
  evmAddress: `0x${key.publicKey.toEvmAddress()}`, privateKeyDer: key.toStringDer() }, null, 2), { mode: 0o600 });

let usdc = 'associated';
try { await associate(client, accountId, key, [USDC]); } catch (e) { usdc = `NOT associated (${e.message.split('\n')[0]})`; }

console.log(`network   ${NETWORK}`);
console.log(`account   ${accountId}  ${HASHSCAN}/account/${accountId}`);
console.log(`USDC ${USDC}  ${usdc}`);
console.log(`key file  ${file} (mode 600)`);
process.exit(0);
