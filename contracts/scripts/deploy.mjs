// Deploy CampaignEscrow + create HCS topics. Writes deployments/<network>.json.
// Testnet: creates a stand-in USDC token unless USDC_TOKEN_ID is set.
// Mainnet: requires USDC_TOKEN_ID=0.0.456858 and TREASURY_ACCOUNT_ID.
import { writeFile, mkdir } from 'node:fs/promises';
import {
  AccountCreateTransaction, TokenCreateTransaction, TokenType, PrivateKey, AccountId, TokenId,
} from '@hashgraph/sdk';
import {
  NETWORK, HASHSCAN, makeClient, compile, deploy, createTopic, ContractFunctionParameters, Hbar,
} from '@qa-init/hedera';

const client = makeClient();
const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID);
const out = { network: NETWORK, deployedAt: new Date().toISOString() };

// USDC (real on mainnet, stand-in on testnet)
let tokenId = process.env.USDC_TOKEN_ID && TokenId.fromString(process.env.USDC_TOKEN_ID);
if (!tokenId) {
  if (NETWORK === 'mainnet') throw new Error('USDC_TOKEN_ID required on mainnet');
  tokenId = (await (await new TokenCreateTransaction().setTokenName('Test USD Coin').setTokenSymbol('tUSDC')
    .setTokenType(TokenType.FungibleCommon).setDecimals(6).setInitialSupply(10_000_000_000) // 10,000 tUSDC
    .setTreasuryAccountId(operatorId).execute(client)).getReceipt(client)).tokenId;
  out.testToken = true;
}
out.usdcTokenId = tokenId.toString();
out.usdcEvm = '0x' + tokenId.toSolidityAddress();

// Fee treasury: a separate account so fees are visible apart from the agent's float.
let treasuryId = process.env.TREASURY_ACCOUNT_ID;
if (!treasuryId) {
  if (NETWORK === 'mainnet') throw new Error('TREASURY_ACCOUNT_ID required on mainnet');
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
  { initialHbar: NETWORK === 'mainnet' ? 20 : 20 }); // HBAR float for scheduled refunds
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
