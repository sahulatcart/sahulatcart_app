// shortcut: in memory, so a restart forgets it and it holds for one backend instance only; move it to
// Postgres together with the other in-process counters (CLAUDE.md, "Inbound message pipeline").
const counts = new Map<string, { n: number; until: number }>();

/**
 * What to count an internet address as. A home or a phone has a whole block of IPv6 addresses and can use a new
 * one for every request, so there the block (/64) is counted.
 */
export function addressOf(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip; // IPv4, also when written as ::ffff:1.2.3.4
  const [head = '', tail] = ip.split('::');
  const parts = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (parts.length + end.length < 8) parts.push('0');
    parts.push(...end);
  }
  return parts.slice(0, 4).map((p) => p.toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

/** Counts one more under this key; true once that is over the limit. The period starts at the first count. */
export function tooMany(key: string, limit: number, ms: number): boolean {
  const now = Date.now();
  if (counts.size > 10_000) for (const [k, v] of counts) if (v.until < now) counts.delete(k);
  const c = counts.get(key);
  if (!c || c.until < now) { counts.set(key, { n: 1, until: now + ms }); return limit < 1; }
  return ++c.n > limit;
}
