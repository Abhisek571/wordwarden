// Reads the tuning cases the benchmark writes (WORDWARDEN_BENCHMARK_RANK_CASES). Everything fitted on misspellings reads
// them from this one file, because it already leaves out every word that is scored in a holdout half or in Holbrook.
import { readFileSync } from 'node:fs';

/** Every case: { set, misspelling, targets, candidates }. */
export function readRankCases(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/u).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

/** Each [misspelling, right word] once, in lower case. A case with several right words counts for the first. */
export function tunePairs(cases) {
  const pairs = new Map();
  for (const { misspelling, targets: [target] } of cases) {
    const typed = misspelling.toLocaleLowerCase('en');
    if (target !== undefined && typed !== target) pairs.set(`${typed}\t${target}`, [typed, target]);
  }
  return [...pairs.values()];
}
