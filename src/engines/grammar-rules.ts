import { issueHash } from '#/core/hash';
import type { IssueCategory, WritingIssue } from '#/core/types';
import { findConfusedWords } from '#/engines/confused-words';
import { EMPTY_WORD_PAIRS, type WordPairs } from '#/engines/word-pairs';

const COMPOUND_SUBJECT_VERBS = Object.freeze(
  new Map([
    ['was', 'were'],
    ['is', 'are'],
    ['has', 'have'],
    ['does', 'do'],
  ]),
);

const PLURAL_SUBJECT_VERBS = Object.freeze(
  new Map([
    ...COMPOUND_SUBJECT_VERBS,
    ["doesn't", "don't"],
    ['doesn’t', 'don’t'],
  ]),
);

const INDEFINITE_SUBJECT_VERBS = Object.freeze(
  new Map<string, readonly [string, string]>([
    ['tell', ['tells', 'told']],
    ['say', ['says', 'said']],
    ['go', ['goes', 'went']],
    ['know', ['knows', 'knew']],
    ['want', ['wants', 'wanted']],
    ['need', ['needs', 'needed']],
  ]),
);

const NON_SINGULAR_NOUNS = new Set([
  'cattle',
  'children',
  'clergy',
  'data',
  'elderly',
  'feet',
  'few',
  'geese',
  'i',
  'majority',
  'many',
  'media',
  'men',
  'mice',
  'people',
  'personnel',
  'police',
  'poor',
  'rich',
  'remainder',
  'rest',
  'staff',
  'teeth',
  'these',
  'they',
  'those',
  'we',
  'women',
  'you',
  'young',
  'youth',
]);
const IMPERATIVE_VERBS = new Set(['tell', 'say', 'go']);
const CLAUSE_SUBJECTS = new Set(['he', 'she', 'it', 'i', 'we', 'they', 'you']);
// "the world have", "that already have", "this will have": the word after "the" is not the subject.
const NOT_A_SUBJECT = new Set([
  'all', 'already', 'also', 'always', 'both', 'can', 'could', 'may', 'might', 'must', 'never',
  'often', 'should', 'still', 'that', 'which', 'who', 'will', 'would',
]);
const PREPOSITIONS = new Set([
  'about', 'across', 'around', 'at', 'by', 'during', 'for', 'from', 'in', 'into', 'of', 'on',
  'over', 'through', 'to', 'with',
]);

const SUBJECT_PRONOUNS = Object.freeze(new Map([['him', 'He'], ['her', 'She'], ['them', 'They']]));

const OBJECT_PRONOUNS = new Set(['him', 'her', 'them', 'he', 'she', 'they', 'us', 'we', 'you']);

const WHOS_NON_NOUNS = new Set([
  'anybody', 'anyone', 'everybody', 'everyone', 'nobody', 'somebody', 'someone',
  'a', 'already', 'also', 'an', 'at', 'been', 'he', 'her', 'here', 'his', 'i', 'in', 'it', 'just',
  'my', 'new', 'next', 'not', 'on', 'our', 'out', 'ready', 'really', 'she', 'still', 'that', 'the',
  'their', 'there', 'they', 'this', 'to', 'up', 'we', 'what', 'you', 'your',
]);

const PERFECT_AUXILIARIES = new Set(['have', 'has', 'had', "haven't", "hasn't", "hadn't"]);

const INDEFINITE_PLURAL_VERBS = Object.freeze(
  new Map([
    ['have', 'has'],
    ['are', 'is'],
    ['were', 'was'],
    ['do', 'does'],
    ["don't", "doesn't"],
  ]),
);

// Words after which a base verb is correct: questions, infinitives, causatives, subjunctives.
const BASE_VERB_CONTEXT = new Set([
  'can', 'could', 'did', 'do', 'does', 'had', 'has', 'have', 'help', 'helped', 'helps', 'if',
  'let', 'lets', 'made', 'make', 'makes', 'may', 'might', 'must', 'shall', 'should', 'that',
  'though', 'to', 'unless', 'will', 'wish', 'wished', 'would',
]);

const PAST_PARTICIPLE =
  /^\s+(?:been|done|seen|taken|gone|made|had|got|gotten|given|left|eaten|written|told|said|found|lost|forgotten|[\p{L}]+ed)\b/iu;

const THIRD_PERSON_VERBS = Object.freeze(
  new Map([
    ['agrees', 'agree'], ['barks', 'bark'], ['belongs', 'belong'], ['buys', 'buy'],
    ['comes', 'come'], ['contains', 'contain'], ['costs', 'cost'], ['cries', 'cry'],
    ['depends', 'depend'], ['does', 'do'], ['eats', 'eat'], ['enjoys', 'enjoy'],
    ['feels', 'feel'], ['finds', 'find'], ['gets', 'get'], ['gives', 'give'], ['goes', 'go'],
    ['has', 'have'], ['hates', 'hate'], ['helps', 'help'], ['includes', 'include'],
    ['keeps', 'keep'], ['knows', 'know'], ['leaves', 'leave'], ['likes', 'like'],
    ['lives', 'live'], ['looks', 'look'], ['loves', 'love'], ['makes', 'make'],
    ['needs', 'need'], ['pays', 'pay'], ['plays', 'play'], ['prefers', 'prefer'],
    ['reads', 'read'], ['requires', 'require'], ['runs', 'run'], ['says', 'say'],
    ['seems', 'seem'], ['sees', 'see'], ['sends', 'send'], ['shows', 'show'], ['sings', 'sing'],
    ['sits', 'sit'], ['sleeps', 'sleep'], ['stands', 'stand'], ['starts', 'start'],
    ['stays', 'stay'], ['takes', 'take'], ['talks', 'talk'], ['tells', 'tell'],
    ['thinks', 'think'], ['tries', 'try'], ['uses', 'use'], ['walks', 'walk'],
    ['wants', 'want'], ['works', 'work'], ['writes', 'write'],
  ]),
);

const SINGULAR_S_NOUNS = new Set([
  'alias', 'atlas', 'bias', 'canvas', 'chaos', 'christmas', 'gas', 'kudos', 'lens', 'means',
  'news', 'series', 'species', 'texas', 'yes', 'headquarters', 'whereabouts', 'crossroads', 'barracks',
]);

