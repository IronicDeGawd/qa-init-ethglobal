import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTestUsdc, compileEscrow, maskImmutables } from '../compile.mjs';

test('maskImmutables zeroes exactly the given byte ranges', () => {
  assert.equal(maskImmutables('0xAABBCCDDEE', [{ start: 1, length: 2 }]), '0xaa0000ddee');
  assert.equal(maskImmutables('aabb', []), '0xaabb');
  assert.throws(() => maskImmutables('0xaabb', [{ start: 1, length: 2 }]), /outside the code/);
});

test('compiled contracts report their immutable slots (TestUSDC owner; escrow token, agent, treasury)', async () => {
  const [t, e] = await Promise.all([compileTestUsdc(), compileEscrow()]);
  assert.ok(t.immutableRanges.length >= 1 && t.immutableRanges.every((r) => r.length === 32));
  assert.ok(e.immutableRanges.length >= 3 && e.immutableRanges.every((r) => r.length === 32));
  // Filling an immutable slot is ignored by the masked comparison; changing any other byte is not.
  const fill = (code, { start }) => `0x${code.slice(2, 2 + 2 * start)}${'11'.repeat(32)}${code.slice(2 + 2 * (start + 32))}`;
  const deployed = fill(t.deployedBytecode, t.immutableRanges[0]);
  assert.equal(maskImmutables(deployed, t.immutableRanges), maskImmutables(t.deployedBytecode, t.immutableRanges));
  const tampered = `${deployed.slice(0, 10)}${deployed[10] === 'f' ? '0' : 'f'}${deployed.slice(11)}`;
  assert.notEqual(maskImmutables(tampered, t.immutableRanges), maskImmutables(t.deployedBytecode, t.immutableRanges));
});
