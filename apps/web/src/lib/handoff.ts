// Session handoff: the tester passes the bot check on qa-init's own site, the API creates the session and hands back
// a one-time pass, and the browser goes to the app's /tester page with the pass in the URL fragment (never sent to the
// app's server). No React and no `@/` imports, so it runs under `node --test`.
import { apiBase, type Net } from "./network.ts";

export type HandoffStart = { sessionId: string; pass: string; passExpiresAt: string; appUrl: string };

/** What went wrong, sorted by what the page should point the tester at. */
export type HandoffProblemKind = "bond" | "tachi-address" | "tachi-bond" | "bot" | "unreachable" | "other";

export class HandoffError extends Error {
  status: number;
  code?: string;
  kind: HandoffProblemKind;
  /** The API's own error text, kept as sent. */
  apiError?: string;
  constructor(status: number, kind: HandoffProblemKind, message: string, apiError?: string, code?: string) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.apiError = apiError;
    this.code = code;
  }
}

/** Turns a failed response into a HandoffError with a plain-language message. */
export function handoffError(status: number, body: unknown): HandoffError {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const apiError = typeof b.error === "string" && b.error ? b.error : undefined;
  const code = typeof b.code === "string" && b.code ? b.code : undefined;
  if (status === 0) return new HandoffError(0, "unreachable", "Could not reach the qa-init API. Check your connection and try again.");
  if (code === "TACHI_ADDRESS_REQUIRED")
    return new HandoffError(status, "tachi-address", "This campaign pays on Tachi. Save your Tachi address in the Tachi part of your profile above first.", apiError, code);
  if (code === "TACHI_BOND_REQUIRED")
    return new HandoffError(status, "tachi-bond", "This campaign pays on Tachi, and you have no bond there yet. Stake it with the command in the Tachi part of your profile above.", apiError, code);
  if (status === 402)
    return new HandoffError(status, "bond", "You have no bond yet. Stake the bond in your tester profile above, then start again.", apiError, code);
  if (status === 403 && /bot check/i.test(apiError ?? ""))
    return new HandoffError(status, "bot", "The person check did not go through. It has been reset: wait for it to pass again, then press the button once more.", apiError, code);
  return new HandoffError(status, "other", apiError ?? `The API refused the session (${status}).`, apiError, code);
}

function isHandoffStart(x: unknown): x is HandoffStart {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return typeof o.sessionId === "string" && typeof o.pass === "string" && o.pass.length > 0 && typeof o.appUrl === "string" && typeof o.passExpiresAt === "string";
}

/** Creates the session through the API and returns the one-time pass for the app. */
export async function startHandoff(
  net: Net,
  input: { campaignId: string; testerId: string; testerKey: string; turnstileToken: string },
  timeoutMs = 15_000,
): Promise<HandoffStart> {
  let res: Response;
  try {
    res = await fetch(`${apiBase(net)}/api/tester-sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, handoff: true }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    throw handoffError(0, null);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw handoffError(res.status, body);
  // An API that predates the handoff answers with a token instead of a pass; that token must not reach the app's URL.
  if (!isHandoffStart(body)) throw new HandoffError(res.status, "other", "The API did not return a pass for the app. It may not be updated yet; try again later.");
  return body;
}

/** The app's tester page with the pass in the fragment: `<appUrl>/tester#qa-pass=<pass>`. */
export function handoffUrl(appUrl: string, pass: string): string {
  return `${appUrl.replace(/\/+$/, "")}/tester#qa-pass=${encodeURIComponent(pass)}`;
}
