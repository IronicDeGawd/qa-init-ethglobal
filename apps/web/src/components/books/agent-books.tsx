"use client";
// The agent's books for the Hedera judge: one sentence, four numbers, where the money came from and went, then
// every ledger entry with a HashScan link. Live from the API of the network picked with the shared switch.
import { useNet } from "@/components/net";
import { Card, Explain, HashScanLink, Mono, RailTag, Stat } from "@/components/ui";
import { railOf, txExplorerName, txUrl } from "@/lib/rail";
import {
  agentAccountFromUaid,
  booksSentence,
  describeEntry,
  entryAmount,
  fmtUsd,
  getAgent,
  getCampaigns,
  getLedger,
  getPnl,
  KIND_INFO,
  kindRows,
  margin,
  onlyTeamDemoCampaign,
  type AgentInfo,
  type AgentPnl,
  type Campaign,
  type LedgerEntry,
} from "@/lib/public-api";
import type { Net } from "@/lib/network";
import { ApiDown, Loading, networkNote, useLive } from "./live";

type Books = { pnl: AgentPnl; ledger: LedgerEntry[]; agent: AgentInfo | null; campaigns: Campaign[] | null };

// The P&L and the ledger are the page; the agent info and campaign list only add links and context.
async function loadBooks(network: Net): Promise<Books> {
  const [pnl, ledger, agent, campaigns] = await Promise.all([
    getPnl(network),
    getLedger(network),
    getAgent(network).catch(() => null),
    getCampaigns(network).catch(() => null),
  ]);
  return { pnl, ledger, agent, campaigns };
}

const TONE = { ok: "text-ok", no: "text-no", mute: "text-mute" } as const;

export function AgentBooks() {
  const network = useNet();
  const books = useLive(() => loadBooks(network), network);
  const agentAccount = books.state === "ok" ? agentAccountFromUaid(books.data.agent?.uaid) : null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-medium tracking-tight">Agent books</h1>
          <p className="text-sm text-mute">
            What the verifying agent has earned and spent, read live from its ledger on Hedera {network} ({networkNote(network)}).
          </p>
        </div>
        {agentAccount ? (
          <span className="text-sm text-mute">
            Agent account <HashScanLink network={network} kind="account" id={agentAccount} />
          </span>
        ) : null}
      </header>

      {books.state === "loading" ? (
        <Card>
          <Loading>Loading the agent&apos;s books from the {network} API.</Loading>
        </Card>
      ) : books.state === "error" ? (
        <Card>
          <ApiDown what="the agent's books" network={network} error={books.error} status={books.status} onRetry={books.reload} />
        </Card>
      ) : (
        <BooksBody network={network} books={books.data} />
      )}
    </div>
  );
}

