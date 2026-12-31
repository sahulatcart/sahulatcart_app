// shortcut: in memory, so a restart forgets it and it holds for one backend instance only; move it to
// Postgres together with the other in-process counters (CLAUDE.md, "Inbound message pipeline").
const counts = new Map<string, { n: number; until: number }>();

/** How often this key was counted in its current period. */
export function countOf(key: string): number {
  const c = counts.get(key);
  return c && c.until >= Date.now() ? c.n : 0;
}

/** Counts one more under this key; true once that is over the limit. The period starts at the first count. */
export function tooMany(key: string, limit: number, ms: number): boolean {
  const now = Date.now();
  if (counts.size > 10_000) for (const [k, v] of counts) if (v.until < now) counts.delete(k);
  const c = counts.get(key);
  if (!c || c.until < now) counts.set(key, { n: 1, until: now + ms });
  else c.n += 1;
  return countOf(key) > limit;
}
