import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseCli, describe } from '../cli.mjs';

const TO = '0x013004D73a5063fbacee3852de1e7f7c9c654ea3';

test('help with no command', () => {
  assert.deepEqual(parseCli([]), { cmd: 'help' });
  assert.deepEqual(parseCli(['--help']), { cmd: 'help' });
});

test('each command has a default role and nothing is sent without --yes', () => {
  assert.deepEqual(parseCli(['address']), { cmd: 'address', role: 'agent', yes: false });
  assert.deepEqual(parseCli(['address', '--role', 'tester']), { cmd: 'address', role: 'tester', yes: false });
  assert.deepEqual(parseCli(['stake']), { cmd: 'stake', role: 'tester', yes: false });
  assert.deepEqual(parseCli(['stake', '--yes']), { cmd: 'stake', role: 'tester', yes: true });
});

test('mint: agent only, needs an EVM --to (lower-cased) and a positive --usdc', () => {
  assert.deepEqual(parseCli(['mint', '--to', TO, '--usdc', '20', '--yes']), { cmd: 'mint', role: 'agent', yes: true, to: TO.toLowerCase(), usdc: 20 });
  assert.throws(() => parseCli(['mint', '--to', TO, '--usdc', '20', '--role', 'developer']), /cannot be signed by --role developer/);
  assert.throws(() => parseCli(['mint', '--to', '0.0.5', '--usdc', '1']), /--to/);
  assert.throws(() => parseCli(['mint', '--to', TO, '--usdc', '0']), /--usdc/);
});

test('fund needs --usdc and --hours above 0', () => {
  assert.deepEqual(parseCli(['fund', '--usdc', '10', '--hours', '24']), { cmd: 'fund', role: 'developer', yes: false, usdc: 10, hours: 24 });
  assert.throws(() => parseCli(['fund', '--usdc', '10']), /--hours/);
  assert.throws(() => parseCli(['fund', '--hours', '1', '--usdc', 'abc']), /--usdc/);
});

test('refund needs a whole --id above 0', () => {
  assert.equal(parseCli(['refund', '--id', '3']).id, 3);
  for (const bad of ['0', '1.5', 'x']) assert.throws(() => parseCli(['refund', '--id', bad]), /--id/);
});

test('unknown commands, options, roles and missing values are refused', () => {
  assert.throws(() => parseCli(['drain']), /unknown command/);
  assert.throws(() => parseCli(['stake', '--force']), /unknown option/);
  assert.throws(() => parseCli(['stake', '--role', 'treasury']), /cannot be signed/);
  assert.throws(() => parseCli(['fund', '--usdc', '--hours', '2']), /--usdc needs a value/);
});

test('describe says who signs what', () => {
  const dep = { token: '0xtoken', escrow: '0xescrow' };
  assert.match(describe(parseCli(['fund', '--usdc', '5', '--hours', '2']), '0xdev', dep), /developer 0xdev approves 5 tUSDC to escrow 0xescrow.*5 tUSDC for 2 h/);
  assert.match(describe(parseCli(['mint', '--to', TO, '--usdc', '1']), '0xagent', dep), /mints 1 tUSDC/);
});

test('the bin refuses bad arguments before it needs a key', () => {
  const bin = new URL('../bin/qa-init-tachi.mjs', import.meta.url).pathname;
  const env = { ...process.env, TACHI_MNEMONIC: '' };
  assert.throws(() => execFileSync(process.execPath, [bin, 'drain'], { env, stdio: 'pipe' }), (e) => e.status === 2 && /unknown command/.test(e.stderr));
  assert.match(execFileSync(process.execPath, [bin, 'help'], { env }).toString(), /qa-init-tachi/);
  assert.throws(() => execFileSync(process.execPath, [bin, 'stake'], { env, stdio: 'pipe' }), (e) => e.status === 2 && /TACHI_MNEMONIC is not set/.test(e.stderr));
});
