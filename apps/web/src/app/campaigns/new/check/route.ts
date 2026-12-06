// Install check for the new-campaign form: does the developer's app answer at /tester with the qa-init page?
// Runs on the server because the developer's app will not send CORS headers to the browser. It only ever fetches
// `<public app>/tester`, refuses private addresses, follows no redirect except the same host's `/tester` ->
// `/tester/`, and returns a sentence, never the page.
import { lookup } from "node:dns/promises";
import { isPrivateAddress, normaliseAppUrl, readInstallCheck, type InstallCheck } from "@/lib/developer-api";

const MAX_BYTES = 200_000;

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { appUrl?: unknown } | null;
  const appUrl = typeof body?.appUrl === "string" ? normaliseAppUrl(body.appUrl) : null;
  if (!appUrl) return Response.json({ state: "unreachable", message: "Enter the full address of your app, starting with https://." } satisfies InstallCheck);

  const url = new URL(`${appUrl}/tester`);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) {
    return Response.json({ state: "unreachable", message: `Could not find ${host}. Check the address for typos.` } satisfies InstallCheck);
  }
  if (host === "localhost" || addresses.some((a) => isPrivateAddress(a.address))) {
    return Response.json({
      state: "unreachable",
      message: "This address points to a private or local machine. Testers and the agent need a public address, so deploy the app first.",
    } satisfies InstallCheck);
  }

  try {
    const get = (u: URL) => fetch(u, { redirect: "manual", signal: AbortSignal.timeout(6000), headers: { accept: "text/html" }, cache: "no-store" });
    let res = await get(url);
    // Static file hosts answer /tester with a redirect to /tester/. Follow that one hop on the same host, nothing else.
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      const next = new URL(location, url);
      if (next.origin === url.origin && next.pathname === "/tester/" && !next.search) {
        await res.body?.cancel().catch(() => {});
        res = await get(next);
      }
    }
    const text = res.body ? await readCapped(res.body) : "";
    return Response.json(readInstallCheck(res.status, text, res.headers.get("location")));
  } catch {
    return Response.json(readInstallCheck(null, ""));
  }
}

async function readCapped(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    out += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return out;
}
