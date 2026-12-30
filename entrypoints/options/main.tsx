import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import type { EnglishDialect } from '#/core/types';
import {
  DEFAULT_CUSTOM_UNDERLINES, MAX_DICTIONARY_WORD_LENGTH, MAX_SETTINGS_LIST_LENGTH, MAX_UNDERLINE_THICKNESS, parseSettings, MIN_UNDERLINE_THICKNESS, UNDERLINE_KINDS,
  type ApplyShortcut, type ColorVision, type CustomUnderlines, type FixEffect, type OpenSuggestions, type TypeCheckSettings, type UnderlineLine, type UnderlineMark,
} from '#/core/settings';
import { isSafeHostname } from '#/core/hostname';
import { PLAYGROUND_PANEL_KEY } from '#/core/storage';
import { runtimeRequest } from '#/ui/runtime';
import { updateSettings } from '#/ui/settings-update';
import {
  exportSettings, parseSettingsImport, withImportedWords, type SettingsImportPreview,
} from '#/core/settings-transfer';
import { BrandMark, CloseIcon } from '#/ui/brand';
import { CheckingChoices, ToggleRow, WebsiteRules } from '#/ui/settings-cards';
import { SettingsNavigation } from './navigation';
import '#/ui/app.css';

const PROJECT_URL = 'https://github.com/Abhisek571/wordwarden';
// The project's GitHub new-issue page. Setting it to null hides the action.
const GITHUB_ISSUE_URL: string | null = `${PROJECT_URL}/issues/new`;
const LICENSE_URL = 'https://www.gnu.org/licenses/gpl-3.0.html';

const UNDERLINE_LABELS = Object.freeze({ spelling: 'Spelling', grammar: 'Grammar', style: 'Style', fix: 'Applied fix' });
// The fix mark is the short flash on a word after a suggestion is applied; it has a colour and thickness only.
const EDITOR_KINDS = Object.freeze([...UNDERLINE_KINDS, 'fix'] as const);
const CHANNELS = Object.freeze(['Red', 'Green', 'Blue'] as const);

function hexToRgb(hex: string): readonly number[] {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
}

function rgbToHex(rgb: readonly number[]): string {
  return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}

function clampChannel(value: string): number {
  const number = Number.parseInt(value, 10);
  return Number.isNaN(number) ? 0 : Math.min(255, Math.max(0, number));
}

function underlineStyle(mark: UnderlineMark): React.CSSProperties {
  const width = mark.line === 'double' ? Math.max(3, mark.thickness) : mark.thickness;
  return { borderBottom: `${width}px ${mark.line} ${mark.color}` };
}

function UnderlinePreview({ vision, draft }: Readonly<{
  vision: ColorVision;
  draft?: CustomUnderlines;
}>): React.JSX.Element {
  return (
    <div className="vision-preview" data-vision={vision} data-testid={draft ? 'underline-preview' : 'palette-preview'}>
      <p className="muted">Underline preview</p>
      <p>{UNDERLINE_KINDS.map((kind) => (
        <span key={kind} className={kind} style={draft && underlineStyle(draft[kind])}>{UNDERLINE_LABELS[kind]}</span>
      ))}</p>
    </div>
  );
}

