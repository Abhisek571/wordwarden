// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WordwardenCore } from '#/engines/wordwarden-core';
import { lintSupplementalGrammar } from '#/engines/grammar-rules';
import { createProductionEngine } from './helpers/production-engine';

let engine: WordwardenCore;

beforeAll(async () => {
  engine = await createProductionEngine();
}, 60_000);

afterAll(async () => {
  await engine.dispose();
});

describe('grammar in context', () => {
  it.each([
    ['Most of the systems runs on electricity.', 'runs', 'run'],
    ['Both of my friends has a car.', 'has', 'have'],
    ['This are a test.', 'are', 'is'],
    ['That were an exciting game.', 'were', 'was'],
    ['This are an interesting example.', 'are', 'is'],
    ['Each of the students have a book.', 'have', 'has'],
    ['One of my friends are coming.', 'are', 'is'],
    ['The keys to the cabinet is missing.', 'is', 'are'],
    ['The result of the tests were surprising.', 'were', 'was'],
    ['The results of the test was surprising.', 'was', 'were'],
    ['The price of the tickets have gone up.', 'have', 'has'],
    ['The list of items are missing.', 'are', 'is'],
    ['My friends at the office was late.', 'was', 'were'],
    ['The dogs in the park barks at strangers.', 'barks', 'bark'],
    ['The dogs in the park has had enough exercise.', 'has', 'have'],
    ['The books on the shelf has dust on them.', 'has', 'have'],
    ['The number of students have increased.', 'have', 'has'],
    ['The children in the room is quiet.', 'is', 'are'],
    ['I want go home.', 'go', 'to go'],
    ['She wants go to school.', 'go', 'to go'],
    ['I need go to work.', 'go', 'to go'],
    ['We decided leave early.', 'leave', 'to leave'],
    ['I look forward hearing from you.', 'hearing', 'to hearing'],
    ['We are looking forward meeting you.', 'meeting', 'to meeting'],
    ['I would like know more.', 'know', 'to know'],
    ['How are you.', '.', '?'],
    ['Where are you going.', '.', '?'],
    ['Do you know the answer.', '.', '?'],
    ['Does it work.', '.', '?'],
    ['Have you read this book.', '.', '?'],
    ['Are you coming home.', '.', '?'],
    ['When will you leave.', '.', '?'],
  ])('corrects only the intended word or mark in %s', async (text, original, replacement) => {
    const start = original === '.' ? text.length - 1 : text.indexOf(' ' + original + ' ') + 1;
    const issues = await engine.lint(text);
    expect(issues).toMatchObject([{
      originalText: original,
      range: { start, end: start + original.length },
      replacements: [replacement],
      category: original === '.' ? 'punctuation' : 'grammar',
    }]);
    const corrected = text.slice(0, start) + replacement + text.slice(start + original.length);
    expect(await engine.lint(corrected)).toEqual([]);
  });

  it.each([
    'The people who did this are a team.',
    'The things that were a problem are fixed.',
    'This is a test.',
    'Those are a few good options.',
    'Each of the students has a book.',
    'Each of my friends has a car.',
    'One of the students has arrived.',
    'The keys to the cabinet are missing.',
    'The list of the items has changed.',
    'The price of the tickets has gone up.',
    'The number of students has increased.',
    'The result of the tests shows progress.',
    'The effects of the medicine have faded.',
    'The results of the test runs were consistent.',
    'The effects of the peace talks are unclear.',
    'The results of the test runs can be shared.',
    'The results of the test runs might be wrong.',
    'The effects of the peace talks haven’t been studied.',
    'The children in the room are quiet.',
    'The people in the office have left.',
    'The majority of students are happy.',
    'A number of students are here.',
    'The group of people is ready.',
    'The group of people are ready.',
    'The news about the tests is good.',
    'Does each of the students have a pen?',
    'If one of the students were absent, we would wait.',
    'The keys and the key to the cabinet are missing.',
    'The students who have arrived are waiting.',
    'We need help with the report.',
    'I need sleep.',
    'I need leave for my wedding.',
    'You need leave to enter the country.',
    'I want Go installed.',
    'I need Go for the build.',
    'I want go-kart tickets.',
    'I need know-how to succeed.',
    'Are you in St. Louis?',
    'Does he know Prof. Williams?',
    'We need go no further.',
    'I want work that matters.',
    'I would like more time.',
    'I look forward to hearing from you.',
    'I look forward to meeting you.',
    'We decided to leave early.',
    'I know where you are.',
    'What a lovely day.',
    'Please tell me where you are going.',
    'Do it now.',
    'Have it ready by Monday.',
    'Do it again. Have it delivered tomorrow.',
    'Could you please send me the report.',
    'Had I known, I would have stopped.',
    'Were I in charge, I would wait.',
    'Are you coming home?',
    'Do you know Mr. Smith?',
    'Are you going to the U.S.?',
    'Where are you going...',
    'Have you read this book?',
  ])('leaves this alone: %s', async (text) => {
    expect(await engine.lint(text)).toEqual([]);
  });

  it('keeps the comma and final mark usable separately in the production engine', async () => {
    const input = 'When the meeting ended we reviewed the plan';
    const punctuation = async (text: string) => (await engine.lint(text))
      .filter((issue) => issue.category === 'punctuation')
      .map((issue) => issue.replacements[0]);
    expect(await punctuation(input)).toEqual(['ended,', 'plan.']);
    expect(await punctuation('When the meeting ended, we reviewed the plan')).toEqual(['plan.']);
    expect(await punctuation(input + '.')).toEqual(['ended,']);
    expect(await punctuation('When the meeting ended, we reviewed the plan.')).toEqual([]);
    expect(await punctuation('When did you finish the plan')).toEqual(['plan?']);
  });

  it('adds a full stop to an unfinished command with an object pronoun', () => {
    expect(lintSupplementalGrammar('Have it ready by Monday')).toMatchObject([{
      ruleId: 'SentenceEndingPunctuation', replacements: ['Monday.'],
    }]);
  });

  it('checks consecutive direct questions and leaves abbreviations alone', () => {
    const findings = lintSupplementalGrammar('Where are you going. When will you arrive.');
    expect(findings.map((issue) => issue.range.start)).toEqual([19, 41]);
    expect(lintSupplementalGrammar('Is it true that he lives on Oak Ave. near the school?')).toEqual([]);
  });

  it('keeps offsets in a paragraph with repeated marks and a line break', () => {
    const text = 'That is fine. Where are you going.\nEach of the students have a pen.';
    const issues = lintSupplementalGrammar(text);
    expect(issues).toHaveLength(2);
    expect(issues).toContainEqual(expect.objectContaining({
      range: { start: text.indexOf('.\n'), end: text.indexOf('.\n') + 1 }, replacements: ['?'],
    }));
    expect(issues).toContainEqual(expect.objectContaining({
      range: { start: text.indexOf('have'), end: text.indexOf('have') + 4 }, replacements: ['has'],
    }));
  });
});
