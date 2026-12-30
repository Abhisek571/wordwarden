import { beforeEach, describe, expect, it } from 'vitest';
import { buildTextModel, rangeForOffsets } from '#/editors/dom-offsets';

function editable(html: string): HTMLElement {
  const root = document.createElement('div');
  root.contentEditable = 'true';
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

describe('contenteditable text model', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('separates blocks and line breaks without leading or trailing breaks', () => {
    expect(buildTextModel(editable('<div>First line.</div><div>Second wrods.</div>')).text)
      .toBe('First line.\nSecond wrods.');
    expect(buildTextModel(editable('One<br>Two')).text).toBe('One\nTwo');
    expect(buildTextModel(editable('<p>A<br></p><p><br></p><p>B</p>')).text).toBe('A\n\nB');
    expect(buildTextModel(editable('Plain <b>bold</b> text')).text).toBe('Plain bold text');
  });

  it('maps model offsets to the matching DOM text after block breaks', () => {
    const root = editable('<div>First line.</div><div>Second wrods.</div>');
    const text = buildTextModel(root).text;
    const start = text.indexOf('wrods');
    expect(rangeForOffsets(root, { start, end: start + 5 })?.toString()).toBe('wrods');
  });

  it('maps ranges spanning inline elements', () => {
    const root = editable('Plain <b>bo</b>ld text');
    const start = buildTextModel(root).text.indexOf('bold');
    expect(rangeForOffsets(root, { start, end: start + 4 })?.toString()).toBe('bold');
  });

  it('keeps corrections on their own side of a locked inline object', () => {
    const root = editable('left<span contenteditable="false"><img alt="badge"></span>right');
    expect(rangeForOffsets(root, { start: 2, end: 7 })).toBeNull();
    expect(rangeForOffsets(root, { start: 0, end: 4 })?.endContainer).toBe(root.firstChild);
    expect(rangeForOffsets(root, { start: 4, end: 9 })?.startContainer).toBe(root.lastChild);
  });

  it('rejects edits inside a locked mention and permits an explicitly reopened field', () => {
    const root = editable('<span contenteditable="false">locked<b contenteditable="true">open</b></span>');
    expect(rangeForOffsets(root, { start: 1, end: 3 })).toBeNull();
    expect(rangeForOffsets(root, { start: 6, end: 10 })?.toString()).toBe('open');
  });

  it('reads only up to a given text node with the same offsets as the whole text', () => {
    const root = editable('<div>First <b>line</b>.</div><div>Second <i>wrods</i> here.</div><p>Last.</p>');
    const whole = buildTextModel(root);
    for (const segment of whole.segments) {
      const partial = buildTextModel(root, segment.node);
      expect(partial.segments.at(-1)).toEqual(segment);
      expect(whole.text.startsWith(partial.text)).toBe(true);
    }
  });

  it('declines ranges that cross a synthetic break or leave the text', () => {
    const root = editable('<div>end</div><div>start</div>');
    expect(rangeForOffsets(root, { start: 2, end: 5 })).toBeNull();
    expect(rangeForOffsets(root, { start: 0, end: 99 })).toBeNull();
    expect(rangeForOffsets(root, { start: 3, end: 1 })).toBeNull();
  });
});
