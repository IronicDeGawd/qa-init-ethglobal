export interface QaInitOptions {
  /** qa-init API base URL, e.g. https://testnet.35-154-253-246.sslip.io */
  apiUrl: string;
  /** The campaign this app is tested under (from the qa-init dashboard). */
  campaignId: string;
  /** Cloudflare Turnstile site key, used only with inAppSignIn. Defaults to Cloudflare's always-pass test key. */
  turnstileSiteKey?: string;
  /** Path of the tester page. Default "/tester". */
  testerPath?: string;
  /** qa-init's tester page, where testers register, stake the bond and start sessions; linked from /tester. */
  testerHomeUrl?: string;
  /**
   * Default false: testers start sessions on qa-init's site, which sends them to /tester#qa-pass=… and the package
   * redeems the pass. true: the old sign-in form (tester ID, key, Turnstile) on your own /tester page.
   */
  inAppSignIn?: boolean;
  /** Path to open after sign-in when the URL has no ?return=. Default "/". */
  returnTo?: string;
}

export interface QaInitHandle {
  /** True while this tab has an active tester session. */
  readonly active: boolean;
  /** Stops recording and removes the package's UI (does not end the session on the server). */
  destroy(): void;
}

export interface ActiveSession {
  sessionId: string;
  campaignId: string;
  expiresAt: string;
  startedAt: number;
  reportsUsed: number;
}

/** Call once per page. Safe to call again: returns the running instance. */
export function init(options: QaInitOptions): QaInitHandle;
/** The active tester session in this tab, if any. The session token is not exposed. */
export function getSession(campaignId?: string): ActiveSession | null;
export const DEFAULTS: Required<Omit<QaInitOptions, 'apiUrl' | 'campaignId' | 'testerHomeUrl'>> & { testerHomeUrl?: string };
