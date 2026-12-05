# qa-init (tester package)

Add real testers to your web app. Testers sign in at `/tester`; only their session is recorded, and an AI agent
replays each bug report in its own browser before anyone is paid. Normal visitors are never recorded: without an
active tester session the package draws nothing, sends nothing and does not even download the recorder.

## Install

Plain page (any framework, or none):

```html
<script type="module">
  import { init } from 'https://your-cdn/qa-init/dist/index.js'; // or '/qa-init/index.js' if you host dist/ yourself
  init({ apiUrl: 'https://testnet.35-154-253-246.sslip.io', campaignId: 'c_...' });
</script>
```

Load it on every page of the app, including a page served at `/tester` (it can be empty: the sign-in form opens
on top of it).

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
| `turnstileSiteKey` | `1x00000000000000000000AA` | Cloudflare Turnstile site key (the default is Cloudflare's always-pass test key) |
| `testerPath` | `/tester` | Path of the sign-in page |
| `testerHomeUrl` | none | Where testers register and stake the bond; linked from the sign-in page |
| `returnTo` | `/` | Where to go after sign-in when the URL has no `?return=/path` |

## What it does

- `/tester`: tester ID, tester key, Turnstile, a BotD check (runs in the browser, no network), the consent note,
  then `POST /api/tester-sessions`. API errors are shown as plain sentences.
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
