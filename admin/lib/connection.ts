import { useSyncExternalStore } from 'react';

/**
 * Whose fault is it that nothing comes: the visitor's internet or our server?
 * offline: a request did not get out. server: the portal answered, the backend behind it did not.
 * slow: an answer is late, and so is the smallest page the portal has. When that one comes quickly the
 * internet is fine, and nobody is told that theirs is slow.
 */
export type Connection = 'ok' | 'slow' | 'offline' | 'server';

const LATE_MS = 3_000; // an answer normally takes less than one second
const PROBE_MS = 1_000; // /healthz: no backend, no database, 0.15 s from Lahore
const LINGER_MS = 3_000; // long enough to read the line
const ACTIVE_MS = 10_000;
const RETRY_MS = 3_000;
const MAX_PROBES = 10; // a page that never gets its answer does not ask for ever

let last: Exclude<Connection, 'slow'> = 'ok';
let slow = false;
let pending = 0;
let acted = Date.now();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export const connection = (): Connection => (last !== 'ok' ? last : slow ? 'slow' : 'ok');
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useConnection = (): Connection => useSyncExternalStore(subscribe, connection, () => 'ok');

/** How the last request ended. */
export function tell(c: typeof last): void { if (c !== last) { last = c; changed(); } }
/** Somebody who has clicked nothing for a while is not waiting: the pages also ask for news by themselves. */
export const userActed = (): void => { acted = Date.now(); };

export const beforeRetry = (): Promise<void> => new Promise((done) => setTimeout(done, RETRY_MS));

let probe: Promise<boolean> | undefined;
const internetIsSlow = (): Promise<boolean> => (probe ??= Promise.race([
  fetch('/healthz', { cache: 'no-store' }).then(() => false, () => false), // refused at once is no internet, not a slow one
  new Promise<boolean>((r) => setTimeout(r, PROBE_MS, true)),
]).finally(() => { probe = undefined; }));

/** Passes the answer on. While it is late because of the visitor's internet, connection() says "slow". */
export async function watch<T>(answer: Promise<T>): Promise<T> {
  if (Date.now() - acted > ACTIVE_MS) return answer;
  pending++;
  let open = true;
  let probes = 0;
  const end = () => {
    if (!open) return;
    open = false;
    clearInterval(t);
    // Said once and kept until nothing is waited for any more: one page is several requests, and the line blinked between them.
    if (--pending === 0 && slow) setTimeout(() => { if (!pending) { slow = false; changed(); } }, LINGER_MS);
  };
  const t = setInterval(async () => {
    const late = await internetIsSlow();
    if (open && late && !slow) { slow = true; changed(); }
    if (++probes >= MAX_PROBES) end();
  }, LATE_MS);
  try { return await answer; } finally { end(); }
}

/**
 * A click while the internet is gone used to leave the portal: Next gives up on the first failed try and
 * opens the address in the browser, whose own page says "This site can't be reached". That reads as our
 * server's fault, and the portal is lost. So the next page is asked for until the internet is back.
 */
export function keepAskingForPages(): () => void {
  const real = globalThis.fetch;
  const asking: typeof fetch = async (input, init) => {
    const h = new Headers(init?.headers);
    if (!h.has('RSC') || h.has('Next-Router-Prefetch')) return real(input, init);
    for (;;) {
      try {
        const r = await real(input, init);
        tell('ok');
        return r;
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        tell('offline');
        await beforeRetry();
      }
    }
  };
  globalThis.fetch = asking;
  return () => { if (globalThis.fetch === asking) globalThis.fetch = real; };
}

/** For something that is waited for without a request of ours, such as the next page. Call the result when it is there. */
export function waiting(): () => void {
  let end = () => {};
  void watch(new Promise<void>((r) => { end = r; }));
  return end;
}