// "Is he seen as…", "Where were they seen?": a form of "be" makes "seen" passive.
const BE_FORMS = new Set(['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', "isn't", "aren't", "wasn't", "weren't"]);

// "you" is the subject only after a sentence break or a word that starts a clause; elsewhere ("Everything I told you
// was") it is an object.
const CLAUSE_OPENERS = new Set([
  'and', 'but', 'so', 'because', 'if', 'when', 'while', 'that', 'then', 'now', 'maybe', 'since', 'although', 'though',
  'unless', 'until', 'where', 'whether',
]);

// "However hard he tried" and "However you look at it" use "however" as "no matter how", without a comma.
const HOWEVER_DEGREE = /^\s*(?:much|many|long|far|hard|often|big|small|good|bad|well|little|few|you|we|they|he|she|it|i)\b/iu;

const COUNT_NOUNS = new Set([
  'calls', 'cars', 'cases', 'children', 'customers', 'days', 'emails', 'employees', 'errors',
  'files', 'friends', 'hours', 'issues', 'items', 'jobs', 'meetings', 'members', 'minutes',
  'mistakes', 'options', 'people', 'points', 'problems', 'questions', 'steps', 'students',
  'tasks', 'things', 'users', 'words',
]);

// Restrict agreement across a phrase to unambiguous heads. Collectives such as "group" and
// quantities such as "a number of" can take plural agreement, especially in British English.
const SINGULAR_HEADS = new Set([
  'answer', 'cause', 'cost', 'effect', 'end', 'goal', 'impact', 'key', 'list', 'name', 'number',
  'owner', 'price', 'purpose', 'result', 'size', 'solution', 'source', 'start', 'title', 'total', 'value',
]);
const PLURAL_HEADS = new Set([
  ...COUNT_NOUNS, 'answers', 'books', 'causes', 'costs', 'dogs', 'effects', 'girls', 'keys', 'men',
  'names', 'owners', 'pages', 'prices', 'reports', 'results', 'solutions', 'teachers', 'women',
]);

const FORWARD_TO_GERUNDS = Object.freeze(
  new Map([
    ['catch', 'catching'], ['chat', 'chatting'], ['discuss', 'discussing'], ['get', 'getting'],
    ['hear', 'hearing'], ['join', 'joining'], ['learn', 'learning'], ['meet', 'meeting'],
    ['read', 'reading'], ['receive', 'receiving'], ['see', 'seeing'], ['speak', 'speaking'],
    ['start', 'starting'], ['talk', 'talking'], ['visit', 'visiting'],
  ]),
);

const FORWARD_GERUNDS = new Set(FORWARD_TO_GERUNDS.values());

const AGREE_FORMS = Object.freeze(new Map([['am', 'agree'], ['is', 'agrees'], ['are', 'agree']]));

const QUESTION_WORDS = new Set(['how', 'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why']);

const QUESTION_AUXILIARIES = new Set([
  'am', 'are', "aren't", 'can', "can't", 'could', "couldn't", 'did', "didn't", 'do', 'does',
  "doesn't", "don't", 'had', 'has', 'have', 'is', "isn't", 'should', "shouldn't", 'was',
  "wasn't", 'were', "weren't", 'will', "won't", 'would', "wouldn't",
]);

const FINITE_AUXILIARIES = new Set([
  ...QUESTION_AUXILIARIES, ...PERFECT_AUXILIARIES,
  'cannot', 'may', 'might', "mightn't", 'must', "mustn't", 'shall', "shan't",
]);

const QUESTION_SUBJECTS = new Set([
  'a', 'an', 'anybody', 'anyone', 'everybody', 'everyone', 'he', 'her', 'his', 'i', 'it', 'its',
  'my', 'our', 'people', 'she', 'somebody', 'someone', 'that', 'the', 'their', 'there', 'these',
  'they', 'this', 'those', 'we', 'you', 'your',
]);

function preserveCase(source: string, replacement: string): string {
  if (source === source.toLocaleUpperCase('en')) return replacement.toLocaleUpperCase('en');
  const first = source[0];
  if (first === undefined || first === first.toLocaleLowerCase('en')) return replacement;
  return `${replacement.slice(0, 1).toLocaleUpperCase('en')}${replacement.slice(1)}`;
}

type GrammarIssues = Map<string, WritingIssue>;
type PrefixCheck = (token: string, nounPosition: boolean) => boolean;

function rangeKey(start: number, end: number): string {
  return `${start}:${end}`;
}

function addIssue(
  issues: GrammarIssues,
  text: string,
  ruleId: string,
  start: number,
  end: number,
  message: string,
  replacements: readonly string[],
  category: IssueCategory = 'grammar',
): void {
  const key = rangeKey(start, end);
  if (issues.has(key)) return;
  const contextStart = Math.max(0, start - 32);
  const contextEnd = Math.min(text.length, end + 32);
  const hash = issueHash(ruleId, `${text.slice(start, end)}\u0000${text.slice(contextStart, contextEnd)}`);
  issues.set(
    key,
    Object.freeze({
      id: `${hash}-${start}-${end}`,
      source: 'typecheck',
      ruleId,
      range: Object.freeze({ start, end }),
      category,
      message,
      replacements: Object.freeze([...replacements]),
      originalText: text.slice(start, end),
      confidence: 0.94,
      issueHash: hash,
    }),
  );
}

function verbRange(
  match: RegExpMatchArray,
  verb: string,
): Readonly<{ start: number; end: number }> {
  const matchStart = match.index ?? 0;
  const relativeStart = match[0].toLocaleLowerCase('en').lastIndexOf(
    verb.toLocaleLowerCase('en'),
  );
  const start = matchStart + relativeStart;
  return Object.freeze({ start, end: start + verb.length });
}

function sentenceContext(text: string, offset: number): string {
  let start = offset;
  while (start > 0 && !'.!?'.includes(text.charAt(start - 1))) start -= 1;
  return text.slice(start, offset);
}

// To test a boundary we only need the last non-space character, even in a document without full stops.
function atSentenceStart(text: string, offset: number): boolean {
  let start = offset;
  while (start > 0 && /\s/u.test(text.charAt(start - 1))) start -= 1;
  return start === 0 || '.!?'.includes(text.charAt(start - 1));
}

