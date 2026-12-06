// Tachi as a settlement rail inside the API and the agent. Nothing Tachi-specific loads until the rail is used:
// with TACHI_RAIL unset (mainnet) the SDK is never imported and every campaign settles on Hedera as before.
import { readFileSync } from 'node:fs';

export const RAILS = Object.freeze(['hedera', 'tachi']);
export const RAIL_OFF = 'the Tachi rail is not enabled on this server (TACHI_RAIL=1 is unset)';
export const railEnabled = (env = process.env) => env.TACHI_RAIL === '1';

/** A campaign row's rail. Rows from before migration 005 have none: they are Hedera campaigns. */
export function railOf(campaign) {
  const r = campaign?.rail ?? 'hedera';
  if (!RAILS.includes(r)) throw new Error(`unknown rail "${r}"`);
  return r;
}

const DEPLOYMENT_FILE = new URL('../../contracts/deployments/tachi-signet.json', import.meta.url);
let depCache = null;
export const tachiDeployment = () => (depCache ??= JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8')));

/** The tachi entry of GET /api/agent `rails`. */
export function tachiRailInfo(dep = tachiDeployment()) {
  return { id: 'tachi', network: dep.network, chainId: dep.chainId, escrow: dep.escrow, token: dep.token, explorer: dep.explorer, agentEvm: dep.agent };
}

/** Read-only Tachi chain object (no key): what the API uses to check campaigns and bonds. */
export async function readOnlyTachiChain() {
  const { createTachiChain } = await import('./chain.mjs');
  return createTachiChain({ deployment: tachiDeployment() });
}

/** The agent's Tachi chain object, signing with m/84'/1'/0'/0/0 of TACHI_MNEMONIC (the escrow's agent key). */
export async function agentTachiChain(env = process.env) {
  if (!env.TACHI_MNEMONIC) throw new Error("TACHI_RAIL=1 needs TACHI_MNEMONIC (the agent key m/84'/1'/0'/0/0) in the agent's environment");
  const [{ createTachiChain }, { signerFromMnemonic, ROLE_INDEX }] = await Promise.all([import('./chain.mjs'), import('./signer.mjs')]);
  const deployment = tachiDeployment();
  const agent = signerFromMnemonic(env.TACHI_MNEMONIC, ROLE_INDEX.agent, { label: 'agent' });
  if (agent.evm.toLowerCase() !== deployment.agent.toLowerCase()) {
    throw new Error(`TACHI_MNEMONIC's agent key (${agent.evm}) is not the escrow's agent ${deployment.agent}: it could not charge, pay or slash`);
  }
  return createTachiChain({ deployment, agent });
}
