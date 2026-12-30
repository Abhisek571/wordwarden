import { createTypingMeter, typedCharacterCount, type TypingStatsDelta } from '#/core/typing-stats';
import type { WritingIssue } from '#/core/types';
import { caretOffset } from './editor-adapter';

const TYPING_STATS_FLUSH_MS = 10_000;
// A mistake counts toward typing accuracy only inside the text typed since the last check, not older text.
const TYPED_MISTAKE_SLACK = 2;
// Text still being typed has no full stop yet; that is not a typing mistake.
const UNFINISHED_TEXT_RULES = new Set(['SentenceEndingPunctuation']);

/** Batches counts for a page. Only the current mistake positions are needed to avoid counting twice. */
export function createTypingTracker(save: (delta: TypingStatsDelta) => Promise<void>, onError: () => void) {
  const meter = createTypingMeter();
  let sent = meter.read();
  let mistakes = 0;
  let typedFrom: number | null = null;
  let timer: number | null = null;
  let counted = new WeakMap<HTMLElement, Set<string>>();

  function flush(): void {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    const total = meter.read();
    const delta = Object.freeze({
      characters: total.characters - sent.characters,
      typingMs: Math.round(total.typingMs - sent.typingMs),
      mistakes,
    });
    if (delta.characters === 0 && mistakes === 0) return;
    sent = total;
    mistakes = 0;
    // Retrying an unacknowledged write could count the same characters twice.
    void save(delta).catch(onError);
  }

  function schedule(): void {
    timer ??= window.setTimeout(flush, TYPING_STATS_FLUSH_MS);
  }

  function clearField(editor: HTMLElement): void {
    counted.delete(editor);
    typedFrom = null;
  }

  function input(editor: HTMLElement, event: Event): void {
    const typed = typedCharacterCount(event);
    if (typed === 0) {
      // A new message can be typed before the empty field gets its own check.
      const empty = editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement
        ? editor.value === '' : !editor.hasChildNodes();
      if (empty) clearField(editor);
      return;
    }
    meter.type(performance.now(), typed);
    const caret = caretOffset(editor);
    if (caret !== null) typedFrom = Math.max(0, Math.min(typedFrom ?? caret, caret - typed));
    schedule();
  }

  function checked(editor: HTMLElement, issues: readonly WritingIssue[]): void {
    const from = typedFrom;
    typedFrom = null;
    const previous = counted.get(editor);
    if (from === null && previous === undefined) return;
    const caret = from === null ? null : caretOffset(editor);
    const current = new Set<string>();
    for (const { ruleId, range, category } of issues) {
      if (category === 'style' || UNFINISHED_TEXT_RULES.has(ruleId)) continue;
      const key = `${ruleId}:${range.start}:${range.end}`;
      if (!previous?.has(key) && !current.has(key)) {
        // A word the cursor is still in may just be half typed.
        if (caret === null || from === null || range.end >= caret || range.end < from - TYPED_MISTAKE_SLACK) continue;
        mistakes += 1;
      }
      current.add(key);
    }
    if (current.size === 0) counted.delete(editor);
    else counted.set(editor, current);
    if (mistakes > 0) schedule();
  }

  function reset(): void {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    meter.reset();
    sent = meter.read();
    mistakes = 0;
    typedFrom = null;
    counted = new WeakMap();
  }

  return Object.freeze({ input, checked, clearField, flush, reset, changeField: () => { typedFrom = null; } });
}
