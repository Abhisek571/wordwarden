import { describe, expect, it } from 'vitest';
import { MAX_POINTS, measuredReleases, releasePoints, type HistoryRow } from '../scripts/release-points.mjs';

function row(version: string, birkbeck: number, aalto: number, splitVersion?: number): HistoryRow {
  return { version, date: '2026-01-01', ...(splitVersion === undefined ? {} : { splitVersion }), wordwarden: { birkbeck, aalto } };
}

describe('the points of the accuracy history', () => {
  it('are the bigger releases and the newest one', () => {
    const rows = ['v1.0.0', 'v1.0.1', 'v1.1.0', 'v1.1.1', 'v1.1.2'].map((version, index) => row(version, 40 + index, 50));
    const points = releasePoints(rows);
    expect(points.map(({ from }) => from)).toEqual(['v1.0.0', 'v1.1.0', 'v1.1.2']);
    // Changes are from the point before, over the fix releases between them.
    expect(points.map(({ changes }) => changes.birkbeck)).toEqual([null, 2, 2]);
  });

  it('shares one point between bigger releases that scored the same', () => {
    const points = releasePoints([row('v1.0.0', 40, 50), row('v1.1.0', 40, 50), row('v1.2.0', 42, 49)]);
    expect(points.map(({ from, to }) => [from, to])).toEqual([['v1.0.0', 'v1.1.0'], ['v1.2.0', 'v1.2.0']]);
    expect(points[1]?.changes).toEqual({ birkbeck: 2, aalto: -1 });
  });

  it('always shows the newest release, also when it scored the same', () => {
    const points = releasePoints([row('v1.0.0', 40, 50), row('v1.0.1', 40, 50)]);
    expect(points.map(({ from }) => from)).toEqual(['v1.0.0', 'v1.0.1']);
    expect(points[1]?.changes).toEqual({ birkbeck: 0, aalto: 0 });
  });

  it('compares across a change of method through a release that was measured both ways', () => {
    const rows = [row('v1.0.0', 40, 50), row('v1.0.1', 41, 52), row('v1.0.1', 41.4, 52, 2), row('v1.0.2', 50, 53, 2)];
    const points = releasePoints(rows);
    expect(points.map(({ scores }) => scores.birkbeck)).toEqual([40, 50]);
    // 40 to 41 one way and 41.4 to 50 the other; the 0.4 from the change of method is not a gain.
    expect(points[1]?.changes).toEqual({ birkbeck: 9.6, aalto: 3 });
  });

  it('gives no change for the word lists when no release links the two methods', () => {
    const points = releasePoints([row('v1.0.0', 40, 50), row('v1.0.1', 40, 50, 2), row('v1.0.2', 41, 50, 2)]);
    expect(points[1]?.changes).toEqual({ birkbeck: null, aalto: 0 });
  });

  it('keeps the first release and the newest ones when there are too many', () => {
    const rows = Array.from({ length: 20 }, (_, index) => row(`v1.${index}.0`, 40 + index, 50));
    const points = releasePoints(rows);
    expect(points).toHaveLength(MAX_POINTS);
    expect(points[0]?.from).toBe('v1.0.0');
    expect(points.slice(1).map(({ from }) => from)).toEqual(rows.slice(1 - MAX_POINTS).map(({ version }) => version));
    expect(points[1]?.changes.birkbeck).toBe(13);
  });

  it('lists every release once for the table, with its newest scores', () => {
    const releases = measuredReleases([row('v1.0.0', 40, 50), row('v1.1.0', 40, 50), row('v1.1.0', 40.4, 50, 2)]);
    expect(releases.map(({ version, scores }) => [version, scores.birkbeck])).toEqual([['v1.0.0', 40], ['v1.1.0', 40.4]]);
  });
});

describe('the recorded history', () => {
  it('has an unbroken line for every measure', async () => {
    const { readFileSync } = await import('node:fs');
    const { rows } = JSON.parse(readFileSync('docs/accuracy-history.json', 'utf8')) as { rows: HistoryRow[] };
    const breaks = releasePoints(rows).slice(1)
      .flatMap(({ from, changes }) => Object.entries(changes).filter(([, change]) => change === null).map(([key]) => `${from} ${key}`));
    expect(breaks).toEqual([]);
  });
});
