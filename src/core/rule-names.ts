// Ids whose plain words would say too little, or say it wrongly.
const WRITTEN_NAMES: ReadonlyMap<string, string> = new Map([
  ['AnA', '“a” or “an”'],
  ['YoureWelcome', '“you’re welcome”'],
  ['TheyreForThere', '“they’re” or “there”'],
  ['ThereForPlace', '“there” for a place'],
  ['LoseNotLoose', '“lose” or “loose”'],
  ['AgreeIsAVerb', '“agree” is a verb'],
  ['LookForwardToGerund', '“look forward to” + -ing'],
  ['WhoseOwnership', '“whose” or “who’s”'],
  ['PastTenseSeen', '“saw” or “seen”'],
  ['OxfordComma', 'Oxford comma'],
]);

/** A rule's name for the writer, from its id: "RepeatedWords" → "Repeated words". */
export function ruleName(ruleId: string): string {
  const written = WRITTEN_NAMES.get(ruleId);
  if (written !== undefined) return written;
  const words = ruleId.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\d+/gu) ?? [ruleId];
  return words.map((word, index) => (
    index === 0 || (word.length > 1 && word === word.toUpperCase()) ? word : word.toLowerCase()
  )).join(' ');
}
