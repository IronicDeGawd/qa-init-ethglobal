# x402 paid input (branch `feature/x402-paid-input`, off main)

Goal: meet the Hedera prize rule "the agent pays for at least one of its own inputs" with a real purchase from the
agent's own Hedera account, bought from a third party over x402, recorded in the books.

## What the agent buys
- A second opinion on a report the agent could not decide (verdict INCONCLUSIVE after a real verification).
- Seller: Rhizo, another team's OpenAI-compatible LLM gateway, found in the Blocky402 bazaar
  (`GET https://api.blocky402.com/discovery/resources`). `POST https://api.rhizo.reza.dev/v1/chat/completions`,
  0.003 USDC (asset 0.0.456858 mainnet / 0.0.429274 testnet) or the same value in HBAR (asset 0.0.0).
- Facilitator fee payers (from `/supported`): testnet 0.0.7162784, mainnet 0.0.10571514.
- Testnet note: our escrow uses its own mock USDC (0.0.11741683), so on testnet the agent pays in HBAR.

## Design
- `packages/x402` (`@qa-init/x402`): `pickRequirement` (pure, tested) + `paidFetch` built on the reference
  `@x402/core` + `@x402/hedera` packages. The agent only signs a payment that passes its own rules: exact scheme,
  its own network, a trusted fee payer, plain cryptoTransfer, an allowed asset, amount under the cap, payTo not itself.
- `apps/agent/src/second-opinion.mjs`: builds the prompt (report text + agent's reason only, no session events, no
  test account), calls `paidFetch`, returns advisory text + payment record. Never changes the verdict (seller output
  is untrusted); stored under `evidence.secondOpinion` for the developer's review.
- Ledger kind `INPUT_COST` (negative USD, tx id of the settlement), included in the HCS ledger message and in
  `/api/agent/pnl` costs.
- Caps: `X402_MAX_USDC` (default 0.02), `X402_MAX_HBAR` (default 0.5) per purchase, `X402_BUDGET_USD` total (default 0.50).
- Off unless `X402_SECOND_OPINION_URL` is set. A failed purchase never blocks a verdict.
- `apps/agent/scripts/x402-buy.mjs`: one manual purchase, logged to ledger + HCS (owner runs it on mainnet).

## Blockers / confirm later
- Mainnet purchase moves real funds from the agent account: owner runs the script / enables the env on EC2.
- Web books page (`feature/web-app`) should show `INPUT_COST` as its own cost line.
