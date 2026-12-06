// Tachi keys: one secp256k1 key owns VTXOs (x-only public key, BIP-340 Schnorr signatures) and is also an EVM
// address (msg.sender). The private key stays inside the closure; nothing here prints or returns it.
import { createHash } from 'node:crypto';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { evmAddressFromPubKey } from '@tachibtc/tachi-sdk-ts';
import { HDNodeWallet } from 'ethers';

const N = secp256k1.Point.Fn.ORDER;
const toHex = (b) => Buffer.from(b).toString('hex');
const toBig = (b) => BigInt(`0x${toHex(b) || '0'}`);
const toBytes32 = (n) => Uint8Array.from(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));

function parsePrivateKey(raw) {
  const h = String(raw || '').trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error('Tachi private key must be 32 bytes of hex (64 characters, 0x optional)');
  const d = toBig(Buffer.from(h, 'hex'));
  if (d === 0n || d >= N) throw new Error('Tachi private key is out of range');
  return d;
}

/**
 * BIP-86 key-path tweak: the private key that owns a tb1p... address made from an untweaked (internal) key.
 * Tachi's docs: if the key comes from a tb1p wallet, sign with the tweaked output key, since that key owns the VTXOs.
 */
export function bip86Tweak(d) {
  const P = secp256k1.Point.BASE.multiply(d);
  const even = P.y % 2n === 0n ? d : N - d;
  const px = toBytes32(P.x);
  const t = toBig(schnorr.utils.taggedHash('TapTweak', px));
  if (t >= N) throw new Error('BIP-86 tweak out of range');
  const tweaked = (even + t) % N;
  if (tweaked === 0n) throw new Error('BIP-86 tweak gives a zero key');
  return tweaked;
}

/** A signer for one key: { pubKey (x-only hex), evm (msg.sender), sign(digest) }. */
export function makeSigner(rawKey, { tweak = 'none', label = 'key' } = {}) {
  let d = parsePrivateKey(rawKey);
  if (tweak === 'bip86') d = bip86Tweak(d);
  else if (tweak !== 'none') throw new Error(`unknown key tweak "${tweak}" (use none or bip86)`);
  const secret = toBytes32(d);
  const pubKey = toHex(schnorr.getPublicKey(secret));
  return Object.freeze({
    label,
    pubKey,
    evm: evmAddressFromPubKey(pubKey),
    sign: (digest) => schnorr.sign(digest, secret),
  });
}

/**
 * A second key derived from the main one, for the developer / tester / treasury roles in the e2e run:
 * sha256("qa-init/tachi-role/<label>" || main key) mod n. Same main key -> same role keys every run,
 * so the owner can fund them once and reuse them.
 */
export function deriveRoleSigner(rawKey, label, opts = {}) {
  const d = parsePrivateKey(rawKey);
  const h = createHash('sha256').update(`qa-init/tachi-role/${label}`).update(toBytes32(d)).digest();
  const r = toBig(h) % N;
  if (r === 0n) throw new Error('derived role key is zero');
  return makeSigner(r.toString(16).padStart(64, '0'), { ...opts, label, tweak: 'none' });
}

/** The agent's signer from env: TACHI_PRIVATE_KEY, with TACHI_KEY_TWEAK=bip86 when it is a tb1p wallet's internal key. */
export function signerFromEnv(env = process.env, name = 'TACHI_PRIVATE_KEY') {
  if (!env[name]) throw new Error(`${name} is not set: a funded Tachi Signet key is needed (see docs/tachi.md)`);
  return makeSigner(env[name], { tweak: env.TACHI_KEY_TWEAK || 'none', label: 'agent' });
}

// --------------------------------------------------------------------------------- seed phrase (TACHI_MNEMONIC)
// The Tachi wallet packages derive a Signet wallet's key at BIP84 m/84'/1'/0'/0/0 (deriveUserKey with
// getNetwork('signet')). That one key is the tb1q address the faucet pays, the vault user key, the VTXO owner
// and the EVM msg.sender. The roles below are the next receive indexes of the same seed, as spikes/tachi uses.
export const SIGNET_PATH = "m/84'/1'/0'/0";
export const ROLE_INDEX = Object.freeze({ agent: 0, tester: 1, treasury: 2, developer: 3 });
export const ROLES = Object.freeze(Object.keys(ROLE_INDEX));

/** The signer at receive index `index` of a BIP39 seed phrase (no passphrase), as the Tachi Signet wallet derives it. */
export function signerFromMnemonic(mnemonic, index = 0, { label = `index ${index}` } = {}) {
  if (!Number.isInteger(index) || index < 0 || index > 1000) throw new Error(`bad derivation index: ${index}`);
  const phrase = String(mnemonic || '').trim().replace(/\s+/g, ' ');
  if (!phrase) throw new Error('empty seed phrase');
  let node;
  try { node = HDNodeWallet.fromPhrase(phrase, '', `${SIGNET_PATH}/${index}`); } catch {
    throw new Error('TACHI_MNEMONIC is not a valid BIP39 English seed phrase (12 or 24 words, checksum)'); // never echo the phrase
  }
  return makeSigner(node.privateKey, { label });
}

/**
 * Every role's signer from env. TACHI_MNEMONIC wins when both are set:
 *   seed phrase: agent m/84'/1'/0'/0/0, tester /1, treasury /2, developer /3 (the deployed escrow's treasury is /2);
 *   TACHI_PRIVATE_KEY: agent = that key (TACHI_KEY_TWEAK honoured), the others from deriveRoleSigner.
 * Returns { source, agent, tester, treasury, developer }. Only public parts can leave a signer.
 */
export function rolesFromEnv(env = process.env) {
  if (env.TACHI_MNEMONIC) {
    const out = { source: 'mnemonic' };
    for (const role of ROLES) out[role] = signerFromMnemonic(env.TACHI_MNEMONIC, ROLE_INDEX[role], { label: role });
    return Object.freeze(out);
  }
  if (env.TACHI_PRIVATE_KEY) {
    const out = { source: 'hex', agent: signerFromEnv(env) };
    for (const role of ROLES.slice(1)) out[role] = deriveRoleSigner(env.TACHI_PRIVATE_KEY, role);
    return Object.freeze(out);
  }
  throw new Error('set TACHI_MNEMONIC (seed phrase) or TACHI_PRIVATE_KEY (hex) in the repo-root .env: a funded Tachi Signet key is needed (see docs/tachi.md)');
}
