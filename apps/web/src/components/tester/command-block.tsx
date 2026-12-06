"use client";
import { CopyButton } from "./copy-button";

/** A command to run in a terminal, with a copy button. Used by the Tachi rail, which has no browser wallet yet. */
export function CommandBlock({ command, label = "Copy the command" }: { command: string; label?: string }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <code translate="no" className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-[13px] [overflow-wrap:anywhere]">
        {command}
      </code>
      <CopyButton value={command} label={label} />
    </div>
  );
}
