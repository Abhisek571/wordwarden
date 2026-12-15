// Builds the supplementary word lists in public/spelling/extra-<stem>.txt: the words SCOWL size 70 adds on
// top of the shipped size-60 Hunspell dictionaries, kept only when they are common enough in real text.
// Usage: node scripts/extra-words.mjs <corpora folder>
// The folder holds scowl/extra-<us|gb|ca|au>-70.txt (one lower-case word per line: SCOWL size 70 minus
// the matching shipped dictionary), scowl/final (SCOWL's own lists) and bigrams/unigrams.tsv (word<TAB>count, from 2M Leipzig news
// sentences). Only the filtered word lists are shipped; the corpora stay out of the repo.
// Generated with: node scripts/extra-words.mjs E:\CODING\Wordwarden\corpora
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A word must appear this often in the 2M news sentences; below that the lists are mostly rare names.
const MIN_COUNT = 3;
const VARIANTS = {
  us: { stem: 'en', varieties: ['american'] },
  gb: { stem: 'en-gb', varieties: ['british', 'british_z'] },
  ca: { stem: 'en-ca', varieties: ['canadian'] },
  au: { stem: 'en-au', varieties: ['australian'] },
};
const MAX_SCOWL_SIZE = 70;

const [corporaDir] = process.argv.slice(2);
if (corporaDir === undefined) {
  console.error('Usage: node scripts/extra-words.mjs <corpora folder>');
  process.exit(1);
}

const counts = new Map();
for (const line of readFileSync(join(corporaDir, 'bigrams', 'unigrams.tsv'), 'utf8').split('\n')) {
  const [word, count] = line.split('\t');
  if (word !== undefined && count !== undefined) counts.set(word, Number(count));
}

/** The words SCOWL lists for a variety of English ("english" for those all share), up to the size shipped. */
function scowlWords(variety) {
  const folder = join(corporaDir, 'scowl', 'final');
  return readdirSync(folder)
    .filter((file) => file.startsWith(`${variety}-words.`) && Number(file.split('.').at(-1)) <= MAX_SCOWL_SIZE)
    .flatMap((file) => readFileSync(join(folder, file), 'latin1').split(/\r?\n/u));
}

// The extra lists also hold names in lower case, so a place ("Mold") or a surname can bring in another variety's
// spelling. Those words are left out, and the dictionaries decide about them.
function foreignWords(variant) {
  const ownVarieties = VARIANTS[variant].varieties;
  const own = new Set(['english', ...ownVarieties].flatMap(scowlWords));
  return new Set(Object.values(VARIANTS).flatMap(({ varieties }) => varieties)
    .filter((variety) => !ownVarieties.includes(variety))
    .flatMap(scowlWords)
    .filter((word) => !own.has(word)));
}

mkdirSync('public/spelling', { recursive: true });
for (const [variant, { stem }] of Object.entries(VARIANTS)) {
  const foreign = foreignWords(variant);
  const words = readFileSync(join(corporaDir, 'scowl', `extra-${variant}-70.txt`), 'utf8')
    .split(/\r?\n/u)
    // Plain words of three letters or more: no possessives, abbreviations with dots, or accents.
    .filter((word) => /^[a-z]{3,}$/u.test(word) && (counts.get(word) ?? 0) >= MIN_COUNT && !foreign.has(word))
    .sort();
  const output = join('public', 'spelling', `extra-${stem}.txt`);
  writeFileSync(output, `${words.join('\n')}\n`);
  console.log(`${output}: ${words.length} words`);
}
