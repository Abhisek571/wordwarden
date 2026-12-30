import { issueMatchesText } from '#/core/issue-ranges';
import { UNDERLINE_KINDS, type ColorVision, type CustomUnderlines, type FixEffect, type OpenSuggestions } from '#/core/settings';
import { pageZoom, visibleArea } from '#/editors/page-geometry';
import type { EditorAdapter, IssueCategory, RangeRects, TextRange, WritingIssue } from '#/core/types';

export type OverlayActions = Readonly<{
  apply(issue: WritingIssue, replacement: string): void;
  ignoreOnce(issue: WritingIssue): void;
  ignoreAlways(issue: WritingIssue): void;
  addWord(issue: WritingIssue): void;
  /** Stops checking the issue's rule everywhere. */
  stopRule(issue: WritingIssue): void;
}>;

export type BadgeState = 'checking' | 'clear' | 'issues';

export type TypeCheckOverlay = Readonly<{
  renderIssues(adapter: EditorAdapter, issues: readonly WritingIssue[], measured?: RangeRects): void;
  showBadge(field: HTMLElement | DOMRect, state: BadgeState, count: number): void;
  moveBadge(field: HTMLElement | DOMRect): void;
  hideBadge(): void;
  closeIssuePopover(): boolean;
  /** Opens the card for the issue under the writer's cursor, or closes a card the cursor has left. */
  followCaret(offset: number | null): void;
  /** Applies option 1, 2 or 3 of the open card; false when there is no such option. */
  applyOption(index: number): boolean;
  setApplyShortcut(label: string | null): void;
  clear(): void;
  showStatus(message: string): void;
  hideStatus(): void;
  setColorVision(vision: ColorVision, custom: CustomUnderlines): void;
  setFixEffect(effect: FixEffect): void;
  setBadgeShown(shown: boolean): void;
  setOpenSuggestions(way: OpenSuggestions): void;
  destroy(): void;
}>;

