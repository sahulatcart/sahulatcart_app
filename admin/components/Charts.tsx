'use client';
import { useState, type KeyboardEvent } from 'react';

/**
 * The portal's charts, in plain HTML, CSS and one small SVG: no chart library (house rule).
 * Colours come from tokens in globals.css (`--chart-*`), with a value for the light and the dark
 * theme. The three outcome colours were run through a colour-blindness check as a set, in both
 * themes; do not swap one of them alone.
 *
 * Rules these components keep, so a new chart should too:
 *  - a colour never carries a meaning alone: every part has its name and number in text beside it;
 *  - bars are at most 24px thick, square at the baseline and 4px round at the data end, with a 2px
 *    gap between stacked parts;
 *  - pointing at a mark shows its numbers, and the same numbers are on the page as text (a legend
 *    with counts, a figure at the end of a bar, or the page's table).
 */

export interface Series { key: string; name: string; color: string }
export interface Part extends Series { value: number; hint?: string }

const num = (n: number) => n.toLocaleString('en-PK');

/** Clean axis steps from 0 to at least `max`: whole numbers, at most five lines. */
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const step = raw <= 1 ? 1 : [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const ticks = [0];
  while (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

/** One whole split into a few named parts, with the parts listed beside it as name, count and share. */
export function Donut({ parts, unit, label, empty }: { parts: Part[]; unit: string; label: string; empty: string }) {
  const [on, setOn] = useState<string | null>(null);
  const total = parts.reduce((n, p) => n + p.value, 0);
  if (!total) return <div className="hint">{empty}</div>;
  const share = (v: number) => Math.round((v / total) * 100);
  const R = 42;
  const C = 2 * Math.PI * R;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 1.6 : 0;
  const active = parts.find((p) => p.key === on);
  let before = 0;
  return (
    <div className="donut-wrap">
      <svg className="donut" viewBox="0 0 120 120" role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${p.value} (${share(p.value)}%)`).join(', ')}`}>
        {parts.map((p) => {
          if (!p.value) return null;
          const len = (p.value / total) * C;
          const dash = Math.max(0.6, len - gap);
          const at = before;
          before += len;
          return (
            <circle key={p.key} cx="60" cy="60" r={R} fill="none" strokeWidth="16" transform="rotate(-90 60 60)"
              className={on && on !== p.key ? 'dim' : undefined} style={{ stroke: `var(${p.color})` }}
              strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-(at + gap / 2)}
              onPointerEnter={() => setOn(p.key)} onPointerLeave={() => setOn(null)} />
          );
        })}
        <text x="60" y="60" textAnchor="middle" className="donut-n">{num(active ? active.value : total)}</text>
        <text x="60" y="74" textAnchor="middle" className="donut-k">{active ? `${share(active.value)}%` : unit}</text>
      </svg>
      <ul className="donut-legend">
        {parts.map((p) => (
          <li key={p.key} className={on === p.key ? 'on' : undefined} onPointerEnter={() => setOn(p.key)} onPointerLeave={() => setOn(null)}>
            <span className="sw" style={{ background: `var(${p.color})` }} aria-hidden />
            <span className="donut-name"><span className="strong">{p.name}</span>{p.hint && <span className="hint block">{p.hint}</span>}</span>
            <span className="num strong">{num(p.value)}</span>
            <span className="num muted pct">{share(p.value)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface ColumnRow { key: string; tick: string; title: string; values: number[] }

/**
 * Columns over time, one per day or week; several series stack. Pointing at a column shows its
 * numbers. The plot is one tab stop: the left and right arrow keys step through the columns and a
 * screen reader hears each one, so a keyboard user is not sent through thirty buttons.
 */
export function ColumnChart({ label, rows, series, fmt = num, tickFmt = fmt, empty }: { label: string; rows: ColumnRow[]; series: Series[]; fmt?: (n: number) => string; tickFmt?: (n: number) => string; empty: string }) {
  const [on, setOn] = useState<number | null>(null);
  const totals = rows.map((r) => r.values.reduce((a, b) => a + b, 0));
  if (totals.every((t) => t === 0)) return <div className="hint">{empty}</div>;
  const ticks = axisTicks(Math.max(...totals));
  const top = ticks[ticks.length - 1]!;
  const every = Math.ceil(rows.length / 7);
  const say = (i: number) => `${rows[i]!.title}: ${series.map((s, k) => `${series.length > 1 ? `${s.name} ` : ''}${fmt(rows[i]!.values[k] ?? 0)}`).join(', ')}`;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = rows.length - 1;
    const to = e.key === 'ArrowRight' ? Math.min(last, (on ?? -1) + 1) : e.key === 'ArrowLeft' ? Math.max(0, (on ?? rows.length) - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (e.key === 'Escape') setOn(null);
    if (to === null) return;
    e.preventDefault();
    setOn(to);
  };
  return (
    <div className="chart">
      <div className="chart-y" aria-hidden>{[...ticks].reverse().map((t) => <span key={t}>{tickFmt(t)}</span>)}</div>
      <div className="chart-plot" tabIndex={0} role="group" aria-label={`${label}. Press the left and right arrow keys to read each bar.`} onKeyDown={onKey} onBlur={() => setOn(null)}>
        <div className="chart-grid" aria-hidden>{ticks.map((t) => <i key={t} style={{ bottom: `${(t / top) * 100}%` }} />)}</div>
        <div className="chart-cols" aria-hidden>
          {rows.map((r, i) => {
            const h = (totals[i]! / top) * 100;
            return (
              <div key={r.key} className={on === i ? 'chart-col on' : 'chart-col'} onPointerEnter={() => setOn(i)} onPointerLeave={() => setOn(null)} onClick={() => setOn(i)}>
                <span className="chart-stack" style={{ height: `${h}%` }}>
                  {series.map((s, k) => (r.values[k] ?? 0) > 0 && <span key={s.key} className="chart-seg" style={{ flexGrow: r.values[k], background: `var(${s.color})` }} />)}
                </span>
                {on === i && (
                  <span className={`chart-tip ${i < rows.length / 2 ? 'from-left' : 'from-right'}`} style={{ bottom: `calc(${h}% + 8px)` }}>
                    <span className="tip-title">{r.title}</span>
                    {series.map((s, k) => <span key={s.key} className="tip-row"><i style={{ background: `var(${s.color})` }} /><b>{fmt(r.values[k] ?? 0)}</b>{series.length > 1 && <span>{s.name}</span>}</span>)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <span className="sr-only" aria-live="polite">{on === null ? '' : say(on)}</span>
      </div>
      <div className="chart-x" aria-hidden>{rows.map((r, i) => <span key={r.key}>{(rows.length - 1 - i) % every === 0 ? r.tick : ''}</span>)}</div>
    </div>
  );
}

/** A legend for a chart with two or more series: a swatch and the name, in the series' order. */
export function Legend({ series }: { series: Series[] }) {
  return <div className="legend">{series.map((s) => <span key={s.key}><span className="sw" style={{ background: `var(${s.color})` }} aria-hidden />{s.name}</span>)}</div>;
}

/** Named things ranked by one number, largest first, the number printed at the end of each bar. */
export function RankedBars({ rows, fmt, label, empty }: { rows: { key: string; name: string; sub?: string; value: number }[]; fmt: (n: number) => string; label: string; empty: string }) {
  if (!rows.length) return <div className="hint">{empty}</div>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className="rank" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <div className="rank-name"><span className="strong">{r.name}</span>{r.sub && <span className="hint">{r.sub}</span>}</div>
          <div className="rank-bar"><span style={{ width: `calc((100% - 104px) * ${r.value / max})` }} aria-hidden /><b className="num">{fmt(r.value)}</b></div>
        </li>
      ))}
    </ol>
  );
}
