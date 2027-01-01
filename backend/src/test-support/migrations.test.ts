import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

// The SQL in db/migrations never runs in this suite: the RPCs are JS twins in fake-db.ts. That is
// how bump_message_usage() (0011) shipped failing on every call for six weeks: `returns table(
// merchant_id …)` makes each output column a PL/pgSQL variable, and `on conflict (merchant_id, …)`
// names columns unqualified, so Postgres answered "column reference is ambiguous" (fixed in 0021).
// This checks that one mistake in the text of the migrations; it is no substitute for running a
// new function in a real Postgres before it ships.

const DIR = join(__dirname, '../../../db/migrations');

interface TableFn { name: string; file: string; outCols: string[]; body: string }

/** Every `returns table` PL/pgSQL function, keeping the last definition of each name. */
export function tableFunctions(files: { file: string; sql: string }[]): TableFn[] {
  const last = new Map<string, TableFn>();
  // Arguments may not contain `;` or `$`, so a match cannot run on from an earlier function's body.
  const re = /create\s+(?:or\s+replace\s+)?function\s+([\w.]+)\s*\(([^;$]*?)\)\s*returns\s+table\s*\(([^)]*)\)\s*language\s+plpgsql[^$]*\$\$([\s\S]*?)\$\$/gi;
  for (const { file, sql } of files) {
    for (const m of sql.matchAll(re)) {
      const outCols = m[3]!.split(',').map((c) => c.trim().split(/\s+/)[0]!.toLowerCase()).filter(Boolean);
      last.set(m[1]!.toLowerCase(), { name: m[1]!, file, outCols, body: m[4]! });
    }
  }
  return [...last.values()];
}

/** Output columns named unqualified in an ON CONFLICT target, where PL/pgSQL cannot tell them from its variables. */
export function ambiguousConflictColumns(fn: TableFn): string[] {
  if (/#variable_conflict\s+use_column/i.test(fn.body)) return [];
  const hits = new Set<string>();
  for (const m of fn.body.matchAll(/on\s+conflict\s*\(([^)]*)\)/gi)) {
    for (const col of m[1]!.split(',').map((c) => c.trim().toLowerCase())) if (fn.outCols.includes(col)) hits.add(col);
  }
  return [...hits];
}

const migrations = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((file) => ({ file, sql: readFileSync(join(DIR, file), 'utf8') }));

describe('table-returning PL/pgSQL functions in db/migrations', () => {
  it('finds the functions it is meant to check', () => {
    expect(tableFunctions(migrations).map((f) => f.name).sort()).toEqual(['bump_message_usage', 'create_merchant_for_user', 'pay_website_messages', 'take_website_message']);
  });

  it('the original 0011 definition is recognised as broken', () => {
    const [fn] = tableFunctions(migrations.filter((m) => m.file.startsWith('0011_')));
    expect(fn?.name).toBe('bump_message_usage');
    expect(ambiguousConflictColumns(fn!)).toEqual(['merchant_id']);
  });

  for (const fn of tableFunctions(migrations)) {
    it(`${fn.name} (${fn.file}): no output column is ambiguous in an ON CONFLICT target`, () => {
      expect(ambiguousConflictColumns(fn)).toEqual([]);
    });
  }
});
