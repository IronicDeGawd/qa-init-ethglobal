// Sending EVM transactions on Tachi the way its docs describe (docs.tachibtc.com/evm): simulate with
// tachi_evmCall, size the gas, spend the sender's VTXOs for it, sign with BIP-340 Schnorr, broadcast, then
// wait for the receipt. A broadcast code 0 only means "in the mempool"; the receipt says what happened.
import { TachiClient, buildCallTx, buildDeployTx, signEVMTx, evmTxHash } from '@tachibtc/tachi-sdk-ts';
import {
  RPC_URL, GAS_PRICE, gasLimitFor, gasReserveSats, spendable, planOutputs, txLink, decodeRevert, decodeLogs,
} from './index.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeTachi({ rpcUrl = RPC_URL, client = new TachiClient({ baseUrl: rpcUrl }), receiptTimeoutMs = 120_000 } = {}) {
  const queues = new Map(); // one transaction at a time per key: each one spends all of that key's VTXOs

  // tachi_evmCall is rate limited per IP (about 60 a minute); back off on 429 instead of failing the run.
  async function evmCall(req) {
    for (let i = 0; ; i++) {
      try { return await client.evmCall(req); } catch (e) {
        if (i >= 4 || !/429|Too Many/i.test(String(e.message))) throw e;
        await sleep(5_000 * (i + 1));
      }
    }
  }

  /** eth_call: returns the return data, or throws with the revert reason. */
  async function read(to, data, from) {
    const r = await evmCall({ to, data, ...(from ? { from } : {}) });
    if (r.status !== 1) throw new Error(`read reverted: ${decodeRevert(r.return_data)}${r.error ? ` (${r.error})` : ''}`);
    return r.return_data;
  }

  async function waitForReceipt(hash) {
    const until = Date.now() + receiptTimeoutMs;
    let last;
    while (Date.now() < until) {
      try { return await client.getEvmReceipt(hash); } catch (e) { last = e; await sleep(1_500); }
    }
    throw new Error(`no receipt for ${hash} after ${receiptTimeoutMs / 1000}s (${last?.message || 'not found'}): check ${txLink(hash)}`);
  }

  /**
   * Plan a transaction without sending it: simulation, gas limit, sats reserved for gas, VTXOs and nonce.
   * call: { to, data } for a contract call, { initCode } for a deploy.
   */
  async function plan(signer, call, { pay = [], expectRevert = false, what = 'transaction' } = {}) {
    const deploy = 'initCode' in call;
    const sim = await evmCall(deploy ? { from: signer.evm, data: call.initCode } : { from: signer.evm, to: call.to, data: call.data });
    const reverts = sim.status !== 1;
    if (reverts && !expectRevert) throw new Error(`${what} would revert: ${decodeRevert(sim.return_data)}${sim.error ? ` (${sim.error})` : ''}`);
    if (!reverts && expectRevert) throw new Error(`${what} was expected to revert, but the simulation succeeded`);
    const gasLimit = gasLimitFor(sim.gas_used);
    const reserve = gasReserveSats(gasLimit);
    const coins = spendable((await client.getAddressVtxos(signer.pubKey)).vtxos);
    const outputs = planOutputs({ total: coins.total, reserve, pubKey: signer.pubKey, pay });
    return { deploy, sim, gasUsed: sim.gas_used, gasLimit, reserve, coins, outputs, revert: reverts ? decodeRevert(sim.return_data) : null };
  }

  /** Sign and send; resolves with the mined receipt. A reverted transaction still costs gas and uses the nonce. */
  async function send(signer, call, opts = {}) {
    const prev = queues.get(signer.pubKey) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => sendNow(signer, call, opts));
    queues.set(signer.pubKey, run);
    return run;
  }

  async function sendNow(signer, call, opts) {
    const { what = 'transaction' } = opts;
    const p = await plan(signer, call, opts);
    const nonce = await client.getEvmNonce(signer.pubKey);
    const common = { inputs: p.coins.ids, outputs: p.outputs, pubKey: signer.pubKey, nonce, gasLimit: p.gasLimit, gasPrice: GAS_PRICE };
    const tx = await signEVMTx(p.deploy ? buildDeployTx({ ...common, initCode: call.initCode }) : buildCallTx({ ...common, to: call.to, data: call.data }), signer.sign);
    const hash = await evmTxHash(tx);
    const res = await client.sendEvmTx(tx);
    const code = res?.result?.code ?? res?.code;
    if (code !== 0) throw new Error(`${what} rejected by the node: ${res?.result?.log || res?.log || JSON.stringify(res).slice(0, 300)}`);
    const receipt = await waitForReceipt(hash);
    return {
      what, hash, txId: hash, link: txLink(hash),
      status: receipt.status === 1 ? 'SUCCESS' : 'REVERTED',
      revert: receipt.status === 1 ? null : (decodeRevert(receipt.return_data) || receipt.error),
      error: receipt.error || null,
      gasUsed: receipt.gas_used, gasLimit: Number(p.gasLimit), feeSats: receipt.fee_sats, refundSats: receipt.refund_sats,
      contractAddress: receipt.contract_address || null, height: receipt.height,
      events: decodeLogs(receipt.logs), receipt,
    };
  }

  return { client, evmCall, read, plan, send, waitForReceipt };
}
