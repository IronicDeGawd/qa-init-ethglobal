// Keeps the agent's browser on the public internet. A campaign names the URL the agent opens, so without this
// a campaign could point the agent at the server's own network (loopback, private ranges, cloud metadata).
import dns from 'node:dns/promises';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(addr, bits, 'ipv4');
for (const [addr, bits] of [
  ['::', 127], ['64:ff9b::', 96], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) blocked.addSubnet(addr, bits, 'ipv6');

/** True for an address on the public internet (not loopback, private, link-local, CGNAT, multicast, reserved). */
export function isPublicIp(ip) {
  const v = net.isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  if (v !== 6) return false;
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPublicIp(mapped[1]);
  if (/^::ffff:/i.test(ip)) return false; // hex-form IPv4-mapped: refuse rather than decode
  return !blocked.check(ip, 'ipv6');
}

const allowPrivateByEnv = () => process.env.ALLOW_PRIVATE_APP_URLS === '1'; // local test runs against 127.0.0.1 demo apps

/**
 * Throws unless `raw` is an http(s) URL whose host resolves only to public addresses. Returns the parsed URL.
 * `lookup` is injectable for tests.
 */
export async function assertPublicUrl(raw, { lookup = dns.lookup, allowPrivate = allowPrivateByEnv() } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http and https URLs are allowed');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = (await lookup(host, { all: true })).map((a) => a.address); } catch { throw new Error(`cannot resolve ${host}`); }
  }
  if (!addrs.length) throw new Error(`cannot resolve ${host}`);
  if (!addrs.every(isPublicIp)) throw new Error(`${host} is not a public address`);
  return u;
}

/**
 * Playwright guard: aborts every request from the context that is not to a public http(s) address
 * (covers redirects, sub-resources and fetches made by the page). Verdicts are cached per host for the context's life.
 */
export async function guardContext(ctx, opts = {}) {
  const seen = new Map();
  await ctx.route('**/*', async (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/i.test(url)) return route.continue();
    let host;
    try { host = new URL(url).host; } catch { return route.abort('blockedbyclient'); }
    if (!seen.has(host)) seen.set(host, assertPublicUrl(url, opts).then(() => true, () => false));
    return (await seen.get(host)) ? route.continue() : route.abort('blockedbyclient');
  });
}
