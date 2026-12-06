"use client";
// Register as a tester (Hedera account id -> EVM address from the mirror node -> POST /api/testers), or save a
// tester id you already have. The key is shown once, here, right after registration.
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui";
import { getTester, isHederaAccountId, lookupEvmAddress, registerTester } from "@/lib/public-api";
import type { Net } from "@/lib/network";
import type { SavedTester } from "@/lib/tester-store";
import { CopyButton } from "./copy-button";

type Save = (t: Omit<SavedTester, "savedAt">) => void;

const INPUT = "min-h-10 w-full min-w-0 rounded-lg border border-line bg-bg px-3 py-2 font-mono text-sm text-text placeholder:text-dim";

export function RegisterForm({ network, onSaved }: { network: Net; onSaved: Save }) {
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState<null | "lookup" | "register">(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const id = account.trim();
    setError(null);
    if (!isHederaAccountId(id)) return setError("That does not look like a Hedera account id. It has the form 0.0.12345.");
    try {
      setBusy("lookup");
      const evm = await lookupEvmAddress(network, id);
      setBusy("register");
      const res = await registerTester(network, id, evm);
      onSaved({ id: res.id, key: res.testerKey, hederaAccountId: id, evmAddress: evm });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-[13px] text-mute">
        Your Hedera account id on {network}
        <span className="flex flex-col gap-2 sm:flex-row">
          <input
            className={INPUT}
            name="hederaAccountId"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0.0.12345"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            aria-describedby="register-hint"
          />
          <Button type="submit" disabled={busy !== null} className="shrink-0">
            {busy === "lookup" ? "Finding your account" : busy === "register" ? "Registering" : "Register as a tester"}
          </Button>
        </span>
      </label>
      <p id="register-hint" className="text-[13px] text-dim">
        Use the account your payouts should go to, for example from HashPack. We look up its EVM address on the public mirror node;
        the escrow pays and bonds by that address. No wallet signature is asked for here.
      </p>
      {error ? (
        <p role="alert" className="rounded-lg border border-[#4a2c2e] bg-[#241a1c] px-3 py-2 font-mono text-[13px] text-no">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function ExistingTesterForm({ network, onSaved }: { network: Net; onSaved: Save }) {
  const [id, setId] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const t = await getTester(network, id.trim());
      onSaved({ id: t.id, key: key.trim() || undefined, hederaAccountId: t.hederaAccountId });
    } catch (err) {
      setError(err instanceof Error && /not found/.test(err.message) ? `No tester ${id.trim()} on ${network}.` : String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
      <label className="flex flex-col gap-1.5 text-[13px] text-mute">
        Tester id
        <input className={INPUT} required autoComplete="off" spellCheck={false} placeholder="t_..." value={id} onChange={(e) => setId(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5 text-[13px] text-mute">
        Tester key, if you have it
        <input className={INPUT} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <Button type="submit" look="quiet" disabled={busy}>
        {busy ? "Checking" : "Save on this device"}
      </Button>
      {error ? (
        <p role="alert" className="font-mono text-[13px] text-no sm:col-span-3">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** The tester key, shown once with a copy button and a plain warning. */
export function KeyOnce({ id, testerKey, onDone }: { id: string; testerKey: string; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[#4b4f8a] bg-[#1c1d33] px-4 py-4" role="region" aria-label="Your tester key">
      <p className="text-sm">
        <b className="font-medium">Save this key now.</b>{" "}
        <span className="text-mute">
          It is shown only this once and the server cannot show it again. You paste it, with your tester id, on an app&apos;s tester page.
          This browser keeps a copy, but clearing site data deletes it.
        </span>
      </p>
      <dl className="grid gap-2 text-sm sm:grid-cols-[6rem_1fr]">
        <dt className="text-mute">Tester id</dt>
        <dd className="font-mono break-all">{id}</dd>
        <dt className="text-mute">Tester key</dt>
        <dd className="font-mono break-all">{testerKey}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={`Tester id: ${id}\nTester key: ${testerKey}`} label="Copy id and key" look="primary" />
        <Button look="quiet" onClick={onDone}>
          I have saved it
        </Button>
      </div>
    </div>
  );
}