function previousWord(text: string, offset: number): string | undefined {
  // Look back only from this match. Searching every prefix again makes long documents quadratic.
  const previous = /(?<=([\p{L}'’]+)\s*)/uy;
  previous.lastIndex = offset;
  return previous.exec(text)?.[1]?.toLowerCase().replace('’', "'");
}

// In "Do it now" and "Have it ready", "it" is the object of a command.
function startsWithCommand(first: string, second: string): boolean {
  if (first === 'do') return second === 'it' || second === 'this' || second === 'that';
  return first === 'have' && second === 'it';
}

// A question needs a question word, or an auxiliary followed by its subject ("Did you…").
function isQuestion(sentence: string): boolean {
  const [first, second] = sentence.trim().split(/\s+/u, 2).map((word) => word.toLowerCase().replaceAll('’', "'"));
  if (first === undefined) return false;
  if (first === 'when' && second && QUESTION_SUBJECTS.has(second)) return false;
  if (QUESTION_WORDS.has(first)) return !(first === 'what' && (second === 'a' || second === 'an'));
  if (!QUESTION_AUXILIARIES.has(first) || second === undefined || !QUESTION_SUBJECTS.has(second)) {
    return false;
  }
  if (startsWithCommand(first, second)) return false;
  if ((first === 'have' || first === 'had') && (second === 'a' || second === 'an' || second === 'the')) {
    return false;
  }
  return true;
}

const MODIFIER_DETERMINERS = new Set(['the', 'a', 'an', 'this', 'that', 'his', 'her', 'my', 'our', 'their', 'your', 'its']);

const PAST_VERBS = new Set([
  'began', 'bought', 'came', 'did', 'fell', 'felt', 'found', 'gave', 'got', 'had', 'left', 'made', 'met',
  'ran', 'read', 'sat', 'saw', 'sent', 'took', 'was', 'went', 'were', 'wrote',
]);
const COMPLETE_CONDITIONS = new Set([
  'arrive', 'arrives', 'done', 'early', 'finished', 'free', 'it', 'late', 'rains', 'ready', 'stops', 'this',
]);
const OPENING_VERBS = new Set([
  ...THIRD_PERSON_VERBS.keys(), ...THIRD_PERSON_VERBS.values(),
  'arrive', 'arrives', 'rain', 'rains', 'stop', 'stops',
]);
const MAX_CLAUSE_WORDS = 12;
const MAX_OPENING_SUBJECT_WORDS = 3;
// In "I know the train is late" the second subject belongs to the verb.
const EMBEDDED_CLAUSE_VERBS = new Set([
  'agree', 'agrees', 'agreed', 'believed', 'discovered', 'felt', 'found', 'know', 'knows',
  'learned', 'noticed', 'realised', 'realized', 'said', 'saw', 'say', 'says', 'see', 'sees', 'showed',
  'suspected', 'think', 'thinks', 'thought', 'told',
]);
const DIRECT_REQUESTS = new Set(['call', 'email', 'give', 'let', 'send', 'tell']);
const RELATIVE_OBJECTS = new Set(['anything', 'everything', 'nothing', 'something', ...QUESTION_WORDS]);
const INTRANSITIVE_VERBS = new Set(['arrived', 'began', 'came', 'fell', 'left', 'ran', 'replied', 'sat', 'stayed', 'went']);
const PRONOUN_OBJECTS = new Set(['me', 'you', 'him', 'her', 'it', 'us', 'them']);

function isPastVerb(word: string): boolean {
  return PAST_VERBS.has(word) || /^[a-z]{3,}ed$/u.test(word);
}

// Only read a short, uninterrupted run of words. A comma already present marks the
// end even when the opening contains another clause ("When I heard he was ill, …").
function mainClauseStart(text: string, offset: number): number | undefined {
  const next = /[ \t]+([\p{L}]+(?:['’][\p{L}]+)*)/uy;
  next.lastIndex = offset;
  const words: string[] = [];
  const starts: number[] = [];
  while (words.length < MAX_CLAUSE_WORDS) {
    const word = next.exec(text)?.[1];
    if (word === undefined) break;
    const normalized = word.toLowerCase().replace('’', "'");
    if (words.length === 0 && FINITE_AUXILIARIES.has(normalized)) return undefined;
    starts.push(next.lastIndex - word.length);
    words.push(normalized);
  }

  // Check past the word limit for a comma before guessing a shorter boundary.
  const comma = /[^.,!?;:\r\n]*,[ \t]+/uy;
  comma.lastIndex = offset;
  if (comma.test(text)) return comma.lastIndex;
  if (words.length === MAX_CLAUSE_WORDS && next.test(text)) return undefined;
  const boundary = clauseBoundary(words);
  return boundary === undefined ? undefined : starts[boundary];
}

// Prefer two past-tense events. In other tenses require a clear end to the
// condition, since "work you can do" may still be part of the opening clause.
function startsStatement(words: readonly string[], verb: number, subject: number, predicate: number): boolean {
  const action = words[predicate] ?? '';
  if (!isPastVerb(words[verb] ?? '') || !isPastVerb(action)) {
    return COMPLETE_CONDITIONS.has(words[subject - 1] ?? '') && FINITE_AUXILIARIES.has(action);
  }
  // After a noun, "the tickets you sent" could be a relative clause. Look
  // for a verb that stands alone or a separate object in the second clause.
  if (subject < verb + 3 || INTRANSITIVE_VERBS.has(action)) return true;
  if (!words.slice(verb + 1, subject - 1).some((word) => MODIFIER_DETERMINERS.has(word))) return true;
  const next = words[predicate + 1] ?? '';
  // An article after a pronoun and verb may introduce a time phrase instead
  // of an object ("the room we booked a week ago").
  return PRONOUN_OBJECTS.has(next) || (!CLAUSE_SUBJECTS.has(words[subject] ?? '') && MODIFIER_DETERMINERS.has(next));
}

// Require a verb on both sides. A determiner alone may just introduce the
// object in "After we reviewed the report".
function clauseBoundary(words: readonly string[]): number | undefined {
  const first = MODIFIER_DETERMINERS.has(words[0] ?? '') ? 2 : 1;
  const verb = words.findIndex((word, index) => index >= first && (
    isPastVerb(word) || FINITE_AUXILIARIES.has(word) || OPENING_VERBS.has(word)
  ));
  if (verb < 0 || verb > MAX_OPENING_SUBJECT_WORDS || EMBEDDED_CLAUSE_VERBS.has(words[verb] ?? '')) return undefined;
  if (CLAUSE_SUBJECTS.has(words[0] ?? '') && verb !== 1) return undefined;
  for (let index = verb + 1; index < words.length - 1; index += 1) {
    const word = words[index] ?? '';
    const following = words[index + 1] ?? '';
    const previous = words[index - 1] ?? '';
    if (CLAUSE_OPENERS.has(word) || RELATIVE_OBJECTS.has(word) || word === 'or') return undefined;
    if (PREPOSITIONS.has(previous) || (FINITE_AUXILIARIES.has(previous) && word === 'do')) continue;
    // "If you need it do you …" has an object before the inverted question.
    if ((word === 'it' || word === 'you') && QUESTION_AUXILIARIES.has(following) &&
      CLAUSE_SUBJECTS.has(words[index + 2] ?? '') && index + 3 < words.length) return index + 1;
    if (CLAUSE_SUBJECTS.has(word) && startsStatement(words, verb, index, index + 1)) return index;
    if (MODIFIER_DETERMINERS.has(word) && !CLAUSE_SUBJECTS.has(following)) {
      const predicate = words[index + 2] ?? '';
      // "The newly released software" can still be the object of the opening verb.
      if (following.endsWith('ly') && predicate.endsWith('ed') && index + 3 < words.length) continue;
      if (startsStatement(words, verb, index, index + 2)) return index;
    }
    if (QUESTION_AUXILIARIES.has(word) && CLAUSE_SUBJECTS.has(following)) return index;
    if (word === 'please' && DIRECT_REQUESTS.has(following)) return index;
    if (DIRECT_REQUESTS.has(word) && (following === 'me' || following === 'us')) return index;
  }
  return undefined;
}

/** Suggest missing commas and return where to start checking for a final question. */
function checkIntroductoryClauses(text: string, issues: GrammarIssues): number {
  let main = 0;
  for (const match of text.matchAll(
    /(?:^[ \t]*|[.!?][ \t]+)(?:after|although|because|before|even[ \t]+though|if|unless|when|while)\b/gimu,
  )) {
    const start = mainClauseStart(text, (match.index ?? 0) + match[0].length);
    if (start === undefined) continue;
    main = start;
    let end = start;
    while (end > 0 && /\s/u.test(text.charAt(end - 1))) end -= 1;
    if (text.charAt(end - 1) === ',') continue;
    let last = end;
    while (last > 0 && !/\s/u.test(text.charAt(last - 1))) last -= 1;
    addIssue(issues, text, 'IntroductoryClauseComma', last, end,
      'Use a comma after the opening clause.', [text.slice(last, end) + ','], 'punctuation');
  }
  return main;
}

// A compound subject ("me and my friend") opens a clause: at a sentence start or after a word that starts one, not after
// a preposition or a verb whose object it is.
function opensSubject(text: string, index: number): boolean {
  if (atSentenceStart(text, index)) return true;
  const before = previousWord(text, index);
  return before !== undefined && CLAUSE_OPENERS.has(before);
}

function isPastNarrative(context: string): boolean {
  return /\b(?:yesterday|ago|was|were|had|did|last\s+(?:night|week|month|year)|[\p{L}]+ed)\b/iu.test(
    context,
  );
}

// The first noun governs the verb in "the keys to the cabinet". Starting at a sentence
// boundary avoids treating an object, a coordinated subject or a subjunctive as the subject.
function checkAgreementAcrossPhrase(text: string, issues: GrammarIssues): void {
  for (const match of text.matchAll(
    /(?:^|[.!?;][ \t]+)(?:(each|one)[ \t]+of|(?:the|my|our|your|their|his|her)[ \t]+([a-z]+)[ \t]+(?:of|to|in|on|at|from|for|with))[ \t]+(?:(?:the|a|an|these|those|my|our|your|their|his|her)[ \t]+)?[a-z]+[ \t]+([a-z]+)\b/gimu,
  )) {
    const subject = match[1] ?? match[2];
    const verb = match[3];
    if (subject === undefined || verb === undefined) continue;
    const head = subject.toLowerCase();
    const singular = match[1] !== undefined || SINGULAR_HEADS.has(head);
    if (!singular && !PLURAL_HEADS.has(head)) continue;
    const word = verb.toLowerCase();
    const replacement = singular
      ? INDEFINITE_PLURAL_VERBS.get(word)
      : PLURAL_SUBJECT_VERBS.get(word) ?? THIRD_PERSON_VERBS.get(word);
    if (replacement === undefined) continue;
    const range = verbRange(match, verb);
    // In "test runs were consistent", "runs" is a noun. Keep checking auxiliaries in "has had".
    if (!singular && !PLURAL_SUBJECT_VERBS.has(word)) {
      const next = text.slice(range.end).match(/^[ \t]+([a-z'’]+)/iu)?.[1]?.toLowerCase().replace('’', "'");
      if (next !== undefined && FINITE_AUXILIARIES.has(next)) continue;
    }
    addIssue(issues, text, 'AgreementAcrossPhrase', range.start, range.end,
      `Use a ${singular ? 'singular' : 'plural'} verb with “${subject}”.`, [preserveCase(verb, replacement)]);
  }
}

function checkMissingTo(text: string, issues: GrammarIssues): void {
  // "Help", "work" and "sleep" may be nouns after "need" or "want". "Need go no further"
  // uses modal "need", so it too has no missing word.
  for (const match of text.matchAll(
    /\b(?:i|you|he|she|we|they)[ \t]+(wants?|wanted|needs?|needed|decided|would[ \t]+like)[ \t]+(become|know|understand|see|learn|hear|improve|attend|send|go|leave)\b(?![-'’]|[ \t]+(?:no|not|neither)\b)/giu,
  )) {
    const verb = match[2];
    if (verb === undefined || (verb.toLowerCase() === 'leave' && match[1]?.toLowerCase() !== 'decided')) continue;
    // "Go" can be the programming language.
    if (verb !== verb.toLowerCase() && match[0] !== match[0].toUpperCase()) continue;
    const range = verbRange(match, verb);
    addIssue(issues, text, 'MissingInfinitiveTo', range.start, range.end,
      'Use “to” before this verb.', [preserveCase(verb, `to ${verb}`)]);
  }
  for (const match of text.matchAll(/\b(?:look|looks|looking|looked)[ \t]+forward[ \t]+([a-z]+ing)\b/giu)) {
    const verb = match[1];
    if (verb === undefined || !FORWARD_GERUNDS.has(verb.toLowerCase())) continue;
    const range = verbRange(match, verb);
    addIssue(issues, text, 'MissingToAfterLookForward', range.start, range.end,
      'Use “look forward to” before the -ing form.', [preserveCase(verb, `to ${verb}`)]);
  }
}

const DIRECT_AUXILIARIES = new Set(['am', 'are', 'did', 'do', 'does', 'has', 'have', 'is', 'was']);

// Require inversion and a personal pronoun. "What a day" and "I know where you are" are
// statements. Polite requests ("Could you please …") can conventionally end in a full stop.
function checkQuestionMarks(text: string, issues: GrammarIssues): void {
  for (const match of text.matchAll(
    /(?:^|[.!?][ \t]+)([a-z]+)[ \t]+([a-z]+)[ \t]+([a-z]+)\b[^.!?:\r\n]*(?=\.(?:[ \t]+|$))/gimu,
  )) {
    const first = match[1]?.toLowerCase() ?? '';
    const second = match[2]?.toLowerCase() ?? '';
    const third = match[3]?.toLowerCase() ?? '';
    const direct = QUESTION_WORDS.has(first)
      ? QUESTION_AUXILIARIES.has(second) && CLAUSE_SUBJECTS.has(third)
      : DIRECT_AUXILIARIES.has(first) && CLAUSE_SUBJECTS.has(second);
    if (!direct || startsWithCommand(first, second)) continue;
    const last = match[0].match(/\b([a-z]+)$/iu)?.[1];
    if (last === undefined || last.length === 1 || /^(?:mr|mrs|ms|dr|prof|st|jr|sr|etc|vs|ave|rd|no)$/iu.test(last)) continue;
    const period = (match.index ?? 0) + match[0].length;
    addIssue(issues, text, 'DirectQuestionMark', period, period + 1,
      'End a direct question with a question mark.', ['?'], 'punctuation');
  }
}

function collectGrammarIssues(
  text: string,
  hasPrefixCompletion: PrefixCheck = () => false,
  wordPairs: WordPairs = EMPTY_WORD_PAIRS,
): GrammarIssues {
  const issues: GrammarIssues = new Map();

  // A following article makes the intended singular clear. A bare plural may need “these” instead.
  for (const match of text.matchAll(/(?:^|[.!?][ \t]+)(?:this|that)[ \t]+(are|were)\b(?=[ \t]+an?[ \t]+[a-z])/gimu)) {
    const verb = match[1];
    if (verb === undefined) continue;
    const range = verbRange(match, verb);
    const replacement = verb.toLowerCase() === 'are' ? 'is' : 'was';
    addIssue(issues, text, 'SingularDemonstrative', range.start, range.end,
      'Use a singular verb with “this” or “that” here.', [preserveCase(verb, replacement)]);
  }

  checkAgreementAcrossPhrase(text, issues);
  checkMissingTo(text, issues);
  checkQuestionMarks(text, issues);

  for (const confused of findConfusedWords(text, wordPairs)) {
    addIssue(issues, text, 'ConfusedWord', confused.start, confused.end,
      `“${confused.original}” does not fit the words around it; did you mean “${confused.replacement}”?`,
      [confused.replacement]);
  }

  for (const match of text.matchAll(
    /\bme and ((?:(?:my|our|the|a|an)\s+)?[\p{L}]+)\b(?=\s+(?:am|is|are|was|were|has|have|do|does)\b)/giu,
  )) {
    const otherSubject = match[1];
    if (otherSubject === undefined || match.index === undefined) continue;
    if (OBJECT_PRONOUNS.has(otherSubject.toLocaleLowerCase('en'))) continue;
    // "She gave the book to me and my sister was happy": "me" belongs to the clause before.
    if (!opensSubject(text, match.index)) continue;
    addIssue(
      issues,
      text,
      'CompoundSubjectPronoun',
      match.index,
      match.index + match[0].length,
      'Use a subject pronoun in a compound subject.',
      [`${preserveCase(match[0], otherSubject)} and I`],
    );
  }

  for (const match of text.matchAll(
    /\b(a|an)\s+(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(second|minute|hour|day|week|month|year)\s+([\p{L}]+)/giu,
  )) {
    const quantity = match[2];
    const unit = match[3];
    if (quantity === undefined || unit === undefined || match.index === undefined) continue;
    const original = `${quantity} ${unit}`;
    const start = match.index + match[0].toLocaleLowerCase('en').indexOf(original.toLocaleLowerCase('en'));
    addIssue(issues, text, 'CompoundQuantityHyphen', start, start + original.length,
      'Hyphenate a quantity used as a modifier before a noun.', [`${quantity}-${unit}`], 'punctuation');
  }

  for (const match of text.matchAll(/(?<=\S) {2,}(?=\S)/gu)) {
    if (match.index === undefined) continue;
    addIssue(issues, text, 'MultipleSpaces', match.index, match.index + match[0].length,
      'Use a single space between words.', [' '], 'punctuation');
  }

  for (const match of text.matchAll(/,(?:\s*,)+/gu)) {
    if (match.index === undefined) continue;
    addIssue(issues, text, 'RepeatedComma', match.index, match.index + match[0].length,
      'Use a single comma here.', [','], 'punctuation');
  }

  for (const match of text.matchAll(/\b(dont|cant|wont|isnt|arent|wasnt|werent|doesnt|didnt)\b/giu)) {
    if (match.index === undefined) continue;
    const original = match[0];
    const replacement = original.replace(/nt$/iu, "n't");
    addIssue(issues, text, 'MissingApostrophe', match.index, match.index + original.length,
      'Use an apostrophe in this contraction.', [preserveCase(original, replacement)], 'punctuation');
  }

  // Only "however" at the start of a sentence; mid-sentence ("can therefore adapt") needs no comma, and
  // "Therefore people will…" without one is accepted by human editors.
  for (const match of text.matchAll(/(?<=^|[.!?;]\s+)however\s+(?=[\p{Ll}])/giu)) {
    if (match.index === undefined) continue;
    if (HOWEVER_DEGREE.test(text.slice(match.index + 'however'.length))) continue;
    const original = match[0].trimEnd();
    addIssue(issues, text, 'IntroductoryComma', match.index, match.index + original.length,
      'Use a comma after this introductory transition.', [`${original},`], 'punctuation');
  }

  for (const match of text.matchAll(/\b(?:we|they|i|he|she|it)\s*,\s+(?:was|were|is|are|have|has|do|does)\b/giu)) {
    if (match.index === undefined) continue;
    // "If you need it, do you …?" starts a new clause after the object.
    if (/^it\b/iu.test(match[0]) && CLAUSE_SUBJECTS.has(
      text.slice(match.index + match[0].length).match(/^[ \t]+([a-z]+)/iu)?.[1]?.toLowerCase() ?? '',
    )) continue;
    const comma = match.index + match[0].indexOf(',');
    addIssue(issues, text, 'UnnecessarySubjectComma', comma, comma + 1,
      'Do not separate a subject from its verb with a comma.', [''], 'punctuation');
  }

  const mainClause = checkIntroductoryClauses(text, issues);
  // Only the last line is judged: a sign-off ("Best,\nAlice"), a short chat line or a heading needs no full stop, and
  // neither does a link or an address at the end.
  const trimmed = text.trimEnd();
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1);
  if (
    /[\p{L}\d]$/u.test(trimmed) && !lastLine.includes(':') &&
    (lastLine.match(/[\p{L}\d]+(?:['’][\p{L}]+)*/gu)?.length ?? 0) >= 4
  ) {
    const end = trimmed.length;
    let start = end;
    while (start > 0 && !/\s/u.test(trimmed.charAt(start - 1))) start -= 1;
    const original = text.slice(start, end);
    // "The new design" is likely complete even if "designed" is more common.
    const nounPosition = /\b(?:the|an?|my|our|your|their|his|her|its)[ \t]+(?:[\p{L}]+[ \t]+)?$/iu.test(
      lastLine.slice(0, -original.length),
    );
    if (!/[@/]|\.\S/u.test(original) && !hasPrefixCompletion(original, nounPosition)) {
      const sentence = sentenceContext(lastLine, lastLine.length);
      const mark = isQuestion(trimmed.slice(Math.max(mainClause, end - sentence.length))) ? '?' : '.';
      addIssue(issues, text, 'SentenceEndingPunctuation', start, end,
        'End this sentence with punctuation.', [`${original}${mark}`], 'punctuation');
    }
  }

  // One side must be a personal pronoun: "concepts and ideas is" is a gerund-phrase subject, and "tired and
  // the night is" joins two clauses.
  for (const match of text.matchAll(
    /\b(?:(?:me|i|you|he|she|we|they)\s+and\s+(?:(?:my|our|the|a|an)\s+)?[\p{L}]+|[\p{L}]+\s+and\s+(?:me|i|you|he|she|we|they))\s+(was|is|has|does)\b/giu,
  )) {
    const verb = match[1];
    if (verb === undefined) continue;
    // "others and he has" starts a new clause: a subject pronoun right before the verb owns it.
    const beforeVerb = match[0].slice(0, -verb.length).trim().split(/\s+/u).at(-1)?.toLocaleLowerCase('en');
    if (beforeVerb !== undefined && CLAUSE_SUBJECTS.has(beforeVerb)) continue;
    // "The photo of you and me is nice": the pair follows a preposition, so the subject is earlier.
    if (match.index !== undefined && !opensSubject(text, match.index)) continue;
    const replacement = COMPOUND_SUBJECT_VERBS.get(verb.toLocaleLowerCase('en'));
    if (replacement === undefined) continue;
    const range = verbRange(match, verb);
    addIssue(
      issues,
      text,
      'CompoundSubjectAgreement',
      range.start,
      range.end,
      'Use a plural verb with a compound subject.',
      [preserveCase(verb, replacement)],
    );
  }

  for (const match of text.matchAll(
    /\b(we|they|you)\s+(was|is|has|does|doesn't|doesn’t)\b/giu,
  )) {
    const subject = match[1]?.toLocaleLowerCase('en');
    const verb = match[2];
    if (verb === undefined || match.index === undefined) continue;
    if (subject === 'you' && !opensSubject(text, match.index)) continue;
    const replacement = PLURAL_SUBJECT_VERBS.get(verb.toLocaleLowerCase('en'));
    if (replacement === undefined) continue;
    const range = verbRange(match, verb);
    addIssue(
      issues,
      text,
      'PluralSubjectAgreement',
      range.start,
      range.end,
      'Make the verb agree with its plural subject.',
      [preserveCase(verb, replacement)],
    );
  }

  for (const match of text.matchAll(
    /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[2-9]|[1-9]\d+)\s+(second|minute|hour|day|week|month|year)\b/giu,
  )) {
    const unit = match[1];
    if (unit === undefined) continue;
    // "a two week holiday", "the three hour tour", "two year old": a modifier, not a count.
    const before = previousWord(text, match.index ?? 0);
    if (before !== undefined && MODIFIER_DETERMINERS.has(before)) continue;
    if (/^[\s-]+old\b/iu.test(text.slice((match.index ?? 0) + match[0].length))) continue;
    const range = verbRange(match, unit);
    addIssue(
      issues,
      text,
      'PluralQuantityUnit',
      range.start,
      range.end,
      'Use a plural unit after this quantity.',
      [preserveCase(unit, `${unit.toLocaleLowerCase('en')}s`)],
    );
  }

  for (const match of text.matchAll(
    /\b(?:someone|somebody|everyone|everybody|anyone|anybody|no one|nobody)\s+(tell|say|go|know|want|need)\b/giu,
  )) {
    const verb = match[1];
    if (verb === undefined) continue;
    const replacements = INDEFINITE_SUBJECT_VERBS.get(verb.toLocaleLowerCase('en'));
    if (replacements === undefined || match.index === undefined) continue;
    // "Does anyone know", "let everyone know", "Should anyone need": the base verb is right there.
    const before = previousWord(text, match.index);
    if (before !== undefined && BASE_VERB_CONTEXT.has(before)) continue;
    const range = verbRange(match, verb);
    const context = sentenceContext(text, match.index ?? 0);
    // At a sentence start "Somebody tell him!" can be a command; "Everyone know" cannot.
    if (context.trim().length === 0 && IMPERATIVE_VERBS.has(verb.toLocaleLowerCase('en'))) continue;
    const ordered = isPastNarrative(context)
      ? [replacements[1], replacements[0]]
      : replacements;
    addIssue(
      issues,
      text,
      'IndefiniteSubjectAgreement',
      range.start,
      range.end,
      'Make the verb agree with its singular subject and the surrounding tense.',
      ordered,
    );
  }

  for (const match of text.matchAll(/\b(?:the|this|that)\s+([\p{L}]+)\s+(have)\b/giu)) {
    const noun = match[1];
    const verb = match[2];
    if (
      noun === undefined ||
      verb === undefined ||
      noun.toLocaleLowerCase('en').endsWith('s') ||
      NON_SINGULAR_NOUNS.has(noun.toLocaleLowerCase('en')) ||
      NOT_A_SUBJECT.has(noun.toLocaleLowerCase('en'))
    ) {
      continue;
    }
    // "companies around the world have": the noun is inside a phrase that describes the real subject.
    const before = previousWord(text, match.index ?? 0);
    if (before !== undefined && PREPOSITIONS.has(before)) continue;
    const range = verbRange(match, verb);
    const followingText = text.slice(range.end);
    const pastPerfect = /^\s+already\s+[\p{L}]+(?:ed|en)\b[^.!?]*\bbefore\b/iu.test(
      followingText,
    );
    addIssue(
      issues,
      text,
      pastPerfect ? 'PastPerfectBefore' : 'SingularSubjectHave',
      range.start,
      range.end,
      pastPerfect
        ? 'Use the past perfect for an action completed before another past action.'
        : 'Make the verb agree with its singular subject.',
      pastPerfect ? ['had', 'has'] : ['has'],
    );
  }

  for (const match of text.matchAll(
    /(?<=^|[.!?]\s+)me and ((?:(?:my|our|the|a|an)\s+)?[\p{L}]+)(?=\s+(?:went|came|saw|got|had|did|made|took|left|ran|said|told|found|ate|[\p{L}]+ed)\b)/giu,
  )) {
    const otherSubject = match[1];
    if (otherSubject === undefined || match.index === undefined) continue;
    if (OBJECT_PRONOUNS.has(otherSubject.toLocaleLowerCase('en'))) continue;
    addIssue(issues, text, 'CompoundSubjectPronoun', match.index, match.index + match[0].length,
      'Use a subject pronoun in a compound subject.', [`${preserveCase(match[0], otherSubject)} and I`]);
  }

  for (const match of text.matchAll(
    /(?<=^|[.!?]\s+)(?:me and (him|her|them)|(him|her|them) and (?:me|i))\b(?=\s+[\p{L}])/giu,
  )) {
    const subject = SUBJECT_PRONOUNS.get((match[1] ?? match[2] ?? '').toLocaleLowerCase('en'));
    if (subject === undefined || match.index === undefined) continue;
    addIssue(issues, text, 'CompoundSubjectPronoun', match.index, match.index + match[0].length,
      'Use subject pronouns in a compound subject.', [`${subject} and I`]);
  }

  for (const match of text.matchAll(/\b(who['’]s)\s+([\p{L}]+)\s+(?:is|are|was|were)\b/giu)) {
    const whos = match[1];
    const word = match[2]?.toLocaleLowerCase('en');
    if (whos === undefined || word === undefined || match.index === undefined) continue;
    if (WHOS_NON_NOUNS.has(word) || /(?:ing|ed|ly)$/u.test(word)) continue;
    addIssue(issues, text, 'WhoseOwnership', match.index, match.index + whos.length,
      'Use “whose” to ask who something belongs to.', [preserveCase(whos, 'whose')]);
  }

  for (const match of text.matchAll(/\b(?:i|we|they|you|he|she)\s+(seen)\b/giu)) {
    const verb = match[1];
    if (verb === undefined || match.index === undefined) continue;
    const before = previousWord(text, match.index);
    if (before !== undefined && (PERFECT_AUXILIARIES.has(before) || BE_FORMS.has(before))) continue;
    const range = verbRange(match, verb);
    addIssue(issues, text, 'PastTenseSeen', range.start, range.end,
      'Use “saw”, or add “have” before “seen”.', [preserveCase(verb, 'saw')]);
  }

  for (const match of text.matchAll(
    /\b(?:someone|somebody|everyone|everybody|anyone|anybody|no one|nobody)\s+(have|are|were|do|don't|don’t)\b/giu,
  )) {
    const verb = match[1];
    if (verb === undefined || match.index === undefined) continue;
    const normalizedVerb = verb.toLocaleLowerCase('en').replace('’', "'");
    const replacement = INDEFINITE_PLURAL_VERBS.get(normalizedVerb);
    if (replacement === undefined) continue;
    const before = previousWord(text, match.index);
    if (before !== undefined && BASE_VERB_CONTEXT.has(before)) continue;
    const range = verbRange(match, verb);
    const opensSentence = atSentenceStart(text, match.index);
    // "Everyone have a seat." and "Everybody do your best." can be commands.
    if (opensSentence && (normalizedVerb === 'do' || normalizedVerb === "don't")) continue;
    if (opensSentence && normalizedVerb === 'have' && !PAST_PARTICIPLE.test(text.slice(range.end))) continue;
    addIssue(issues, text, 'IndefiniteSubjectAgreement', range.start, range.end,
      'Make the verb agree with its singular subject.', [preserveCase(verb, replacement)]);
  }

  for (const match of text.matchAll(
    /\b(?:the|these|those|my|our|your|their|his|her|many|several|both|all|some)\s+([\p{L}]+s)\s+([\p{L}]+)\b/giu,
  )) {
    const noun = match[1]?.toLocaleLowerCase('en');
    const verb = match[2];
    if (noun === undefined || verb === undefined) continue;
    if (/(?:ss|us|is|ics)$/u.test(noun) || SINGULAR_S_NOUNS.has(noun)) continue;
    // "The Netherlands has": a name ending in s is one thing.
    if (/^\p{Lu}/u.test(match[1] ?? '')) continue;
    const replacement = THIRD_PERSON_VERBS.get(verb.toLocaleLowerCase('en'));
    if (replacement === undefined) continue;
    // "Each of the students has" is singular, but "both of the students have" is plural.
    const start = match.index ?? 0;
    const before = previousWord(text, start);
    if (before !== undefined && PREPOSITIONS.has(before)) {
      const plural = before === 'of' && /\b(?:most|both|all|many|few|several|some|two|three|four|five)\s+of\s+$/iu.test(text.slice(0, start));
      if (!plural) continue;
    }
    const range = verbRange(match, verb);
    addIssue(issues, text, 'PluralNounAgreement', range.start, range.end,
      'Use the plural verb form with a plural subject.', [preserveCase(verb, replacement)]);
  }

  for (const match of text.matchAll(/\b(less)\s+([\p{L}]+)\b/giu)) {
    const less = match[1];
    const noun = match[2]?.toLocaleLowerCase('en');
    if (less === undefined || noun === undefined || match.index === undefined) continue;
    if (!COUNT_NOUNS.has(noun)) continue;
    addIssue(issues, text, 'FewerWithCountNouns', match.index, match.index + less.length,
      'Use “fewer” with things you can count.', [preserveCase(less, 'fewer')]);
  }

  for (const match of text.matchAll(/\b(?:look|looks|looking|looked)\s+forward\s+to\s+([\p{L}]+)\b/giu)) {
    const verb = match[1];
    if (verb === undefined) continue;
    const gerund = FORWARD_TO_GERUNDS.get(verb.toLocaleLowerCase('en'));
    if (gerund === undefined) continue;
    const range = verbRange(match, verb);
    addIssue(issues, text, 'LookForwardToGerund', range.start, range.end,
      'Use the -ing form after “look forward to”.', [preserveCase(verb, gerund)]);
  }

  for (const match of text.matchAll(/\b(am|is|are)\s+agree\b/giu)) {
    const auxiliary = match[1];
    if (auxiliary === undefined || match.index === undefined) continue;
    const replacement = AGREE_FORMS.get(auxiliary.toLocaleLowerCase('en'));
    if (replacement === undefined) continue;
    addIssue(issues, text, 'AgreeIsAVerb', match.index, match.index + match[0].length,
      '“Agree” is a verb, so it does not need “am”, “is”, or “are”.', [preserveCase(match[0], replacement)]);
  }

  for (const match of text.matchAll(/\byour welcome\b(?=\s*(?:[.!,]|$))/giu)) {
    if (match.index === undefined) continue;
    // "Thanks for your welcome." is the noun.
    const before = previousWord(text, match.index);
    if (before !== undefined && (PREPOSITIONS.has(before) || before === 'thank')) continue;
    addIssue(issues, text, 'YoureWelcome', match.index, match.index + match[0].length,
      'Use “you’re” (you are) here.', [preserveCase(match[0], "you're welcome")]);
  }

  for (const match of text.matchAll(
    /(?<=^|[.!?]\s+|\b(?:and|but|because|so)\s+)there(?=\s+(?:going|coming|leaving|trying|working|playing|waiting|looking|doing)\b(?!\s+to\s+be\b))/giu,
  )) {
    if (match.index === undefined) continue;
    addIssue(issues, text, 'TheyreForThere', match.index, match.index + match[0].length,
      'Use “they’re” (they are) here.', [preserveCase(match[0], "they're")]);
  }

  for (const match of text.matchAll(
    /\b(?:go|goes|going|went|gone|been|get|got|over|out|in|to|stay|live|lives|lived|sit|stand)\s+(their)\b(?=\s*(?:[.!?,;]|$))/giu,
  )) {
    const their = match[1];
    if (their === undefined) continue;
    const range = verbRange(match, their);
    addIssue(issues, text, 'ThereForPlace', range.start, range.end,
      'Use “there” for a place.', [preserveCase(their, 'there')]);
  }

  for (const match of text.matchAll(
    /\b(?:to|will|would|could|might|may|can|can't|cannot|don't|didn't|not|never)\s+(loose)\s+(?=(?:weight|track|money|time|interest|control|sleep|hope|focus|count|my|your|his|her|our|their|the|it|this|that)\b)/giu,
  )) {
    const loose = match[1];
    if (loose === undefined) continue;
    const range = verbRange(match, loose);
    addIssue(issues, text, 'LoseNotLoose', range.start, range.end,
      'Use “lose” (to misplace or stop having).', [preserveCase(loose, 'lose')]);
  }

  return issues;
}

/** Check the local rules alone, retaining the first finding for each exact range. */
export function lintSupplementalGrammar(
  text: string,
  hasPrefixCompletion?: PrefixCheck,
  wordPairs?: WordPairs,
): readonly WritingIssue[] {
  return Object.freeze([...collectGrammarIssues(text, hasPrefixCompletion, wordPairs).values()]);
}

export function supplementGrammarIssues(
  primaryIssues: readonly WritingIssue[],
  text: string,
  hasPrefixCompletion?: PrefixCheck,
  wordPairs?: WordPairs,
): readonly WritingIssue[] {
  const supplemental = collectGrammarIssues(text, hasPrefixCompletion, wordPairs);
  for (const { category, range } of primaryIssues) {
    if (supplemental.size === 0) break;
    if (category !== 'style') supplemental.delete(rangeKey(range.start, range.end));
  }
  const issues = [...primaryIssues, ...supplemental.values()];
  // "Add a full stop" never hides a real error on the last word ("the the", "for all intensive purposes").
  const kept = issues.filter((issue) => issue.ruleId !== 'SentenceEndingPunctuation' || !issues.some((other) => (
    other !== issue && other.category !== 'style' &&
    other.range.start < issue.range.end && issue.range.start < other.range.end
  )));
  return Object.freeze(
    kept.sort(
      (left, right) =>
        Number(left.category === 'style') - Number(right.category === 'style'),
    ),
  );
}
