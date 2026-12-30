import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorAdapter } from '#/editors/editor-adapter';

describe('editor adapter contract', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    // happy-dom has no native editing history; the browser suite verifies Undo/Redo.
    document.execCommand = vi.fn((_command, _showUi, replacement) => {
      const element = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
      element.setRangeText(replacement ?? '', element.selectionStart ?? 0, element.selectionEnd ?? 0, 'end');
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: replacement }));
      return true;
    });
  });

  it('declines correction when native insertion is unavailable', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'wrods';
    document.body.append(textarea);
    document.execCommand = vi.fn(() => false);
    const inputListener = vi.fn();
    textarea.addEventListener('input', inputListener);
    expect(await createEditorAdapter(textarea).applySuggestion({ start: 0, end: 5 }, 'words', 2))
      .toEqual({ applied: false, revision: 2 });
    expect(textarea.value).toBe('wrods');
    expect(inputListener).not.toHaveBeenCalled();
  });

  it('writes nothing when the field was removed, so the text cannot land in the field that has focus', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'I recieve mail';
    const password = document.createElement('input');
    password.type = 'password';
    document.body.append(textarea, password);
    const adapter = createEditorAdapter(textarea);
    textarea.remove();
    password.focus();
    password.value = 'secret1';
    expect(await adapter.applySuggestion({ start: 2, end: 9 }, 'receive', 1)).toEqual({ applied: false, revision: 1 });
    expect(password.value).toBe('secret1');
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it('turns a field that cannot select into a failed fix instead of a throw', async () => {
    const input = document.createElement('input');
    input.value = 'recieve';
    document.body.append(input);
    input.setSelectionRange = () => { throw new DOMException('no selection', 'InvalidStateError'); };
    await expect(createEditorAdapter(input).applySuggestion({ start: 0, end: 7 }, 'receive', 0)).rejects.toThrow();
  });

  it('captures and replaces textarea content with an input event', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'This are wrong.';
    textarea.setSelectionRange(4, 4);
    document.body.append(textarea);
    const inputListener = vi.fn();
    textarea.addEventListener('input', inputListener);
    const adapter = createEditorAdapter(textarea);

    const captured = adapter.capture(3);
    expect(captured.text).toBe('This are wrong.');

    const result = await adapter.applySuggestion({ start: 5, end: 8 }, 'is', 3);
    expect(result).toEqual({ applied: true, revision: 4 });
    expect(textarea.value).toBe('This is wrong.');
    expect(inputListener).toHaveBeenCalledOnce();
  });

  it.each(['input', 'textarea'] as const)('refuses a partial correction at the %s length limit', async (tag) => {
    const field = document.createElement(tag);
    field.value = 'helo';
    field.maxLength = 4;
    document.body.append(field);
    const adapter = createEditorAdapter(field);
    const range = { start: 0, end: 4 };
    expect(await adapter.applySuggestion(range, 'hello', 1)).toEqual({ applied: false, revision: 1 });
    expect(field.value).toBe('helo');
    expect(document.execCommand).not.toHaveBeenCalled();
    field.maxLength = 5;
    expect(await adapter.applySuggestion(range, 'hello', 1)).toEqual({ applied: true, revision: 2 });
    expect(field.value).toBe('hello');
  });

  it('checks the result when the host rejects an insertion', async () => {
    const field = document.createElement('textarea');
    field.value = 'helo';
    document.body.append(field);
    document.execCommand = vi.fn(() => true);
    expect(await createEditorAdapter(field).applySuggestion({ start: 0, end: 4 }, 'hello', 0))
      .toEqual({ applied: false, revision: 0 });
  });

  it('preserves Unicode offsets in text controls', async () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = 'Hello 👋 wrld';
    document.body.append(input);
    const adapter = createEditorAdapter(input);
    const start = input.value.indexOf('wrld');
    await adapter.applySuggestion({ start, end: start + 4 }, 'world', 0);
    expect(input.value).toBe('Hello 👋 world');
  });

  it('replaces the right word in a multi-block contenteditable', async () => {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.innerHTML = '<div>First line.</div><div>Second wrods.</div>';
    document.body.append(root);
    document.execCommand = vi.fn((_command, _showUi, replacement) => {
      const range = document.getSelection()!.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(replacement ?? ''));
      return true;
    });
    const adapter = createEditorAdapter(root);
    const text = adapter.capture(0).text;
    expect(text).toBe('First line.\nSecond wrods.');
    const start = text.indexOf('wrods');
    expect(await adapter.applySuggestion({ start, end: start + 5 }, 'words', 0))
      .toEqual({ applied: true, revision: 1 });
    expect(root.textContent).toBe('First line.Second words.');
  });

  it('undoes and declines a fix the editor typed somewhere else', async () => {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.textContent = 'features. which i find';
    document.body.append(root);
    const commands: string[] = [];
    document.execCommand = vi.fn((command, _showUi, replacement) => {
      commands.push(command);
      // Like an editor that types at its old cursor, the end of the text.
      if (command === 'insertText') root.append(document.createTextNode(replacement ?? ''));
      if (command === 'undo') root.textContent = 'features. which i find';
      return true;
    });
    const adapter = createEditorAdapter(root);
    expect(await adapter.applySuggestion({ start: 10, end: 15 }, 'Which', 0)).toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual(['insertText', 'undo']);
    expect(root.textContent).toBe('features. which i find');
  });

  it('filters rich text using the same measurements as the underlines', () => {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.innerHTML = 'one <span contenteditable="false">two</span> three';
    document.body.append(root);
    const adapter = createEditorAdapter(root);
    const ranges = [{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 13 }];
    const measure = vi.spyOn(Range.prototype, 'getClientRects');
    try {
      measure.mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList);
      const rects = adapter.rangesToRects(ranges);
      expect(adapter.areEditable(ranges, rects)).toEqual([true, false, true]);
      expect(measure).toHaveBeenCalledTimes(2);
    } finally {
      measure.mockRestore();
    }
  });

  it('does not replace a word spanning a locked image', async () => {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.innerHTML = 'one he<span contenteditable="false"><img alt="badge"></span>lo there';
    document.body.append(root);
    const adapter = createEditorAdapter(root);
    const range = { start: 4, end: 8 };
    expect(await adapter.applySuggestion(range, 'hello', 0)).toEqual({ applied: false, revision: 0 });
    expect(document.execCommand).not.toHaveBeenCalled();
    expect(root.querySelector('img')).not.toBeNull();
    expect(adapter.areEditable([range])).toEqual([false]);
  });

  it('declines contenteditable edits across block boundaries', async () => {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.innerHTML = '<div>end</div><div>start</div>';
    document.body.append(root);
    const execCommand = vi.fn(() => true);
    document.execCommand = execCommand;
    expect(await createEditorAdapter(root).applySuggestion({ start: 2, end: 5 }, 'x', 0))
      .toEqual({ applied: false, revision: 0 });
    expect(execCommand).not.toHaveBeenCalled();
  });
});

