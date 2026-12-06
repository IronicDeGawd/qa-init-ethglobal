// Uses only the public BIP-340 test vectors (https://github.com/bitcoin/bips/blob/master/bip-0340/test-vectors.csv):
// published constants that hold nothing, never a real or generated key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { computeAddress } from 'ethers';
import { makeSigner, deriveRoleSigner, bip86Tweak, signerFromEnv } from '../signer.mjs';

const V0 = { sk: '0000000000000000000000000000000000000000000000000000000000000003', pk: 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9' };
const V1 = { sk: 'b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef', pk: 'dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659' };
const evenYAddress = (xOnly) => computeAddress(`0x${secp256k1.Point.fromHex(`02${xOnly}`).toHex(false)}`).toLowerCase();

test('x-only public key matches the BIP-340 vectors', () => {
  assert.equal(makeSigner(V0.sk).pubKey, V0.pk);
  assert.equal(makeSigner(`0x${V1.sk}`).pubKey, V1.pk);
});

test('EVM address is the Ethereum address of the even-Y point (what Tachi uses as msg.sender)', () => {
  assert.equal(makeSigner(V0.sk).evm, evenYAddress(V0.pk));
  assert.equal(makeSigner(V1.sk).evm, evenYAddress(V1.pk));
});

test('signatures verify against the x-only key', async () => {
  const s = makeSigner(V1.sk);
  const digest = new Uint8Array(32).fill(7);
  const sig = await s.sign(digest);
  assert.equal(sig.length, 64);
  assert.ok(schnorr.verify(sig, digest, Buffer.from(s.pubKey, 'hex')));
});

test('the signer never exposes the private key', () => {
  const s = makeSigner(V1.sk);
  assert.deepEqual(Object.keys(s).sort(), ['evm', 'label', 'pubKey', 'sign']);
  assert.ok(!JSON.stringify(s).includes(V1.sk));
  assert.ok(Object.isFrozen(s));
});

test('bad keys are refused', () => {
  assert.throws(() => makeSigner('1234'), /64 characters/);
  assert.throws(() => makeSigner('0'.repeat(64)), /out of range/);
  assert.throws(() => makeSigner('f'.repeat(64)), /out of range/);
  assert.throws(() => makeSigner(V0.sk, { tweak: 'bip99' }), /unknown key tweak/);
});

test('BIP-86 tweak gives the key of the taproot output point P + H_TapTweak(P)G', () => {
  const internal = makeSigner(V1.sk).pubKey;
  const tweaked = makeSigner(V1.sk, { tweak: 'bip86' });
  const P = secp256k1.Point.fromHex(`02${internal}`);
  const t = BigInt(`0x${Buffer.from(schnorr.utils.taggedHash('TapTweak', Buffer.from(internal, 'hex'))).toString('hex')}`);
  const Q = P.add(secp256k1.Point.BASE.multiply(t));
  assert.equal(tweaked.pubKey, Q.x.toString(16).padStart(64, '0'));
  assert.notEqual(tweaked.pubKey, internal);
  assert.equal(typeof bip86Tweak(3n), 'bigint');
});

test('role keys are deterministic, distinct per role and distinct from the main key', () => {
  const dev = deriveRoleSigner(V1.sk, 'developer');
  assert.equal(deriveRoleSigner(V1.sk, 'developer').pubKey, dev.pubKey);
  const tester = deriveRoleSigner(V1.sk, 'tester');
  assert.notEqual(dev.pubKey, tester.pubKey);
  assert.notEqual(dev.pubKey, makeSigner(V1.sk).pubKey);
  assert.equal(dev.label, 'developer');
});

test('signerFromEnv needs TACHI_PRIVATE_KEY and honours TACHI_KEY_TWEAK', () => {
  assert.throws(() => signerFromEnv({}), /TACHI_PRIVATE_KEY is not set/);
  assert.equal(signerFromEnv({ TACHI_PRIVATE_KEY: V1.sk }).pubKey, V1.pk);
  assert.equal(signerFromEnv({ TACHI_PRIVATE_KEY: V1.sk, TACHI_KEY_TWEAK: 'bip86' }).pubKey, makeSigner(V1.sk, { tweak: 'bip86' }).pubKey);
});
