const MAX_LENGTH = 200;

/**
 * A shop's website or social page, tidied: "instagram.com/myshop" becomes
 * "https://instagram.com/myshop". Null means "none" (empty input, allowed); undefined means the
 * value is not a link to a page, and the caller refuses it rather than guess ("@myshop" could be
 * Instagram, TikTok or X). Only http(s) links to a real host name pass: no other scheme, no
 * credentials in the link, no bare IP or localhost.
 */
export function normalizeWebsite(input: unknown): string | null | undefined {
  if (input === null) return null;
  if (typeof input !== 'string') return undefined;
  const raw = input.trim();
  if (!raw) return null;
  if (/\s/.test(raw)) return undefined;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) return undefined;
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    return undefined;
  }
  if (url.username || url.password) return undefined;
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)) return undefined;
  return url.href.length <= MAX_LENGTH ? url.href : undefined;
}
