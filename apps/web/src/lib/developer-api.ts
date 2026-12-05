// Developer side of the dashboard: which network, where its API lives, and plain readings of campaign data.
// Kept free of React so it can be unit-tested with `node --test`.

export type Net = "testnet" | "mainnet";

export const NETS: readonly Net[] = ["testnet", "mainnet"];

/** Anything that is not exactly "mainnet" means testnet, so a stray or missing `?net=` never touches real money. */
export function parseNet(value: unknown): Net {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "mainnet" ? "mainnet" : "testnet";
}

const DEFAULT_API: Record<Net, string> = {
  testnet: "https://testnet.35-154-253-246.sslip.io",
  mainnet: "https://api.35-154-253-246.sslip.io",
};

export function apiBase(net: Net): string {
  const fromEnv = net === "mainnet" ? process.env.NEXT_PUBLIC_API_MAINNET : process.env.NEXT_PUBLIC_API_TESTNET;
  return (fromEnv || DEFAULT_API[net]).replace(/\/$/, "");
}

/** Adds `?net=mainnet` to an in-app link. Testnet is the default and stays out of the URL. */
export function withNet(href: string, net: Net): string {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  if (net === "mainnet") params.set("net", "mainnet");
  else params.delete("net");
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
