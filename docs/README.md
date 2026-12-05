# docs/

Everything a person (or a fresh Claude session) needs to pick up qa-init without the chat history.
Read in this order:

1. [`progress/STATUS.md`](progress/STATUS.md): where we are right now, what's blocked, what's next.
2. [`architecture.md`](architecture.md): what is actually built (repo layout, services, data flow, money flow).
3. [`decisions.md`](decisions.md): decisions and why, so they don't get re-litigated.
4. [`deployments.md`](deployments.md): every on-chain ID (testnet now, mainnet when deployed).
5. [`runbook.md`](runbook.md): how to run the API, the agent and every test.
6. [`PRD.md`](PRD.md): snapshot of the product requirements doc. The live doc is canonical:
   https://claude.ai/artifact/RzcvM8DLDaMJnGnEjeJyWu

Progress history lives in [`progress/`](progress/): `log.md` (timeline), `test-results.md` (every suite and its last result).

## Ground rules (from the project owner)

- Secrets live only in `.env` at the repo root (gitignored). Never commit them, never print them, never paste keys in chat.
- Claude API: Sonnet + Haiku only, hard $50 cap (tracked in `data/llm-spend.json`, gitignored).
- Work on branches, merge to `main` with `--no-ff`; small commits.
- Phases are gated: a phase starts only when the previous exit check passes.
- Mainnet spends real money: scripts refuse mainnet unless explicitly allowed.
- The teammate (Web2) owns the dashboard UI (`apps/web`) and the tester npm package; don't build over them.
