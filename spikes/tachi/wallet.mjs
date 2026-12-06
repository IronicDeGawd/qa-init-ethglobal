// One Tachi Signet wallet from the BIP39 seed phrase in TACHI_MNEMONIC (never printed, never written).
// The key at m/84'/1'/0'/0/0 is all of these at once (verified in the package sources, see README.md):
//   - the tb1q... P2WPKH address the faucet paid,
//   - the vault's user key (createVault with userKeyDescriptor = deriveUserKey(m, getNetwork('signet'))),
//   - the owner of the VTXOs a TxDeposit mints (outputs[0].owner = the x-only key),
//   - the EVM account: msg.sender = Ethereum address of the same secp256k1 key (evmAddressFromPubKey).
import { BitcoinCoreRpcClient, WalletAggregator, Keystore, getNetwork, deriveUserKey } from '@tachibtc/taurus-wallet-aggregator';
import { evmAddressFromPubKey } from '@tachibtc/tachi-sdk-ts';
import { signerFromMnemonic, ROLE_INDEX } from '../../packages/tachi/signer.mjs';

export const RPC = (process.env.TACHI_RPC_URL || 'https://rpc-signet.tachibtc.com').replace(/\/$/, '');
export const ESPLORA = (process.env.TACHI_ESPLORA_URL || getNetwork('signet').rpc.esplora).replace(/\/$/, '');
export const EXPLORER = 'https://signet.tachibtcscan.com';
export const L1_EXPLORER = 'https://mempool.space/signet';

export function loadWallet(env = process.env) {
  const mnemonic = (env.TACHI_MNEMONIC || '').trim().replace(/\s+/g, ' ');
  if (!mnemonic) throw new Error('TACHI_MNEMONIC is not set: run with node --env-file=../../.env (repo-root .env)');
  const net = getNetwork('signet');
  const descriptor = deriveUserKey(mnemonic, net); // receive index 0: m/84'/1'/0'/0/0
  const rpc = new BitcoinCoreRpcClient({ url: `${RPC}/` });
  const aggregator = WalletAggregator.fromMnemonic(mnemonic, { network: 'signet', rpc });
  const btcWallet = aggregator.addAccount({ addressType: 'p2wpkh' });
  if (btcWallet.receiveAddress !== descriptor.address) throw new Error('wallet receive address and user key descriptor disagree');

  const keystore = Keystore.fromMnemonic(mnemonic, '', net, 'p2wpkh', 0);
  const node = keystore.signerFor(false, 0); // same key as descriptor.publicKey
  const compressed = Buffer.from(node.publicKey);
  if (compressed.toString('hex') !== String(descriptor.publicKey)) throw new Error('signer key and user key descriptor disagree');
  const xOnly = compressed.subarray(1);
  const pubKey = xOnly.toString('hex');

  // TaprootSigner for TachiTx envelopes (signTachiTx / registerVault) and the vault PSBT helpers.
  const taprootSigner = {
    publicKey: compressed,
    sign: (h, lowR) => Buffer.from(node.sign(Buffer.from(h), lowR)),
    signSchnorr: (h) => Buffer.from(node.signSchnorr(Buffer.from(h))),
  };
  // Signer in the shape packages/tachi/client.mjs expects: { label, pubKey, evm, sign(digest) -> 64-byte sig }.
  const evmSigner = Object.freeze({
    label: 'owner',
    pubKey,
    evm: evmAddressFromPubKey(pubKey),
    sign: (digest) => Uint8Array.from(node.signSchnorr(Buffer.from(digest))),
  });

  // The role keys are shared with packages/tachi (ROLE_INDEX, signerFromMnemonic), which the agent's e2e uses.
  // Each one is derived here by the Tachi wallet package too, and the two derivations must agree.
  if (signerFromMnemonic(mnemonic, ROLE_INDEX.agent).pubKey !== pubKey) throw new Error('packages/tachi and the Tachi wallet derive different keys');
  const extra = (index) => {
    const d = deriveUserKey(mnemonic, net, { index });
    const x = Buffer.from(String(d.publicKey), 'hex').subarray(1).toString('hex');
    if (signerFromMnemonic(mnemonic, index).pubKey !== x) throw new Error(`packages/tachi and the Tachi wallet disagree on index ${index}`);
    return { index, path: d.path, pubKey: x, evm: evmAddressFromPubKey(x) };
  };

  return {
    network: 'signet',
    address: descriptor.address,
    path: descriptor.path,
    descriptor,
    compressedHex: compressed.toString('hex'),
    pubKey,
    evm: evmSigner.evm,
    rpc,
    btcWallet,
    taprootSigner,
    evmSigner,
    tester: extra(ROLE_INDEX.tester),
    treasury: extra(ROLE_INDEX.treasury),
    developer: extra(ROLE_INDEX.developer),
  };
}

export const getJson = async (url, init) => {
  const r = await fetch(url, init);
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} from ${url.split('?')[0]}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
};

/** L1 UTXOs of an address from the esplora indexer (includes unconfirmed ones). */
export async function l1Utxos(address) {
  const utxos = await getJson(`${ESPLORA}/address/${address}/utxo`);
  const sum = (f) => utxos.filter(f).reduce((s, u) => s + u.value, 0);
  return { utxos, confirmed: sum((u) => u.status?.confirmed), unconfirmed: sum((u) => !u.status?.confirmed) };
}

/** Tachi ledger VTXOs of an x-only key; spendable = unspent and not locked to a vault. */
export async function vtxosOf(pubKey) {
  const r = await getJson(`${RPC}/tachi_addressVtxos?address=${pubKey}`);
  const list = r.vtxos || [];
  const spendable = list.filter((v) => !v.spent && !v.locked);
  return { list, spendable, total: spendable.reduce((s, v) => s + Number(v.amount), 0) };
}
