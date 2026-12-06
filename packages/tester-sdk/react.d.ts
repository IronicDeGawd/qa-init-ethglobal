import type { QaInitOptions } from './index';

/** Mount once in the root layout. Renders nothing; the package draws its own UI. */
export function QaInit(props: QaInitOptions): null;
export { init, getSession } from './index';
export type { QaInitOptions, QaInitHandle, ActiveSession } from './index';