const OVERLAY_STYLES = `
  :host { all: initial; color-scheme: light dark;
    --ink: #1d2433; --ink-2: #4f5768; --paper: #ffffff; --hair: #dde0e6; --wash: #eceef2;
    --spelling: #d32f2f; --grammar: #c27600; --grammar-ink: #9a5b00; --style: #1e6fd9; --clear: #2f7d5b;
    --focus: #1d2433; --keyline: rgb(29 36 51 / .28); --shadow: 0 2px 6px rgb(17 22 33 / .12);
    --face: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; }
  * { box-sizing: border-box; }
  ::selection { background: rgb(30 99 201 / .22); }
  .announcer { position: fixed; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
  /* Underlines let the mouse through, so the word can still be clicked into and selected. */
  .mark { appearance: none; position: fixed; border: 0; background: transparent; overflow: visible;
    pointer-events: none; padding: 0; min-width: 3px; }
  .mark::after { content: ""; position: absolute; left: var(--mark-inline-inset, 0);
    right: var(--mark-inline-inset, 0); pointer-events: none; }
  /* The word whose card is open: a category wash replaces its underline. */
  .mark.underline-hidden::after { display: none; }
  .mark.underline-hidden::before { content: ""; position: absolute; left: var(--mark-inline-inset, 0);
    right: var(--mark-inline-inset, 0); top: 4px; height: calc(var(--underline-top, 20px) - 3px); border-radius: 3px;
    background: color-mix(in srgb, var(--grammar) 18%, transparent); pointer-events: none; }
  .mark.spelling.underline-hidden::before { background: color-mix(in srgb, var(--spelling) 15%, transparent); }
  .mark.style.underline-hidden::before { background: color-mix(in srgb, var(--style) 15%, transparent); }
  .mark.spelling::after { top: var(--underline-top, 0);
    border-top: var(--spelling-width, 2px) var(--spelling-line, solid) var(--spelling); }
  .mark.grammar::after, .mark.capitalization::after, .mark.punctuation::after {
    top: var(--underline-top, 3px); border-top: var(--grammar-width, 2px) var(--grammar-line, solid) var(--grammar); }
  .mark.style::after { top: var(--underline-top, 3px);
    border-top: var(--style-width, 2px) var(--style-line, dotted) var(--style); }
  svg.icon { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75;
    stroke-linecap: round; stroke-linejoin: round; }

  .popover { position: fixed; z-index: 2; width: min(320px, calc(100vw - 24px)); max-height: min(400px, calc(100vh - 24px));
    overflow-y: auto; pointer-events: auto; border: 1px solid var(--keyline); border-radius: 6px;
    background: var(--paper); color: var(--ink); box-shadow: var(--shadow); padding: 6px 6px 8px;
    font: 400 13px/1.45 var(--face); scrollbar-width: thin; scrollbar-color: var(--hair) transparent; }
  .popover > :not(.summary) { margin-left: 8px; margin-right: 8px; }
  /* The summary: what kind of mistake, the fix, and how the line reads with it. */
  .summary { border-radius: 4px; background: var(--ink); color: var(--paper); padding: 2px 6px 6px 10px; }
  .popover-header { display: flex; align-items: center; gap: 8px; min-height: 24px; }
  .popover { --cat: var(--grammar-ink); }
  .popover.spelling { --cat: var(--spelling); }
  .popover.style { --cat: var(--style); }
  /* Postmark ring: two hairline circles, coloured by issue category. */
  .dot { width: 12px; height: 12px; flex: none; border-radius: 50%; border: 1px solid var(--cat);
    box-shadow: inset 0 0 0 2px var(--paper), inset 0 0 0 3px var(--cat); }
  .summary .dot { box-shadow: inset 0 0 0 2px var(--ink), inset 0 0 0 3px var(--cat); }
  .category { flex: none; font-size: 13px; font-weight: 650; }
  .summary { --dim: color-mix(in srgb, var(--paper) 76%, var(--ink)); }
  /* The card and its host field can use different colour schemes. */
  .summary .category { color: color-mix(in srgb, var(--cat) 42%, var(--paper)); }
  .popover-header button.close { margin-left: auto; margin-right: -4px; flex: none; width: 24px; height: 24px; color: var(--dim); }
  .popover-header button.close:hover { background: color-mix(in srgb, var(--paper) 14%, var(--ink)); color: var(--paper); }
  .fix { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 6px; margin-left: 4px; min-width: 0;
    font-size: 17px; line-height: 1.25; letter-spacing: -.01em; overflow-wrap: anywhere; }
  .fix s { color: color-mix(in srgb, var(--paper) 78%, var(--ink)); font-size: 14px; text-decoration-color: var(--cat); text-decoration-thickness: 2px; }
  .fix svg.icon { color: var(--dim); }
  .fix b { font-weight: 700; }
  .preview { margin: 2px 0 0; color: var(--dim); white-space: pre-wrap; overflow-wrap: anywhere; }
  .preview b { color: var(--paper); font-weight: 700; text-decoration: underline; text-underline-offset: 3px;
    text-decoration-color: var(--dim); }
  .replacements { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
  button.action { appearance: none; border: 1px solid var(--hair); border-radius: 4px; background: transparent;
    color: var(--ink); padding: 4px 12px; font: 600 14px/1.3 var(--face); cursor: pointer;
    transition: border-color .12s ease-out, background-color .12s ease-out; }
  button.action:hover { border-color: var(--ink-2); background: var(--wash); }
  button.action { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0;
    max-width: 100%; min-height: 34px; overflow-wrap: anywhere; flex: 1 1 auto; }
  button.action.current { flex-basis: 100%; background: var(--ink); color: var(--paper); border-color: var(--ink); }
  button.action.current:hover { background: color-mix(in srgb, var(--ink) 88%, var(--paper)); }
  .action kbd { flex: none; font: 500 12px/1.4 var(--face); white-space: nowrap; }
  .summary button.close:focus-visible { outline-color: var(--paper); outline-offset: -2px; }
  button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  button:disabled { cursor: progress; opacity: .6; }
  .message { margin: 6px 0 0; color: var(--ink-2); max-width: 60ch; }
  button.close { appearance: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0;
    border-radius: 4px; background: transparent; color: var(--ink-2); padding: 0; cursor: pointer; }
  button.close:hover { background: var(--wash); color: var(--ink); }
  .secondary { display: flex; gap: 2px 16px; margin-top: 10px; padding-top: 6px; border-top: 1px solid var(--hair); flex-wrap: wrap; }
  button.link { appearance: none; border: 0; background: transparent; color: var(--ink-2); padding: 2px 0;
    min-height: 28px; font: 500 13px/1.3 var(--face); cursor: pointer; text-underline-offset: 3px; }
  button.link:hover { color: var(--ink); text-decoration: underline; }

  .badge { appearance: none; position: fixed; width: 24px; height: 24px; border: 0; border-radius: 50%;
    padding: 0; display: grid; place-items: center; pointer-events: auto; cursor: pointer;
    background: var(--paper); color: var(--spelling); box-shadow: 0 1px 4px rgb(17 22 33 / .22);
    font: 750 11px/1 var(--face); font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
  /* "display" above would otherwise show it even when hidden. */
  .badge[hidden] { display: none; }
  /* Double postmark ring: solid inner ring, ticked outer ring. */
  .badge::before { content: ""; position: absolute; inset: 3px; border-radius: 50%; border: 1.5px solid currentColor; }
  .badge::after { content: ""; position: absolute; inset: 0; border-radius: 50%; border: 1px solid currentColor; opacity: .5; }
  .badge svg.icon { width: 11px; height: 11px; stroke-width: 2.5; }
  .badge[data-compact] { width: 18px; height: 18px; font-size: 10px; }
  .badge[data-compact]::before { inset: 2px; border-width: 1px; }
  .badge[data-compact] svg.icon { width: 9px; height: 9px; }
  .badge[data-state="checking"] { color: var(--ink-2); cursor: default; }
  /* Checking: the outer ring ticks round like a franking die. */
  .badge[data-state="checking"]::after { border-style: dashed; opacity: .9; animation: spin 2.4s linear infinite; }
  .badge[data-state="checking"]::before { border-color: var(--hair); }
  .badge[data-state="clear"] { color: var(--clear); }
  .badge[data-state="issues"]:hover { box-shadow: 0 2px 8px rgb(17 22 33 / .3); }
  /* The rings show what was found: red for spelling, amber for grammar; both kinds put amber on the outer ring. */
  .badge[data-kinds="grammar"] { color: var(--grammar-ink); }
  .badge[data-kinds="grammar"]::before { border-color: var(--grammar); }
  .badge[data-kinds="both"]::after { border-color: var(--grammar); border-width: 1.5px; opacity: 1; }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* Franked: cancellation waves stamped over a word when a fix is applied. */
  .frank { position: fixed; pointer-events: none; color: var(--fix, var(--clear)); animation: frank .7s cubic-bezier(.16, 1, .3, 1) forwards; }
  .frank svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: var(--fix-stroke, 1.5);
    stroke-linecap: round; }
  /* Sparkle: little stars burst off the word while a glint sweeps across it. */
  .sparkle { position: fixed; pointer-events: none; color: var(--fix, var(--clear)); }
  .sparkle::before { content: ""; position: absolute; inset: 0; border-radius: 4px;
    background: linear-gradient(100deg, transparent 20%, color-mix(in srgb, currentColor 45%, transparent) 50%, transparent 80%);
    background-size: 250% 100%; animation: glint .7s ease-out forwards; }
  .sparkle span { position: absolute; left: var(--x); top: var(--y); width: var(--s); height: var(--s); margin: calc(var(--s) / -2);
    background: currentColor; clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
    animation: burst .8s cubic-bezier(.16, 1, .3, 1) var(--d) forwards; opacity: 0; }
  @keyframes glint { from { background-position: 100% 0; } to { background-position: -50% 0; opacity: 0; } }
  @keyframes burst { 0% { opacity: 0; transform: translate(0, 0) scale(.2) rotate(0); }
    25% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(1) rotate(90deg); } }
  @keyframes frank { 0% { opacity: 0; transform: translateX(-6px); } 18% { opacity: .9; transform: none; }
    100% { opacity: 0; transform: none; } }

  .status { position: fixed; right: 16px; bottom: 16px; pointer-events: none; border-radius: 4px;
    background: var(--ink); color: var(--paper); padding: 8px 12px; font: 600 12px/1.2 var(--face);
    box-shadow: var(--shadow); }
  @media (prefers-reduced-motion: reduce) {
    .badge[data-state="checking"]::after, .frank { animation: none; }
    .frank, .sparkle { display: none; }
    button.action { transition: none; }
  }
  @media (prefers-color-scheme: dark) {
    :host { --ink: #eceef3; --ink-2: #a7aebb; --paper: #1b202b; --hair: #333b4a; --wash: #252b38;
      --spelling: #ff6b6b; --grammar: #ffb340; --grammar-ink: #ffb340; --style: #79a8ff; --clear: #4cc38a;
      --focus: #eceef3; --keyline: rgb(236 238 243 / .3); --shadow: 0 2px 8px rgb(0 0 0 / .45); }
    ::selection { background: rgb(121 168 255 / .3); }
  }
  /* Underlines follow the field they are drawn on, not the system theme: a white field in dark mode needs the
     darker colours to stay at 3:1 against it. */
  :host([data-surface="light"]) { --spelling: #d32f2f; --grammar: #c27600; --style: #1e6fd9; }
  :host([data-surface="dark"]) { --spelling: #ff6b6b; --grammar: #ffb340; --style: #79a8ff; }
  /* Colour-blind palettes: blue and orange stay apart without red-green vision; red and teal without
     blue-yellow vision. Grammar also gets a dashed underline, so the line shape alone tells them apart. */
  :host([data-vision="red-green"]) { --spelling: #0072b2; --grammar: #b47d00; --grammar-ink: #8a5300; --style: #b8458f; }
  :host([data-vision="blue-yellow"]) { --spelling: #d32f2f; --grammar: #00838f; --grammar-ink: #00727c; --style: #5f6b7a; }
  @media (prefers-color-scheme: dark) {
    :host([data-vision="red-green"]) { --spelling: #56b4e9; --grammar: #e69f00; --grammar-ink: #f0b429; --style: #e08bc4; }
    :host([data-vision="blue-yellow"]) { --spelling: #ff6b6b; --grammar: #4dd0e1; --grammar-ink: #4dd0e1; --style: #a7aebb; }
  }
  :host([data-vision="red-green"]), :host([data-vision="blue-yellow"]) { --grammar-line: dashed; }
`;

