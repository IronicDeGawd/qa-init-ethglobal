import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicIp, assertPublicUrl } from './index.mjs';

const fixed = (...addresses) => async () => addresses.map((address) => ({ address }));
const opts = (lookup) => ({ lookup, allowPrivate: false });

test('isPublicIp refuses loopback, private, link-local, CGNAT, metadata and reserved ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.169.254',
    '100.80.130.21', '100.127.255.255', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1',
    '64:ff9b::7f00:1', 'not-an-ip', '']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
});

test('isPublicIp accepts ordinary public addresses', () => {
  for (const ip of ['8.8.8.8', '35.154.253.246', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1',
    '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPublicIp(ip), true, ip);
  }
});

test('assertPublicUrl accepts a public https URL and returns it parsed', async () => {
  const u = await assertPublicUrl('https://shop.example.com/cart?x=1', opts(fixed('93.184.216.34')));
  assert.equal(u.hostname, 'shop.example.com');
});

test('assertPublicUrl refuses non-http schemes, credentials and garbage', async () => {
  for (const raw of ['file:///etc/passwd', 'ftp://example.com/', 'javascript:alert(1)', 'chrome://settings', 'nope',
    'https://user:pw@example.com/']) {
    await assert.rejects(assertPublicUrl(raw, opts(fixed('93.184.216.34'))), undefined, raw);
  }
});

test('assertPublicUrl refuses IP literals in private ranges without a lookup', async () => {
  const never = async () => { throw new Error('lookup must not run for IP literals'); };
  for (const raw of ['http://127.0.0.1:8020/', 'http://10.0.0.5:1/',
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]:5432/', 'http://100.80.130.21:8080/', 'http://0.0.0.0/']) {
    await assert.rejects(assertPublicUrl(raw, opts(never)), /not a public address/, raw);
  }
});

test('assertPublicUrl refuses names that resolve to a private address, even alongside a public one', async () => {
  await assert.rejects(assertPublicUrl('http://localhost:3000/', opts(fixed('127.0.0.1'))), /not a public address/);
  await assert.rejects(assertPublicUrl('https://rebind.example/', opts(fixed('93.184.216.34', '192.168.1.1'))), /not a public address/);
  await assert.rejects(assertPublicUrl('https://v6.example/', opts(fixed('fd12::1'))), /not a public address/);
});

test('assertPublicUrl refuses names that do not resolve', async () => {
  await assert.rejects(assertPublicUrl('https://nx.example/', opts(async () => { throw new Error('ENOTFOUND'); })), /cannot resolve/);
  await assert.rejects(assertPublicUrl('https://empty.example/', opts(fixed())), /cannot resolve/);
});

test('allowPrivate lets local test apps through but still requires http(s)', async () => {
  const never = async () => { throw new Error('no lookup expected'); };
  const u = await assertPublicUrl('http://127.0.0.1:4173/', { lookup: never, allowPrivate: true });
  assert.equal(u.port, '4173');
  await assert.rejects(assertPublicUrl('file:///etc/passwd', { lookup: never, allowPrivate: true }), /only http and https/);
});
