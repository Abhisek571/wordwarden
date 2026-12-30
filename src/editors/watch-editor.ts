import { createEditorEffectQueue } from '#/core/effect-queue';
import { visibleArea } from './page-geometry';

const FIELD_WATCH_MS = 300;

type EditorEvents = Readonly<{
  available(): boolean;
  read(): string | null;
  changed(): void;
  moved(): void;
  removed(): void;
}>;

/** Watch one field until focus moves to another editor or the field disappears. */
export function watchEditor(element: HTMLElement, debounceMs: number, events: EditorEvents) {
  let fieldBox = '';
  const timer = window.setInterval(() => {
    if (!events.available()) return;
    if (!element.isConnected || element.getClientRects().length === 0) {
      events.removed();
      return;
    }
    // A closing panel can change how much of the field is visible without moving the field.
    const key = [element.getBoundingClientRect(), visibleArea(element)]
      .map((box) => `${box.left},${box.top},${box.width},${box.height}`).join(';');
    if (key === fieldBox) return;
    fieldBox = key;
    events.moved();
  }, FIELD_WATCH_MS);

  const text = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
    ? null : watchText(element, debounceMs, events);
  return {
    captured(value: string): void {
      text?.captured(value);
    },
    stop(): void {
      window.clearInterval(timer);
      text?.stop();
    },
  };
}

// Undo and autocorrect can change a rich editor without an input event. Ignore markup-only changes.
function watchText(element: HTMLElement, debounceMs: number, events: EditorEvents) {
  let previous: string | null = null;
  const pending = createEditorEffectQueue();
  const observer = new MutationObserver(() => {
    pending.schedule(debounceMs, () => {
      if (previous === null || !events.available()) return;
      const text = events.read();
      if (text !== null && previous !== text) events.changed();
    });
  });
  observer.observe(element, { characterData: true, childList: true, subtree: true });
  return {
    captured(text: string): void {
      // The scheduled typing check has already read every mutation up to this point.
      pending.cancel();
      previous = text;
    },
    stop(): void {
      observer.disconnect();
      pending.dispose();
      previous = null;
    },
  };
}