describe('a rich editor changed while a fix is being applied', () => {
  let commands: string[] = [];

  beforeEach(() => {
    document.body.innerHTML = '';
    commands = [];
  });

  function richEditor(text: string): HTMLElement {
    const root = document.createElement('div');
    root.contentEditable = 'true';
    root.tabIndex = 0;
    root.textContent = text;
    document.body.append(root);
    return root;
  }

  // Inserts at the selection, as the browser does, and then lets the test do what the writer or the page does next.
  function insertThen(root: HTMLElement, next: () => void): void {
    document.execCommand = vi.fn((command, _showUi, replacement) => {
      commands.push(command);
      if (command !== 'insertText') return true;
      root.textContent = (root.textContent ?? '').replace('recieve', replacement ?? '');
      next();
      return true;
    });
  }

  function type(root: HTMLElement, text: string): void {
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: text }));
    root.textContent += text;
    root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }

  it('keeps what the writer typed while the fix was settling, and reports the fix as applied', async () => {
    const root = richEditor('I recieve it.');
    insertThen(root, () => { setTimeout(() => type(root, ' Thanks'), 0); });
    expect(await createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0))
      .toEqual({ applied: true, revision: 1 });
    expect(root.textContent).toBe('I receive it. Thanks');
    expect(commands).toEqual(['insertText']);
  });

  it('never undoes after the writer typed, even when the editor put the fix elsewhere', async () => {
    const root = richEditor('I recieve it.');
    document.execCommand = vi.fn((command, _showUi, replacement) => {
      commands.push(command);
      if (command === 'insertText') {
        root.append(document.createTextNode(replacement ?? ''));
        setTimeout(() => type(root, '!'), 0);
      }
      return true;
    });
    expect(await createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0))
      .toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual(['insertText']);
    expect(root.textContent).toBe('I recieve it.receive!');
  });

  it('never undoes once another field has focus', async () => {
    const root = richEditor('I recieve it.');
    const other = document.createElement('input');
    document.body.append(other);
    document.execCommand = vi.fn((command, _showUi, replacement) => {
      commands.push(command);
      if (command === 'insertText') {
        root.append(document.createTextNode(replacement ?? ''));
        setTimeout(() => other.focus(), 0);
      }
      return true;
    });
    expect(await createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0))
      .toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual(['insertText']);
  });

  it('never undoes a change the page made after the insertion', async () => {
    const root = richEditor('I recieve it.');
    insertThen(root, () => { setTimeout(() => { root.textContent = 'Another draft.'; }, 0); });
    expect(await createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0))
      .toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual(['insertText']);
    expect(root.textContent).toBe('Another draft.');
  });

  it('inserts nothing when focus moves to another field before the word is selected', async () => {
    const root = richEditor('I recieve it.');
    const password = document.createElement('input');
    password.type = 'password';
    document.body.append(password);
    insertThen(root, () => undefined);
    const applying = createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0);
    password.focus();
    expect(await applying).toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual([]);
    expect(password.value).toBe('');
  });

  it('rechecks locks added while the selection was settling', async () => {
    const root = richEditor('');
    root.innerHTML = 'I <span>recieve</span> it.';
    insertThen(root, () => undefined);
    const applying = createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0);
    root.querySelector('span')!.contentEditable = 'false';
    expect(await applying).toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual([]);
  });

  it('inserts nothing while an input method is composing', async () => {
    const root = richEditor('I recieve it.');
    insertThen(root, () => undefined);
    const applying = createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0);
    root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(await applying).toEqual({ applied: false, revision: 0 });
    expect(commands).toEqual([]);
  });

  it('inserts nothing in an editor that was removed or made read-only meanwhile', async () => {
    for (const change of [
      (root: HTMLElement) => root.remove(),
      (root: HTMLElement) => root.setAttribute('contenteditable', 'false'),
    ]) {
      const root = richEditor('I recieve it.');
      insertThen(root, () => undefined);
      const applying = createEditorAdapter(root).applySuggestion({ start: 2, end: 9 }, 'receive', 0);
      change(root);
      expect(await applying).toEqual({ applied: false, revision: 0 });
      expect(commands).toEqual([]);
    }
  });
});

