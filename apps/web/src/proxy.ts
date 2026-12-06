// Every page shows one network, named in the URL as ?net=testnet|mainnet so links can be shared. A page opened
// without it (or with a value that is not a network) is sent to the same address with the network the visitor
// last looked at, or the default (testnet unless NEXT_PUBLIC_DEFAULT_NET says otherwise). The app shell writes
// that remembered choice into the cookie; see src/components/net.tsx.
import { NextResponse, type NextRequest } from "next/server";
import { NET_COOKIE, readNet, resolveNet } from "@/lib/network";

export function proxy(request: NextRequest) {
  // Only page views; the install check is a POST and must never be redirected.
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();
  const url = request.nextUrl;
  if (readNet(url.searchParams.get("net"))) return NextResponse.next();
  const to = url.clone();
  to.searchParams.set("net", resolveNet(null, request.cookies.get(NET_COOKIE)?.value));
  return NextResponse.redirect(to, 307);
}

export const config = {
  matcher: ["/", "/books", "/test", "/campaigns/:path*"],
};
