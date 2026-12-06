# Plan: tighten, deploy to EC2, get it testable (2026-12-05 evening → submission Sun 2026-12-06 22:30 IST)

Status: DRAFT, waiting for the owner's go on the EC2 launch and the open decisions below.
Rules reference: `context/research/hackathon-rules.md`. Audit findings: `context/progress.md` → Known Issues.

## Facts
- The ETHGlobal "Project Feedback Session" in the owner's invite was Fri Dec 4 23:30 – Sat Dec 5 01:00 IST: already over.
  No other feedback call is on the event schedule. The share-a-link moment has to be the Discord / other teams instead.
- Outside-developer campaign (Hedera requirement 3): owner does this tomorrow (Sun), after the stack is tight.
- Teammate (pandeyVasu) may be unavailable; owner will say what the frontend plan is if so.
- AWS: CLI works with profile `parakram-labs`, region ap-south-1. Eight other instances exist there (amulet-brain,
  tg-somnia-helper, somniaforge-*, ...): never touched by this plan. No default profile; always pass `--profile`.
- Owner's hosting rule: backend and frontend are separate deployables; a frontend deploy must never wait on the backend.

## Target layout
- Backend on one EC2 box: Postgres + testnet API/agent + mainnet API/agent, Caddy HTTPS in front.
  - `deploy/setup-ec2.sh` (systemd, no containers) exists but was never run; extend it for the second (mainnet) pair.
  - If containers are chosen instead: one compose file with separate `postgres`, `api-*`, `agent-*` services
    (agent on the Playwright base image). Frontend is never in that compose file.
- Frontend (dashboard + landing) on Vercel, pointed at the API URL by env var. Separate repo folder (`apps/web`),
  separate deploy, no shared build step with the backend.
- Hostnames without waiting on DNS: `api.<elastic-ip>.sslip.io` (mainnet) and `testnet.<elastic-ip>.sslip.io`;
  swap to a real subdomain later if the owner points one.
- After cut-over the desktop stack is stopped (two agents on one operator account must never run together).

## Steps
1. Tighten (code, on a `fix/` branch each, PR → main)
   a. Agent browser guard: http(s) only; resolve the host and refuse loopback, private, link-local, CGNAT/tailnet
      (100.64.0.0/10) and metadata (169.254.169.254) addresses; same check on every sub-request via a Playwright
      route. Pure function + unit tests. Checked in `POST /api/campaigns` too.
   b. API: bind 127.0.0.1 behind Caddy, body size limit on events/reports, simple per-IP rate limit.
   c. Tester ownership: `POST /api/testers` returns a one-time `testerKey`; `POST /api/tester-sessions` requires it.
      (Wallet-signature version later; this closes the "file junk under someone else's ID" hole now.) Update
      `packages/types` and note it for the teammate.
   d. Turnstile: real secret + site key need the owner's Cloudflare account. Until then the always-pass key stays
      and README says so.
2. Contract v2 (decision needed): bond locked while a tester has unresolved reports; slashes go to the campaign's
   developer budget instead of the treasury; minimum campaign budget. Redeploy on testnet first; mainnet redeploy
   costs HBAR and orphans the first mainnet campaign's history from the new contract (old one stays on HashScan).
3. EC2: launch, harden (SSH from the owner's IP only, 80/443 open), run setup, copy `.env` over SSH (never printed),
   restore both DBs from a fresh desktop dump, start services, verify `/health`, `/api/agent`, one robustness case,
   then testnet phase-2 e2e against the public URL. Stop the desktop units.
4. Agent pays for an input on Hedera: one x402 purchase (Blocky402 facilitator) from the agent's own account for a
   second-opinion check on INCONCLUSIVE verdicts; logged as a ledger cost with the tx on HashScan.
5. README: setup, architecture, economic model, AI-usage section (what was AI-written, what the owner decided /
   ran / funded), link to `docs/PRD.md` as the planning artifact. Then repo → public.
6. Frontend: wire the teammate's dashboard/package to the API URL, or the owner's fallback plan.
7. Sunday: outside campaign(s) on mainnet, demo video (real voice, 2-4 min, 720p+), submit by 20:00 IST.

## Open decisions (owner)
- EC2 launch approval: profile `parakram-labs`, ap-south-1, 1 x t3.medium Ubuntu 24.04, 20 GB gp3, new key pair
  `qa-init`, new security group `qa-init-sg`, 1 Elastic IP, Name tag `qa-init`. About $1.1/day.
- systemd (existing script) or containers for the backend.
- Contract v2: skip, testnet only, or testnet + mainnet.
- Vague reports: keep NOT_REPRODUCED (slash) or INCONCLUSIVE (no slash).

## Verification
- Unit tests for the URL guard; `node --check` + existing robustness spot check after each code change.
- Testnet suites from `docs/runbook.md` (contract e2e, phase 1, phase 2, failure paths) on EC2 before anything is shared.
- Mainnet: `/api/agent/pnl` on EC2 equals the desktop figure before cut-over; no mainnet e2e (real money) without the owner.
