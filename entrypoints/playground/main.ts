import { startTypeCheck } from '../content';
import { TYPING_BESTS_KEY, accuracyPercent, createTypingMeter, typedCharacterCount, wordsPerMinute } from '#/core/typing-stats';
import { browser } from 'wxt/browser';
import { PLAYGROUND_PANEL_KEY } from '#/core/storage';
import { parseRecords, RECORD_KEYS, saveTestResult, type RecordKey } from './records';
import { PARAGRAPHS } from './paragraphs';
import './style.css';

const invalidationCallbacks = new Set<() => void>();
let invalidated = false;

function abort(): void {
  if (invalidated) return;
  invalidated = true;
  for (const callback of invalidationCallbacks) callback();
  invalidationCallbacks.clear();
}

const status = document.querySelector('#playground-status');
const stats = Object.freeze({
  wpm: document.querySelector<HTMLElement>('[data-stat="wpm"]'),
  mistakes: document.querySelector<HTMLElement>('[data-stat="mistakes"]'),
  accuracy: document.querySelector<HTMLElement>('[data-stat="accuracy"]'),
});

void startTypeCheck(
  Object.freeze({
    abort,
    onInvalidated(callback: () => void): void {
      if (invalidated) callback();
      else invalidationCallbacks.add(callback);
    },
  }),
  Object.freeze({ alwaysEnabled: true }),
).catch((error: unknown) => {
  if (status !== null) {
    status.textContent = `Wordwarden could not start: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
});

window.addEventListener('pagehide', (event: PageTransitionEvent) => {
  if (!event.persisted) abort();
});

const editor = document.querySelector<HTMLTextAreaElement>('#editor');


// Typing-test numbers. Speed counts only typed characters (5 per word) over the time spent typing:
// pauses longer than a few seconds are left out, and a new test starts over.
const meter = createTypingMeter();

// Mistakes are words that differ from the test paragraph.
type TestState = Readonly<{ words: readonly string[]; finished: boolean }>;
let test: TestState | null = null;
let testWrong = 0;
let testCompleted = 0;
const target = document.querySelector<HTMLElement>('[data-testid="test-target"]');
const result = document.querySelector<HTMLElement>('[data-testid="test-result"]');
const startButton = document.querySelector<HTMLButtonElement>('[data-action="start"]');
const stopButton = document.querySelector<HTMLButtonElement>('[data-action="stop"]');
const timerValue = document.querySelector<HTMLElement>('[data-stat="time"]');
const resetBests = document.querySelector<HTMLButtonElement>('[data-action="reset-bests"]');

// The clock starts with the first key typed in a test and stops when the test ends or is stopped.
let testStartedAt: number | null = null;
let testElapsed = 0;
let timerHandle: number | null = null;

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

function renderTimer(): void {
  if (testStartedAt !== null) testElapsed = performance.now() - testStartedAt;
  if (timerValue !== null) timerValue.textContent = formatTime(testElapsed);
}

function stopTimer(): void {
  renderTimer();
  testStartedAt = null;
  if (timerHandle !== null) window.clearInterval(timerHandle);
  timerHandle = null;
}

function showRecord(key: RecordKey, value: number | undefined, kind: 'best' | 'average'): void {
  const cell = document.querySelector<HTMLElement>(`[data-${kind}="${key}"]`);
  if (cell === null) return;
  if (value === undefined) cell.textContent = '–';
  else if (key === 'time') cell.textContent = formatTime(value);
  else if (key === 'accuracy') cell.textContent = `${Math.floor(value)}%`;
  else cell.textContent = kind === 'average' && key === 'mistakes' ? value.toFixed(1) : String(Math.round(value));
}

const historyPanel = document.querySelector<HTMLDetailsElement>('#history');
const currentPanel = document.querySelector<HTMLElement>('[aria-labelledby="current-heading"]');
if (historyPanel !== null) historyPanel.open = window.matchMedia('(min-width: 861px)').matches;

function renderBests(value: unknown): void {
  const records = parseRecords(value);
  for (const key of RECORD_KEYS) {
    showRecord(key, records.best[key], 'best');
    const total = records.total[key];
    showRecord(key, total === undefined || total.count === 0 ? undefined : total.sum / total.count, 'average');
  }
  const count = records.total.time?.count ?? 0;
  const tests = document.querySelector('[data-testid="average-count"]');
  if (tests !== null) tests.textContent = count === 0 ? '' : `${count} test${count === 1 ? '' : 's'}`;
  const empty = count === 0 && Object.keys(records.best).length === 0;
  if (resetBests !== null) resetBests.hidden = empty;
  if (historyPanel !== null) historyPanel.hidden = empty;
}

function reportSaveFailure(): void {
  if (status !== null) status.textContent = 'Wordwarden could not save your typing test records.';
}

// A reset in another tab can arrive before the initial read returns.
let recordsChanged = false;
const onRecordsChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
  const change = changes[TYPING_BESTS_KEY];
  if (area !== 'local' || change === undefined) return;
  recordsChanged = true;
  renderBests(change.newValue);
};
browser.storage.onChanged.addListener(onRecordsChanged);
invalidationCallbacks.add(() => browser.storage.onChanged.removeListener(onRecordsChanged));
void browser.storage.local.get(TYPING_BESTS_KEY).then((stored) => {
  if (!recordsChanged) renderBests(stored[TYPING_BESTS_KEY]);
}, () => {
  if (!recordsChanged && status !== null) status.textContent = 'Wordwarden could not load your typing test records.';
});

resetBests?.addEventListener('click', () => {
  if (window.confirm('Reset your typing test average and best?')) void saveTestResult(null).catch(reportSaveFailure);
});

// Keep the last completed result visible until the next test starts.
function renderStats(): void {
  if (currentPanel !== null) currentPanel.hidden = test === null;
  if (test === null) return;
  const typing = meter.read();
  const wpm = wordsPerMinute(typing.characters, typing.typingMs);
  const accuracy = accuracyPercent(testCompleted, testWrong);
  if (stats.wpm !== null) stats.wpm.textContent = wpm === null ? '–' : String(wpm);
  if (stats.mistakes !== null) stats.mistakes.textContent = String(testWrong);
  if (stats.mistakes !== null) stats.mistakes.dataset.some = String(testWrong > 0);
  if (stats.accuracy !== null) stats.accuracy.textContent = accuracy === null ? '–' : `${accuracy}%`;
  if (test?.finished === true && result !== null) {
    result.textContent = `Finished: ${wpm ?? '–'} WPM, ${accuracy ?? '–'}% accuracy, ${testWrong} wrong word${testWrong === 1 ? '' : 's'}.`;
  }
}

let nextWord: Element | undefined;

// Marks each paragraph word as right, wrong or next, and ends the test after the last word.
function trackTest(): void {
  const current = test;
  if (current === null || current.finished || target === null) return;
  const value = editor?.value ?? '';
  const typed = value.trim().split(/\s+/u).filter((word) => word.length > 0);
  const last = current.words.length - 1;
  let completed = /\s$/u.test(value) ? typed.length : Math.max(0, typed.length - 1);
  if (typed.length === current.words.length && typed[last] === current.words[last]) completed = typed.length;
  completed = Math.min(completed, current.words.length);
  testCompleted = completed;
  testWrong = 0;
  const spans = target.children;
  for (let index = 0; index < spans.length; index += 1) {
    const span = spans[index];
    if (!(span instanceof HTMLElement)) continue;
    const state = index < completed ? (typed[index] === current.words[index] ? 'right' : 'wrong') : index === completed ? 'next' : '';
    if (state === 'wrong') testWrong += 1;
    if ((span.dataset.state ?? '') === state) continue;
    if (state === '') delete span.dataset.state;
    else span.dataset.state = state;
  }
  // Read layout after updating the words, once per word boundary.
  const next = spans[completed];
  if (next instanceof HTMLElement && next !== nextWord) {
    target.scrollTop = next.offsetTop - target.clientHeight / 3;
  }
  nextWord = next;
  renderGhost(current, typed, completed, value);
  if (completed === current.words.length) {
    test = Object.freeze({ ...current, finished: true });
    stopTimer();
    if (startButton !== null) startButton.textContent = 'Start another test';
    if (stopButton !== null) stopButton.hidden = true;
    const typing = meter.read();
    // A pasted paragraph finishes the test at once; only a typed, timed test counts toward the bests.
    if (testElapsed > 0 && typing.characters > 0 && typing.typingMs > 0) {
      void saveTestResult({
        time: testElapsed,
        wpm: wordsPerMinute(typing.characters, typing.typingMs),
        accuracy: accuracyPercent(testCompleted, testWrong),
        mistakes: testWrong,
      }).catch(reportSaveFailure);
    }
  }
}

const ghost = document.querySelector<HTMLElement>('.ghost');
const ghostTyped = document.querySelector<HTMLElement>('.ghost-typed');
const ghostRest = document.querySelector<HTMLElement>('.ghost-rest');

// The faint copy shows what is left to type, starting right after the cursor. It follows the words, not the
// letters, so a mistyped word does not push the rest of the paragraph out of line.
function renderGhost(current: TestState | null, typed: readonly string[], completed: number, value: string): void {
  if (ghostTyped === null || ghostRest === null) return;
  if (current === null || completed >= current.words.length) {
    ghostTyped.textContent = '';
    ghostRest.textContent = '';
    return;
  }
  const partial = completed < typed.length ? typed[completed] ?? '' : '';
  const word = current.words[completed] ?? '';
  const rest = current.words.slice(completed + 1).join(' ');
  const remainder = partial.length > 0
    ? `${word.slice(partial.length)}${rest.length > 0 ? ` ${rest}` : ''}`
    : `${value.length > 0 && !/\s$/u.test(value) ? ' ' : ''}${current.words.slice(completed).join(' ')}`;
  ghostTyped.textContent = value;
  ghostRest.textContent = remainder;
  syncGhostScroll();
}

function syncGhostScroll(): void {
  if (ghost !== null && editor !== null) ghost.scrollTop = editor.scrollTop;
}
editor?.addEventListener('scroll', syncGhostScroll);

function setEditorText(text: string): void {
  if (editor === null) return;
  editor.value = text;
  editor.focus();
  editor.scrollIntoView({ block: 'nearest' });
  // A synthetic input event: the checker runs again and the speed starts over.
  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

// Each test strings random paragraphs together until even the fastest typist on record (about 216 WPM)
// would need a full minute, plus a fifth to spare.
const TEST_WORDS = 260;

function testWords(): string[] {
  const order = PARAGRAPHS.map((_, index) => index);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [order[index], order[swap]] = [order[swap] ?? 0, order[index] ?? 0];
  }
  const words: string[] = [];
  for (const index of order) {
    if (words.length >= TEST_WORDS) break;
    words.push(...(PARAGRAPHS[index] ?? '').split(' '));
  }
  return words;
}
startButton?.addEventListener('click', () => {
  if (target === null) return;
  const words = testWords();
  target.replaceChildren(...words.flatMap((word, index) => {
    const span = document.createElement('span');
    span.textContent = word;
    return index === 0 ? [span] : [' ', span];
  }));
  target.hidden = false;
  if (result !== null) result.textContent = '';
  test = Object.freeze({ words, finished: false });
  startButton.textContent = 'New paragraph';
  if (stopButton !== null) stopButton.hidden = false;
  stopTimer();
  testElapsed = 0;
  renderTimer();
  setEditorText('');
});

stopButton?.addEventListener('click', () => {
  if (test === null || test.finished) return;
  stopTimer();
  test = null;
  stopButton.hidden = true;
  if (startButton !== null) startButton.textContent = 'Start typing test';
  if (result !== null) result.textContent = `Test stopped after ${formatTime(testElapsed)}. Stopped tests do not count toward your average or best.`;
  if (target !== null) target.hidden = true;
  renderGhost(null, [], 0, '');
  renderStats();
  editor?.focus();
});

document.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
  // Clearing mid-test starts the clock again from the next key.
  if (test !== null && !test.finished) {
    stopTimer();
    testElapsed = 0;
    renderTimer();
  }
  setEditorText('');
});

editor?.addEventListener('input', (event) => {
  if (!(event instanceof InputEvent) || !event.isTrusted || (editor?.value.trim().length ?? 0) === 0) meter.reset();
  else if (test?.finished !== true) meter.type(performance.now(), typedCharacterCount(event));
  if (test !== null && !test.finished && testStartedAt === null && typedCharacterCount(event) > 0) {
    testStartedAt = performance.now();
    timerHandle = window.setInterval(renderTimer, 100);
  }
  trackTest();
  renderStats();
});
renderStats();

// The typing test panel can be tucked away; the choice is remembered on this device only.
const workspace = document.querySelector<HTMLElement>('.workspace');
const panelToggle = document.querySelector<HTMLButtonElement>('.panel-toggle');

function setPanelHidden(hidden: boolean): void {
  if (workspace === null || panelToggle === null) return;
  if (hidden) workspace.dataset.panel = 'hidden';
  else delete workspace.dataset.panel;
  panelToggle.setAttribute('aria-expanded', String(!hidden));
  panelToggle.setAttribute('aria-label', hidden ? 'Show typing test' : 'Hide typing test');
  const label = panelToggle.querySelector('.panel-toggle-label');
  if (label !== null) label.textContent = hidden ? 'Show' : 'Hide';
}

try {
  setPanelHidden(localStorage.getItem(PLAYGROUND_PANEL_KEY) === 'hidden');
} catch {
  // Storage can be blocked; the panel then simply starts open.
}

panelToggle?.addEventListener('click', () => {
  const hidden = workspace?.dataset.panel !== 'hidden';
  setPanelHidden(hidden);
  try {
    localStorage.setItem(PLAYGROUND_PANEL_KEY, hidden ? 'hidden' : 'shown');
  } catch {
    // Not remembered when storage is blocked.
  }
});
