// Postgres store for the treasury's books. `q` is @qa-init/db's query function. Days are UTC days.
const TODAY = "at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";

export function pgStore(q) {
  return {
    /** Today's settled calls by this payer and Claude spend across all calls (settled or not). */
    async usageToday(payer) {
      const r = (await q(`SELECT count(*) FILTER (WHERE payer=$1 AND status='settled')::int AS payer_calls,
        coalesce(sum(llm_cost_usd),0)::float AS llm FROM treasury_calls WHERE ${TODAY}`, [payer])).rows[0];
      return { payerCalls: r.payer_calls, llmCostUsd: r.llm };
    },
    async record(c) {
      await q(`INSERT INTO treasury_calls (payer, tier, model, status, tx_id, asset, amount, price_usd, llm_cost_usd, input_tokens, output_tokens, error)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [c.payer, c.tier, c.model, c.status, c.txId ?? null, c.asset ?? null, c.amount ?? null, c.priceUsd ?? 0, c.llmCostUsd ?? 0,
        c.inputTokens ?? 0, c.outputTokens ?? 0, c.error ?? null]);
    },
    /** Rows of today's totals per tier and status. */
    async todayByTier() {
      return (await q(`SELECT tier, status, count(*)::int AS calls, coalesce(sum(price_usd),0)::float AS income,
        coalesce(sum(llm_cost_usd),0)::float AS llm FROM treasury_calls WHERE ${TODAY} GROUP BY tier, status`)).rows
        .map((r) => ({ tier: r.tier, status: r.status, calls: r.calls, incomeUsd: r.income, llmCostUsd: r.llm }));
    },
  };
}
