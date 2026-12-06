# LLM treasury

## What it is

A small gateway (`apps/treasury`) that owns the Claude API key. The agent no longer calls Anthropic itself:
it pays the treasury on Hedera over x402 for every Claude call, and the treasury makes the call only when the
payment is valid and its limits allow it. The agent's largest real cost is then paid from its own Hedera
account and shows in its books with a transaction id.

Off by default. Without `LLM_TREASURY_URL`, the agent calls Anthropic directly, exactly as before.

## Money flow

```
agent operator account ──HBAR or USDC, one transfer per Claude call (x402, Hedera)──▶ treasury account
treasury (the team) ──card──▶ Anthropic
```

1. The agent sends `POST /v1/infer` with `{ tier, system, user, maxTokens }`.
2. The treasury answers HTTP 402 with x402 v2 terms: the tier's USD price in tinybars (from the mirror node
   rate) and, when `LLM_TREASURY_USDC_TOKEN` is set, in that token. `payTo` is the treasury account; the network
   fee is paid by the facilitator (Blocky402), whose fee payer comes from its `/supported`.
3. The agent checks the terms (right network, the treasury account and nobody else, a trusted fee payer, under
   its per-call cap, under its local spend cap) and signs one transfer for exactly those terms.
4. The treasury asks the facilitator to verify the payment, checks its limits, calls Claude, then asks the
   facilitator to settle. It answers with the text and a `PAYMENT-RESPONSE` header holding the transaction id.
5. The agent books one `LLM_COST` ledger row per paid call, with that transaction id and the note
   "… call paid to the LLM treasury 0.0.x over x402".

If a limit refuses the call or Claude fails, nothing is settled: the agent is not charged. The treasury holds
no Hedera private key; the facilitator submits the agent's signed transfer.

**These are transfers between the team's own accounts. They are an internal cost allocation, never revenue,
and must not be counted as income anywhere.** The treasury's "income" in `/v1/stats` only means "paid in by our
own agent" and is shown next to the Claude cost it covers.

## Limits

All from env, all checked before Claude is called, each refused with a plain-English JSON error
(`{ error, code }`):

| Setting | Default | Refuses |
|---|---|---|
| `TREASURY_ENABLED` | off | everything unless it is `1` (503) |
| `TREASURY_ALLOWED_PAYERS` | empty = nobody | payers not on the list; this is not a public Claude proxy |
| `TREASURY_PRICE_FAST_USD` / `_STRONG_USD` | 0.01 / 0.05 | payments for less, or for the other tier |
| `TREASURY_MAX_TOKENS_FAST` / `_STRONG` | 1500 / 3000 | a larger `maxTokens` (400) |
| `TREASURY_MAX_INPUT_CHARS`, `TREASURY_MAX_IMAGES`, `TREASURY_MAX_IMAGE_CHARS` | 60000, 2, 4000000 | oversized input (400) |
| `TREASURY_CALLS_PER_PAYER_PER_DAY` | 500 | more calls from one payer in a UTC day |
| `TREASURY_DAILY_BUDGET_USD` | 5 | a call whose worst-case Claude cost would pass today's budget |

The daily budget is estimated from token usage with the same per-million-token prices as the agent
(`PRICE_FAST_IN/OUT`, `PRICE_STRONG_IN/OUT`, conservative defaults). Calls still running count toward the limits.
A payment already used for a Claude call cannot buy a second one.

On the agent side: `LLM_TREASURY_MAX_USDC` (default 0.06) and `LLM_TREASURY_MAX_HBAR` (default 3) cap each
payment, and `LLM_BUDGET_USD` still caps the agent's total LLM spend (checked against the largest possible
payment before paying).

## Running it

Env (repo-root `.env`, see `.env.example`):

- treasury: `CLAUDE_ANTHROPIC_KEY`, `TREASURY_ENABLED=1`, `LLM_TREASURY_ACCOUNT_ID`, `TREASURY_ALLOWED_PAYERS`
  (the agent's operator id), optionally `LLM_TREASURY_USDC_TOKEN`; `DATABASE_URL` and `HEDERA_NETWORK` as for the API.
- agent: `LLM_TREASURY_URL=http://127.0.0.1:18795/v1/infer` and the same `LLM_TREASURY_ACCOUNT_ID`.
  The agent no longer needs `CLAUDE_ANTHROPIC_KEY`.
- The treasury account must be a different account from the agent's operator (the agent refuses to pay itself),
  and must be associated with the USDC token if USDC is offered.

```sh
pnpm --filter @qa-init/treasury start     # node apps/treasury/src/server.mjs; creates treasury_calls on start
curl -s 127.0.0.1:18795/health
curl -s 127.0.0.1:18795/v1/stats          # today's calls, income, Claude cost, per tier
```

On the box: install `deploy/qa-treasury.service` (and `qa-treasury-mainnet.service`, port 18796) the same way
`setup-ec2.sh` installs the other units. Both listen on 127.0.0.1 only; never put them behind Caddy. The mainnet
unit starts switched off with no allowed payers until its own account and payer are filled in, and the mainnet
agent unit keeps `LLM_TREASURY_URL` empty until then.

Tests: `cd apps/treasury && node --test "src/*.test.mjs"` (stub facilitator and stub Claude; no network).
