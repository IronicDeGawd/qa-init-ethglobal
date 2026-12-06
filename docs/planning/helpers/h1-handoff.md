# H1 handoff: developer side of apps/web (`feature/web-developer`)

## Built
- `AppShell` (`src/components/shell.tsx`, used by `layout.tsx`): sidebar grouped For developers / For testers / Public,
  testnet / mainnet switch kept in `?net=` (testnet = no param), menu panel under the top bar below 768 px.
- Full width for the landing page: wrap the page content in `<FullWidth>` from `@/components/shell`. A CSS `:has()`
  rule hides the sidebar and top bar; no client state, no flash. H2 must do this in `src/app/page.tsx`.
- `/campaigns`: every campaign on the chosen network. Running ones come first; each row shows how many reports need a
  decision (one reports call per campaign).
- `/campaigns/[id]`: status sentence, budget split bar, Needs you (review with `x-dev-token` from sessionStorage),
  All reports grouped as Being checked / Done, the evidence panel, sessions, How this works. The page refreshes
  itself every 10 s while any report is pending.
- `/campaigns/sample`: the same view with labelled sample data (testnet run of 2026-12-05 plus one inconclusive and
  one pending report). Its review buttons send nothing.
- `/campaigns/new`: app address, install check, test account, payouts, budget coverage, duration, four wallet steps,
  then `POST /api/campaigns` and the developer key shown once. A manual "already funded" path registers an escrow
  campaign by number and account.
- `src/lib/developer-api.ts` (+ 30 tests): network/API helpers, API types, paid totals, sentences, step pairing,
  form validation, calldata encoding, review and registration calls.

## Decisions
- Paid to testers = bug payouts (from the payout table, only when `payoutTx` is set) plus accepted sessions with
  `payoutTx`. Fees = `spentUsdc` minus that. This matches the live campaign: 4.25 to testers, 0.575 in fees.
- "Live" comes from `endsAt`, not `status`: the API keeps `FUNDED` after the end.
- Budget amounts show 3 decimals when needed (0.575), so the three parts add up to the total.
- Install check runs as a server route (`src/app/campaigns/new/check/route.ts`), because the developer's app sends no
  CORS headers. It refuses private or loopback addresses, follows no redirects and reads at most 200 KB.
  Remaining risk: DNS rebinding between the lookup and the fetch.
- Install check counts as "found" when `/tester` returns 200 and the HTML contains "qa-init". H3: please keep the text
  "qa-init" in the tester page. The check is advisory and does not block funding.
- Wallet: plain EIP-1193 (MetaMask etc.), no new dependency. Selectors are hard-coded and their signatures are
  checked against the ABI in tests. Token and escrow addresses use the long-zero form of the ids from `/api/agent`.
  The campaign id is read from the `CampaignCreated` log. Gas limits: 1,000,000 for approve, 2,000,000 for create
  (the same as the e2e script).

## Not verified / open
- The wallet steps (connect, approve, fund) were never run with a real wallet. They are wired, and no step shows
  done without a successful receipt. Before the demo, try once on testnet with MetaMask on chain 296. Unknown:
  whether HTS `approve` through the token's long-zero address needs more gas than 1M.
- HashPack is not supported (the UI says so).
- Testnet USDC is the project's own test token. The form tells developers to ask the team for some.
- HCS link opens the verdicts topic. HashScan has no per-message URL that I could confirm, so the record number is
  in the link text.
- `/test` and `/books` give 404 until H2's branch merges. The sidebar prefetch logs those 404s in the console.

## Verified
- `corepack pnpm --filter @qa-init/web build` and `test` pass at every commit (30 tests in developer-api).
- Rendered against the live testnet API: `/campaigns` (16 campaigns, 5 waiting), `?net=mainnet` (1 campaign),
  `/campaigns/c_af3a7bd9786c6bca` (API screenshot loads), `/campaigns/c_f69a9cd7dbbbd59c` (Needs you).
- Install check tried against the demo shop (no /tester yet), a private IP, localhost and an unknown host.
  Registration error path checked: a bogus chain id gets a 400 from the API.
- Headless check at 1280 and 390 px: no horizontal overflow, no hydration warnings.
- Review POST tested only for its error mapping (no developer key for live campaigns).
