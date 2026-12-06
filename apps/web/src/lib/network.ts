// The one place that knows about the two Hedera networks: which one is picked, where its API lives, what it means
// in plain words, and how links carry it. No React and no `@/` imports, so it runs under `node --test`.
//
// The choice lives in the URL as `?net=testnet|mainnet` so a link always opens the network it was copied on. The
// proxy (src/proxy.ts) adds the parameter to any page opened without it, from the remembered choice (a cookie the
// app shell writes) or the default. Testnet is the default: it is play money, so nobody spends anything by accident.

export type Net = "testnet" | "mainnet";

export const NETS: readonly Net[] = ["testnet", "mainnet"];

/** The cookie that remembers the last network a visitor looked at. */
export const NET_COOKIE = "qa-init-net";
const NET_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** "testnet" or "mainnet" exactly (first value if repeated), otherwise null. */
export function readNet(value: unknown): Net | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "testnet" || v === "mainnet" ? v : null;
}

// Next.js inlines NEXT_PUBLIC_* only for literal `process.env.NAME` reads, so each one is spelled out.
/** The network for a visitor who has not picked one: `NEXT_PUBLIC_DEFAULT_NET` when it is valid, otherwise testnet. */
export function defaultNet(fromEnv: string | undefined = process.env.NEXT_PUBLIC_DEFAULT_NET): Net {
  return readNet(fromEnv?.trim()) ?? "testnet";
}

/** The network a URL value stands for. Missing or unknown values fall back to the default, never to mainnet by accident. */
export function parseNet(value: unknown, fallback: Net = defaultNet()): Net {
  return readNet(value) ?? fallback;
}

/** Which network to show: the URL wins, then the remembered choice, then the default. */
export function resolveNet(urlValue: unknown, remembered: unknown, fallback: Net = defaultNet()): Net {
  return readNet(urlValue) ?? readNet(remembered) ?? fallback;
}

/** The other network, for "look on mainnet instead" links. */
export const otherNet = (net: Net): Net => (net === "mainnet" ? "testnet" : "mainnet");

/**
 * Puts `?net=` on an in-app link, keeping its other query values and its #fragment. The network is always written
 * out, testnet included, so a shared link means the same thing whatever the reader picked before.
 */
export function withNet(href: string, net: Net): string {
  const hashAt = href.indexOf("#");
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const rest = hashAt === -1 ? href : href.slice(0, hashAt);
  const [path, query = ""] = rest.split("?");
  const params = new URLSearchParams(query);
  params.set("net", net);
  return `${path || "/"}?${params.toString()}${hash}`;
}

/** The `document.cookie` assignment that remembers a choice for a year, for the whole site. */
export function netCookie(net: Net, secure = false): string {
  return `${NET_COOKIE}=${net}; Path=/; Max-Age=${NET_COOKIE_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** The value of the network cookie in a `document.cookie` string, or null when it is missing or unknown. */
export function netFromCookieHeader(cookie: string | null | undefined): Net | null {
  for (const part of (cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === NET_COOKIE) return readNet(value.join("="));
  }
  return null;
}

// ---------------------------------------------------------------- what each network is

// `escrow` is the CampaignEscrow contract from contracts/deployments/<net>.json, for static links such as the landing
// footer. Screens that move money read it live from GET /api/agent instead.
export const NET_INFO: Record<Net, { label: string; meaning: string; chainId: number; hashscan: string; mirror: string; escrow: string }> = {
  testnet: {
    label: "Testnet",
    meaning: "Test network: play money, nothing here costs anything",
    chainId: 296,
    hashscan: "https://hashscan.io/testnet",
    mirror: "https://testnet.mirrornode.hedera.com",
    escrow: "0.0.11741687",
  },
  mainnet: {
    label: "Mainnet",
    meaning: "Main network: real USDC and HBAR",
    chainId: 295,
    hashscan: "https://hashscan.io/mainnet",
    mirror: "https://mainnet-public.mirrornode.hedera.com",
    escrow: "0.0.10978020",
  },
};

/** The mirror node's REST base for one network. */
export const mirrorApi = (net: Net) => `${NET_INFO[net].mirror}/api/v1`;

export type HashScanKind = "transaction" | "account" | "contract" | "topic" | "token";

/** A HashScan page on the given network. */
export function hashscanUrl(net: Net, kind: HashScanKind, id: string): string {
  return `${NET_INFO[net].hashscan}/${kind}/${encodeURIComponent(id.trim())}`;
}

// ---------------------------------------------------------------- where the qa-init API lives

const DEFAULT_API: Record<Net, string> = {
  testnet: "https://testnet.35-154-253-246.sslip.io",
  mainnet: "https://api.35-154-253-246.sslip.io",
};

/** The qa-init API for one network, without a trailing slash. `NEXT_PUBLIC_API_TESTNET` / `_MAINNET` override it. */
export function apiBase(net: Net): string {
  const fromEnv = net === "mainnet" ? process.env.NEXT_PUBLIC_API_MAINNET : process.env.NEXT_PUBLIC_API_TESTNET;
  return (fromEnv || DEFAULT_API[net]).replace(/\/$/, "");
}