/** Custom underlines: the writer's own colour, line and thickness for each kind of underline. */
function UnderlineEditor(props: Readonly<{
  value: CustomUnderlines;
  active: boolean;
  disabled: boolean;
  onApply: (value: CustomUnderlines) => void;
}>): React.JSX.Element {
  const saved = JSON.stringify(props.value);
  const [draft, setDraft] = useState(props.value);
  const [draftBase, setDraftBase] = useState(saved);
  // Reloaded settings arrive as new objects; only a real change to the saved values resets the draft.
  if (draftBase !== saved) {
    setDraftBase(saved);
    setDraft(props.value);
  }
  const changed = JSON.stringify(draft) !== saved;

  function update(kind: keyof CustomUnderlines, patch: Partial<UnderlineMark>): void {
    setDraft((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
  }

  return (
    <details className="card underline-editor" open={props.active}>
      <summary><h3>Custom underlines</h3><p className="muted">Set your own colour, line and thickness for each underline, and the colour of the fix animation.</p></summary>
      <UnderlinePreview vision="custom" draft={draft} />
      <div className="underline-rows">
        {EDITOR_KINDS.map((kind) => {
          const mark = draft[kind];
          const rgb = hexToRgb(mark.color);
          const sample = kind === 'fix' ? 'fixed word' : `${UNDERLINE_LABELS[kind].toLowerCase()} mistake`;
          return (
            <fieldset className="underline-row" key={kind} data-testid={`underline-${kind}`}>
              <legend>{UNDERLINE_LABELS[kind]}</legend>
              <span className="underline-sample" style={kind === 'fix' ? { color: mark.color } : underlineStyle(mark)}>
                {sample}
              </span>
              <label className="swatch">Colour
                <input type="color" value={mark.color} disabled={props.disabled}
                  onChange={(event) => update(kind, { color: event.target.value })} />
              </label>
              {CHANNELS.map((channel, index) => (
                <label key={channel}>{channel}
                  <input type="number" min={0} max={255} inputMode="numeric" value={rgb[index]} disabled={props.disabled}
                    data-testid={`underline-${kind}-${channel.toLowerCase()}`}
                    onChange={(event) => update(kind, {
                      color: rgbToHex(rgb.map((value, at) => (at === index ? clampChannel(event.target.value) : value))),
                    })} />
                </label>
              ))}
              {kind === 'fix' ? <span aria-hidden="true" /> : <label>Line
                <select value={mark.line} disabled={props.disabled}
                  onChange={(event) => update(kind, { line: event.target.value as UnderlineLine })}>
                  <option value="solid">Solid</option><option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option><option value="double">Double</option>
                </select>
              </label>}
              <label>Thickness
                <select value={mark.thickness} disabled={props.disabled}
                  onChange={(event) => update(kind, { thickness: Number(event.target.value) })}>
                  {Array.from({ length: MAX_UNDERLINE_THICKNESS - MIN_UNDERLINE_THICKNESS + 1 }, (_, offset) => MIN_UNDERLINE_THICKNESS + offset)
                    .map((size) => <option key={size} value={size}>{size} px</option>)}
                </select>
              </label>
            </fieldset>
          );
        })}
      </div>
      <p className="muted">Custom colours are used on both light and dark pages.</p>
      <div className="button-row">
        <button className="primary" type="button" data-testid="apply-underlines" disabled={props.disabled || (props.active && !changed)}
          onClick={() => props.onApply(draft)}>Use these colours</button>
        <button className="secondary" type="button" disabled={props.disabled}
          onClick={() => setDraft(DEFAULT_CUSTOM_UNDERLINES)}>Reset to standard</button>
      </div>
    </details>
  );
}

function sourceHostname(): string | null {
  const value = new URLSearchParams(window.location.search).get('site');
  return isSafeHostname(value) ? value.toLowerCase() : null;
}

function sourceTabId(): number | null {
  const value = new URLSearchParams(window.location.search).get('tab');
  return value !== null && /^\d{1,10}$/u.test(value) ? Number(value) : null;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('The diagnostic log could not be copied.');
  }
}

function Options(): React.JSX.Element {
  const [settings, setSettings] = useState<TypeCheckSettings | null>(null);
  const [newWord, setNewWord] = useState('');
  const [dictionarySearch, setDictionarySearch] = useState('');
  const [importPreview, setImportPreview] = useState<SettingsImportPreview | null>(null);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [message, setMessage] = useState('');
  const [hasError, setHasError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reportOpen, setReportOpen] = useState(
    () => new URLSearchParams(window.location.search).get('report') === 'issue',
  );
  const [reportText, setReportText] = useState<string | null>(null);
  const reportOpener = useRef<HTMLElement | null>(null);
  const hostname = sourceHostname();

  function showMessage(value: string, error = false): void {
    setMessage(value);
    setHasError(error);
  }

  function reportError(error: unknown): void {
    showMessage(error instanceof Error ? error.message : String(error), true);
  }

  async function loadSettings(): Promise<void> {
    setLoadError(false);
    try {
      const response = await runtimeRequest(Object.freeze({ type: 'settings:get' }));
      if (!response.ok || !('settings' in response)) {
        throw new Error(response.ok ? 'Settings response is missing.' : response.error);
      }
      setSettings(response.settings);
      showMessage('');
    } catch (error) {
      setLoadError(true);
      reportError(error);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  // Words added or ignored on a web page show here at once, and a later save starts from them.
  useEffect(() => {
    const onChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, areaName) => {
      const change = changes['typecheck.settings.v1'];
      if (areaName !== 'local' || change === undefined || saveLock.current) return;
      setSettings(parseSettings(change.newValue));
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, []);

  useEffect(() => {
    if (settings === null || !reportOpen) return;
    if (new URLSearchParams(window.location.search).get('report') === 'issue') {
      window.setTimeout(focusReport, 0);
    }
  }, [settings, reportOpen]);

  useEffect(() => {
    if (!reportOpen) return;
    function trapFocus(event: KeyboardEvent): void {
      if (event.key === 'Escape') { closeReport(); return; }
      if (event.key !== 'Tab') return;
      const dialog = document.querySelector<HTMLElement>('[data-testid="issue-report"]');
      const controls = Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, input, select') ?? []);
      if (controls.length === 0) return;
      const first = controls[0]!;
      const last = controls[controls.length - 1]!;
      const outsideControls = !controls.includes(document.activeElement as HTMLElement);
      if (event.shiftKey && (document.activeElement === first || outsideControls)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || outsideControls)) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', trapFocus);
    return () => document.removeEventListener('keydown', trapFocus);
  }, [reportOpen]);

  async function save(next: TypeCheckSettings): Promise<boolean> {
    if (saveLock.current || settings === null) return false;
    saveLock.current = true;
    setSaving(true);
    try {
      const authoritative = await updateSettings(settings, next);
      setSettings(authoritative);
      setReportText(null);
      showMessage('Settings saved.');
      return true;
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  async function saveAndReport(next: TypeCheckSettings): Promise<boolean> {
    try {
      return await save(next);
    } catch (error) {
      reportError(error);
      return false;
    }
  }

  async function generateReport(): Promise<void> {
    const response = await runtimeRequest(Object.freeze({
      type: 'diagnostics:get',
      hostname,
      tabId: hostname === null ? null : sourceTabId(),
      webAssemblyAvailable: typeof WebAssembly === 'object',
    }));
    if (!response.ok || !('diagnostics' in response)) {
      throw new Error(response.ok ? 'Diagnostics response is missing.' : response.error);
    }
    setReportText(JSON.stringify(response.diagnostics, null, 2));
    showMessage('Diagnostic report generated locally. Review it before sharing.');
  }

  async function copyReport(): Promise<void> {
    if (reportText === null) return;
    await copyText(reportText);
    showMessage('Report copied to the clipboard.');
  }

  async function openGitHubIssue(): Promise<void> {
    if (GITHUB_ISSUE_URL === null) return;
    await browser.tabs.create({ url: GITHUB_ISSUE_URL });
  }

  function focusReport(): void {
    const heading = document.getElementById('report-heading');
    heading?.scrollIntoView();
    heading?.focus({ preventScroll: true });
  }

  function openReport(opener?: HTMLElement): void {
    reportOpener.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setReportOpen(true);
    window.setTimeout(focusReport, 0);
  }

  function closeReport(): void {
    setReportOpen(false);
    setReportText(null);
    window.setTimeout(() => reportOpener.current?.focus(), 0);
  }

  if (settings === null) {
    return <main className="shell options-loading"><p>Loading settings…</p><div role="alert">{message}</div>
      {loadError ? <button className="secondary" type="button" data-testid="retry-settings-load" onClick={() => void loadSettings()}>Retry</button> : null}
    </main>;
  }

  const currentSettings = settings;

  // One word, or a pasted list (spaces, commas or new lines between the words): a dictionary entry with a space in it
  // could never match, since text is checked word by word.
  async function addWord(): Promise<void> {
    const words = newWord.split(/[\s,;]+/u).map((word) => word.trim()).filter(Boolean);
    if (words.length === 0 || settings === null) return;
    if (words.some((word) => word.length > MAX_DICTIONARY_WORD_LENGTH)) {
      showMessage(`A dictionary word can be at most ${MAX_DICTIONARY_WORD_LENGTH} characters long.`, true);
      return;
    }
    const dictionary = [...new Set([...settings.dictionary, ...words])].sort();
    if (dictionary.length > MAX_SETTINGS_LIST_LENGTH) {
      showMessage(`The dictionary is full: it holds at most ${MAX_SETTINGS_LIST_LENGTH.toLocaleString('en')} words.`, true);
      return;
    }
    if (await save({ ...settings, dictionary })) setNewWord('');
  }

  async function importSettingsFile(file: File | undefined): Promise<void> {
    if (file === undefined) return;
    setImportPreview(null);
    setImportPreview(parseSettingsImport(await file.text(), currentSettings));
    // An error from an earlier file no longer applies.
    showMessage('');
  }

  function downloadSettings(): void {
    const url = URL.createObjectURL(new Blob([exportSettings(currentSettings)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wordwarden-settings.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  const dictionaryWords = settings.dictionary.filter((word) => word.toLocaleLowerCase().includes(dictionarySearch.toLocaleLowerCase()));

  return (
    <main className="shell settings-page">
      <header className="settings-header" inert={reportOpen}>
        <div className="settings-header-inner">
          <div className="brand"><BrandMark />
            <h1>Settings</h1></div>
        </div>
        <p>Changes save on this device.</p>
      </header>

      <div className={`settings-message ${hasError ? 'error' : ''}`}
        role={hasError ? 'alert' : 'status'} aria-live="polite">{message}</div>

      <div className="settings-layout" inert={reportOpen}>
        <SettingsNavigation />

        <div className="settings-content">
          <section id="checking" className="settings-section" aria-labelledby="checking-heading">
            <div className="section-heading"><h2 id="checking-heading">Checking</h2><p>What Wordwarden looks for in your writing.</p></div>
            <ToggleRow label="Spelling and grammar corrections" hint="Check text as you type on allowed websites."
              enabled={settings.enabled} disabled={saving} onToggle={() => void saveAndReport({ ...settings, enabled: !settings.enabled })} />
            <div className="card stack">
              <div><h3>Language</h3><p className="muted">Choose the spelling and grammar rules to follow.</p></div>
              <label>Dialect
                <select value={settings.dialect} data-testid="dialect" disabled={saving}
                  onChange={(event) => void saveAndReport({ ...settings, dialect: event.target.value as EnglishDialect })}>
                  <option value="american">American English</option><option value="british">British English</option>
                  <option value="australian">Australian English</option><option value="canadian">Canadian English</option>
                </select>
              </label>
            </div>
            <CheckingChoices settings={settings} saving={saving} onSave={saveAndReport} />
            <ToggleRow label="Ignore words in CAPITALS" hint="Skip acronyms and names such as SDE or FOMOD. Typos typed in caps lock are skipped too."
              enabled={settings.ignoreCapitals} disabled={saving} onToggle={() => void saveAndReport({ ...settings, ignoreCapitals: !settings.ignoreCapitals })} />
          </section>

          <section id="appearance" className="settings-section" aria-labelledby="appearance-heading">
            <div className="section-heading"><h2 id="appearance-heading">Appearance &amp; keyboard</h2><p>How suggestions look, open and are applied.</p></div>
            <div className="card stack">
              <div><h3>Opening suggestions</h3><p className="muted">Moving your cursor into an underlined word always opens its suggestion.</p></div>
              <label>Open suggestions on
                <select value={settings.openSuggestions} data-testid="open-suggestions" disabled={saving}
                  onChange={(event) => void saveAndReport({ ...settings, openSuggestions: event.target.value as OpenSuggestions })}>
                  <option value="hover">Hover or click</option>
                  <option value="click">Click only</option>
                </select>
              </label>
            </div>
            <div className="card stack">
              <div><h3>Keyboard</h3><p className="muted">Use a shortcut to apply one of the first three suggestions.</p></div>
              <label>Apply a suggestion with
                <select value={settings.applyShortcut} data-testid="apply-shortcut" disabled={saving}
                  onChange={(event) => void saveAndReport({ ...settings, applyShortcut: event.target.value as ApplyShortcut })}>
                  <option value="alt">Alt + 1, 2 or 3</option>
                  <option value="alt-shift">Alt + Shift + 1, 2 or 3</option>
                  <option value="off">Off</option>
                </select>
              </label>
            </div>
            <ToggleRow label="Badge in the text box" hint="Show a count or a green tick in the corner. Underlines still work with this off."
              enabled={settings.showBadge} disabled={saving} onToggle={() => void saveAndReport({ ...settings, showBadge: !settings.showBadge })} />
            <div className="card stack">
              <div><h3>Colour vision</h3><p className="muted">Use underline colours that stay easy to tell apart with colour blindness.</p></div>
              <label>Underline colours
                <select value={settings.colorVision} data-testid="color-vision" disabled={saving}
                  onChange={(event) => void saveAndReport({ ...settings, colorVision: event.target.value as ColorVision })}>
                  <option value="standard">Standard</option>
                  <option value="red-green">Red–green colour blindness (protanopia, deuteranopia)</option>
                  <option value="blue-yellow">Blue–yellow colour blindness (tritanopia)</option>
                  <option value="custom">Custom (set in Custom underlines below)</option>
                </select>
              </label>
              {settings.colorVision !== 'custom' && <UnderlinePreview vision={settings.colorVision} />}
            </div>
            <UnderlineEditor value={settings.customUnderlines} active={settings.colorVision === 'custom'} disabled={saving}
              onApply={(customUnderlines) => void saveAndReport({ ...settings, colorVision: 'custom', customUnderlines })} />
            <div className="card stack">
              <div><h3>Fix animation</h3><p className="muted">What shows on a word for a moment after you apply a suggestion.</p></div>
              <label>Animation
                <select value={settings.fixEffect} data-testid="fix-effect" disabled={saving}
                  onChange={(event) => void saveAndReport({ ...settings, fixEffect: event.target.value as FixEffect })}>
                  <option value="waves">Green waves (standard)</option>
                  <option value="sparkle">Sparkle</option>
                  <option value="off">Off</option>
                </select>
              </label>
            </div>
            <ToggleRow label="Typing stats" hint="Show speed and estimated accuracy in the popup. Wordwarden counts five characters as a word and uses flagged mistakes to estimate accuracy."
              enabled={settings.typingStats} disabled={saving} onToggle={() => void saveAndReport({ ...settings, typingStats: !settings.typingStats })} />
          </section>

          <section id="dictionary-sites" className="settings-section" aria-labelledby="dictionary-sites-heading">
            <div className="section-heading"><h2 id="dictionary-sites-heading">Dictionary &amp; websites</h2>
              <p>Your own words, and where Wordwarden checks.</p></div>
            <div className="card">
              <h3>Personal dictionary</h3><p className="muted">{settings.dictionary.length} word{settings.dictionary.length === 1 ? '' : 's'} stored locally.</p>
              <div className="input-row spaced"><input type="text" value={newWord} data-testid="dictionary-word" disabled={saving}
                aria-label="Dictionary word" placeholder="Add a word, e.g. a name or brand" onChange={(event) => setNewWord(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void addWord().catch(reportError); }} />
                <button className="primary" type="button" disabled={saving} onClick={() => void addWord().catch(reportError)}>Add word</button></div>
              <div className="input-row spaced"><input type="search" value={dictionarySearch} aria-label="Search dictionary" placeholder="Search words" onChange={(event) => setDictionarySearch(event.target.value)} /></div>
              {settings.dictionary.length === 0 ? <p className="empty-state">No personal words added.</p> : dictionaryWords.length === 0 ? <p className="empty-state">No matching personal words.</p> : null}
              <ul className="chips" aria-label="Personal dictionary words">{dictionaryWords.map((word) => (
                <li className="chip" key={word}>{word}<button type="button" disabled={saving} aria-label={`Remove ${word}`}
                  onClick={() => void saveAndReport({ ...settings, dictionary: settings.dictionary.filter((item) => item !== word) })}><CloseIcon /></button></li>
              ))}</ul>
            </div>
            <WebsiteRules settings={settings} saving={saving} onSave={saveAndReport} onError={(text) => showMessage(text, true)} />
          </section>

          <section id="support" className="settings-section" aria-labelledby="support-heading">
            <div className="section-heading"><h2 id="support-heading">Backup, support &amp; privacy</h2><p>Move your settings, report a problem, or clear what is stored here.</p></div>
            <div className="card">
              <div className="setting-row"><div><h3>Export and import settings</h3><p className="muted">Back up your settings, dictionary and websites. You can also import a text file with one word per line.</p></div>
                <div className="button-row"><button className="secondary" type="button" onClick={downloadSettings}>Export</button>
                  <label className="secondary">Import<input data-testid="settings-import" type="file" accept=".json,.txt,application/json,text/plain" disabled={saving} onChange={(event) => { void importSettingsFile(event.currentTarget.files?.[0]).catch(reportError); event.currentTarget.value = ''; }} /></label></div></div>
              {importPreview !== null ? <div className="warning"><p>{importPreview.summary}</p>
                <button className="primary" type="button" disabled={saving} onClick={() => void save(importPreview.addWords === undefined ? importPreview.settings : withImportedWords(currentSettings, importPreview.addWords)).then((saved) => { if (saved) setImportPreview(null); }).catch(reportError)}>Confirm import</button>
                <button className="secondary" type="button" disabled={saving} onClick={() => setImportPreview(null)}>Cancel</button></div> : null}
            </div>
            <div className="card support-card">
              <div className="setting-row"><div><h3>Report an issue</h3>
                <p className="muted">For broken websites, extension errors, incorrect behaviour, and browser compatibility problems.</p></div>
                <button className="secondary" type="button" aria-haspopup="dialog"
                  onClick={(event) => openReport(event.currentTarget)}>Report issue</button></div>
            </div>
            <div className="card setting-row"><div><h3>Reset ignored suggestions</h3><p className="muted">Shows previously ignored suggestions again without changing other settings.</p></div>
              <button className="secondary" type="button" disabled={saving || settings.ignoredIssueHashes.length === 0} onClick={() => { if (window.confirm('Reset ignored suggestions?')) void saveAndReport({ ...settings, ignoredIssueHashes: [] }); }}>Reset ignored suggestions</button></div>
            <div className="card danger-zone setting-row"><div><h3>Delete all local data</h3><p className="muted">Removes settings, personal words, ignored suggestions, typing records and recent errors. This cannot be undone.</p></div>
              <button className="danger" type="button" disabled={saving} onClick={() => { if (!window.confirm('Delete all Wordwarden local data?')) return;
                void runtimeRequest(Object.freeze({ type: 'data:clear' })).then((response) => {
                  if (!response.ok) throw new Error(response.error);
                  localStorage.removeItem(PLAYGROUND_PANEL_KEY);
                  window.location.reload();
                }).catch(reportError);
              }}>Delete all data</button></div>
          </section>

          <footer className="settings-footer">
            Wordwarden {browser.runtime?.getManifest?.().version} · Free software under the{' '}
            <a href={LICENSE_URL} target="_blank" rel="noreferrer">GNU GPL v3.0</a> ·{' '}
            <a href={PROJECT_URL} target="_blank" rel="noreferrer">Source code on GitHub</a>
          </footer>
        </div>
      </div>
      {reportOpen ? <div className="report-dialog-backdrop">
        <div id="report-panel" className="report-panel report-dialog" role="dialog" aria-modal="true"
          aria-labelledby="report-heading" aria-describedby="report-description" data-testid="issue-report">
          <div className="setting-row"><div><h3 id="report-heading" tabIndex={-1}>Diagnostic report</h3>
            <p id="report-description" className="muted">Generate a local diagnostic log to help investigate the issue. You can review it before sharing.</p></div>
            <button className="secondary compact" type="button" aria-label="Close diagnostic report" onClick={closeReport}>Close</button></div>
          <div className="privacy-note">The log includes the extension and browser versions, your settings and counts, how checking went on the page you came from, and recent error messages with any quoted text removed. It excludes writing, page contents, passwords, tokens, form data, dictionary words, and ignored-issue values. Nothing is uploaded automatically.</div>
          <button className="primary" type="button" onClick={() => void generateReport().catch(reportError)}>Generate diagnostic log</button>
          {reportText !== null ? <div className="report-preview"><label htmlFor="diagnostic-report">Review before sharing</label>
            <textarea id="diagnostic-report" readOnly rows={18} value={reportText} />
            <div className="button-row"><button className="primary" type="button" onClick={() => void copyReport().catch(reportError)}>Copy log</button>
              <button className="secondary" type="button" disabled={GITHUB_ISSUE_URL === null} aria-describedby={GITHUB_ISSUE_URL === null ? 'github-issue-unavailable' : undefined} onClick={() => void openGitHubIssue().catch(reportError)}>Open GitHub Issue</button>
              <button className="secondary" type="button" onClick={closeReport}>Close</button></div>
            {GITHUB_ISSUE_URL === null ? <p id="github-issue-unavailable" className="muted">GitHub issue reporting will be available after the project issue URL is configured.</p> : null}
            <p className="muted">Nothing is sent automatically. Copy the log and choose what to include when reporting the issue.</p></div> : null}
        </div>
      </div> : null}
    </main>
  );
}

const root = document.getElementById('root');
if (root === null) throw new Error('Options root element is missing.');
createRoot(root).render(<Options />);
