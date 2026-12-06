# qa-init (tester package)

Add real testers to your web app. Testers start their session on qa-init's own site and land on your `/tester`
page signed in; only their session is recorded, and an AI agent replays each bug report in its own browser before
anyone is paid. Normal visitors are never recorded: without an active tester session the package draws nothing,
sends nothing and does not even download the recorder.

## Install

With npm, from the GitHub release (the package is not on npm yet):

```sh
npm install https://github.com/IronicDeGawd/qa-init-ethglobal/releases/download/tester-package-v0.1.0/qa-init-0.1.0.tgz
```

```js
import { init } from 'qa-init';
init({
  apiUrl: 'https://qa-init.lowoniron.dev/testnet',
  campaignId: 'c_...',
  testerHomeUrl: 'https://qa-init.lowoniron.dev/test',
});
```

Plain page (any framework, or none):

```html
<script type="module">
  import { init } from 'https://your-cdn/qa-init/dist/index.js'; // or '/qa-init/index.js' if you host dist/ yourself
  init({
    apiUrl: 'https://qa-init.lowoniron.dev/testnet',
    campaignId: 'c_...',
    testerHomeUrl: 'https://qa-init.lowoniron.dev/test', // qa-init's tester page, linked from your /tester
  });
</script>
```

Load it on every page of the app, including a page served at `/tester` (it can be empty: the package draws on top
of it). No Cloudflare Turnstile setup is needed on your side: the bot check runs on qa-init's site.

## How a tester gets signed in

1. On qa-init's tester page the tester picks your campaign and presses "Start session". The Turnstile check runs
   there, and qa-init gets a one-time pass (valid 120 s) instead of a session token.
2. qa-init sends the browser to `<your app>/tester#qa-pass=<pass>`. The fragment never reaches your server.
3. The package removes the pass from the address bar at once, runs its BotD check, redeems the pass
   (`POST /api/tester-sessions/redeem`), keeps the session in this tab and opens `returnTo` (or `?return=/path`).
4. A wrong, used or expired pass shows a plain message with a link back to `testerHomeUrl`.

Without a pass and without a session, `/tester` shows only "Start your session on qa-init" with that link.

React / Next.js (client component in the root layout):

```tsx
'use client';
import { QaInit } from 'qa-init/react';
export function Tester() {
  return <QaInit apiUrl={process.env.NEXT_PUBLIC_QA_INIT_API!} campaignId="c_..." />;
}
// app/tester/page.tsx: export default function Page() { return null; }
```

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `apiUrl` | required | qa-init API base URL |
| `campaignId` | required | The campaign your app is tested under |
| `testerPath` | `/tester` | Path of the tester page |
| `testerHomeUrl` | none | qa-init's tester page (register, stake the bond, start sessions); linked from `/tester` |
| `returnTo` | `/` | Where to go after sign-in when the URL has no `?return=/path` |
| `inAppSignIn` | `false` | `true` brings back the old sign-in form on your own `/tester` (tester ID, key, Turnstile), for local development |
| `turnstileSiteKey` | `1x00000000000000000000AA` | Only with `inAppSignIn: true`: your Turnstile site key (default: Cloudflare's always-pass test key). The Turnstile script is never loaded otherwise |

## What it does

- `/tester`: redeems the pass qa-init's site sends (see above). With `inAppSignIn: true`: tester ID, tester key,
  Turnstile, a BotD check (runs in the browser, no network), the consent note, then `POST /api/tester-sessions`.
  API errors are shown as plain sentences.
- While a session is active (kept in `sessionStorage`, so it survives page loads in the same tab and ends with the
  tab): rrweb records after page load; console errors and failed requests are captured; batches go to
  `POST /api/tester-sessions/:id/events` every 5 s with the session's Bearer token. Batches too large to beacon on
  page unload wait in `sessionStorage` and are sent first by the next page.
- A floating pill: "Recording", elapsed time, "Report bug" (dialog: what broke, what you expected, what happened;
  5 reports per session) and "End session". Everything lives in a shadow root and is excluded from the recording.
- Password fields are masked in the recording.

## Develop

```
corepack pnpm --filter qa-init build   # dist/ (ESM; rrweb and BotD are lazy chunks)
corepack pnpm --filter qa-init test    # unit tests for batching, session storage, error messages
node examples/demo-shop-tester/scripts/e2e.mjs   # headless end-to-end check against a mock API
```
