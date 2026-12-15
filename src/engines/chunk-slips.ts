// How likely a word was typed as a misspelling, by the runs of up to three letters people swap: "tion" for "shun" is
// one common slip, not four rare ones. The way of scoring is Brill and Moore's (2000); the table is learned by
// scripts/chunk-slips.mjs. This file imports nothing, so that script can use it as it is.

export const MAX_CHUNK = 3;
/** The lowest score, in powers of two. */
export const LEAST_LIKELY = -80;
// Words with other characters than these ("a lot", "café") cannot be compared; they get a middling score.
const COMPARABLE = /^[a-z'-]+$/u;
const NOT_COMPARED = -40;
// For chunks the table has no row for.
const UNSEEN_KEPT = Math.log2(0.9);
const UNSEEN_SLIP = Math.log2(1e-4);

/** For one chunk of a right word: the log2 chance of each way it was typed, and the chance of any other way. */
export type SlipRow = Readonly<{ other: number; typed: ReadonlyMap<string, number> }>;
export type SlipTable = ReadonlyMap<string, SlipRow>;

/** One way to go on from a place in the typed word: from, to, and its log2 chance. */
type Steps = readonly number[];

/**
 * Reads the table: one line per chunk of a right word, with the chance of any other way it was typed, then each way
 * seen and its chance, all separated by spaces. Chances are −10 × log2; an empty chunk is a letter added or left out.
 */
export function parseSlipTable(text: string): SlipTable {
  const table = new Map<string, SlipRow>();
  for (const line of text.split('\n')) {
    const [chunk = '', other = '0', ...ways] = line.split(' ');
    const typed = new Map<string, number>();
    for (let index = 0; index + 1 < ways.length; index += 2) typed.set(ways[index] ?? '', Number(ways[index + 1]) / -10);
    table.set(chunk, { other: Number(other) / -10, typed });
  }
  return table;
}

/** Scores right words for one typed word: the log2 chance of the likeliest way to cut both into matching chunks. */
export function createSlipScorer(table: SlipTable, typedWord: string): (rightWord: string) => number {
  const typed = `^${typedWord}$`;
  const columns = typed.length + 1;
  const comparable = COMPARABLE.test(typedWord);
  // The pieces of the typed word by where they start and how long they are.
  const ways = Array.from({ length: columns }, (_, from) => (
    Array.from({ length: MAX_CHUNK + 1 }, (_piece, length) => typed.slice(from, from + length))
  ));
  // Candidates for one misspelling share most of their chunks, so what each can become is looked up once.
  const stepsByChunk = new Map<string, Steps>();

  function stepsFor(chunk: string): Steps {
    const known = stepsByChunk.get(chunk);
    if (known !== undefined) return known;
    const row = table.get(chunk);
    const steps: number[] = [];
    const longest = chunk.length === 0 ? 1 : MAX_CHUNK;
    for (let from = 0; from < columns; from += 1) {
      for (let length = chunk.length === 0 ? 1 : 0; length <= longest && from + length < columns; length += 1) {
        const way = ways[from]?.[length] ?? '';
        let chance = row?.typed.get(way);
        if (chance === undefined) {
          // An unseen way for a longer chunk is made of shorter ones.
          if (chunk.length + length > 2 || (chunk.length === 2 && length === 0)) continue;
          chance = chunk === way ? UNSEEN_KEPT : row?.other ?? UNSEEN_SLIP;
        }
        steps.push(from, from + length, chance);
      }
    }
    stepsByChunk.set(chunk, steps);
    return steps;
  }

  return (rightWord) => {
    if (!comparable || !COMPARABLE.test(rightWord)) return NOT_COMPARED;
    const right = `^${rightWord}$`;
    // best[row × columns + column]: the likeliest way to type the first `row` letters as the first `column`.
    const best = new Float64Array((right.length + 1) * columns).fill(-Infinity);
    best[0] = 0;
    for (let row = 0; row <= right.length; row += 1) {
      // Letters added (the empty chunk) stay on this row, so they go first, left to right.
      for (let length = 0; length <= MAX_CHUNK && row + length <= right.length; length += 1) {
        const steps = stepsFor(right.slice(row, row + length));
        const here = row * columns;
        const there = (row + length) * columns;
        for (let index = 0; index < steps.length; index += 3) {
          const chance = best[here + (steps[index] as number)] as number + (steps[index + 2] as number);
          const target = there + (steps[index + 1] as number);
          if (chance > (best[target] as number)) best[target] = chance;
        }
      }
    }
    return Math.max(LEAST_LIKELY, best[best.length - 1] as number);
  };
}
