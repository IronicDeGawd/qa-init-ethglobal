// x402 buyer for Hedera: lets the agent pay a third-party HTTP service from its own account.
// Flow (x402 v2, Hedera `exact` scheme): request -> 402 with payment terms -> the agent signs a transfer for
// exactly those terms -> the request is repeated with the signed transfer -> the seller's facilitator pays the
// network fee, submits it, and the seller answers.
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { pickRequirement } from './policy.mjs';

export * from './policy.mjs';

// Plain http only to this machine (the team's own LLM treasury listens on loopback); everything else needs https.
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);
export function sellerUrlAllowed(url) {
  const u = new URL(url);
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
}

/**
 * @param {{ accountId: string, keyDer: string, network: 'hedera:testnet'|'hedera:mainnet' }} o
 *   keyDer: the payer's private key, DER-encoded hex. It signs only transfers that passed pickRequirement.
 */
export function makeBuyer({ accountId, keyDer, network }) {
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringDer(keyDer), { network });
  const client = new x402Client().register(network, new ExactHederaScheme(signer));
  // The library has its own spend controls; mirror the caller's caps into them as a second check.
  const setCaps = (caps) => client.setSpendControls({
    allowedAssets: Object.entries(caps).map(([asset, cap]) => ({ network, asset, maxAmountPerPayment: String(cap) })),
  });
  return { accountId, network, http: new x402HTTPClient(client), setCaps };
}

/**
 * Fetch a URL and pay for it if the seller asks (HTTP 402) and the terms pass the rules.
 * @param {{ accountId: string, network: string, http: object, setCaps: Function }} buyer  from makeBuyer
 * @param {string} url  https, or plain http to a loopback host only
 * @param {RequestInit} init
 * @param {{ caps: object, prefer?: string[], feePayers?: string[], payTo?: string[], timeoutMs?: number }} rules  see pickRequirement
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<{ response: Response, payment: null | { requirement: object, settled: boolean, txId: string|null, seller: string } }>}
 *   payment is null when the seller did not ask for one. settled=false means the seller did not confirm a
 *   settlement, so nothing should be booked as spent.
 */
export async function paidFetch(buyer, url, init = {}, rules = {}, fetchImpl = fetch) {
  if (!sellerUrlAllowed(url)) throw new Error('x402: only https sellers are allowed (plain http only to 127.0.0.1, ::1 or localhost)');
  const timeoutMs = rules.timeoutMs ?? 60_000;
  const call = (headers) => fetchImpl(url, { ...init, headers: { ...init.headers, ...headers }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });

  const first = await call({});
  if (first.status !== 402) return { response: first, payment: null };

  const body = await first.json().catch(() => undefined);
  const required = buyer.http.getPaymentRequiredResponse((name) => first.headers.get(name), body);
  const pick = pickRequirement(required.accepts, { network: buyer.network, payer: buyer.accountId, caps: rules.caps ?? {}, prefer: rules.prefer, feePayers: rules.feePayers, payTo: rules.payTo });
  if (!pick.ok) throw new Error(`x402: no acceptable payment option (${pick.reasons.join('; ')})`);

  // Only the chosen option is handed to the signer, so nothing else can be signed.
  buyer.setCaps(rules.caps ?? {});
  const payload = await buyer.http.createPaymentPayload({ ...required, accepts: [pick.requirement] });
  const paid = await call(buyer.http.encodePaymentSignatureHeader(payload));

  let settle = null;
  try { settle = buyer.http.getPaymentSettleResponse((name) => paid.headers.get(name)); } catch { /* no settlement header */ }
  return {
    response: paid,
    payment: {
      requirement: pick.requirement,
      settled: settle?.success === true,
      txId: settle?.transaction ?? settle?.transactionId ?? null,
      seller: pick.requirement.payTo,
    },
  };
}
