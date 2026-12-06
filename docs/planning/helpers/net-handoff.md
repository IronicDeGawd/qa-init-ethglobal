# HANDOFF: one testnet / mainnet switch (helper NET)

Branch `feature/web-network-switch` (from `feature/web-app`). Not pushed. This file is not committed.

## Commits
- `c21f124` refactor(web): one network module for type, default, API hosts and links
- `cb31c19` feat(web): one network switch in the app shell and the landing nav
- `e1f7e95` feat(web): every page and link follows the chosen network

## What changed
- `src/lib/network.ts` is the only place that knows about networks: the `Net` type, `readNet` / `parseNet` /
  `resolveNet`, `defaultNet` (`NEXT_PUBLIC_DEFAULT_NET`, testnet when unset or invalid), `withNet`, the cookie
  helpers, `NET_INFO` (label, plain meaning, chain id 296/295, HashScan, mirror node, escrow id), `hashscanUrl`,
  `apiBase` (`NEXT_PUBLIC_API_TESTNET` / `NEXT_PUBLIC_API_MAINNET` still override). The duplicate `Net` / `Network`
  types and API maps in `developer-api.ts` / `public-api.ts` now import from it.
- `src/proxy.ts`: a page opened without a valid `?net=` gets a 307 to the same address with the remembered network
  (cookie `qa-init-net`) or the default. Only GET/HEAD on `/`, `/books`, `/test`, `/campaigns/*`; the install-check
  POST is never redirected.
- `src/components/net.tsx`: `useNet`, `NetMemory` (writes the cookie for the page being viewed), `NetLink` (keeps
  `?net=` on links), `NetworkSwitch` (radio group, arrows/Home/End, keeps path, query and #fragment), `NetMeaning`
  (the plain label; mainnet in the existing caution colour `text-wait`), `EscrowLink`.
- Shell top bar and landing nav carry the switch and the label (label beside it from `lg`, on its own line below).
- Pages: `/books` lost its own tab; landing books strip follows the network (was always mainnet); `/test` shows the
  stored tester for the chosen network; campaign list/page/sample keep `?net=` on links; `/campaigns/new` says
  which network and chain id the money moves on, the fund button names the network, the key screen shows the
  `init({ apiUrl, campaignId })` snippet with that network's API address; tester token link uses `hashscanUrl`.

## Decisions
- URL first, then cookie, then default. Cookie (not localStorage) so the proxy can read it on the server and a
  bare link never flashes the wrong network.
- `withNet` always writes the network out, testnet included, so a shared link means the same for every reader.
- `/books` and `/test` stay prerendered; the parts that read `?net=` sit in `<Suspense>` with same-size fallbacks.
- Sample campaign: the page follows the switch for its links, but its evidence HashScan links stay on testnet
  (`proofNet`), since those payments exist only there; the sample banner says so when viewed on mainnet.
- `NetworkTabs` in `components/books/live.tsx` is unused now. Kept and marked `DISABLED (2026-12-06)`.
  **Confirm later:** delete it.

## How to test
- `cd apps/web && corepack pnpm test && corepack pnpm build` (57 tests pass; build clean).
- `corepack pnpm exec next start -p 3212 -H 127.0.0.1`, then
  `node /tmp/net-verify/verify.cjs /project/qa-init-wt/net/apps/agent/node_modules/playwright`
  (script lives outside the repo; copy it if `/tmp` was cleared).

## Verified (2026-12-06, production build)
- Playwright headless, pages `/`, `/books`, `/campaigns`, `/campaigns/1`, `/campaigns/new`, `/campaigns/sample`,
  `/test`, each at 1440 and 390 px, on both networks (28 runs): ALL PASS. Each run checked: no page errors; no
  horizontal overflow; exactly one visible switch showing the right network; meaning label visible; every internal
  link carries the current `?net=`; HashScan links on the current network (sample: testnet proof allowed); browser
  API requests only to that network's host (testnet -> `testnet.35-154-253-246.sslip.io`, mainnet ->
  `api.35-154-253-246.sslip.io`), before and after switching; ArrowRight on the switch moves to the other network
  on the same path; cookie updated; opening the bare path keeps the remembered network; clicking back works.
- Fresh visitor with no cookie on `/campaigns` lands on `?net=testnet`. `curl /books` -> 307 to `/books?net=testnet`.
- Server-rendered pages: `/campaigns?net=mainnet` lists the mainnet campaign (`c_49bd5af355fe7cad`), testnet lists
  the testnet ones; that campaign renders on mainnet with `hashscan.io/mainnet` links and shows "Look on mainnet" on
  testnet; `/campaigns/new` shows chain id 296 on testnet, 295 on mainnet.
- Server stopped afterwards.

## Not verified
- Wallet flow on `/campaigns/new` (no wallet in headless; chain id switching is by reading the code and the label).
- `NEXT_PUBLIC_DEFAULT_NET=mainnet` in a real build (covered only by unit tests).
- Screen reader announcement of the label (`aria-live="polite"`) and visual look: no screenshots were reviewed.
