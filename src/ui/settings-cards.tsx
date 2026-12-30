import React, { useState } from 'react';
import { ruleName } from '#/core/rule-names';
import {
  activeSiteList, isSiteChecked, parseSiteEntry, withSite,
  type Checks, type ExtraChecks, type SiteMode, type TypeCheckSettings,
} from '#/core/settings';
import { CloseIcon } from '#/ui/brand';

/** What every card on the Settings page needs: the settings, whether a save is under way, and how to save. */
export type SettingsCardProps = Readonly<{
  settings: TypeCheckSettings;
  saving: boolean;
  /** Saves and shows the outcome; false when it was not saved. */
  onSave: (next: TypeCheckSettings) => Promise<boolean>;
}>;

export function Toggle(props: Readonly<{
  enabled: boolean;
  label: string;
  onToggle: () => void;
  disabled?: boolean;
  describedBy?: string;
  testId?: string;
}>): React.JSX.Element {
  return (
    <button className={`toggle ${props.enabled ? 'on' : ''}`} type="button" role="switch"
      aria-checked={props.enabled} aria-label={props.label} aria-describedby={props.describedBy}
      data-testid={props.testId} onClick={props.onToggle} disabled={props.disabled} />
  );
}

/** A switch with its name and what it does, as a card of its own or as a line inside one. */
export function ToggleRow(props: Readonly<{
  label: string; hint: string; enabled: boolean; disabled: boolean; onToggle: () => void; inCard?: boolean;
}>): React.JSX.Element {
  return (
    <div className={props.inCard === true ? 'setting-row choice' : 'card setting-row'}>
      <div>
        {props.inCard === true ? <h4>{props.label}</h4> : <h3>{props.label}</h3>}
        <p className="muted">{props.hint}</p>
      </div>
      <Toggle enabled={props.enabled} label={props.label} disabled={props.disabled} onToggle={props.onToggle} />
    </div>
  );
}

function Chips(props: Readonly<{
  label: string; disabled: boolean;
  items: readonly Readonly<{ id: string; name: string; removeLabel: string; onRemove: () => void }>[];
}>): React.JSX.Element {
  return (
    <ul className="chips" aria-label={props.label}>{props.items.map((item) => (
      <li className="chip" key={item.id}>{item.name}<button type="button" disabled={props.disabled} aria-label={item.removeLabel}
        onClick={item.onRemove}><CloseIcon /></button></li>
    ))}</ul>
  );
}

const CHECK_ROWS: readonly (readonly [keyof Checks, string, string])[] = Object.freeze([
  ['spelling', 'Spelling', 'Misspelt words, such as “recieve”.'],
  ['grammar', 'Grammar', 'Wrong or missing words, such as “a apple” or “we was”.'],
  ['punctuation', 'Punctuation', 'Commas, full stops, apostrophes and stray spaces.'],
  ['capitalization', 'Capital letters', 'Names and the starts of sentences.'],
  ['style', 'Style', 'Wordy or clumsy phrases that are not wrong.'],
] as const);

const EXTRA_ROWS: readonly (readonly [keyof ExtraChecks, string, string])[] = Object.freeze([
  ['oxfordComma', 'Oxford comma', 'Ask for a comma before the last “and” in a list: “red, white, and blue”.'],
  ['longSentences', 'Long sentences', 'Point out sentences of more than 40 words.'],
] as const);

