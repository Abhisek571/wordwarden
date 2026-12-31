import { describe, expect, it } from 'vitest';
import type { WritingIssue } from '#/core/types';
import {
  lintSupplementalGrammar,
  supplementGrammarIssues,
} from '#/engines/grammar-rules';

const example =
  'Me and my friend was going to the shops yesterday but we doesnt know where it is so we was walking around for nearly two hour and then someone tell us that the shop have already closed before we got there.';

function issue(
  id: string,
  category: WritingIssue['category'],
  start: number,
  end: number,
): WritingIssue {
  return Object.freeze({
    id,
    source: 'core',
    ruleId: id,
    range: Object.freeze({ start, end }),
    category,
    message: id,
    replacements: Object.freeze([]),
    originalText: '',
    issueHash: id,
  });
}

describe('supplemental grammar rules', () => {
  it('reads the immediate context of each repeated clause', () => {
    const phrase = 'Have I seen it? I seen it. Should anyone know? I have seen it. ';
    const text = phrase.repeat(250);
    const expected = Array.from({ length: 250 }, (_, index) => index * phrase.length + phrase.indexOf('seen it.'));
    const issues = supplementGrammarIssues([], text);
    expect(issues.map((item) => item.range.start)).toEqual(expected);
    expect(issues.every((item) => item.replacements[0] === 'saw')).toBe(true);
  });

  it('marks only the last word after a tab when adding punctuation', () => {
    const issues = lintSupplementalGrammar('It was a long\tday');
    expect(issues).toMatchObject([{ originalText: 'day', replacements: ['day.'] }]);
  });

  it('distinguishes objects from subjects in a long list without full stops', () => {
    const line = 'How I met you was unusual\n';
    const text = line.repeat(500) + 'and you was there.';
    const issues = lintSupplementalGrammar(text);
    expect(issues).toMatchObject([{ originalText: 'was', replacements: ['were'] }]);
    expect(issues[0]?.range.start).toBe(text.lastIndexOf('was'));
  });

  it('finds the high-confidence grammar errors the core misses in the reported sentence', () => {
    const issues = lintSupplementalGrammar(example);
    const findings = issues.map((finding) => ({
      range: finding.range,
      problem: example.slice(finding.range.start, finding.range.end),
      replacement: finding.replacements[0],
    }));
    const firstWas = example.indexOf('was');
    const secondWas = example.indexOf('was', firstWas + 1);
    const hour = example.indexOf('hour');
    const tell = example.indexOf('tell');
    const have = example.indexOf('have');

    expect(findings).toEqual(expect.arrayContaining([
      { range: { start: 0, end: 16 }, problem: 'Me and my friend', replacement: 'My friend and I' },
      { range: { start: firstWas, end: firstWas + 3 }, problem: 'was', replacement: 'were' },
      { range: { start: secondWas, end: secondWas + 3 }, problem: 'was', replacement: 'were' },
      { range: { start: hour, end: hour + 4 }, problem: 'hour', replacement: 'hours' },
      { range: { start: tell, end: tell + 4 }, problem: 'tell', replacement: 'told' },
      { range: { start: have, end: have + 4 }, problem: 'have', replacement: 'had' },
    ]));
  });

  it('does not treat a sentence-opening imperative as subject-verb disagreement', () => {
    expect(lintSupplementalGrammar('Someone tell us!')).toEqual([]);
  });

  it('leaves joined clauses, gerund-phrase subjects, and modifiers before "have" alone', () => {
    const clean = [
      'Understanding concepts and ideas is a more important way of studying.',
      'I was tired and the night is meant for sleeping.',
      'Many companies around the world have introduced new practices.',
      'Members that already have the certification will return.',
      'This will have a great effect on him.',
      'Therefore people will be able to live with nature.',
    ];
    for (const text of clean) expect(lintSupplementalGrammar(text), text).toEqual([]);
    expect(lintSupplementalGrammar('Me and my friend was late.').map((finding) => finding.replacements[0]))
      .toEqual(['My friend and I', 'were']);
    expect(lintSupplementalGrammar('However the shop have closed.').map((finding) => finding.ruleId))
      .toEqual(['IntroductoryComma', 'SingularSubjectHave']);
  });

  it('detects agreement after a spelling correction creates a valid contraction', () => {
    const text = "We doesn't know.";
    const issues = lintSupplementalGrammar(text);

    expect(issues).toHaveLength(1);
    expect(text.slice(issues[0]?.range.start, issues[0]?.range.end)).toBe("doesn't");
    expect(issues[0]?.replacements[0]).toBe("don't");
  });

  it('keeps style secondary and does not duplicate an existing grammar range', () => {
    const wasStart = example.indexOf('was');
    const style = issue('LongSentences', 'style', 0, example.length);
    const grammar = issue('ExistingAgreement', 'grammar', wasStart, wasStart + 3);
    const combined = supplementGrammarIssues([style, grammar], example);

    expect(combined.at(-1)?.category).toBe('style');
    expect(
      combined.filter(
        (finding) => finding.range.start === wasStart && finding.range.end === wasStart + 3,
      ),
    ).toHaveLength(1);
  });

  it('offers only supported local punctuation corrections with exact ranges', () => {
    const text = 'We walked for two hour. It was a two hour walk and we dont agree';
    const findings = lintSupplementalGrammar(text);

    expect(findings.map((finding) => ({
      category: finding.category,
      original: text.slice(finding.range.start, finding.range.end),
      replacement: finding.replacements[0],
    }))).toEqual(expect.arrayContaining([
      { category: 'grammar', original: 'hour', replacement: 'hours' },
      { category: 'punctuation', original: 'two hour', replacement: 'two-hour' },
      { category: 'punctuation', original: 'dont', replacement: "don't" },
      { category: 'punctuation', original: 'agree', replacement: 'agree.' },
    ]));
  });

  it('does not require sentence-ending punctuation for a single word', () => {
    expect(lintSupplementalGrammar('hello')).toEqual([]);
    expect(lintSupplementalGrammar('thta')).toEqual([]);
  });

  it('still offers sentence-ending punctuation for a sentence of four or more words', () => {
    const text = 'i went home very late';
    const issue = lintSupplementalGrammar(text).find(
      (finding) => finding.ruleId === 'SentenceEndingPunctuation',
    );

    expect(issue?.replacements).toEqual(['late.']);
  });

  it('leaves chat lines, sign-offs, headings, links and addresses alone', () => {
    for (const text of ['hello there', 'Thanks for the gift.\nBest,\nAlice', 'Figure 1: System overview of the app',
      'Read more at https://example.com/about-us', 'Write to me at alice@example.com']) {
      expect(lintSupplementalGrammar(text).some((finding) => finding.ruleId === 'SentenceEndingPunctuation'), text)
        .toBe(false);
    }
  });

  it('defers sentence-ending punctuation when the final token has a prefix completion', () => {
    const issues = lintSupplementalGrammar('the const', (token) => token === 'const');

    expect(issues.find((finding) => finding.ruleId === 'SentenceEndingPunctuation')).toBeUndefined();
  });

  it('merges a doubled comma, with or without a space between', () => {
    const issues = lintSupplementalGrammar('It was slow,, like, , a snail.')
      .filter((finding) => finding.ruleId === 'RepeatedComma');

    expect(issues.map((issue) => [issue.originalText, issue.replacements, issue.category])).toEqual([
      [',,', [','], 'punctuation'],
      [', ,', [','], 'punctuation'],
    ]);
  });

  it('reduces multiple interior spaces without changing tabs, line breaks, or indentation', () => {
    const text = 'Use  one space.\n  Keep\tthis unchanged.';
    const issue = lintSupplementalGrammar(text).find(
      (finding) => finding.ruleId === 'MultipleSpaces',
    );

    expect(issue).toMatchObject({
      range: { start: 3, end: 5 },
      replacements: [' '],
      category: 'punctuation',
    });
  });
});

