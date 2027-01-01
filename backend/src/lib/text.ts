/** The first n letters, never half an emoji: Postgres refuses a row that holds half of one. */
export const cut = (s: string, n: number): string => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');

/** What a browser may send and Postgres refuses: a zero character, and half an emoji. */
export const storable = (s: string): string => s.replace(/[\0\p{Surrogate}]/gu, '');
