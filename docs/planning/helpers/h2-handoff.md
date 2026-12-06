# H2 handoff: public and tester side of apps/web (`feature/web-public`)

## Built (4 commits on top of the foundation)
- `/books` (`components/books/agent-books.tsx`): one sentence first, then revenue / costs / profit / paid to testers,
  money by kind (revenue, costs, then pass-through payouts), every ledger entry in plain words with a HashScan link
  from `txId`, proof links (escrow, verdicts, ledger, profile topics). Mainnet default, testnet tab.
  Shows the "all mainnet revenue came from the team's own demo campaign #1" note while `onlyTeamDemoCampaign` is true.
- `/` (`app/page.tsx`, `components/landing/*`): plain-language hero with two entry cards ("Start a campaign" →
  `/campaigns/new`, "Test and earn" → `/test`), interactive replay example (2 reports, tester path vs agent path,
  verdict and money), 4-step how it works with escrow / bond / verdict defined, two ways to earn, pricing,
  verdicts, live mainnet books strip (also carries the demo-campaign note), footer.
- `/test` (`components/tester/*`): three steps, bond explained, bug tester and consumer both addressed (bond is
  required for both today, said plainly). Register: mirror node `/accounts/{id}` → EVM address → `POST /api/testers`,
  key shown once with copy + warning. Profile: earnings from `GET /api/testers/:id`, bond read on-chain via the mirror
  node `contracts/call` (`bonds(address)`, selector `0xfe10d774`) with the contract's `hasBond` rule (>= 0.10) in words;
  falls back to the API's `bondUsdc`, labelled. Open campaigns with rewards, budget left, time left, link to
  `<appUrl>/tester`. "Your reports" says the API cannot list them by tester.
- `lib/public-api.ts` (+ tests): API / mirror client, ledger-note reading, formatting, campaign filters, bond status.
- `lib/tester-store.ts` (+ tests): localStorage key `qa-init.tester`, schema `{ v: 1, testers: { mainnet?, testnet? } }`;
  bad / other-version data is ignored.

## Decisions
- All live data is fetched in the browser (`useLive` in `components/books/live.tsx`), so pages prerender as static
  shells and never show numbers baked in at build time; loading, empty and API-down (with retry) states everywhere.
- `/test` defaults to testnet (test USDC, where demo campaigns run); `/books` and the landing strip default to mainnet.
- Open campaigns hide ended, unfunded, under-0.05-left and localhost (`127.0.0.1`) campaigns: right now that is all
  of them on both networks, so the empty state shows. Verified the rows with a mocked campaign.
- Already-registered accounts get `{id}` without a key: we save the id and say the key cannot be shown again.
- The landing nav lives inside `components/landing/sections.tsx` (`LandingNav`); pages use a plain `<main>`.
- `ui.tsx` untouched. HashScan token link is a plain `<a>` in `profile.tsx` since `HashScanLink` has no `token` kind.

## Stubbed / not available
- Staking / withdrawing the bond from the page: not wired (no wallet). `profile.tsx` shows the two manual contract
  calls (approve USDC for the escrow, `stakeBond(500000)`). Wire it when H1's wallet code lands.
- "Your reports": needs an API route such as `GET /api/testers/:id/reports` (tester-key protected).
- Replay example on the landing page is static and labelled "modelled on the team's demo shop".

## For the orchestrator
- Wrap with H1's shell as you see fit; landing probably wants no sidebar (it has its own nav).
- `/campaigns/new` 404s until H1 merges (only failing request seen in the checks).
- API observation (not changed): `POST /api/testers` does not prove the caller controls the account, so whoever
  registers an account id first gets its key.
- Layout metadata title is still "Create Next App" (`layout.tsx`, H1's file).

## Verified
- `corepack pnpm --filter @qa-init/web build` and `... test` (25 passing) before each commit.
- Headless Chromium against `next start` and the live APIs: `/`, `/books`, `/test` at 1280 and 390 px, no page
  errors, no horizontal overflow; register flow with an already-registered testnet account (bond 0.40 read on-chain);
  a visual pass by a separate checker, defects fixed in `7aed168`.
