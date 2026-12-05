// Writes a static site to dist/ that any file server can host (Caddy file_server, Vercel, S3):
//   /index.html          the shop (same planted checkout bug as examples/demo-shop)
//   /tester/index.html   the tester sign-in page
//   /qa-init/*           the built qa-init package (from node_modules, i.e. the installed package)
//   /qa-init.config.js   apiUrl and campaignId, taken from the environment at build time
import { cp, mkdir, rm, writeFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'dist');

export const config = () => ({
  apiUrl: process.env.QA_INIT_API_URL || 'https://testnet.35-154-253-246.sslip.io',
  campaignId: process.env.QA_INIT_CAMPAIGN_ID || 'c_set_me',
  turnstileSiteKey: process.env.QA_INIT_TURNSTILE_SITE_KEY || undefined,
  testerHomeUrl: process.env.QA_INIT_TESTER_HOME_URL || undefined,
});

export async function buildSite() {
  const pkgDist = path.join(path.dirname(createRequire(import.meta.url).resolve('qa-init/package.json')), 'dist');
  await access(path.join(pkgDist, 'index.js')).catch(() => {
    throw new Error('qa-init is not built yet: run `corepack pnpm --filter qa-init build` first');
  });
  await rm(out, { recursive: true, force: true });
  await mkdir(path.join(out, 'tester'), { recursive: true });
  await cp(path.join(here, 'index.html'), path.join(out, 'index.html'));
  await cp(path.join(here, 'tester.html'), path.join(out, 'tester', 'index.html'));
  await cp(pkgDist, path.join(out, 'qa-init'), { recursive: true });
  const cfg = config();
  await writeFile(path.join(out, 'qa-init.config.js'), `export default ${JSON.stringify(cfg, null, 2)};\n`);
  if (cfg.campaignId === 'c_set_me') console.warn('QA_INIT_CAMPAIGN_ID is not set: sessions will fail with "no active test campaign".');
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`built ${await buildSite()}`);
