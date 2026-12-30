import type { WritingIssue } from './types';

/** Index of the first issue starting beyond the given offset, in document order. */
function firstStartingAfter(sorted: readonly WritingIssue[], offset: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const issue = sorted[middle];
    if (issue !== undefined && issue.range.start <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Index nested ranges so each lookup gives the farthest end among issues starting at or before an offset. */
function indexRangeEnds(issues: readonly WritingIssue[]): (offset: number) => number {
  const sorted = [...issues].sort((left, right) => left.range.start - right.range.start);
  let farthest = -1;
  const ends = sorted.map(({ range }) => {
    farthest = Math.max(farthest, range.end);
    return farthest;
  });
  return (offset) => ends[firstStartingAfter(sorted, offset) - 1] ?? -1;
}

export function issueMatchesText(issue: WritingIssue, text: string): boolean {
  return Number.isInteger(issue.range.start) &&
    Number.isInteger(issue.range.end) &&
    issue.range.start >= 0 &&
    issue.range.end >= issue.range.start &&
    issue.range.end <= text.length &&
    text.slice(issue.range.start, issue.range.end) === issue.originalText;
}

// Rules whose fix is surer than a spelling guess on the same words: "1960's" → "1960s" (the guess was for the "s"),
// "new york" → "New York", "Their's" → "There's", "atall" → "at all", "buyed" → "bought" (the core ranks that one above
// its spelling check too). A spelling guess inside one of them is dropped instead of the rule. Not WrongNegative,
// which the core also ranks above it: on the benchmarks it mostly fired on typos ("untill" → "distill"). Not the
// capitalisation rules or SplitWords: on the typing benchmarks they mostly fire on typos that only look like a name or
// an acronym ("brian", "un"), where the spelling guess is the better fix.
const SPECIFIC_RULES: ReadonlySet<string> = new Set([
  'MassNouns', 'NotablePlaces', 'OpenCompounds', 'PluralDecades', 'RegularIrregulars', 'Theres',
]);

export function excludeIssuesOverlappingSpelling(
  issues: readonly WritingIssue[],
): readonly WritingIssue[] {
  const specificEnd = indexRangeEnds(issues.filter((issue) => (
    issue.category !== 'spelling' && SPECIFIC_RULES.has(issue.ruleId) && issue.replacements.length > 0
  )));
  const candidates = issues.filter(({ category, range }) => (
    category !== 'spelling' || specificEnd(range.start) < range.end
  ));
  const spellingEnd = indexRangeEnds(candidates.filter((issue) => issue.category === 'spelling'));
  return Object.freeze(candidates.filter(({ category, range: { start, end } }) => {
    if (category === 'spelling') return true;
    // An insertion touches both edges of a misspelling. Other ranges can sit next to it.
    return start === end ? spellingEnd(start) < start : spellingEnd(end - 1) <= start;
  }));
}

/** Prefer the most specific actionable range when analyzers report overlaps. */
export function resolveOverlappingIssues(issues: readonly WritingIssue[]): readonly WritingIssue[] {
  const sorted = [...issues].sort((left, right) => {
    const categoryOrder = Number(left.category === 'style') - Number(right.category === 'style');
    if (categoryOrder !== 0) return categoryOrder;
    const sizeOrder = (left.range.end - left.range.start) - (right.range.end - right.range.start);
    if (sizeOrder !== 0) return sizeOrder;
    return left.range.start - right.range.start;
  });
  const kept: WritingIssue[] = [];
  for (const issue of sorted) {
    // Style suggestions come last and can overlap any fix.
    if (issue.category === 'style') {
      kept.push(issue);
      continue;
    }
    // Kept fixes are disjoint, so the last one starting before this end also ends farthest right.
    // Insertions are processed first and can share an offset.
    const { start, end } = issue.range;
    const index = firstStartingAfter(kept, start === end ? start : end - 1);
    const previous = kept[index - 1];
    if (previous === undefined || previous.range.end <= start) kept.splice(index, 0, issue);
  }
  return Object.freeze(kept.sort((left, right) => left.range.start - right.range.start || left.range.end - right.range.end));
}

export function rebaseIssuesAfterReplacement(
  issues: readonly WritingIssue[],
  appliedIssue: WritingIssue,
  replacement: string,
): readonly WritingIssue[] {
  const delta = replacement.length - (appliedIssue.range.end - appliedIssue.range.start);

  return Object.freeze(
    issues.flatMap((issue) => {
      if (issue.id === appliedIssue.id) return [];
      if (issue.range.end <= appliedIssue.range.start) return [issue];
      if (issue.range.start < appliedIssue.range.end) return [];

      return [
        Object.freeze({
          ...issue,
          range: Object.freeze({
            start: issue.range.start + delta,
            end: issue.range.end + delta,
          }),
        }),
      ];
    }),
  );
}
