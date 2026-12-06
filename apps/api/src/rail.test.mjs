import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignRail, railFilterError, tachiAddressError, tachiSessionRefusal, isEvmAddress, TACHI_OFF } from './rules.mjs';
import { campaignOut, reportOut, testerOut, campaignListQuery } from './out.mjs';

const DEV = '0x013004D73a5063fbacee3852de1e7f7c9c654ea3';

test('EVM addresses: 0x + 40 hex, any case', () => {
  assert.equal(isEvmAddress(DEV), true);
  for (const bad of ['0.0.123', DEV.slice(0, 41), `${DEV}0`, DEV.replace('0x', ''), '0xZZ3004d73a5063fbacee3852de1e7f7c9c654ea3', 42, null]) assert.equal(isEvmAddress(bad), false);
});

test('campaigns default to the hedera rail and keep the developer account as sent', () => {
  assert.deepEqual(campaignRail({ developerAccountId: '0.0.5' }, false), { rail: 'hedera', developer: '0.0.5' });
  assert.deepEqual(campaignRail({ rail: 'hedera', developerAccountId: '0.0.5' }, true), { rail: 'hedera', developer: '0.0.5' });
});

test('a tachi campaign is refused while the rail is off', () => {
  assert.deepEqual(campaignRail({ rail: 'tachi', developerAccountId: DEV }, false), { status: 400, error: TACHI_OFF });
});

test('a tachi campaign needs an EVM developer address, stored lower-case', () => {
  assert.equal(campaignRail({ rail: 'tachi', developerAccountId: '0.0.5' }, true).status, 400);
  assert.deepEqual(campaignRail({ rail: 'tachi', developerAccountId: DEV }, true), { rail: 'tachi', developer: DEV.toLowerCase() });
});

test('unknown rails are refused, in the body and in the list filter', () => {
  assert.equal(campaignRail({ rail: 'bitcoin', developerAccountId: DEV }, true).status, 400);
  assert.match(railFilterError('bitcoin'), /rail must be one of hedera, tachi/);
  for (const ok of [undefined, '', 'hedera', 'tachi']) assert.equal(railFilterError(ok), null);
});

test('tachi address body: must be an EVM address', () => {
  assert.equal(tachiAddressError({ tachiAddress: DEV }), null);
  assert.match(tachiAddressError({ tachiAddress: 'tb1pxyz' }), /0x \+ 40 hex/);
  assert.match(tachiAddressError({}), /0x \+ 40 hex/);
});

test('session start on a tachi campaign: rail off, no address, no bond, then go', () => {
  assert.deepEqual(tachiSessionRefusal({ tachiOn: false, tachiAddress: DEV, bonded: true }), { status: 503, error: TACHI_OFF });
  const noAddr = tachiSessionRefusal({ tachiOn: true, tachiAddress: null, bonded: null });
  assert.equal(noAddr.status, 409); assert.equal(noAddr.code, 'TACHI_ADDRESS_REQUIRED');
  const noBond = tachiSessionRefusal({ tachiOn: true, tachiAddress: DEV, bonded: false });
  assert.equal(noBond.status, 409); assert.equal(noBond.code, 'TACHI_BOND_REQUIRED');
  assert.equal(tachiSessionRefusal({ tachiOn: true, tachiAddress: DEV, bonded: true }), null);
  assert.equal(tachiSessionRefusal({ tachiOn: true, tachiAddress: DEV, bonded: null }), null); // chain checks skipped
});

test('campaign and report objects carry their rail; rows from before migration 005 read as hedera', () => {
  assert.equal(campaignOut({ id: 'c', rail: 'tachi' }).rail, 'tachi');
  assert.equal(campaignOut({ id: 'c' }).rail, 'hedera');
  assert.equal(reportOut({ id: 'r', rail: 'tachi' }).rail, 'tachi');
  assert.equal(reportOut({ id: 'r' }).rail, 'hedera');
});

test('tester object adds tachiAddress and tachiBonded (null when unknown)', () => {
  const t = { id: 't', hedera_account_id: '0.0.7', github: 'x', bond_usdc: '0.5', earned_usdc: '1', ens_name: null };
  assert.deepEqual(testerOut(t), { id: 't', hederaAccountId: '0.0.7', github: 'x', bondUsdc: 0.5, earnedUsdc: 1, ensName: undefined, tachiAddress: null, tachiBonded: null });
  const withAddr = testerOut({ ...t, tachi_address: DEV.toLowerCase() }, true);
  assert.equal(withAddr.tachiAddress, DEV.toLowerCase()); assert.equal(withAddr.tachiBonded, true);
});

test('campaign list: rail filter alone and with a developer', () => {
  assert.deepEqual(campaignListQuery(undefined, 'tachi'), { text: 'SELECT * FROM campaigns WHERE rail=$1 ORDER BY created_at DESC', params: ['tachi'] });
  assert.deepEqual(campaignListQuery('0.0.9', 'hedera'), { text: 'SELECT * FROM campaigns WHERE developer_account=$1 AND rail=$2 ORDER BY created_at DESC', params: ['0.0.9', 'hedera'] });
});
