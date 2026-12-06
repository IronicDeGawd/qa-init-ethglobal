You are helper NET on the qa-init frontend. Your worktree is /project/qa-init-wt/net on branch
`feature/web-network-switch` (branched from `feature/web-app`). Work only there, only inside `apps/web`. Do not ask
questions: decide, build, and record decisions in HANDOFF.md at the worktree root (do NOT commit HANDOFF.md).

Read first: /project/qa-init-ethglobal-agentic-market/context/plan/web-app.md (personas, clarity rules, helper
rules; all still apply), `apps/web/AGENTS.md`, then `apps/web/src/components/shell.tsx`, `src/lib/developer-api.ts`
(`Net`, `parseNet`, `withNet`, `apiBase`), `src/lib/public-api.ts` (`Network`), `src/lib/tester-store.ts`, and every
page under `src/app`.

## Goal: one visible testnet / mainnet choice for the whole app
For the hackathon most visitors will try the product with play money, so testnet must be the default and the choice
must be obvious and consistent. Today some pages read `?net=`, the books page has its own tab, and others ignore it.

## Build (commit after each logical unit, conventional commits, NO AI/Claude attribution or Co-Authored-By lines)
1. One source of truth for the network in `src/lib` (merge the duplicate `Net` / `Network` types and the duplicate
   API base maps into one module; keep `NEXT_PUBLIC_*` overrides working). Default = testnet, overridable with
   `NEXT_PUBLIC_DEFAULT_NET`. The choice lives in the URL (`?net=mainnet|testnet`) so links can be shared, and is
   remembered (cookie or localStorage) so a visitor who picked one keeps it on pages opened without the param.
2. A network switch in the app shell (sidebar / top bar, and the landing page's nav), a two-option segmented control,
   keyboard accessible, that keeps the visitor on the same page and swaps the network. Next to it, always visible, a
   plain label of what the choice means: testnet = "Test network: play money, nothing here costs anything",
   mainnet = "Main network: real USDC and HBAR". Mainnet gets the caution colour already in the theme; do not add
   new colours.
3. Every page and every internal link honours it: `/`, `/books` (replace its own tab with the shared switch),
   `/campaigns`, `/campaigns/[id]`, `/campaigns/new` (wallet chain id 296 testnet / 295 mainnet, the form says
   which network the money will move on), `/campaigns/sample`, `/test` (registration and the stored tester are
   already per network: show the tester for the chosen network). HashScan links must point at the chosen network.
   Where a tester package snippet or API URL is shown, it must show the URL for the chosen network.
4. Unit tests for the pure helpers (parse, default, href building, remembered choice precedence). Keep all existing
   tests passing.

## Rules
- Before every commit: `corepack pnpm test` and `corepack pnpm build` pass in `apps/web`.
- Verify in a browser at the end: `corepack pnpm exec next start -p 3212 -H 127.0.0.1` after a build, then a headless
  Playwright script (playwright is installed under `apps/agent`) that loads each page on both networks at 1440 and
  390 px, checks no page errors, no horizontal overflow, the switch is present and switching keeps the page, and
  that API requests go to the right host for the chosen network. Stop the server afterwards. Record what you ran
  and saw in HANDOFF.md.
- Do not change the look (theme tokens, type, spacing scale) beyond what the switch needs. Do not touch anything
  outside `apps/web`. Do not push, open PRs, or use gh, aws or ssh. No `.env` files, no wallet keys.
- Use the Edit and Write tools for source changes, not sed or scripts.
- HANDOFF.md at the end: what changed, decisions, how to test, what is not verified.