const CATEGORY_LABELS: Readonly<Record<IssueCategory, string>> = Object.freeze({
  spelling: 'Spelling',
  grammar: 'Grammar',
  capitalization: 'Capitalization',
  punctuation: 'Punctuation',
  style: 'Style',
});
const BADGE_SIZE = 24;
const BADGE_INSET = 6;
const COMPACT_BADGE_SIZE = 18;
const COMPACT_BADGE_INSET = 3;
const COMPACT_FIELD_HEIGHT = 56;
const POPOVER_GAP = 7;
const VIEWPORT_MARGIN = 12;
const GRAMMAR_MARK_INLINE_PADDING = 4;
const GRAMMAR_MARK_BLOCK_PADDING = 4;
// How far an underline may reach past the edge of its field: a tight one-line field has no room under its text.
const UNDERLINE_OVERHANG = 3;
// With tight lines a word's box is taller than its line and sticks out of the last one, by up to 16% of its height at a
// line height of 0.9. Less than a fifth cut off still shows the whole word down to the line it stands on.
const TIGHT_LINE_OVERHANG = 0.2;
const HOVER_OPEN_DELAY_MS = 180;
// Messages hide themselves after this long, so they never sit over the page.
const STATUS_SHOW_MS = 4_000;
const HOVER_CLOSE_DELAY_MS = 220;

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICON_PATHS = Object.freeze({
  close: 'M4 4l8 8M12 4l-8 8',
  arrow: 'M3 8h10M9 4l4 4-4 4',
  check: 'M3 8.5l3.2 3L13 4.5',
});
const FRANK_PATH = 'M0 3q5-3 10 0t10 0 10 0 10 0M0 9q5-3 10 0t10 0 10 0 10 0M0 15q5-3 10 0t10 0 10 0 10 0';
const FRANK_DURATION_MS = 700;
const SPARKLE_COUNT = 9;
const SPARKLE_DURATION_MS = 1000;

function svg(path: string, className: string, viewBox: string): SVGSVGElement {
  const element = document.createElementNS(SVG_NS, 'svg');
  element.setAttribute('viewBox', viewBox);
  element.setAttribute('class', className);
  element.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG_NS, 'path');
  shape.setAttribute('d', path);
  element.append(shape);
  return element;
}

function icon(name: keyof typeof ICON_PATHS): SVGSVGElement {
  return svg(ICON_PATHS[name], 'icon', '0 0 16 16');
}

function button(label: string, className: string, testId: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.dataset.testid = testId;
  return element;
}

type SpacingChange = Readonly<{ change: string; action: string }>;

// Spaces are invisible on the card, so describe edits that only add or remove whitespace in words.
function spacingChange(original: string, replacement: string): SpacingChange | null {
  if (original === replacement) return null;
  if (original.replace(/\s/gu, '') !== replacement.replace(/\s/gu, '')) return null;
  const breaksBefore = (original.match(/\n/gu) ?? []).length;
  const breaksAfter = (replacement.match(/\n/gu) ?? []).length;
  if (breaksBefore > breaksAfter) return { change: 'Extra line break', action: 'Remove line break' };
  if (breaksBefore < breaksAfter) return { change: 'Missing line break', action: 'Add line break' };
  const spacesBefore = (original.match(/\s/gu) ?? []).length;
  const spacesAfter = (replacement.match(/\s/gu) ?? []).length;
  if (spacesBefore > spacesAfter) return { change: 'Extra space', action: 'Remove extra space' };
  if (spacesBefore < spacesAfter) return { change: 'Missing space', action: 'Add a space' };
  return { change: 'Different space', action: 'Use a normal space' };
}

