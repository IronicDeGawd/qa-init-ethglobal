// Deploy CampaignEscrow + create HCS topics. Writes deployments/<network>.json.
// Testnet: creates a stand-in USDC token unless USDC_TOKEN_ID is set.
// Mainnet: requires USDC_TOKEN_ID=0.0.456858 and TREASURY_ACCOUNT_ID.
import { writeFile, mkdir } from 'node:fs/promises';
import {
  AccountCreateTransaction, TokenCreateTransaction, TokenType, PrivateKey, AccountId, TokenId,
} from '@hashgraph/sdk';
import {
  NETWORK, HASHSCAN, OPERATOR_ID, makeClient, verifyOperatorKey, compile, deploy, createTopic, ContractFunctionParameters, Hbar,
} from '@qa-init/hedera';

// Refuse to spend anything if the key in ~/.qa-init/.env doesn't control the operator account.
const keyCheck = await verifyOperatorKey();
if (!keyCheck.ok) throw new Error(`operator key does not match ${OPERATOR_ID} (account key type ${keyCheck.accountKeyType}); for a raw ED25519 key set ${NETWORK === 'mainnet' ? 'HEDERA_MAINNET_KEY_TYPE' : 'HEDERA_KEY_TYPE'}=ed25519`);
const client = makeClient();
const operatorId = AccountId.fromString(OPERATOR_ID);
const out = { network: NETWORK, deployedAt: new Date().toISOString() };

// USDC (real on mainnet, stand-in on testnet)
let tokenId = process.env.USDC_TOKEN_ID && TokenId.fromString(process.env.USDC_TOKEN_ID);
if (!tokenId && NETWORK === 'mainnet') tokenId = TokenId.fromString('0.0.456858'); // Circle USDC
if (!tokenId) {
  tokenId = (await (await new TokenCreateTransaction().setTokenName('Test USD Coin').setTokenSymbol('tUSDC')
    .setTokenType(TokenType.FungibleCommon).setDecimals(6).setInitialSupply(10_000_000_000) // 10,000 tUSDC
    .setTreasuryAccountId(operatorId).execute(client)).getReceipt(client)).tokenId;
  out.testToken = true;
}
out.usdcTokenId = tokenId.toString();
out.usdcEvm = '0x' + tokenId.toSolidityAddress();

// Fee treasury: a separate account so fees are visible apart from the agent's float.
// TREASURY_ACCOUNT_ID is the MAINNET fee account; testnet always gets a fresh receive-only treasury.
let treasuryId = NETWORK === 'mainnet' ? (process.env.TREASURY_ACCOUNT_ID || OPERATOR_ID) : process.env.TESTNET_TREASURY_ACCOUNT_ID;
if (!treasuryId) {
  const k = PrivateKey.generateECDSA();
  treasuryId = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(k)
    .setInitialBalance(new Hbar(1)).setMaxAutomaticTokenAssociations(-1).execute(client)).getReceipt(client)).accountId.toString();
  out.treasuryKeyNote = 'testnet treasury key not stored; fees are only received here';
  out.treasuryEvm = '0x' + k.publicKey.toEvmAddress();
}
out.treasuryAccountId = treasuryId;
const treasuryEvm = out.treasuryEvm || '0x' + AccountId.fromString(treasuryId).toSolidityAddress();

const { abi, bytecode } = await compile(new URL('../src/CampaignEscrow.sol', import.meta.url).pathname, 'CampaignEscrow');
const contractId = await deploy(client, bytecode,
  new ContractFunctionParameters().addAddress(out.usdcEvm).addAddress(treasuryEvm),
  { initialHbar: NETWORK === 'mainnet' ? 10 : 20 }); // HBAR float for scheduled refunds (~0.6 HBAR each; top up as needed)
out.escrowContractId = contractId.toString();
out.escrowEvm = '0x' + contractId.toSolidityAddress();

out.verdictsTopicId = (await createTopic(client, 'qa-init verdicts')).toString();
out.ledgerTopicId = (await createTopic(client, 'qa-init agent ledger')).toString();
out.links = {
  escrow: `${HASHSCAN}/contract/${out.escrowContractId}`,
  verdicts: `${HASHSCAN}/topic/${out.verdictsTopicId}`,
  ledger: `${HASHSCAN}/topic/${out.ledgerTopicId}`,
};

await mkdir(new URL('../deployments/', import.meta.url), { recursive: true });
await writeFile(new URL(`../deployments/${NETWORK}.json`, import.meta.url), JSON.stringify(out, null, 2));
await writeFile(new URL('../deployments/CampaignEscrow.abi.json', import.meta.url), JSON.stringify(abi, null, 2));
console.log(JSON.stringify(out, null, 2));
client.close();
