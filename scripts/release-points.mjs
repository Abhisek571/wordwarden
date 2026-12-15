// Turns the rows of docs/accuracy-history.json into the points both history charts draw: the one in the README
// (scripts/accuracy-history.mjs) and the one on the website (scripts/build-website.mjs).

/** More points than this do not fit under the charts; the first release and the newest ones are kept. */
export const MAX_POINTS = 8;
// The benchmarks whose word lists are split (SPLIT_VERSION in benchmark-split.mjs). Their scores from different splits
// cannot be compared; the other benchmarks are not touched by it.
const SPLIT_MEASURES = new Set(['wikipedia', 'birkbeck']);
// Scores have one decimal.
const SAME = 0.05;

/** Rows in a row of one version are one release, measured with more than one split. */
function releasesOf(rows) {
  const releases = [];
  for (const row of rows) {
    const release = releases.at(-1);
    if (release?.version === row.version) release.rows.push(row);
    else releases.push({ version: row.version, date: row.date, rows: [row] });
  }
  return releases;
}

const newestScores = (release) => release.rows.at(-1).wordwarden;

/** How much each score changed, or null when the two releases share no measurement that can be compared. */
function changesBetween(before, after) {
  return Object.fromEntries(Object.entries(newestScores(after)).map(([key, value]) => {
    let previous = newestScores(before)[key];
    let current = value;
    if (SPLIT_MEASURES.has(key)) {
      const shared = after.rows.findLast((row) => before.rows.some(({ splitVersion }) => splitVersion === row.splitVersion));
      current = shared?.wordwarden[key];
      previous = before.rows.find((row) => row.splitVersion === shared?.splitVersion)?.wordwarden[key];
    }
    if (current === undefined || previous === undefined) return [key, null];
    return [key, Math.round((current - previous) * 10) / 10];
  }));
}

/** Every release once, oldest first, with the scores of its newest measurement. */
export function measuredReleases(rows) {
  return releasesOf(rows).map((release) => ({ version: release.version, date: release.date, scores: newestScores(release) }));
}

/** The same over all releases from one to another: a change of split between them is not counted as a change. */
function changesOver(releases, from, to) {
  const steps = releases.slice(from + 1, to + 1).map((release, index) => changesBetween(releases[from + index], release));
  return Object.fromEntries(Object.keys(newestScores(releases[to])).map((key) => {
    const changes = steps.map((step) => step[key] ?? null);
    if (changes.length === 0 || changes.includes(null)) return [key, null];
    return [key, Math.round(changes.reduce((sum, change) => sum + change, 0) * 10) / 10];
  }));
}

const isBigger = ({ version }) => version.endsWith('.0');

/**
 * The points to draw, oldest first: the bigger releases (x.y.0) and the newest one. Bigger releases in a row that
 * scored the same share a point, `from` the first `to` the last of them. `changes` are from the point before; the line
 * of a measure breaks where its change is null.
 */
export function releasePoints(rows) {
  const releases = releasesOf(rows);
  const newest = releases.length - 1;
  const drawn = [];
  for (const [index, release] of releases.entries()) {
    if (index !== 0 && index !== newest && !isBigger(release)) continue;
    const before = drawn.at(-1);
    const unchanged = before !== undefined &&
      Object.values(changesOver(releases, before.last, index)).every((change) => change !== null && Math.abs(change) < SAME);
    if (unchanged && index !== newest) before.last = index;
    else drawn.push({ first: index, last: index });
  }
  const kept = drawn.length <= MAX_POINTS ? drawn : [drawn[0], ...drawn.slice(1 - MAX_POINTS)];
  return kept.map(({ first, last }, index) => ({
    from: releases[first].version, to: releases[last].version, date: releases[first].date,
    scores: newestScores(releases[last]), changes: changesOver(releases, kept[index - 1]?.last ?? last, last),
  }));
}
