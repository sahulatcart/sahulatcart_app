import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const signOutThere = vi.fn<() => Promise<unknown>>();
vi.mock('./supabase', () => ({ accessToken: async () => 'jwt', getSupabase: async () => ({ auth: { signOut: signOutThere } }) }));
import { signOut } from './api';

let stored: Record<string, string>;
beforeEach(() => {
  vi.useFakeTimers();
  stored = { sk_auth: 'login', sk_theme: 'dark' };
  vi.stubGlobal('localStorage', { removeItem: (k: string) => { delete stored[k]; } });
  signOutThere.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

// supabase-js keeps the login in each of the last three, so "Log out" only looked as if it had worked.
it.each([
  ['the login service answers', async () => ({ error: null })],
  ['it refuses', async () => ({ error: new Error('500') })],
  ['there is no internet', async () => { throw new TypeError('Failed to fetch'); }],
  ['nothing ever comes back', () => new Promise(() => {})],
])('logging out forgets the login on this device when %s', async (_case, there) => {
  signOutThere.mockImplementation(there);
  const order: string[] = [];
  const out = signOut(async () => { order.push(`first, with ${stored.sk_auth}`); throw new Error('no push here'); });
  await vi.advanceTimersByTimeAsync(5_000);
  await out;
  expect(order).toEqual(['first, with login']);
  expect(signOutThere).toHaveBeenCalledOnce();
  expect(stored).toEqual({ sk_theme: 'dark' });
});
