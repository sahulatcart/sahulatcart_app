/** Display helpers shared by the merchant dashboard and the console. */

/** WhatsApp ids are digits only ("923004561230"); people read "+92 300 4561230". */
export function phone(p: string | null | undefined): string {
  const d = String(p ?? '').replace(/\D/g, '');
  if (!d) return '—';
  if (d.startsWith('92') && d.length === 12) return `+92 ${d.slice(2, 5)} ${d.slice(5)}`;
  return `+${d}`;
}

/**
 * The value for a number box: zero (or nothing) is an empty box, so the grey placeholder shows and
 * typing replaces it. A real "0" in the box does not go away: typing 200 after it reads "0200",
 * because React leaves a number box alone while its text still parses to the number in state.
 */
export const numBox = (n: number | null | undefined): number | '' => (n ? n : '');

/** A stored picture through the portal's own address (lib/relay.ts): some mobile networks cannot reach supabase.co. */
export const fileUrl = (url: string): string => url.replace(/^https:\/\/[^/]+\.supabase\.co\/storage\//, '/sb/storage/');

/** Paisa as a short rupee figure for a chart axis: "Rs 500", "Rs 12k", "Rs 1.5 lakh", "Rs 2 crore". */
export function rsShort(paisa: number): string {
  const r = Math.round((paisa ?? 0) / 100);
  const cut = (n: number) => String(Math.round(n * 10) / 10);
  if (r >= 10_000_000) return `Rs ${cut(r / 10_000_000)} crore`;
  if (r >= 100_000) return `Rs ${cut(r / 100_000)} lakh`;
  if (r >= 1000) return `Rs ${cut(r / 1000)}k`;
  return `Rs ${r}`;
}

/** "4 min ago", "3 h ago", "2 days ago"; older than a week, the date. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) { const d = Math.floor(s / 86_400); return `${d} day${d === 1 ? '' : 's'} ago`; }
  return day(iso);
}

/** A date with no clock time ("08 Nov"), in Pakistan time: billing periods are days, not minutes. */
export function day(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short' });
}