/** Which kinds of mistake are checked, the extra checks, and the rules turned off from a card. */
export function CheckingChoices({ settings, saving, onSave }: SettingsCardProps): React.JSX.Element {
  const locked = saving || !settings.enabled;
  return (
    <>
      <div className="card stack">
        <h3>What to check</h3>
        {CHECK_ROWS.map(([kind, label, hint]) => (
          <ToggleRow key={kind} inCard label={label} hint={hint} enabled={settings.checks[kind]} disabled={locked}
            onToggle={() => void onSave({ ...settings, checks: { ...settings.checks, [kind]: !settings.checks[kind] } })} />
        ))}
      </div>
      <details className="card extra-checks">
        <summary><h3>Extra checks</h3><p className="muted">Oxford commas and long sentences</p></summary>
        {EXTRA_ROWS.map(([extra, label, hint]) => (
          <ToggleRow key={extra} inCard label={label} hint={hint} enabled={settings.extraChecks[extra]} disabled={locked}
            onToggle={() => void onSave({
              ...settings, extraChecks: { ...settings.extraChecks, [extra]: !settings.extraChecks[extra] },
            })} />
        ))}
      </details>
      <div className="card">
        <h3>Rules you turned off</h3>
        <p className="muted">Choose “Stop checking this” on a suggestion to add its rule here.</p>
        {settings.disabledRules.length === 0 ? <p className="empty-state">No rules turned off.</p> : null}
        <Chips label="Rules you turned off" disabled={saving} items={settings.disabledRules.map((rule) => ({
          id: rule,
          name: ruleName(rule),
          removeLabel: `Turn back on: ${ruleName(rule)}`,
          onRemove: () => void onSave({ ...settings, disabledRules: settings.disabledRules.filter((item) => item !== rule) }),
        }))} />
      </div>
    </>
  );
}

const SITE_TEXT = Object.freeze({
  all: Object.freeze({ list: 'Websites turned off', empty: 'No websites turned off.', add: 'Turn off', remove: 'Check' }),
  listed: Object.freeze({
    list: 'Websites to check', empty: 'No websites listed, so nothing is checked yet.', add: 'Add website', remove: 'Stop checking',
  }),
});

/** Where to check: everywhere but some sites, or only on the sites listed. */
export function WebsiteRules({ settings, saving, onSave, onError }: SettingsCardProps & Readonly<{
  onError: (message: string) => void;
}>): React.JSX.Element {
  const [entry, setEntry] = useState('');
  const text = SITE_TEXT[settings.siteMode];
  const sites = settings[activeSiteList(settings)];
  const checkedOnceAdded = settings.siteMode === 'listed';

  async function addSites(): Promise<void> {
    let next = settings;
    for (const part of entry.split(/[\s,;]+/u).filter(Boolean)) {
      const site = parseSiteEntry(part);
      if (site === null) {
        onError(`“${part}” is not a website address.`);
        return;
      }
      next = withSite(next, site, checkedOnceAdded);
    }
    if (next === settings || await onSave(next)) setEntry('');
  }

  return (
    <div className="card">
      <h3>Websites</h3>
      <p className="muted">Choose where Wordwarden checks. The popup's switch for a website changes the same list.</p>
      <label className="spaced">Check on
        <select value={settings.siteMode} data-testid="site-mode" disabled={saving}
          onChange={(event) => void onSave({ ...settings, siteMode: event.target.value as SiteMode })}>
          <option value="all">All websites except the ones I turn off</option>
          <option value="listed">Only the websites I list</option>
        </select>
      </label>
      <div className="input-row spaced">
        <input type="text" value={entry} data-testid="site-entry" aria-label="Website address" placeholder="example.com"
          disabled={saving} onChange={(event) => setEntry(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') void addSites(); }} />
        <button className="primary" type="button" data-testid="add-site" disabled={saving} onClick={() => void addSites()}>{text.add}</button>
      </div>
      <p className="muted spaced">“www.example.com” counts as “example.com”. Other parts, such as “mail.example.com”, are added on their own.</p>
      {sites.length === 0 ? <p className="empty-state">{text.empty}</p> : null}
      <Chips label={text.list} disabled={saving} items={sites.map((site) => ({
        id: site,
        name: site,
        removeLabel: `${text.remove} ${site}`,
        onRemove: () => void onSave(withSite(settings, site, !isSiteChecked(settings, site))),
      }))} />
    </div>
  );
}