// The core's spelling message only restates the word; the preview already shows the change.
function issueExplanation(issue: WritingIssue): string | null {
  return issue.category === 'spelling' ? null : issue.message;
}

const PREVIEW_CONTEXT = 24;

// A few words either side of the mistake, on its own line, so a fix can be read in place.
function previewContext(text: string, range: TextRange): Readonly<{ before: string; after: string }> | null {
  const lineStart = text.lastIndexOf('\n', range.start - 1) + 1;
  const nextBreak = text.indexOf('\n', range.end);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const beforeStart = Math.max(lineStart, range.start - PREVIEW_CONTEXT);
  const afterEnd = Math.min(lineEnd, range.end + PREVIEW_CONTEXT);
  let before = text.slice(beforeStart, range.start);
  let after = text.slice(range.end, afterEnd);
  if (beforeStart > lineStart) before = `…${before.replace(/^\S*\s/u, '')}`;
  if (afterEnd < lineEnd) after = `${after.replace(/\s\S*$/u, '')}…`;
  return before.trim().length === 0 && after.trim().length === 0 ? null : Object.freeze({ before, after });
}

// Whether a field's background is light, from its own colour or the first one behind it that is not transparent.
function surfaceOf(element: Element): 'light' | 'dark' {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const match = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/u.exec(getComputedStyle(node).backgroundColor);
    if (match === null || Number(match[4] ?? 1) < 0.5) continue;
    const [red, green, blue] = [match[1], match[2], match[3]].map((value) => Number(value) / 255);
    return 0.2126 * (red ?? 1) + 0.7152 * (green ?? 1) + 0.0722 * (blue ?? 1) > 0.4 ? 'light' : 'dark';
  }
  return 'light';
}

// A page's own styles must not hide the overlay ("html > div { display: none }"): inline !important wins over them.
const HOST_STYLE = Object.freeze({
  display: 'block', visibility: 'visible', opacity: '1', filter: 'none', transform: 'none', 'clip-path': 'none',
  position: 'static', width: 'auto', height: 'auto', margin: '0', padding: '0', border: '0', zoom: '1',
});

