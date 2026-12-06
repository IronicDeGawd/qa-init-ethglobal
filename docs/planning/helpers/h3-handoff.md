# H3 handoff: tester package `qa-init` + demo shop example (`feature/tester-sdk`)

## Built (3 commits on top of 20a6d76)
- `packages/tester-sdk` (npm name `qa-init`): plain browser JS, no framework. `init({ apiUrl, campaignId })`.
  - Normal visitors: nothing drawn, nothing sent, rrweb not even downloaded (lazy chunk; entry is 9 KB gzipped).
  - `/tester` (option `testerPath`): sign-in with tester ID, tester key, Turnstile (default site key
    `1x00000000000000000000AA`), BotD, consent note, then `POST /api/tester-sessions`; returns to `?return=/path` or `/`.
  - Active session (sessionStorage, per tab): rrweb after `load`, console errors + failed fetch/XHR/resources,
    batches every 5 s to `/events` with Bearer token. Ends on End session, on expiry, or on a 401.
  - Pill (Recording, mm:ss, Report bug, End session with a confirm step) and report dialog (reports left of 5,
    0.10 USDC slash warning). Before `POST /api/reports` it flushes events so the agent has the steps.
  - `qa-init/react` exports `<QaInit .../>` (renders null). Types in `index.d.ts` / `react.d.ts`. esbuild ESM build.
  - Unit tests (28, `node --test`): batching/seq/stash, session storage/expiry/reports left, API error to sentence.
- `examples/demo-shop-tester`: the demo shop (same planted checkout bug) + one module script, and a `/tester` page.
  `build.mjs` writes a static `dist/` (`/qa-init/*` copied from the installed package, `qa-init.config.js` from env);
  `server.mjs` serves it on 127.0.0.1. One workspace entry added in `pnpm-workspace.yaml` (+ lockfile).

## Decisions (made without asking)
- Plain JS + hand-written `.d.ts`: no TS build step, works in any app.
- BotD bundles simply, so it runs for real (`monitoring: false`, no network). The `{ bot: false, skipped: true }`
  fallback is only used if BotD throws. Headless Chrome is flagged `headless_chrome`, so the live API will answer
  403 "automation detected" for headless runs; the e2e uses a mock API for that reason.
- Turnstile does not work inside shadow DOM: its widget is a light-DOM child of the host, shown through a `<slot>`.
- Open shadow root (Playwright can test it; host CSS still cannot reach it; inherited styles reset by
  `all: initial !important` on the host). The host carries `rr-block`, so the package UI is never recorded
  (verified: no "unknown element" in the agent timeline).
- `seq` is stored per session in sessionStorage, because the API drops a repeated seq. On unload, small leftovers go
  out with `keepalive`; bigger ones (a full snapshot) are stashed and sent first by the next page.
- Single-page route changes (path or query) call `record.takeFullSnapshot(true)`, which emits the meta event
  `compactSession` reads as `navigate`. Hash changes are skipped on purpose: a `navigate /` would reset the cart
  during the agent's replay.
- Recording pauses on `/tester` even during a session (the agent skips it anyway).
- `atTimestamp` = when the tester opened the report dialog.
- The session token sits in sessionStorage, readable by the host app's own scripts. That is acceptable: it is the
  developer's own app, and the token only covers this one session.

## Stubbed / not done
- CLI `npx qa-init` that patches a Next.js app: out of scope (PRD Task 2 first bullet). README shows the manual steps.
- `testerHomeUrl` has no default (the dashboard URL is not known yet). Without it the sign-in shows plain text
  instead of a link. **Orchestrator: set it to H2's `/test` URL** in the example env and README once deployed.
- Not published to npm. Not deployed: hosting needs a campaign whose `appUrl` is the example's URL. Build with
  `QA_INIT_CAMPAIGN_ID=c_... corepack pnpm --filter @qa-init/demo-shop-tester build` and serve `dist/` (Caddy
  `file_server`, like the shop in `deploy/setup-ec2.sh`; I did not touch `deploy/`).
- Not verified here: the real Turnstile widget (stubbed in the e2e), the live API, and `<QaInit>` inside a real Next
  app (only the init/destroy/init path a StrictMode remount takes was run).

## How it was verified
- `corepack pnpm --filter qa-init build` and `corepack pnpm --filter qa-init test`: pass (28/28).
- `node examples/demo-shop-tester/scripts/e2e.mjs` (headless Chromium, local mock API, no live calls): all pass.
  It showed: normal visitor 0 calls / no UI / no rrweb download; wrong key → "That tester key does not match this
  tester ID..."; start body has campaignId, testerId, testerKey, turnstileToken, botd; 2 batches, seq 0,1 across a
  real page load, 56 events, Bearer on each; console error "Uncaught TypeError: ... (reading 'rate')" captured;
  `compactSession` timeline: navigate /, type "WELCOME5" into #coupon, 3 clicks on #add, click #checkout, About,
  Shop, navigate /?from=e2e, Newsletter, type email, Subscribe. Dialog: focus starts in the first field, Tab stays
  inside, Escape returns focus to "Report bug"; report posted after an events flush; "4 of 5 reports left"; pill
  fits 390 px; hostile host CSS does not hide it; destroy()+init() leaves one pill; End session posts `/end` and
  clears storage; expiry and a 401 on events both stop recording and tell the tester.
- Screenshots at 390 px (sign-in, pill, dialog) land in `examples/demo-shop-tester/e2e-out/` (git-ignored); they
  match `tester-route.html`.
