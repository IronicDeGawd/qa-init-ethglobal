"use client";
// "Show only campaigns funded by …" on the campaigns list. The account goes in the URL (?developer=0.0.x) so the view
// can be shared, and is remembered per network in this browser so the field is filled in next time.
import { useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { parseAccountId } from "@/lib/developer-api";
import { loadDeveloper, saveDeveloper } from "@/lib/developer-store";
import { withNet, type Net } from "@/lib/network";

export function DeveloperFilter({ net, current, invalid }: { net: Net; current: string | null; invalid: string | null }) {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState(current ?? invalid ?? "");
  const [error, setError] = useState<string | null>(invalid ? "Enter a Hedera account id such as 0.0.1234567." : null);

  // Pre-fill with the account remembered for this network, unless the URL already names one.
  useEffect(() => {
    if (current || invalid) return;
    const saved = loadDeveloper(window.localStorage, net);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setValue(saved);
  }, [current, invalid, net]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const account = parseAccountId(value);
    if (!account) {
      setError("Enter a Hedera account id such as 0.0.1234567.");
      return;
    }
    setError(null);
    saveDeveloper(window.localStorage, net, account);
    router.push(withNet(`/campaigns?developer=${encodeURIComponent(account)}`, net));
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5" noValidate>
      <label htmlFor={id} className="text-sm font-medium">
        Show only campaigns funded by
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={id}
          name="developer"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="0.0.1234567"
          autoComplete="off"
          spellCheck={false}
          inputMode="decimal"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className="min-h-10 w-full min-w-0 rounded-lg border border-line bg-bg px-3 font-mono text-sm sm:w-56"
        />
        <Button type="submit" look="quiet">
          Show my campaigns
        </Button>
        {current ? (
          <Link href={withNet("/campaigns", net)} className="text-sm text-violet underline-offset-2 hover:underline">
            Show every campaign
          </Link>
        ) : null}
      </div>
      {error ? (
        <p id={`${id}-err`} className="text-[13px] text-no">
          {error}
        </p>
      ) : (
        <p className="text-[13px] text-mute">The Hedera account that signed the funding. This browser remembers it for {net}.</p>
      )}
    </form>
  );
}
