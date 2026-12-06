// A local stand-in for makeTachi() on anvil (Foundry), for dry runs and tests: the same { read, evmCall, send }
// interface and the same result shape, so createTachiChain runs unchanged. anvil runs Cancun with Tachi's chain
// id and --auto-impersonate, so it sends as any role's EVM address without a key (the addresses are the real
// Tachi ones when a key is configured). Gas here is ETH, not sats: feeSats is null.
import { spawn } from 'node:child_process';
import { JsonRpcProvider, toQuantity } from 'ethers';
import { decodeRevert, decodeLogs, gasLimitFor, CHAIN_ID } from './index.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const revertData = (e) => e?.data ?? e?.info?.error?.data ?? e?.error?.data;

/** Starts anvil; resolves with { tachi, provider, fund(addresses), stop() }. Throws if anvil is not installed. */
export async function startLocalTachi({ anvil = process.env.ANVIL_BIN || 'anvil', port = 18545 + Math.floor(Math.random() * 1000) } = {}) {
  const proc = spawn(anvil, ['--port', String(port), '--hardfork', 'cancun', '--chain-id', String(CHAIN_ID), '--auto-impersonate', '--silent'], { stdio: 'ignore' });
  const spawnError = new Promise((_, reject) => proc.once('error', (e) => reject(new Error(`cannot start anvil (${anvil}): ${e.message}`))));
  const provider = new JsonRpcProvider(`http://127.0.0.1:${port}`, Number(CHAIN_ID), { pollingInterval: 50, staticNetwork: true });
  const ready = (async () => {
    for (let i = 0; i < 100; i++) { try { await provider.getBlockNumber(); return; } catch { await sleep(100); } }
    throw new Error('anvil did not start');
  })();
  await Promise.race([ready, spawnError]);

  const txOf = (from, call) => ('initCode' in call ? { from, data: call.initCode } : { from, to: call.to, data: call.data });

  /** Same shape as Tachi's tachi_evmCall: { status (1 ok), gas_used, return_data }. */
  async function evmCall({ from, to, data }) {
    const tx = { from, to, data };
    try {
      const [ret, gas] = await Promise.all([provider.call(tx), provider.estimateGas(tx)]);
      return { status: 1, gas_used: Number(gas), return_data: ret };
    } catch (e) { return { status: 0, gas_used: 0, return_data: revertData(e) ?? '0x', error: e.shortMessage || e.message }; }
  }

  async function read(to, data, from) {
    const r = await evmCall({ from, to, data });
    if (r.status !== 1) throw new Error(`read reverted: ${decodeRevert(r.return_data)}`);
    return r.return_data;
  }

  async function send(signer, call, { expectRevert = false, what = 'transaction' } = {}) {
    const tx = txOf(signer.evm, call);
    const sim = await evmCall(tx);
    if (sim.status !== 1 && !expectRevert) throw new Error(`${what} would revert: ${decodeRevert(sim.return_data)}${sim.error ? ` (${sim.error})` : ''}`);
    if (sim.status === 1 && expectRevert) throw new Error(`${what} was expected to revert, but the simulation succeeded`);
    // Same gas rule as on Tachi; a fixed limit for an expected revert, so it is mined (and charged) like there.
    const gas = sim.status === 1 ? gasLimitFor(sim.gas_used) : 300_000n;
    const hash = await provider.send('eth_sendTransaction', [{ ...tx, gas: toQuantity(gas) }]);
    const r = await provider.waitForTransaction(hash);
    return {
      what, hash, txId: hash, link: `(local anvil) ${hash}`,
      status: r.status === 1 ? 'SUCCESS' : 'REVERTED',
      revert: r.status === 1 ? null : decodeRevert(sim.return_data),
      error: null, gasUsed: Number(r.gasUsed), gasLimit: Number(gas), feeSats: null, refundSats: null,
      contractAddress: r.contractAddress ? r.contractAddress.toLowerCase() : null, height: r.blockNumber,
      events: decodeLogs(r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data }))),
    };
  }

  return {
    tachi: { read, evmCall, send, local: true },
    provider,
    /** Gives each address ETH for local gas. */
    fund: async (addresses) => { for (const a of addresses) await provider.send('anvil_setBalance', [a, toQuantity(10n ** 21n)]); },
    stop: () => { provider.destroy(); proc.kill(); },
  };
}