function BooksBody({ network, books }: { network: Net; books: Books }) {
  const { pnl, ledger, agent, campaigns } = books;
  const pct = margin(pnl);
  const rows = kindRows(pnl);
  const demoOnly = network === "mainnet" && campaigns !== null && onlyTeamDemoCampaign(campaigns);

  return (
    <>
      <p className="max-w-4xl text-xl leading-snug tracking-tight text-balance sm:text-[22px]">{booksSentence(pnl, network)}</p>

      {demoOnly ? (
        <Explain title="Where this revenue came from.">
          All mainnet revenue so far came from the team&apos;s own demo campaign (campaign #1), funded with real USDC to run the
          whole flow once on mainnet. No outside developer has paid the agent on mainnet yet. Switch to testnet at the top for
          the longer test history.
        </Explain>
      ) : null}

      <Card>
        <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2 lg:grid-cols-4 [&>*]:bg-panel">
          <Stat label="Revenue" value={fmtUsd(pnl.revenueUsd)} note="fees and slashed bonds" />
          <Stat label="Costs" value={fmtUsd(pnl.costsUsd)} note="model calls and network fees" />
          <Stat label="Profit" value={fmtUsd(pnl.profitUsd)} tone={pnl.profitUsd >= 0 ? "ok" : "no"} note={pct === null ? "no revenue yet" : `${pct}% of revenue`} />
          <Stat
            label="Paid to testers"
            value={fmtUsd(pnl.paidToTestersUsd)}
            note={`${pnl.reportsVerified} ${pnl.reportsVerified === 1 ? "report" : "reports"} checked`}
          />
        </div>
      </Card>

      <Explain title="How the agent makes money.">
        It is a program with its own Hedera account. Developers put a testing budget in an escrow, a contract that holds the
        money until a verdict releases it. The agent charges a fee for every report it checks and 10% on top of each payout,
        and keeps 0.10 USDC of a tester&apos;s bond when a report turns out false. It pays for its own AI model calls and
        network fees. Money paid to testers comes from the developer&apos;s budget and only passes through.
      </Explain>

      <Card title="Where the money came from and went">
        {rows.length === 0 ? (
          <p className="px-4 py-5 text-sm text-mute">Nothing yet. Rows appear here once the agent checks its first report.</p>
        ) : (
          <ul>
            {rows.map((r) => (
              <li key={r.kind} className="grid grid-cols-1 gap-1.5 border-b border-line px-4 py-3 text-sm last:border-b-0 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_auto] sm:items-center sm:gap-4">
                <span className="flex flex-col">
                  <span>{r.label}</span>
                  <span className="text-[13px] text-dim">{r.explain}</span>
                </span>
                {r.group === "passthrough" ? (
                  <span className="text-[13px] text-dim">
                    {r.n} {r.n === 1 ? "payment" : "payments"}, not counted as revenue
                  </span>
                ) : (
                  <span
                    className="h-1.5 overflow-hidden rounded-full bg-line"
                    role="img"
                    aria-label={`${fmtUsd(Math.abs(r.usd))}, ${Math.round(r.share * 100)}% of revenue`}
                  >
                    <i className={"block h-full " + (r.group === "cost" ? "bg-no" : "bg-violet")} style={{ width: `${Math.max(r.share * 100, 1.5)}%` }} />
                  </span>
                )}
                <Mono className={"sm:text-right " + (r.group === "revenue" ? "text-ok" : r.group === "cost" ? "text-no" : "text-mute")}>
                  {r.group === "passthrough" ? fmtUsd(r.usd) : fmtUsd(r.usd, { sign: true })}
                </Mono>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Every entry" aside="newest first">
        {ledger.length === 0 ? (
          <p className="px-4 py-5 text-sm text-mute">
            No entries yet. The first one appears when the agent checks a report: a fee, its model cost and its network fees.
          </p>
        ) : (
          <EntryTable network={network} ledger={ledger} />
        )}
        {agent ? (
          <p className="border-t border-line px-4 py-3 text-[13px] text-dim">
            The agent also posts each entry to its public ledger topic <HashScanLink network={network} kind="topic" id={agent.ledgerTopicId} />.
            Entries with a HashScan link moved money on-chain; model costs are paid off-chain and network fees are summed per report.
          </p>
        ) : null}
      </Card>

      {agent ? <ProofLinks network={network} agent={agent} /> : null}
    </>
  );
}

const COLS = "md:grid-cols-[7.5rem_minmax(0,2.6fr)_minmax(0,1.2fr)_5.5rem_7rem]";

function EntryTable({ network, ledger }: { network: Net; ledger: LedgerEntry[] }) {
  return (
    <div role="table" aria-label="Ledger entries, newest first">
      <div role="row" className={`hidden gap-4 border-b border-line px-4 py-2.5 text-[13px] text-mute md:grid ${COLS}`}>
        <span role="columnheader">When</span>
        <span role="columnheader">What happened</span>
        <span role="columnheader">Other side</span>
        <span role="columnheader" className="text-right">
          Amount
        </span>
        <span role="columnheader" className="text-right">
          Proof
        </span>
      </div>
      {ledger.map((e, i) => {
        const read = describeEntry(e);
        const amount = entryAmount(e);
        return (
          <div role="row" key={`${e.at}-${e.kind}-${i}`} className={`grid grid-cols-1 gap-1 border-b border-line px-4 py-3 text-sm last:border-b-0 md:items-center md:gap-4 ${COLS}`}>
            <span role="cell" className="font-mono text-[13px] text-dim">
              {new Date(e.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
            </span>
            <span role="cell" className="flex flex-col">
              <span>{read.what}</span>
              <span className="text-[13px] text-dim">{KIND_INFO[e.kind]?.label ?? e.kind}</span>
              {/* Only the second rail is tagged: on the books every untagged entry is Hedera. */}
              {railOf(e) === "tachi" ? <RailTag rail="tachi" /> : null}
            </span>
            <span role="cell" className="font-mono text-[13px] text-mute">
              {read.who}
            </span>
            <span role="cell" className={`font-mono md:text-right ${TONE[amount.tone]}`}>
              {amount.text}
            </span>
            <span role="cell" className="text-[13px] md:text-right">
              {e.txId ? (
                <a className="text-violet underline-offset-2 hover:underline" href={txUrl(network, e.txId, e.rail)} target="_blank" rel="noreferrer">
                  {txExplorerName(e.txId, e.rail)}<span className="sr-only">: transaction {e.txId}</span>
                </a>
              ) : (
                <span className="text-dim">{e.kind === "LLM_COST" || e.kind === "COMPUTE_COST" ? "off-chain cost" : "summed fees"}</span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ProofLinks({ network, agent }: { network: Net; agent: AgentInfo }) {
  const items: { label: string; kind: "contract" | "topic"; id?: string; note: string }[] = [
    { label: "Escrow contract", kind: "contract", id: agent.escrowContractId, note: "holds every campaign budget and tester bond" },
    { label: "Verdicts topic", kind: "topic", id: agent.verdictsTopicId, note: "one public message per verdict" },
    { label: "Ledger topic", kind: "topic", id: agent.ledgerTopicId, note: "one public message per entry above" },
    { label: "Agent profile", kind: "topic", id: agent.agentProfileTopicId, note: "the agent's public identity" },
  ];
  return (
    <Card title="Check it yourself on HashScan">
      <ul className="grid grid-cols-1 sm:grid-cols-2">
        {items
          .filter((x) => x.id)
          .map((x) => (
            <li key={x.label} className="flex flex-col gap-0.5 border-b border-line px-4 py-3 text-sm sm:odd:border-r">
              <span>
                {x.label} <HashScanLink network={network} kind={x.kind} id={x.id!} />
              </span>
              <span className="text-[13px] text-dim">{x.note}</span>
            </li>
          ))}
      </ul>
    </Card>
  );
}