export function createTypeCheckOverlay(actions: OverlayActions): TypeCheckOverlay {
  // A copy of this script cut off by an extension update leaves its overlay behind; this one replaces it.
  document.getElementById('typecheck-root')?.remove();
  const host = document.createElement('div');
  host.id = 'typecheck-root';
  for (const [property, value] of Object.entries(HOST_STYLE)) host.style.setProperty(property, value, 'important');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = OVERLAY_STYLES;
  const layer = document.createElement('div');
  layer.className = 'layer';
  // Read out by screen readers: a card opened by moving the cursor leaves focus in the field, so nothing else tells them.
  const announcer = document.createElement('div');
  announcer.className = 'announcer';
  announcer.dataset.testid = 'announcer';
  announcer.setAttribute('aria-live', 'polite');
  shadow.append(style, layer, announcer);

  // On the page only while there is something to show, so a page without a checked field cannot tell it is installed.
  function show(element: HTMLElement): void {
    layer.append(element);
    host.style.setProperty('zoom', String(1 / pageZoom()), 'important');
    if (!host.isConnected) document.documentElement.append(host);
  }

  function leavePageWhenEmpty(): void {
    if (layer.childElementCount === 0) host.remove();
  }

  let issueElements: HTMLElement[] = [];
  let markTargets: Readonly<{ issue: WritingIssue; rect: DOMRect; box: DOMRect }>[] = [];
  let hoveredIssueId: string | null = null;
  let optionButtons: HTMLButtonElement[] = [];
  let shortcutLabel: string | null = null;
  let fixEffect: FixEffect = 'waves';
  let badgeShown = true;
  let badgeRequest: Readonly<{ field: HTMLElement | DOMRect; state: BadgeState; count: number }> | null = null;
  let openSuggestions: OpenSuggestions = 'hover';
  let popoverElement: HTMLElement | null = null;
  let statusElement: HTMLElement | null = null;
  let statusTimer = 0;
  let badgeElement: HTMLButtonElement | null = null;
  let firstIssue: Readonly<{ issue: WritingIssue; rect: DOMRect }> | null = null;
  let issueKinds: 'spelling' | 'grammar' | 'both' = 'spelling';
  let hoverTimer: number | null = null;
  let popoverPinned = false;
  let popoverIssueId: string | null = null;
  // The word the open card belongs to, for the path the pointer may take from the word to the card.
  let popoverAnchor: DOMRect | null = null;
  let currentAdapter: EditorAdapter | null = null;

  function removeElements(elements: readonly HTMLElement[]): void {
    for (const element of elements) element.remove();
  }

  function closePopover(): void {
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hoverTimer = null;
    popoverElement?.remove();
    for (const mark of issueElements) mark.classList.remove('underline-hidden');
    popoverElement = null;
    popoverPinned = false;
    popoverIssueId = null;
    popoverAnchor = null;
    optionButtons = [];
    announcer.textContent = '';
  }

  function closeIssuePopover(): boolean {
    if (popoverElement === null) return false;
    const editor = popoverElement.contains(shadow.activeElement) ? currentAdapter?.element : null;
    closePopover();
    if (editor?.isConnected) editor.focus({ preventScroll: true });
    return true;
  }

  function cancelHoverClose(): void {
    if (hoverTimer !== null) window.clearTimeout(hoverTimer);
    hoverTimer = null;
  }

  function scheduleHoverClose(): void {
    if (popoverPinned) return;
    cancelHoverClose();
    hoverTimer = window.setTimeout(closePopover, HOVER_CLOSE_DELAY_MS);
  }

  function showPopover(issue: WritingIssue, anchor: DOMRect, pinned = false): void {
    if (popoverIssueId === issue.id && popoverElement !== null) {
      if (pinned) popoverPinned = true;
      popoverAnchor = anchor;
      positionPopover(popoverElement, anchor);
      return;
    }
    closePopover();
    popoverPinned = pinned;
    popoverIssueId = issue.id;
    popoverAnchor = anchor;
    for (const mark of issueElements) {
      mark.classList.toggle('underline-hidden', mark.dataset.issueId === issue.id);
    }
    const popover = document.createElement('section');
    popover.className = `popover ${issue.category}`;
    popover.dataset.testid = 'issue-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Wordwarden suggestion');

    const dot = document.createElement('span');
    dot.className = `dot ${issue.category}`;
    dot.setAttribute('aria-hidden', 'true');
    const category = document.createElement('span');
    category.className = 'category';
    category.textContent = CATEGORY_LABELS[issue.category];
    const close = button('', 'close', 'close-suggestion');
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Close suggestion');
    close.addEventListener('click', closeIssuePopover);
    const header = document.createElement('div');
    header.className = 'popover-header';
    header.append(dot, category);
    const summary = document.createElement('div');
    summary.className = 'summary';
    summary.append(header);
    popover.append(summary);

    const replacements = issue.replacements.slice(0, 3);
    const [best] = replacements;
    if (best !== undefined) {
      const fix = document.createElement('span');
      fix.className = 'fix';
      header.append(fix);
      const text = currentAdapter?.capture(0).text;
      const context = text !== undefined && issueMatchesText(issue, text) ? previewContext(text, issue.range) : null;
      const preview = document.createElement('p');
      preview.className = 'preview';
      const previewWord = document.createElement('b');
      if (context !== null) {
        preview.append(context.before, previewWord, context.after);
        summary.append(preview);
      }

      // The summary shows the chosen fix; hovering another option previews that one instead.
      function showFix(replacement: string): void {
        const spacing = spacingChange(issue.originalText, replacement);
        if (spacing !== null) {
          const label = document.createElement('b');
          label.textContent = spacing.change;
          fix.replaceChildren(label);
        } else {
          const original = document.createElement('s');
          original.textContent = issue.originalText;
          const target = document.createElement('b');
          target.textContent = replacement.length === 0 ? 'remove' : replacement;
          fix.replaceChildren(original, icon('arrow'), target);
        }
        previewWord.textContent = replacement;
      }
      showFix(best);

      const options = document.createElement('div');
      options.className = 'replacements';
      for (const replacement of replacements) {
        const option = button(
          spacingChange(issue.originalText, replacement)?.action ?? (replacement.length === 0 ? 'Remove' : replacement),
          replacement === best ? 'action current' : 'action',
          'apply-suggestion',
        );
        option.addEventListener('pointerenter', () => showFix(replacement));
        option.addEventListener('focus', () => showFix(replacement));
        option.addEventListener('pointerleave', () => showFix(best));
        option.addEventListener('blur', () => showFix(best));
        option.addEventListener('click', () => {
          actions.apply(issue, replacement);
          closePopover();
          frank(anchor);
        });
        updateShortcut(option, options.childElementCount);
        options.append(option);
      }
      optionButtons = [...options.querySelectorAll<HTMLButtonElement>('button')];
      options.addEventListener('keydown', (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step || !(event.target instanceof HTMLButtonElement)) return;
        event.preventDefault();
        event.stopPropagation();
        const index = optionButtons.indexOf(event.target);
        optionButtons[(index + step + optionButtons.length) % optionButtons.length]?.focus();
      });
      popover.append(options);
    }
    header.append(close);
    const explanation = issueExplanation(issue);
    if (explanation !== null) {
      const message = document.createElement('p');
      message.className = 'message';
      message.id = 'issue-explanation';
      popover.setAttribute('aria-describedby', message.id);
      message.textContent = explanation;
      summary.after(message);
    }

    const secondary = document.createElement('div');
    secondary.className = 'secondary';
    const once = button('Ignore once', 'link', 'ignore-once');
    once.title = 'Hide this suggestion until the next edit';
    once.addEventListener('click', () => {
      // Focusing the editor can queue another check. Record the dismissal before that happens.
      const editor = currentAdapter?.element;
      actions.ignoreOnce(issue);
      closePopover();
      if (editor?.isConnected) editor.focus({ preventScroll: true });
    });
    const ignoreAlways = button('Add to ignore list', 'link', 'ignore-always');
    ignoreAlways.addEventListener('click', () => {
      actions.ignoreAlways(issue);
      closePopover();
    });
    const addWord = button('Add to dictionary', 'link', 'add-word');
    addWord.addEventListener('click', () => {
      actions.addWord(issue);
      closePopover();
    });
    secondary.append(once, ignoreAlways);
    if (issue.category === 'spelling') secondary.append(addWord);
    // The misspelling rule is all of spelling, which has its own switch in Settings.
    if (issue.ruleId !== 'SpellCheck') {
      const stopRule = button('Stop checking this', 'link', 'stop-rule');
      stopRule.addEventListener('click', () => {
        actions.stopRule(issue);
        closePopover();
      });
      secondary.append(stopRule);
    }
    popover.addEventListener('focusin', () => {
      cancelHoverClose();
      popoverPinned = true;
    });
    popover.addEventListener('pointerenter', cancelHoverClose);
    popover.addEventListener('pointerleave', scheduleHoverClose);
    popover.append(secondary);

    show(popover);
    positionPopover(popover, anchor);
    popoverElement = popover;
  }

  // Stamp cancellation waves over the corrected word, like a franked letter, or let it sparkle.
  function frank(anchor: DOMRect): void {
    if (fixEffect === 'off') return;
    if (fixEffect === 'sparkle') {
      sparkle(anchor);
      return;
    }
    const stamp = document.createElement('div');
    stamp.className = 'frank';
    stamp.dataset.testid = 'frank';
    const height = Math.min(18, Math.max(10, anchor.height * 0.8));
    stamp.style.left = `${anchor.left - 2}px`;
    stamp.style.top = `${anchor.top + anchor.height * 0.58 - height / 2}px`;
    stamp.style.width = `${Math.max(24, anchor.width + 4)}px`;
    stamp.style.height = `${height}px`;
    const waves = svg(FRANK_PATH, '', '0 0 40 18');
    waves.setAttribute('preserveAspectRatio', 'none');
    stamp.append(waves);
    showBriefly(stamp, FRANK_DURATION_MS);
  }

  function showBriefly(element: HTMLElement, durationMs: number): void {
    show(element);
    window.setTimeout(() => {
      element.remove();
      leavePageWhenEmpty();
    }, durationMs);
  }

  function sparkle(anchor: DOMRect): void {
    const burst = document.createElement('div');
    burst.className = 'sparkle';
    burst.dataset.testid = 'frank';
    burst.style.left = `${anchor.left - 2}px`;
    burst.style.top = `${anchor.top}px`;
    burst.style.width = `${Math.max(24, anchor.width + 4)}px`;
    burst.style.height = `${anchor.height}px`;
    for (let index = 0; index < SPARKLE_COUNT; index += 1) {
      const star = document.createElement('span');
      const angle = (index / SPARKLE_COUNT) * Math.PI * 2 + Math.random() * 0.6;
      const reach = 10 + Math.random() * 12;
      star.style.setProperty('--x', `${10 + Math.random() * 80}%`);
      star.style.setProperty('--y', `${30 + Math.random() * 40}%`);
      star.style.setProperty('--dx', `${Math.cos(angle) * reach}px`);
      star.style.setProperty('--dy', `${Math.sin(angle) * reach - 4}px`);
      star.style.setProperty('--s', `${5 + Math.random() * 5}px`);
      star.style.setProperty('--d', `${Math.random() * 120}ms`);
      burst.append(star);
    }
    showBriefly(burst, SPARKLE_DURATION_MS);
  }

  function setFixEffect(effect: FixEffect): void {
    fixEffect = effect;
  }

  function setBadgeShown(shown: boolean): void {
    if (badgeShown === shown) return;
    badgeShown = shown;
    if (!shown) removeBadge();
    else if (badgeRequest) showBadge(badgeRequest.field, badgeRequest.state, badgeRequest.count);
  }

  function setOpenSuggestions(way: OpenSuggestions): void {
    if (way === openSuggestions) return;
    openSuggestions = way;
    hoveredIssueId = null;
    cancelHoverClose();
    if (!popoverPinned) closePopover();
  }

  function positionPopover(popover: HTMLElement, anchor: DOMRect): void {
    const width = Math.min(320, window.innerWidth - VIEWPORT_MARGIN * 2);
    popover.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(anchor.left, window.innerWidth - width - VIEWPORT_MARGIN))}px`;
    const height = popover.offsetHeight;
    const below = anchor.bottom + POPOVER_GAP;
    const above = anchor.top - POPOVER_GAP - height;
    const fitsBelow = below + height <= window.innerHeight - VIEWPORT_MARGIN;
    // Open above the word rather than covering it when there is no room below.
    popover.style.top = !fitsBelow && above >= VIEWPORT_MARGIN
      ? `${above}px`
      : `${Math.max(VIEWPORT_MARGIN, Math.min(below, window.innerHeight - VIEWPORT_MARGIN - height))}px`;
  }

  function renderIssues(adapter: EditorAdapter, issues: readonly WritingIssue[], measured?: RangeRects): void {
    currentAdapter = adapter;
    host.dataset.surface = surfaceOf(adapter.element);
    markTargets = [];
    firstIssue = null;
    const hasSpelling = issues.some((issue) => issue.category === 'spelling');
    const hasGrammar = issues.some((issue) => issue.category !== 'spelling' && issue.category !== 'style');
    issueKinds = hasSpelling && hasGrammar ? 'both' : hasGrammar ? 'grammar' : 'spelling';
    // An open card, hovered or pinned, follows its word and closes only when the word is gone or off screen: closing it
    // on every drawing made it flicker while the page kept redrawing (a fast chat beside the field).
    const openIssueId = popoverElement !== null ? popoverIssueId : null;
    let openIssueShown = false;
    // Scrolled text boxes (chat inputs) keep text outside their visible area; never draw marks there. Nor off the
    // screen: a long text has most of its underlines there, and each one drawn is restyled on every scroll frame.
    const bounds = visibleArea(adapter.element);
    // A field with no size of its own cannot be clipped by; one whose visible part is empty is scrolled out of view.
    const fieldBox = adapter.element.getBoundingClientRect();
    const unsized = fieldBox.width === 0 || fieldBox.height === 0;
    const hidden = !unsized && (bounds.width === 0 || bounds.height === 0);
    host.style.setProperty('zoom', String(1 / pageZoom()), 'important');
    const onScreen = (rect: DOMRect): boolean =>
      rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    const visible = (rect: DOMRect): boolean => !hidden && onScreen(rect) && (
      unsized || (
        // The underline sits just under the word, so a last line that is cut off would have it outside the field.
        rect.bottom > bounds.top + 1 && rect.top < bounds.bottom - 1 && rect.bottom <= bounds.bottom + Math.max(UNDERLINE_OVERHANG, rect.height * TIGHT_LINE_OVERHANG) &&
        rect.right > bounds.left && rect.left < bounds.right
      ));
    // Measured before any underline is added, so the page is laid out once rather than once per issue.
    const issueRects = measured ?? adapter.rangesToRects(issues.map((issue) => issue.range));
    for (const [index, issue] of issues.entries()) {
      // A pinned card stays while its issue does, even scrolled out of sight; a hover card needs its word on screen.
      if (issue.id === openIssueId && popoverPinned) openIssueShown = true;
      const rects = issueRects[index] ?? [];
      let openRect: DOMRect | undefined;
      for (const rect of rects) {
        if (rect.width === 0 || rect.height === 0 || !visible(rect)) continue;
        if (issue.id === openIssueId && openRect === undefined) openRect = rect;
        if (firstIssue === null) firstIssue = Object.freeze({ issue, rect });
        const mark = markElement(markTargets.length);
        drawMark(mark, issue, rect, issue.id === openIssueId);
        markTargets.push(Object.freeze({ issue, rect, box: new DOMRect(
          rect.left - GRAMMAR_MARK_INLINE_PADDING,
          rect.top - GRAMMAR_MARK_BLOCK_PADDING,
          Math.max(3, rect.width) + GRAMMAR_MARK_INLINE_PADDING * 2,
          rect.height + GRAMMAR_MARK_BLOCK_PADDING * 3,
        ) }));
      }
      if (openRect !== undefined && popoverElement !== null) {
        openIssueShown = true;
        popoverAnchor = openRect;
        positionPopover(popoverElement, openRect);
      }
    }
    // Underlines left over from the last drawing (fewer issues on screen now) go.
    removeElements(issueElements.splice(markTargets.length));
    if (openIssueId !== null && !openIssueShown) closePopover();
  }

  // Drawing again after a scroll or a resize moves the underlines already there rather than making new ones: removing
  // and adding hundreds of elements on every frame made scrolling long texts stutter.
  function markElement(index: number): HTMLButtonElement {
    const existing = issueElements[index];
    if (existing instanceof HTMLButtonElement) return existing;
    const mark = button('', 'mark', 'issue-mark');
    // Out of the Tab order: a field with many marks would otherwise need a Tab per mark to reach the card.
    mark.tabIndex = -1;
    mark.addEventListener('click', () => {
      const target = markTargets[issueElements.indexOf(mark)];
      if (target !== undefined) showPopover(target.issue, target.rect, true);
    });
    show(mark);
    issueElements.push(mark);
    return mark;
  }

  function drawMark(mark: HTMLButtonElement, issue: WritingIssue, rect: DOMRect, underlineHidden: boolean): void {
    mark.className = `mark ${issue.category}`;
    mark.classList.toggle('underline-hidden', underlineHidden);
    mark.dataset.issueId = issue.id;
    mark.setAttribute('aria-label', issue.message);
    mark.style.left = `${rect.left - GRAMMAR_MARK_INLINE_PADDING}px`;
    mark.style.top = `${rect.top - GRAMMAR_MARK_BLOCK_PADDING}px`;
    mark.style.width = `${Math.max(3, rect.width) + GRAMMAR_MARK_INLINE_PADDING * 2}px`;
    mark.style.height = `${rect.height + GRAMMAR_MARK_BLOCK_PADDING * 3}px`;
    mark.style.setProperty('--mark-inline-inset', `${GRAMMAR_MARK_INLINE_PADDING}px`);
    mark.style.setProperty('--underline-top', `${rect.height + GRAMMAR_MARK_BLOCK_PADDING + 3}px`);
  }

  function isBetween(event: PointerEvent, word: DOMRect, card: DOMRect): boolean {
    return event.clientX >= Math.min(word.left, card.left) && event.clientX <= Math.max(word.right, card.right) &&
      event.clientY >= Math.min(word.top, card.top) && event.clientY <= Math.max(word.bottom, card.bottom);
  }

  // The underlines take no pointer events, so hovering is worked out from their boxes.
  function onPointerMove(event: PointerEvent): void {
    // Cards opened by a click or the cursor are pinned, so the pointer has no say in closing them either.
    if (openSuggestions === 'click') return;
    // The card opens right under the word, so the word's box can overlap the card's top. While the pointer is on
    // the card, the card's own enter/leave handling decides; leaving the word's box there must not close it.
    const card = popoverElement?.getBoundingClientRect();
    if (card !== undefined && event.clientX >= card.left && event.clientX <= card.right &&
      event.clientY >= card.top && event.clientY <= card.bottom) {
      hoveredIssueId = null;
      cancelHoverClose();
      return;
    }
    const target = markTargets.find(({ box }) => (
      event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
    ));
    const issueId = target?.issue.id ?? null;
    if (issueId === hoveredIssueId) return;
    hoveredIssueId = issueId;
    if (target === undefined) {
      // On the way from the word to its card the pointer crosses a gap that is neither; that does not close it.
      if (card !== undefined && popoverAnchor !== null && isBetween(event, popoverAnchor, card)) {
        hoveredIssueId = null;
        cancelHoverClose();
        return;
      }
      scheduleHoverClose();
      return;
    }
    cancelHoverClose();
    hoverTimer = window.setTimeout(() => showPopover(target.issue, target.rect), HOVER_OPEN_DELAY_MS);
  }
  document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });

  function followCaret(offset: number | null): void {
    const target = offset === null
      ? undefined
      : markTargets.find(({ issue }) => offset >= issue.range.start && offset <= issue.range.end);
    if (target === undefined) {
      if (popoverPinned) closePopover();
      return;
    }
    cancelHoverClose();
    const alreadyOpen = popoverIssueId === target.issue.id;
    showPopover(target.issue, target.rect, true);
    if (!alreadyOpen) announcer.textContent = announcement(target.issue);
  }

  function announcement(issue: WritingIssue): string {
    const [best] = issue.replacements;
    const label = `${CATEGORY_LABELS[issue.category]}: ${issue.originalText}.`;
    if (best === undefined) return `${label} ${issue.message}`;
    const fix = spacingChange(issue.originalText, best)?.action ?? (best.length === 0 ? 'Remove it' : `Suggestion: ${best}`);
    const explanation = issueExplanation(issue);
    return `${label} ${fix}.${explanation ? ` ${explanation}` : ''}${shortcutLabel === null ? '' : ` ${shortcutLabel}+1 applies it.`}`;
  }

  function applyOption(index: number): boolean {
    const option = optionButtons[index];
    if (option === undefined) return false;
    option.click();
    return true;
  }

  function updateShortcut(option: HTMLButtonElement, index: number): void {
    option.querySelector('kbd')?.remove();
    if (shortcutLabel === null) {
      option.removeAttribute('aria-keyshortcuts');
      option.removeAttribute('title');
      return;
    }
    const shortcut = document.createElement('kbd');
    shortcut.textContent = `${shortcutLabel}+${index + 1}`;
    shortcut.setAttribute('aria-hidden', 'true');
    option.setAttribute('aria-keyshortcuts', shortcut.textContent);
    option.title = shortcut.textContent;
    option.append(shortcut);
  }

  function setApplyShortcut(label: string | null): void {
    if (shortcutLabel === label) return;
    shortcutLabel = label;
    optionButtons.forEach(updateShortcut);
    if (popoverElement && popoverAnchor) positionPopover(popoverElement, popoverAnchor);
  }

  function clear(): void {
    removeElements(issueElements);
    issueElements = [];
    markTargets = [];
    hoveredIssueId = null;
    firstIssue = null;
    closePopover();
    leavePageWhenEmpty();
  }

  // Whole pixels keep the count sharp. A one-line field gets a smaller badge, tucked into its bottom-right corner.
  function placeBadge(badge: HTMLElement, editorRect: DOMRect): void {
    // Nothing of the field shows, so there is nowhere to put the badge.
    badge.hidden = editorRect.width === 0 || editorRect.height === 0;
    const compact = editorRect.height < COMPACT_FIELD_HEIGHT;
    badge.toggleAttribute('data-compact', compact);
    const size = compact ? COMPACT_BADGE_SIZE : BADGE_SIZE;
    const inset = compact ? COMPACT_BADGE_INSET : BADGE_INSET;
    badge.style.left = `${Math.round(editorRect.right - size - inset)}px`;
    badge.style.top = `${Math.round(editorRect.bottom - size - inset)}px`;
  }

  function showBadge(field: HTMLElement | DOMRect, state: BadgeState, count: number): void {
    // Keep the latest state for a live opt-in, without measuring the field on every key while hidden.
    badgeRequest = { field, state, count };
    if (!badgeShown) return;
    if (badgeElement === null) {
      const badge = button('', 'badge', 'status-badge');
      // Keep focus (and the caret) in the editor when the badge is clicked.
      badge.addEventListener('pointerdown', (event) => event.preventDefault());
      badge.addEventListener('click', () => {
        if (badge.dataset.state === 'issues' && firstIssue !== null) {
          showPopover(firstIssue.issue, firstIssue.rect, true);
        }
      });
      show(badge);
      badgeElement = badge;
    }
    const label = state === 'checking'
      ? 'checking…'
      : state === 'clear'
        ? 'no issues'
        : `${count} ${count === 1 ? 'suggestion' : 'suggestions'}`;
    badgeElement.dataset.state = state;
    if (state === 'issues') badgeElement.dataset.kinds = issueKinds;
    else delete badgeElement.dataset.kinds;
    // Mirrored on the host, outside the closed shadow root, so browser tests can read the state.
    host.dataset.state = state;
    host.dataset.issues = String(state === 'issues' ? count : 0);
    badgeElement.textContent = state === 'issues' ? (count > 9 ? '9+' : String(count)) : '';
    if (state === 'clear') badgeElement.append(icon('check'));
    badgeElement.setAttribute('aria-label', `Wordwarden: ${label}`);
    badgeElement.title = `Wordwarden: ${label}`;
    moveBadge(field);
  }

  function moveBadge(field: HTMLElement | DOMRect): void {
    if (badgeElement !== null) placeBadge(badgeElement, field instanceof HTMLElement ? visibleArea(field) : field);
  }

  function hideBadge(): void {
    badgeRequest = null;
    removeBadge();
  }

  function removeBadge(): void {
    badgeElement?.remove();
    badgeElement = null;
    delete host.dataset.state;
    delete host.dataset.issues;
    leavePageWhenEmpty();
  }

  function showStatus(message: string): void {
    if (statusElement === null) {
      statusElement = document.createElement('div');
      statusElement.className = 'status';
      statusElement.dataset.testid = 'status';
      show(statusElement);
    }
    statusElement.textContent = message;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(hideStatus, STATUS_SHOW_MS);
  }

  function hideStatus(): void {
    window.clearTimeout(statusTimer);
    statusElement?.remove();
    statusElement = null;
    leavePageWhenEmpty();
  }


  // Custom underlines are set on the host itself, so they win over both colour schemes.
  function setColorVision(vision: ColorVision, custom: CustomUnderlines): void {
    if (vision === 'standard') delete host.dataset.vision;
    else host.dataset.vision = vision;
    for (const kind of UNDERLINE_KINDS) {
      const mark = custom[kind];
      if (vision === 'custom') {
        host.style.setProperty(`--${kind}`, mark.color);
        host.style.setProperty(`--${kind}-line`, mark.line);
        // A double line needs 3px to show both strokes.
        host.style.setProperty(`--${kind}-width`, `${mark.line === 'double' ? Math.max(3, mark.thickness) : mark.thickness}px`);
      } else {
        for (const suffix of ['', '-line', '-width']) host.style.removeProperty(`--${kind}${suffix}`);
      }
    }
    if (vision === 'custom') {
      host.style.setProperty('--grammar-ink', custom.grammar.color);
      host.style.setProperty('--fix', custom.fix.color);
      host.style.setProperty('--fix-stroke', String(custom.fix.thickness * 0.75));
    } else {
      for (const property of ['--grammar-ink', '--fix', '--fix-stroke']) host.style.removeProperty(property);
    }
  }

  function destroy(): void {
    document.removeEventListener('pointermove', onPointerMove, { capture: true });
    clear();
    hideStatus();
    badgeElement = null;
    host.remove();
  }

  return Object.freeze({
    renderIssues,
    showBadge,
    moveBadge,
    hideBadge,
    closeIssuePopover,
    followCaret,
    applyOption,
    setApplyShortcut,
    clear,
    showStatus,
    hideStatus,
    setColorVision,
    setFixEffect,
    setBadgeShown,
    setOpenSuggestions,
    destroy,
  });
}
