"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

/** Copies `value` to the clipboard and says so for two seconds. */
export function CopyButton({ value, label, look = "quiet" }: { value: string; label: string; look?: "primary" | "quiet" }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("done");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <Button look={look} onClick={copy} aria-live="polite" className="shrink-0">
      {state === "done" ? "Copied" : state === "failed" ? "Copy failed, select it by hand" : label}
    </Button>
  );
}