describe('a fix chosen while an input method is composing', () => {
  it('is not put in, in a text box or a rich editor', async () => {
    for (const field of [document.createElement('textarea'), document.createElement('div')]) {
      document.body.replaceChildren(field);
      if (field instanceof HTMLTextAreaElement) field.value = 'I recieve it.';
      else {
        field.contentEditable = 'true';
        field.tabIndex = 0;
        field.textContent = 'I recieve it.';
      }
      document.execCommand = vi.fn(() => true);
      const adapter = createEditorAdapter(field);
      field.focus();
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      expect(await adapter.applySuggestion({ start: 2, end: 9 }, 'receive', 0)).toEqual({ applied: false, revision: 0 });
      expect(document.execCommand).not.toHaveBeenCalled();
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    }
  });
});

describe('going back to a field', () => {
  it('adds its composition listeners only once', () => {
    const field = document.createElement('textarea');
    document.body.replaceChildren(field);
    const listen = vi.spyOn(field, 'addEventListener');
    for (let visit = 0; visit < 5; visit += 1) createEditorAdapter(field);
    expect(listen.mock.calls.filter(([type]) => type === 'compositionstart')).toHaveLength(1);
  });

  it('still knows that an input method is composing there', async () => {
    const field = document.createElement('textarea');
    field.value = 'I recieve it.';
    document.body.replaceChildren(field);
    document.execCommand = vi.fn(() => true);
    createEditorAdapter(field);
    field.focus();
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const result = await createEditorAdapter(field).applySuggestion({ start: 2, end: 9 }, 'receive', 0);
    expect(result).toEqual({ applied: false, revision: 0 });
  });
});

describe('fields that turned private', () => {
  it.each([
    ['a password field', (input: HTMLInputElement) => { input.type = 'password'; }],
    ['a payment field', (input: HTMLInputElement) => { input.autocomplete = 'cc-number'; }],
    ['a one-time code', (input: HTMLInputElement) => { input.autocomplete = 'one-time-code'; }],
    ['a read-only field', (input: HTMLInputElement) => { input.readOnly = true; }],
    ['a disabled field', (input: HTMLInputElement) => { input.disabled = true; }],
  ])('are not written to: %s', async (_name, change) => {
    const input = document.createElement('input');
    input.value = 'I recieve it.';
    document.body.append(input);
    document.execCommand = vi.fn(() => true);
    const adapter = createEditorAdapter(input);
    change(input);
    expect(await adapter.applySuggestion({ start: 2, end: 9 }, 'receive', 4)).toEqual({ applied: false, revision: 4 });
    expect(document.execCommand).not.toHaveBeenCalled();
  });
});