describe('punctuation after an opening clause', () => {
  function punctuate(text: string): string {
    return lintSupplementalGrammar(text)
      .filter((issue) => issue.category === 'punctuation')
      .sort((left, right) => right.range.start - left.range.start)
      .reduce((result, { range, replacements }) => (
        result.slice(0, range.start) + replacements[0] + result.slice(range.end)
      ), text);
  }

  it.each([
    ['When the lights dimmed we sat down', 'When the lights dimmed, we sat down.'],
    ['Before the doors opened the crowd gathered', 'Before the doors opened, the crowd gathered.'],
    ['After we reviewed the draft our editor replied', 'After we reviewed the draft, our editor replied.'],
    ['Because the bus was late I walked home.', 'Because the bus was late, I walked home.'],
    ['Although it was cold they stayed outside', 'Although it was cold, they stayed outside.'],
    ['While the water was boiling she prepared tea', 'While the water was boiling, she prepared tea.'],
    ['Even though we arrived early the show had started', 'Even though we arrived early, the show had started.'],
    ['When the train arrived, we left', 'When the train arrived, we left.'],
    ['When you arrive call me at home', 'When you arrive, call me at home.'],
    ['When you arrive, call me at home', 'When you arrive, call me at home.'],
    ['If it rains will you stay home', 'If it rains, will you stay home?'],
    ['If you need it do you call me', 'If you need it, do you call me?'],
    ['When I called you did you answer', 'When I called you, did you answer?'],
    ['If you are reading this you can reply.', 'If you are reading this, you can reply.'],
    ['When you arrive please let me know', 'When you arrive, please let me know.'],
    ['After we downloaded the newly released software we installed it.',
      'After we downloaded the newly released software, we installed it.'],
    ['When we arrived the family celebrated.', 'When we arrived, the family celebrated.'],
    ['When you need it you can call me.', 'When you need it, you can call me.'],
    ['When we arrived it was you', 'When we arrived, it was you.'],
    ['If you have a question please let me know', 'If you have a question, please let me know.'],
    ['If you can do it you should call home.', 'If you can do it, you should call home.'],
    ['If it rains we will stay home.', 'If it rains, we will stay home.'],
    ['When you are ready we can leave.', 'When you are ready, we can leave.'],
    ['After we reached the station we went home.', 'After we reached the station, we went home.'],
    ['After we received the letter we read it.', 'After we received the letter, we read it.'],
    ['When I bought the chair I sat down.', 'When I bought the chair, I sat down.'],
    ['After I reached the door she gave me a key.', 'After I reached the door, she gave me a key.'],
    ['When the rain stops, will you go outside', 'When the rain stops, will you go outside?'],
    ['Good news!\nWhen I arrived\twe started', 'Good news!\nWhen I arrived,\twe started.'],
  ])('places each mark once in %s', (input, expected) => {
    expect(punctuate(input)).toBe(expected);
    expect(punctuate(expected)).toBe(expected);
  });

  it.each([
    'We stayed home because it rained.',
    'I wonder when the lights dimmed and the show started.',
    'When did the meeting start?',
    'When I realized the team needed time, I waited.',
    'When I heard that the train was late, I called.',
    'Even though he knows the offer is real.',
    'When you understand the problem is up to you.',
    'When you understand the idea is one way you can measure progress.',
    'When she told me that the door was open.',
    'When the door opened and the dogs ran outside.',
    'If the project you started is over budget.',
    'If there is anything I can do to help you with your application, please let me know.',
    'After I read the book you recommended to me last week on the phone, I decided to travel.',
    'If this is what you want.',
    'If there is anything I can do.',
    'If you are happy with the work we have done.',
    'While we were eating the pizza I ordered last night.',
    'After we received the tickets you sent yesterday.',
    'When I arrived at the hotel we booked a week ago.',
    'After we reached the office they rented a month earlier.',
    'After she received the letter he wrote a year ago.',
    'When we finished the project they started the previous year.',
    'If you have the time it takes to finish.',
    'If you can see the benefits I have listed.',
    'If you want to know how they make money.',
    'When they make you work harder.',
    'If it makes you feel better.',
    'If this helps you get started.',
    'When the work you do is hard.',
    'If I can make it work.',
    'When I make it work.',
    'When you go places you have never seen.',
    'If you need work you can do from home.',
    'If we need time we can spend together.',
    'When you need help you can trust.',
    'If you can get it to work.',
    'If we agree the report was wrong.',
    'When I stopped the car he was driving.',
    'While we read the book the teacher recommended.',
    'If people want to live the way they prefer.',
    'When we discussed the rules they followed in class and the changes they wanted to make.',
    'When I realized the bus was late.',
    'When I saw the book you liked.',
    'After we finished the report.',
    'After the party the guests went home.',
    'Before we started\nwe reviewed the draft.',
    'While I waited for the delayed flight, I read a book.',
    'When I opened the door and the dog barked, I smiled.',
  ])('leaves %s alone', (text) => {
    expect(punctuate(text)).toBe(text);
  });

  it('keeps the comma independent of an unfinished last word', () => {
    const text = '📬 Done. When we arrived we checked the sche';
    const start = text.indexOf('arrived');
    expect(lintSupplementalGrammar(text, (token) => token === 'sche')).toMatchObject([{
      ruleId: 'IntroductoryClauseComma', category: 'punctuation',
      range: { start, end: start + 'arrived'.length }, originalText: 'arrived', replacements: ['arrived,'],
    }]);
  });
});

describe('sentence-ending punctuation', () => {
  function ending(text: string): string | undefined {
    return lintSupplementalGrammar(text)
      .find((finding) => finding.ruleId === 'SentenceEndingPunctuation')?.replacements[0];
  }

  it('suggests a question mark for questions', () => {
    expect(ending('why was the file changed')).toBe('changed?');
    expect(ending('Did you send the report')).toBe('report?');
    expect(ending('should we start now')).toBe('now?');
  });

  it('keeps a full stop for statements and commands', () => {
    expect(ending('When you finish remember to lock up')).toBe('up.');
    expect(ending('When the lights turn green drive straight ahead')).toBe('ahead.');
    expect(ending('the file has now changed')).toBe('changed.');
    expect(ending('Do it right now')).toBe('now.');
    expect(ending('Have a really nice day')).toBe('day.');
    expect(ending('What a great day it was')).toBe('was.');
  });
});
