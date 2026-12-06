// The human-readable ABIs in index.mjs must match what solc compiles, and both contracts must fit Tachi's limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { compile, compileEscrow, compileTestUsdc } from '../compile.mjs';
import { ESCROW_ABI, TOKEN_ABI } from '../index.mjs';
import { MAX_EVM_INIT_CODE_SIZE } from '@tachibtc/tachi-sdk-ts';

const sigs = (abi) => new Interface(abi).fragments.map((f) => f.format('minimal')).sort();
const MAX_RUNTIME = 24_576; // EIP-170

for (const [name, build, abi] of [['TachiCampaignEscrow', compileEscrow, ESCROW_ABI], ['TestUSDC', compileTestUsdc, TOKEN_ABI]]) {
  test(`${name}: hand-written ABI matches the compiled one`, async () => {
    const c = await build();
    assert.deepEqual(sigs(abi), sigs(c.abi));
  });

  test(`${name}: compiles with solc 0.8.39 for cancun and fits the size limits`, async () => {
    const c = await build();
    assert.match(c.solcVersion, /^0\.8\.39/);
    const init = (c.bytecode.length - 2) / 2; const runtime = (c.deployedBytecode.length - 2) / 2;
    assert.ok(init < MAX_EVM_INIT_CODE_SIZE, `init code ${init} bytes`);
    assert.ok(runtime < MAX_RUNTIME, `runtime ${runtime} bytes`);
  });
}

test('escrow has no Hedera precompile calls (0x167 HTS, 0x16b HSS)', async () => {
  const precompile = /610167|61016b/i; // PUSH2 0x0167 / PUSH2 0x016b
  const hedera = await compile(new URL('../../../contracts/src/CampaignEscrow.sol', import.meta.url).pathname, 'CampaignEscrow');
  assert.ok(precompile.test(hedera.deployedBytecode), 'control: the Hedera escrow should contain a precompile address');
  const { deployedBytecode } = await compileEscrow();
  assert.ok(!precompile.test(deployedBytecode), 'precompile address found in the Tachi escrow');
});
