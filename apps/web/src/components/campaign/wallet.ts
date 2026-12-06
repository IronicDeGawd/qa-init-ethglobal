// Browser wallet calls for funding a campaign on Hedera's EVM (MetaMask or any EIP-1193 wallet). No library: the
// calldata comes from lib/developer-api, the wallet signs and sends. Nothing here reports success without a receipt.
import { HEDERA_EVM } from "@/lib/developer-api";
import type { Net } from "@/lib/network";

export type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
type Receipt = { status?: string; logs?: { address?: string; topics?: string[] }[] };

export function getWallet(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum ?? null) as Eip1193 | null;
}

/** A wallet error as a sentence. Rejections are the user's choice and say so. */
export function walletErrorText(e: unknown): string {
  const err = e as { code?: number; message?: string } | null;
  if (err?.code === 4001) return "You cancelled this in your wallet. Nothing was sent.";
  if (err?.code === -32002) return "Your wallet already has a request open. Open the wallet and finish or close it.";
  return err?.message ? `The wallet reported: ${err.message}` : "The wallet call failed.";
}

async function switchNetwork(w: Eip1193, net: Net) {
  const chain = HEDERA_EVM[net];
  try {
    await w.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainId }] });
  } catch (e) {
    if ((e as { code?: number })?.code !== 4902) throw e;
    await w.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chain.chainId,
          chainName: chain.chainName,
          rpcUrls: [chain.rpcUrl],
          nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
          blockExplorerUrls: [chain.explorer],
        },
      ],
    });
  }
}

/** Asks the wallet for an account and puts it on the right Hedera network. Returns the EVM address. */
export async function connectWallet(w: Eip1193, net: Net): Promise<string> {
  const accounts = (await w.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts?.[0]) throw new Error("The wallet returned no account.");
  await switchNetwork(w, net);
  return accounts[0].toLowerCase();
}

/** The Hedera account id (0.0.N) behind an EVM address, from the public mirror node. */
export async function accountIdFor(net: Net, evm: string): Promise<string | null> {
  const res = await fetch(`${HEDERA_EVM[net].mirror}/api/v1/accounts/${evm}`).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { account?: string } | null;
  return body?.account ?? null;
}

export async function readCall(w: Eip1193, to: string, data: string): Promise<bigint> {
  const out = (await w.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as string;
  return out && out !== "0x" ? BigInt(out) : BigInt(0);
}

/** Sends a transaction and waits for its receipt. Throws if it reverted or no receipt came back in time. */
export async function sendAndWait(w: Eip1193, from: string, to: string, data: string, gas: number): Promise<{ hash: string; receipt: Receipt }> {
  const hash = (await w.request({ method: "eth_sendTransaction", params: [{ from, to, data, gas: `0x${gas.toString(16)}` }] })) as string;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const receipt = (await w.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null)) as Receipt | null;
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error(`The transaction was rejected by the network (${hash}). Nothing was moved.`);
      return { hash, receipt };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`No confirmation after two minutes for ${hash}. Check it on HashScan before trying again.`);
}
