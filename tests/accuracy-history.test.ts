// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Row = Readonly<{ version: string; splitVersion?: number; wordwarden: Readonly<Record<string, number>> }>;

const script = fileURLToPath(new URL('../scripts/accuracy-history.mjs', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
let folder = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'wordwarden-history-'));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function row(name: string, value: number, splitVersion?: number): Row & Readonly<{ date: string }> {
  return {
    version: name, date: '2026-01-01', ...(splitVersion === undefined ? {} : { splitVersion }),
    wordwarden: { birkbeck: value, wikipedia: value + 30, aalto: value + 10 },
  };
}

function draw(rows: readonly Row[], report?: Readonly<{ value: number; splitVersion?: number; partial?: boolean }>): Readonly<{ rows: readonly Row[]; svg: string }> {
  const history = join(folder, 'history.json');
  const out = join(folder, 'history.svg');
  const reportPath = join(folder, 'report.json');
  writeFileSync(history, JSON.stringify({ rows }));
  const set = (topOnePct: number) => ({ holdout: { topOnePct } });
  if (report !== undefined) {
    writeFileSync(reportPath, JSON.stringify({
      ...(report.splitVersion === undefined ? {} : { scoring: { splitVersion: report.splitVersion, partial: report.partial } }),
      birkbeck: set(report.value), wikipedia: set(report.value + 30), aalto: set(report.value + 10),
    }));
  }
  execFileSync(process.execPath, [script, report === undefined ? '' : reportPath, history, out], { stdio: 'pipe' });
  return { rows: (JSON.parse(readFileSync(history, 'utf8')) as { rows: Row[] }).rows, svg: readFileSync(out, 'utf8') };
}

function changeOf(svg: string, name: string): string | undefined {
  const label = svg.split('\n').findIndex((line) => line.includes(`>${name}</text>`));
  return /\(([^)]+)\)/u.exec(svg.split('\n')[label - 1] ?? '')?.[1];
}

describe('accuracy history', () => {
  it('keeps the old-method row of a release that is measured again with the new one', () => {
    const { rows } = draw([row(`v${version}`, 40)], { value: 44, splitVersion: 2 });
    expect(rows.map((entry) => [entry.version, entry.splitVersion, entry.wordwarden.birkbeck]))
      .toEqual([[`v${version}`, undefined, 40], [`v${version}`, 2, 44]]);
  });

  it('replaces the row of a release measured again with the same method', () => {
    const { rows } = draw([row('v1.0.0', 30), row(`v${version}`, 40, 2)], { value: 44, splitVersion: 2 });
    expect(rows.map((entry) => entry.wordwarden.birkbeck)).toEqual([30, 44]);
  });

  it('breaks only the lines the method changed, says where, and gives no change across it', () => {
    const { svg } = draw([row('v1.0.0', 40), row('v1.1.0', 41), row('v1.2.0', 50, 2)]);
    expect(svg).toContain('word lists split anew');
    expect(changeOf(svg, 'Children and students (Birkbeck)')).toBeUndefined();
    expect(changeOf(svg, 'Wikipedia edits')).toBeUndefined();
    expect(changeOf(svg, 'Typing test slips (Aalto)')).toBe('+9.0');
    // Two points before the change make one line each; the typing line runs through all three.
    const lines = [...svg.matchAll(/<path d="(M[^"]+)" fill="none" stroke="([^"]+)" stroke-width="2.25"/gu)];
    expect(lines.map(([, path]) => path?.match(/[ML]/gu)?.length).sort()).toEqual([2, 2, 3]);
  });

  it('joins the lines through a release measured with both methods', () => {
    const { svg } = draw([row('v1.0.0', 40), row('v1.1.0', 41), row('v1.1.0', 41.4, 2), row('v1.2.0', 50, 2)]);
    expect(svg).not.toContain('split anew');
    expect(changeOf(svg, 'Children and students (Birkbeck)')).toBe('+8.6');
    const lines = [...svg.matchAll(/<path d="(M[^"]+)" fill="none" stroke="[^"]+" stroke-width="2.25"/gu)];
    expect(lines.map(([, path]) => path?.match(/[ML]/gu)?.length)).toEqual([3, 3, 3]);
  });

  it('compares again between two releases measured with the new method', () => {
    const { svg } = draw([row('v1.0.0', 40), row('v1.1.0', 50, 2), row('v1.2.0', 52, 2)]);
    expect(changeOf(svg, 'Children and students (Birkbeck)')).toBe('+2.0');
  });

  it('never joins points across a change of method, even when an old method comes back', () => {
    const { svg } = draw([row('v1.0.0', 40, 2), row('v1.1.0', 41), row('v1.2.0', 42, 2)]);
    expect(changeOf(svg, 'Children and students (Birkbeck)')).toBeUndefined();
    const lines = [...svg.matchAll(/<path d="(M[^"]+)" fill="none" stroke="[^"]+" stroke-width="2.25"/gu)];
    // Only the typing line joins its three points; the two word-list lines are single points.
    expect(lines.map(([, path]) => path?.match(/[ML]/gu)?.length)).toEqual([3]);
  });

  it('refuses a report from a run with datasets missing', () => {
    expect(() => draw([row('v1.0.0', 40)], { value: 44, splitVersion: 2, partial: true })).toThrow(/datasets missing/u);
  });

  it('draws a history without a change of method as before', () => {
    const { svg } = draw([row('v1.0.0', 40), row('v1.1.0', 41)]);
    expect(svg).not.toContain('split anew');
    expect(changeOf(svg, 'Children and students (Birkbeck)')).toBe('+1.0');
  });
});
