// Give the agent a public identity: an HCS-14 Universal Agent ID (UAID) tied to its Hedera account,
// plus a profile on its own HCS topic describing what it does, what it charges, and where its records live.
// Writes uaid + agentProfileTopicId into contracts/deployments/<network>.json. Run once per network.
import { readFile, writeFile } from 'node:fs/promises';
import { HCS14Client } from '@hashgraphonline/standards-sdk';
import { NETWORK, HASHSCAN, OPERATOR_ID, makeClient, createTopic, hcsLog } from '@qa-init/hedera';

const file = new URL(`../../../contracts/deployments/${NETWORK}.json`, import.meta.url);
const dep = JSON.parse(await readFile(file, 'utf8'));
const client = makeClient();
const hcs14 = new HCS14Client();

const nativeId = hcs14.toHederaCaip10(NETWORK, OPERATOR_ID);
const uaid = await hcs14.createUaid(
  { registry: 'qa-init', name: 'qa-init verifier', version: '1.0.0', protocol: 'hcs-10', nativeId, skills: [] },
  { uid: 'verifier' },
);

const topicId = dep.agentProfileTopicId || (await createTopic(client, `qa-init agent profile ${uaid.slice(0, 40)}`)).toString();
const profile = {
  type: 'qa-init/agent-profile', version: '1.0', standard: 'hcs-14', uaid, account: OPERATOR_ID, network: NETWORK,
  display_name: 'qa-init verifier',
  bio: 'Replays bugs reported by human testers in its own browser, pays verified bugs from a USDC escrow, slashes fake reports. Every verdict is public.',
  capabilities: ['bug-reproduction', 'session-review', 'escrow-payouts'],
  models: ['claude-sonnet-5-5 (replay planning)', 'claude-haiku-5-5 (verdicts, dedupe, session review)'],
  pricing: { payoutFeeRate: 0.1, reportFeeUsdc: 0.05, bondUsdc: 0.5, slashUsdc: 0.1, currency: `USDC ${dep.usdcTokenId}` },
  contracts: { escrow: dep.escrowContractId },
  topics: { verdicts: dep.verdictsTopicId, ledger: dep.ledgerTopicId, profile: topicId },
  updatedAt: new Date().toISOString(),
};
const seq = await hcsLog(client, topicId, profile);
Object.assign(dep, { uaid, agentProfileTopicId: topicId });
dep.links = { ...dep.links, profile: `${HASHSCAN}/topic/${topicId}` };
await writeFile(file, JSON.stringify(dep, null, 2));
console.log(`UAID ${uaid}\nprofile topic ${topicId} #${seq} ${HASHSCAN}/topic/${topicId}`);
client.close();
process.exit(0);
