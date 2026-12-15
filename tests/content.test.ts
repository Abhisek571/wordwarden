import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '#/core/settings';
import type { WritingIssue } from '#/core/types';

type Answer = Readonly<{ ok: boolean; issues?: readonly WritingIssue[] }>;

const runtime = vi.hoisted(() => ({
  checkedTexts: [] as string[],
  answer: null as null | ((text: string) => Promise<Answer>),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'wordwarden',
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: vi.fn(async (request: { type: string; text?: string }) => {
        if (request.type === 'settings:get') return { ok: true, settings: DEFAULT_SETTINGS };
        if (request.type !== 'engine:lint') return { ok: true };
        runtime.checkedTexts.push(request.text ?? '');
        return runtime.answer === null ? { ok: true, issues: [] } : runtime.answer(request.text ?? '');
      }),
    },
    storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  },
}));

const PAST_ONE_CHECK_MS = 400;
let stop: (() => void)[] = [];

function issueFor(text: string, word: string, replacement: string): WritingIssue {
  const start = text.indexOf(word);
  return {
    id: `${word}-${start}`, source: 'core', ruleId: 'SpellCheck', range: { start, end: start + word.length },
    category: 'spelling', message: `Did you mean to spell ${word} this way?`, replacements: [replacement],
    originalText: word, issueHash: word,
  };
}

async function startChecking(): Promise<void> {
  const { startTypeCheck } = await import('../entrypoints/content');
  await startTypeCheck({ abort: () => undefined, onInvalidated: (callback) => { stop.push(callback); } });
}

function field<K extends 'input' | 'textarea' | 'div'>(tag: K, text: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (element instanceof HTMLDivElement) {
    element.contentEditable = 'true';
    element.tabIndex = 0;
    element.textContent = text;
  } else {
    (element as HTMLInputElement).value = text;
  }
  // happy-dom lays nothing out, and a field with no box counts as hidden.
  element.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  document.body.append(element);
  return element;
}

function badgeState(): string | undefined {
  return document.getElementById('typecheck-root')?.dataset.state;
}

beforeEach(() => {
  vi.stubGlobal('defineContentScript', vi.fn());
  vi.useFakeTimers();
  document.body.innerHTML = '';
  runtime.checkedTexts.length = 0;
  runtime.answer = null;
});

afterEach(() => {
  for (const callback of stop) callback();
  stop = [];
  vi.useRealTimers();
});

describe('a field that turns private', () => {
  const changes: readonly [string, (input: HTMLInputElement) => void][] = [
    ['a password field', (input) => { input.type = 'password'; }],
    ['a payment field', (input) => { input.autocomplete = 'cc-number'; }],
    ['a one-time code', (input) => { input.autocomplete = 'one-time-code'; }],
    ['a disabled field', (input) => { input.disabled = true; }],
    ['a read-only field', (input) => { input.readOnly = true; }],
  ];

  it.each(changes)('is not read by a check already waiting: %s', async (_name, change) => {
    await startChecking();
    const input = field('input', 'hunter2 secret');
    input.focus();
    change(input);
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual([]);
  });

  it.each(changes)('is not sent by a check waiting for its turn: %s', async (_name, change) => {
    let finishFirst = (): void => undefined;
    runtime.answer = () => new Promise((resolve) => { finishFirst = () => resolve({ ok: true, issues: [] }); });
    await startChecking();
    const input = field('input', 'first text');
    input.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['first text']);
    input.value = 'hunter2 secret';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    change(input);
    finishFirst();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['first text']);
  });

  it('loses its badge and stays unchecked after "show password"', async () => {
    runtime.answer = async (text) => ({ ok: true, issues: [issueFor(text, 'teh', 'the')] });
    await startChecking();
    const input = field('input', 'teh word');
    input.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(badgeState()).toBe('issues');
    input.type = 'password';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(badgeState()).toBeUndefined();
    input.type = 'text';
    input.value = 'hunter2';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['teh word']);
  });
});

describe('a rich editor the page fills in', () => {
  it('is checked again when it was empty at first', async () => {
    await startChecking();
    const editor = field('div', '');
    editor.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual([]);
    editor.textContent = 'A saved draft.';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(['A saved draft.']);
  });

  it('is not checked again when only its markup changed', async () => {
    await startChecking();
    const editor = field('div', 'A saved draft.');
    editor.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    editor.innerHTML = '<b>A saved</b> draft.';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(['A saved draft.']);
  });
});

describe('the marker on the page', () => {
  it('is added only once a field is checked', async () => {
    await startChecking();
    expect(document.getElementById('typecheck-root')).toBeNull();
    field('textarea', 'Some text.').focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(document.getElementById('typecheck-root')).not.toBeNull();
  });
});
