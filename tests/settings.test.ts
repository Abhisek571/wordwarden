import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  detectDefaultDialect,
  isSiteChecked,
  isTypeCheckSettings,
  parseSettings,
  parseSiteEntry,
  withSite,
} from '#/core/settings';

describe('settings validation', () => {
  it('detects supported browser dialects', () => {
    expect(detectDefaultDialect('en-AU')).toBe('australian');
    expect(detectDefaultDialect('en-GB')).toBe('british');
    expect(detectDefaultDialect('fr-FR')).toBe('american');
  });

  it('rejects weak external values and limits collections', () => {
    const parsed = parseSettings({
      enabled: 'yes',
      retiredSetting: true,
      dialect: 'unsupported',
      dictionary: ['valid', 7, null],
      ignoredIssueHashes: 'not-an-array',
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.dialect).toBe('american');
    expect(parsed.dictionary).toEqual(['valid']);
    expect(parsed.ignoredIssueHashes).toEqual([]);
  });

  it('keeps a valid colour-vision palette and falls back to standard', () => {
    expect(parseSettings({ colorVision: 'blue-yellow' }).colorVision).toBe('blue-yellow');
    expect(parseSettings({ colorVision: 'sepia' }).colorVision).toBe('standard');
    expect(parseSettings({}).colorVision).toBe('standard');
  });

  it('defaults to the Alt shortcut and skipping words in capitals', () => {
    expect(parseSettings({}).applyShortcut).toBe('alt');
    expect(parseSettings({ applyShortcut: 'alt-shift' }).applyShortcut).toBe('alt-shift');
    expect(parseSettings({ applyShortcut: 'tab' }).applyShortcut).toBe('alt');
    expect(parseSettings({}).ignoreCapitals).toBe(true);
    expect(parseSettings({ ignoreCapitals: false }).ignoreCapitals).toBe(false);
  });

  it('keeps valid custom underlines and repairs broken ones', () => {
    const custom = { spelling: { color: '#123abc', line: 'double', thickness: 4 } };
    const parsed = parseSettings({ colorVision: 'custom', customUnderlines: { ...custom, grammar: { color: 'red', line: 'wavy', thickness: 9 } } });
    expect(parsed.colorVision).toBe('custom');
    expect(parsed.customUnderlines.spelling).toEqual(custom.spelling);
    expect(parsed.customUnderlines.grammar).toEqual(DEFAULT_SETTINGS.customUnderlines.grammar);
    expect(parsed.customUnderlines.style).toEqual(DEFAULT_SETTINGS.customUnderlines.style);
    // Settings saved before the fix colour existed get the standard green.
    expect(parsed.customUnderlines.fix).toEqual(DEFAULT_SETTINGS.customUnderlines.fix);
  });

  it('defaults the fix animation to green waves', () => {
    expect(parseSettings({}).fixEffect).toBe('waves');
    expect(parseSettings({ fixEffect: 'sparkle' }).fixEffect).toBe('sparkle');
    expect(parseSettings({ fixEffect: 'fireworks' }).fixEffect).toBe('waves');
  });

  it('drops personal words too long to be words', () => {
    const long = 'x'.repeat(100_000);
    expect(parseSettings({ dictionary: ['Wordwarden', long, 'y'.repeat(80)] }).dictionary)
      .toEqual(['Wordwarden', 'y'.repeat(80)]);
  });

  it('requires complete settings at live message boundaries', () => {
    expect(isTypeCheckSettings(DEFAULT_SETTINGS)).toBe(true);
    expect(isTypeCheckSettings({ ...DEFAULT_SETTINGS, enabled: 'yes' })).toBe(false);
    expect(isTypeCheckSettings({ ...DEFAULT_SETTINGS, dictionary: ['word', 7] })).toBe(false);
    expect(isTypeCheckSettings({ enabled: true })).toBe(false);
  });

  it('gives settings saved by an older version the behaviour they had', () => {
    const parsed = parseSettings({ enabled: true, dialect: 'british', disabledSites: ['example.com'] });
    expect(parsed.checks).toEqual({ spelling: true, grammar: true, punctuation: true, capitalization: true, style: true });
    expect(parsed.extraChecks).toEqual({ oxfordComma: false, longSentences: false });
    expect(parsed.disabledRules).toEqual([]);
    expect(parsed.siteMode).toBe('all');
    expect(parsed.listedSites).toEqual([]);
    expect(parsed.showBadge).toBe(true);
    expect(parsed.openSuggestions).toBe('hover');
  });

  it('keeps valid choices of what to check and repairs broken ones', () => {
    const parsed = parseSettings({
      checks: { spelling: false, grammar: 'no' }, extraChecks: { oxfordComma: true, longSentences: 1 },
      disabledRules: ['AnA', 5], siteMode: 'some', listedSites: ['example.com', null], showBadge: 0, openSuggestions: 'stare',
    });
    expect(parsed.checks).toEqual({ spelling: false, grammar: true, punctuation: true, capitalization: true, style: true });
    expect(parsed.extraChecks).toEqual({ oxfordComma: true, longSentences: false });
    expect(parsed.disabledRules).toEqual(['AnA']);
    expect(parsed.siteMode).toBe('all');
    expect(parsed.listedSites).toEqual(['example.com']);
    expect(parsed.showBadge).toBe(true);
    expect(parsed.openSuggestions).toBe('hover');
  });

  it.each([
    ['checks', { spelling: true }], ['extraChecks', null], ['disabledRules', 'AnA'], ['siteMode', 'some'],
    ['listedSites', [1]], ['showBadge', 'yes'], ['openSuggestions', 'stare'],
  ])('refuses a live message with a broken %s', (field, value) => {
    expect(isTypeCheckSettings({ ...DEFAULT_SETTINGS, [field]: value })).toBe(false);
  });
});

describe('where to check', () => {
  const settings = { ...DEFAULT_SETTINGS, disabledSites: ['off.example'], listedSites: ['on.example'] };

  it('checks every site but the turned-off ones, or only the listed ones', () => {
    expect(isSiteChecked(settings, 'off.example')).toBe(false);
    expect(isSiteChecked(settings, 'other.example')).toBe(true);
    const listed = { ...settings, siteMode: 'listed' as const };
    expect(isSiteChecked(listed, 'on.example')).toBe(true);
    expect(isSiteChecked(listed, 'other.example')).toBe(false);
    // Each way of working keeps its own list.
    expect(isSiteChecked(listed, 'off.example')).toBe(false);
  });

  it('treats a site with and without www as the same site, but not its other subdomains', () => {
    expect(isSiteChecked(settings, 'www.off.example')).toBe(false);
    expect(isSiteChecked({ ...settings, disabledSites: ['www.off.example'] }, 'off.example')).toBe(false);
    expect(isSiteChecked(settings, 'mail.off.example')).toBe(true);
  });

  it('matches the final DNS dot in either the saved site or the active page', () => {
    expect(isSiteChecked(settings, 'www.off.example.')).toBe(false);
    expect(withSite(settings, 'off.example.', true).disabledSites).toEqual([]);
    const listed = { ...settings, siteMode: 'listed' as const, listedSites: ['on.example.'] };
    expect(isSiteChecked(listed, 'on.example')).toBe(true);
    expect(withSite(listed, 'www.on.example', true)).toBe(listed);
    expect(parseSiteEntry('off.example..')).toBeNull();
  });

  it('turns a site on and off in the list in use', () => {
    expect(withSite(settings, 'www.off.example', true).disabledSites).toEqual([]);
    expect(withSite(settings, 'new.example', false).disabledSites).toEqual(['new.example', 'off.example']);
    const listed = { ...settings, siteMode: 'listed' as const };
    expect(withSite(listed, 'new.example', true).listedSites).toEqual(['new.example', 'on.example']);
    expect(withSite(listed, 'on.example', false)).toEqual({ ...listed, listedSites: [] });
    expect(withSite(listed, 'www.on.example', true).listedSites).toEqual(['on.example']);
  });

  it('reads a typed or pasted address as a site', () => {
    expect(parseSiteEntry('Example.com')).toBe('example.com');
    expect(parseSiteEntry('https://www.example.com/inbox?x=1')).toBe('www.example.com');
    expect(parseSiteEntry('localhost:3000')).toBe('localhost');
    expect(parseSiteEntry('münchen.example')).toBe('xn--mnchen-3ya.example');
    for (const bad of ['', 'file:///c:/notes.txt', 'a..b', 'mailto:me@example.com']) expect(parseSiteEntry(bad)).toBeNull();
  });
});
