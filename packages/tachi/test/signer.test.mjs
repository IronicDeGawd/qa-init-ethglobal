// Uses only the public BIP-340 test vectors (https://github.com/bitcoin/bips/blob/master/bip-0340/test-vectors.csv):
// published constants that hold nothing, never a real or generated key. The seed phrase tests use the public
// BIP39/BIP84 test phrase ("abandon ... about"; BIP84 lists tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl for it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { computeAddress } from 'ethers';
import { makeSigner, deriveRoleSigner, bip86Tweak, signerFromEnv, signerFromMnemonic, rolesFromEnv, ROLE_INDEX } from '../signer.mjs';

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

// What the Tachi wallet packages (@tachibtc/taurus-wallet-aggregator 0.4.5, Keystore + deriveUserKey with
// getNetwork('signet')) derive for the public test phrase; recorded from spikes/tachi/wallet.mjs.
const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const TACHI_WALLET = {
  0: { pubKey: 'e7ab2537b5d49e970309aae06e9e49f36ce1c9febbd44ec8e0d1cca0b4f9c319', evm: '0xce265ed1954acd5b19e919acdf900a0c79826706' },
  1: { pubKey: 'eeed205a69022fed4a62a02457f3699b19c06bf74bf801acc6d9ae84bc16a9e1', evm: '0xb891ca21daaec68c7969290138894e63d786ce06' },
  2: { pubKey: '339193c34cd8ecb21ebd48af64ead71d78213470d61d7274f932489d6ba21bd3', evm: '0x56b211e2583aaa30dd35c720b3c1d9971964dff6' },
};

test('seed phrase keys match what the Tachi wallet packages derive (m/84\'/1\'/0\'/0/i)', () => {
  for (const [i, want] of Object.entries(TACHI_WALLET)) {
    const s = signerFromMnemonic(TEST_PHRASE, Number(i));
    assert.equal(s.pubKey, want.pubKey, `index ${i}`);
    assert.equal(s.evm, want.evm, `index ${i}`);
  }
  // extra spaces and a trailing newline in the .env value do not change the key
  assert.equal(signerFromMnemonic(`  ${TEST_PHRASE.replaceAll(' ', '   ')}\n`, 0).pubKey, TACHI_WALLET[0].pubKey);
});

test('a seed phrase signer signs with BIP-340 against its x-only key and hides the key', async () => {
  const s = signerFromMnemonic(TEST_PHRASE, 0, { label: 'agent' });
  const digest = new Uint8Array(32).fill(9);
  assert.ok(schnorr.verify(await s.sign(digest), digest, Buffer.from(s.pubKey, 'hex')));
  assert.deepEqual(Object.keys(s).sort(), ['evm', 'label', 'pubKey', 'sign']);
  assert.equal(s.label, 'agent');
});

test('a bad seed phrase is refused without echoing it', () => {
  const bad = TEST_PHRASE.replace('about', 'abandon'); // checksum fails
  assert.throws(() => signerFromMnemonic(bad, 0), (e) => /not a valid BIP39/.test(e.message) && !e.message.includes('abandon'));
  assert.throws(() => signerFromMnemonic('', 0), /empty seed phrase/);
  assert.throws(() => signerFromMnemonic(TEST_PHRASE, -1), /bad derivation index/);
});

test('rolesFromEnv: seed phrase roles are indexes 0..3, the phrase wins over a hex key', () => {
  assert.deepEqual(ROLE_INDEX, { agent: 0, tester: 1, treasury: 2, developer: 3 });
  const r = rolesFromEnv({ TACHI_MNEMONIC: TEST_PHRASE, TACHI_PRIVATE_KEY: V1.sk });
  assert.equal(r.source, 'mnemonic');
  assert.equal(r.agent.pubKey, TACHI_WALLET[0].pubKey);
  assert.equal(r.tester.evm, TACHI_WALLET[1].evm);
  assert.equal(r.treasury.evm, TACHI_WALLET[2].evm);
  assert.equal(r.developer.pubKey, signerFromMnemonic(TEST_PHRASE, 3).pubKey);
  assert.equal(new Set([r.agent, r.tester, r.treasury, r.developer].map((s) => s.pubKey)).size, 4);
});

test('rolesFromEnv: a hex key is the agent, the other roles are derived from it', () => {
  const r = rolesFromEnv({ TACHI_PRIVATE_KEY: V1.sk });
  assert.equal(r.source, 'hex');
  assert.equal(r.agent.pubKey, V1.pk);
  assert.equal(r.developer.pubKey, deriveRoleSigner(V1.sk, 'developer').pubKey);
  assert.equal(r.tester.label, 'tester');
  assert.throws(() => rolesFromEnv({}), /TACHI_MNEMONIC/);
});
