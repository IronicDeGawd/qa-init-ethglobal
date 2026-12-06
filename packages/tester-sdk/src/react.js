// React wrapper: put <QaInit apiUrl campaignId /> once in your root layout (a client component).
// It renders nothing itself; the package draws its own UI in a shadow root.
import { useEffect } from 'react';
import { init } from './index.js';

export function QaInit({ apiUrl, campaignId, turnstileSiteKey, testerPath, testerHomeUrl, returnTo, inAppSignIn }) {
  useEffect(() => {
    const handle = init({ apiUrl, campaignId, turnstileSiteKey, testerPath, testerHomeUrl, returnTo, inAppSignIn });
    return () => handle.destroy();
  }, [apiUrl, campaignId, turnstileSiteKey, testerPath, testerHomeUrl, returnTo, inAppSignIn]);
  return null;
}

export { init, getSession } from './index.js';
