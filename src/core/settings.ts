import { isSafeHostname } from './hostname';
import type { EnglishDialect, IssueCategory } from './types';

/** Underline and badge colours: the standard palette, or one that stays distinct for colour-blind writers. */
export type ColorVision = 'standard' | 'red-green' | 'blue-yellow' | 'custom';

/** What shows on a word for a moment after a suggestion is applied. */
export type FixEffect = 'waves' | 'sparkle' | 'off';

/** Keys that apply option 1, 2 or 3 while a suggestion card is open. */
export type ApplyShortcut = 'alt' | 'alt-shift' | 'off';

/** Which kinds of mistake are looked for. */
export type Checks = Readonly<Record<IssueCategory, boolean>>;

/** Checks off for everyone until asked for: they flag a choice of style, not a mistake. */
export type ExtraChecks = Readonly<{ oxfordComma: boolean; longSentences: boolean }>;

/** The rule behind each extra check. */
export const EXTRA_CHECK_RULES: ReadonlyMap<string, keyof ExtraChecks> = new Map([
  ['OxfordComma', 'oxfordComma'], ['LongSentences', 'longSentences'],
] as const);

/** "all": every site but `disabledSites`. "listed": only `listedSites`. */
export type SiteMode = 'all' | 'listed';

/** Whether pointing at an underlined word opens its card, or only a click (or moving the cursor there) does. */
export type OpenSuggestions = 'hover' | 'click';

export type UnderlineLine = 'solid' | 'dashed' | 'dotted' | 'double';
export type UnderlineMark = Readonly<{ color: string; line: UnderlineLine; thickness: number }>;
/** The writer's own underline for each kind of mistake, and the colour of the mark left by an applied fix,
 * used when colorVision is "custom". The fix mark uses only its colour and thickness. */
export type CustomUnderlines = Readonly<{
  spelling: UnderlineMark; grammar: UnderlineMark; style: UnderlineMark; fix: UnderlineMark;
}>;

export const UNDERLINE_KINDS = Object.freeze(['spelling', 'grammar', 'style'] as const);
export const MIN_UNDERLINE_THICKNESS = 1;
export const MAX_UNDERLINE_THICKNESS = 4;

export const DEFAULT_CUSTOM_UNDERLINES: CustomUnderlines = Object.freeze({
  spelling: Object.freeze({ color: '#d32f2f', line: 'solid', thickness: 2 }),
  grammar: Object.freeze({ color: '#e08a00', line: 'solid', thickness: 2 }),
  style: Object.freeze({ color: '#1e6fd9', line: 'dotted', thickness: 2 }),
  fix: Object.freeze({ color: '#2f7d5b', line: 'solid', thickness: 2 }),
});

export type TypeCheckSettings = Readonly<{
  enabled: boolean;
  dialect: EnglishDialect;
  disabledSites: readonly string[];
  dictionary: readonly string[];
  ignoredIssueHashes: readonly string[];
  googleDocsWarningDismissed: boolean;
  colorVision: ColorVision;
  customUnderlines: CustomUnderlines;
  applyShortcut: ApplyShortcut;
  ignoreCapitals: boolean;
  /** Counts today's typing speed and accuracy for the popup. */
  typingStats: boolean;
  fixEffect: FixEffect;
  checks: Checks;
  extraChecks: ExtraChecks;
  /** Ids of the rules the writer turned off from a card. */
  disabledRules: readonly string[];
  siteMode: SiteMode;
  listedSites: readonly string[];
  /** The count in the corner of the field being checked. */
  showBadge: boolean;
  openSuggestions: OpenSuggestions;
}>;

/** The settings that are lists: two tabs changing one at once have their changes merged. */
export const SETTINGS_LIST_FIELDS = Object.freeze([
  'disabledSites', 'listedSites', 'disabledRules', 'dictionary', 'ignoredIssueHashes',
] as const);
export type SettingsListField = typeof SETTINGS_LIST_FIELDS[number];

export const DEFAULT_SETTINGS: TypeCheckSettings = Object.freeze({
  enabled: true,
  dialect: detectDefaultDialect(navigator.language),
  disabledSites: Object.freeze([]),
  dictionary: Object.freeze([]),
  ignoredIssueHashes: Object.freeze([]),
  googleDocsWarningDismissed: false,
  colorVision: 'standard',
  customUnderlines: DEFAULT_CUSTOM_UNDERLINES,
  applyShortcut: 'alt',
  ignoreCapitals: true,
  typingStats: true,
  fixEffect: 'waves',
  checks: Object.freeze({ spelling: true, grammar: true, punctuation: true, capitalization: true, style: true }),
  extraChecks: Object.freeze({ oxfordComma: false, longSentences: false }),
  disabledRules: Object.freeze([]),
  siteMode: 'all',
  listedSites: Object.freeze([]),
  showBadge: true,
  openSuggestions: 'hover',
});

// Commonwealth English is written with British spelling, New Zealand's closest to Australia's. American spelling is
// for the US and the places that follow it (the Philippines, Liberia) and for other languages.
export function detectDefaultDialect(locale: string): EnglishDialect {
  const normalized = locale.toLowerCase();
  if (normalized.includes('-gb')) return 'british';
  if (normalized.includes('-au') || normalized.includes('-nz')) return 'australian';
  if (normalized.includes('-ca')) return 'canadian';
  if (/^en-(?:ie|za|in|sg|hk|my|ng|ke|gh|pk|mt|jm|tt|bz|bs|zw|na|bw|zm|ug|tz|cy|gi|im|je|gg)(?![a-z])/u.test(normalized)) {
    return 'british';
  }
  return 'american';
}

export function isDialect(value: unknown): value is EnglishDialect {
  return (
    value === 'american' ||
    value === 'british' ||
    value === 'australian' ||
    value === 'canadian'
  );
}

export function isColorVision(value: unknown): value is ColorVision {
  return value === 'standard' || value === 'red-green' || value === 'blue-yellow' || value === 'custom';
}

export function isFixEffect(value: unknown): value is FixEffect {
  return value === 'waves' || value === 'sparkle' || value === 'off';
}

export function isApplyShortcut(value: unknown): value is ApplyShortcut {
  return value === 'alt' || value === 'alt-shift' || value === 'off';
}

export function isSiteMode(value: unknown): value is SiteMode {
  return value === 'all' || value === 'listed';
}

export function isOpenSuggestions(value: unknown): value is OpenSuggestions {
  return value === 'hover' || value === 'click';
}

type Switches = Readonly<Record<string, boolean>>;

function hasSwitches(value: unknown, names: Switches): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return Object.keys(names).every((name) => typeof (value as Record<string, unknown>)[name] === 'boolean');
}

export function isChecks(value: unknown): value is Checks {
  return hasSwitches(value, DEFAULT_SETTINGS.checks);
}

export function isExtraChecks(value: unknown): value is ExtraChecks {
  return hasSwitches(value, DEFAULT_SETTINGS.extraChecks);
}

/** The switches named in `defaults`, each as stored when it is true or false and as the default otherwise. */
function parseSwitches<T extends Switches>(value: unknown, defaults: T): T {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  return Object.freeze(Object.fromEntries(Object.entries(defaults).map(
    ([name, standard]) => [name, typeof record[name] === 'boolean' ? record[name] : standard],
  ))) as T;
}

function isUnderlineMark(value: unknown): value is UnderlineMark {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.color === 'string' && /^#[0-9a-f]{6}$/iu.test(record.color) &&
    (record.line === 'solid' || record.line === 'dashed' || record.line === 'dotted' || record.line === 'double') &&
    Number.isInteger(record.thickness) &&
    (record.thickness as number) >= MIN_UNDERLINE_THICKNESS && (record.thickness as number) <= MAX_UNDERLINE_THICKNESS;
}

export function isCustomUnderlines(value: unknown): value is CustomUnderlines {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return [...UNDERLINE_KINDS, 'fix'].every((kind) => isUnderlineMark(record[kind]));
}

function parseCustomUnderlines(value: unknown): CustomUnderlines {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  return Object.freeze({
    spelling: isUnderlineMark(record.spelling) ? Object.freeze({ ...record.spelling }) : DEFAULT_CUSTOM_UNDERLINES.spelling,
    grammar: isUnderlineMark(record.grammar) ? Object.freeze({ ...record.grammar }) : DEFAULT_CUSTOM_UNDERLINES.grammar,
    style: isUnderlineMark(record.style) ? Object.freeze({ ...record.style }) : DEFAULT_CUSTOM_UNDERLINES.style,
    fix: isUnderlineMark(record.fix) ? Object.freeze({ ...record.fix }) : DEFAULT_CUSTOM_UNDERLINES.fix,
  });
}

export function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_SETTINGS_LIST_LENGTH &&
    value.every((item) => typeof item === 'string')
  );
}

export function isTypeCheckSettings(value: unknown): value is TypeCheckSettings {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.enabled === 'boolean' &&
    isDialect(record.dialect) &&
    SETTINGS_LIST_FIELDS.every((field) => isStringArray(record[field])) &&
    typeof record.googleDocsWarningDismissed === 'boolean' &&
    isColorVision(record.colorVision) &&
    isCustomUnderlines(record.customUnderlines) &&
    isApplyShortcut(record.applyShortcut) &&
    typeof record.ignoreCapitals === 'boolean' &&
    typeof record.typingStats === 'boolean' &&
    isFixEffect(record.fixEffect) &&
    isChecks(record.checks) &&
    isExtraChecks(record.extraChecks) &&
    isSiteMode(record.siteMode) &&
    typeof record.showBadge === 'boolean' &&
    isOpenSuggestions(record.openSuggestions)
  );
}

/**
 * The longest personal word kept. The spelling ranker stores every beginning of a personal word, so its memory grows
 * with the square of the length; a pasted 100,000-letter "word" ran the background out of memory on every check.
 */
export const MAX_DICTIONARY_WORD_LENGTH = 80;

/** The most entries kept in any one list: dictionary words, ignored suggestions, sites or turned-off rules. */
export const MAX_SETTINGS_LIST_LENGTH = 10_000;

function stringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return Object.freeze(
    value.filter((item): item is string => typeof item === 'string').slice(0, MAX_SETTINGS_LIST_LENGTH),
  );
}

export function parseSettings(value: unknown): TypeCheckSettings {
  if (typeof value !== 'object' || value === null) return DEFAULT_SETTINGS;
  const record = value as Record<string, unknown>;
  return Object.freeze({
    enabled: typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_SETTINGS.enabled,
    dialect: isDialect(record.dialect) ? record.dialect : DEFAULT_SETTINGS.dialect,
    disabledSites: stringArray(record.disabledSites),
    dictionary: Object.freeze(stringArray(record.dictionary).filter((word) => word.length <= MAX_DICTIONARY_WORD_LENGTH)),
    ignoredIssueHashes: stringArray(record.ignoredIssueHashes),
    googleDocsWarningDismissed:
      typeof record.googleDocsWarningDismissed === 'boolean'
        ? record.googleDocsWarningDismissed
        : DEFAULT_SETTINGS.googleDocsWarningDismissed,
    colorVision: isColorVision(record.colorVision) ? record.colorVision : DEFAULT_SETTINGS.colorVision,
    customUnderlines: parseCustomUnderlines(record.customUnderlines),
    applyShortcut: isApplyShortcut(record.applyShortcut) ? record.applyShortcut : DEFAULT_SETTINGS.applyShortcut,
    ignoreCapitals: typeof record.ignoreCapitals === 'boolean' ? record.ignoreCapitals : DEFAULT_SETTINGS.ignoreCapitals,
    typingStats: typeof record.typingStats === 'boolean' ? record.typingStats : DEFAULT_SETTINGS.typingStats,
    fixEffect: isFixEffect(record.fixEffect) ? record.fixEffect : DEFAULT_SETTINGS.fixEffect,
    checks: parseSwitches(record.checks, DEFAULT_SETTINGS.checks),
    extraChecks: parseSwitches(record.extraChecks, DEFAULT_SETTINGS.extraChecks),
    disabledRules: stringArray(record.disabledRules),
    siteMode: isSiteMode(record.siteMode) ? record.siteMode : DEFAULT_SETTINGS.siteMode,
    listedSites: stringArray(record.listedSites),
    showBadge: typeof record.showBadge === 'boolean' ? record.showBadge : DEFAULT_SETTINGS.showBadge,
    openSuggestions: isOpenSuggestions(record.openSuggestions) ? record.openSuggestions : DEFAULT_SETTINGS.openSuggestions,
  });
}

export function mergeSettings(
  current: TypeCheckSettings,
  patch: Partial<TypeCheckSettings>,
): TypeCheckSettings {
  return parseSettings({ ...current, ...patch });
}

/** The settings with one rule no longer checked. An extra check is switched off again rather than listed as a rule. */
export function withRuleOff(settings: TypeCheckSettings, ruleId: string): TypeCheckSettings {
  const extra = EXTRA_CHECK_RULES.get(ruleId);
  if (extra !== undefined) return mergeSettings(settings, { extraChecks: { ...settings.extraChecks, [extra]: false } });
  return mergeSettings(settings, { disabledRules: [...new Set([...settings.disabledRules, ruleId])].sort() });
}

// "www.example.com" and "example.com" are one site to a reader, whichever of them was typed or opened.
function siteKey(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./u, '').replace(/\.$/u, '');
}

/** The list that `siteMode` works with: the sites turned off, or the only ones checked. */
export function activeSiteList(settings: TypeCheckSettings): 'disabledSites' | 'listedSites' {
  return settings.siteMode === 'all' ? 'disabledSites' : 'listedSites';
}

/** Whether the site may be checked, leaving aside the switch that turns corrections off everywhere. */
export function isSiteChecked(settings: TypeCheckSettings, hostname: string): boolean {
  const key = siteKey(hostname);
  const inList = settings[activeSiteList(settings)].some((site) => siteKey(site) === key);
  return inList === (settings.siteMode === 'listed');
}

/** The settings with one site turned on or off in the list in use. */
export function withSite(settings: TypeCheckSettings, hostname: string, checked: boolean): TypeCheckSettings {
  if (isSiteChecked(settings, hostname) === checked) return settings;
  const field = activeSiteList(settings);
  const key = siteKey(hostname);
  const others = settings[field].filter((site) => siteKey(site) !== key);
  const listed = checked === (settings.siteMode === 'listed');
  return Object.freeze({ ...settings, [field]: Object.freeze(listed ? [...others, hostname.toLowerCase()].sort() : others) });
}

/** The site in an address typed or pasted by the writer, or null when it is not a web address. */
export function parseSiteEntry(entry: string): string | null {
  const text = entry.trim();
  // "example.com:8080" has no scheme, though it looks as if "example.com" were one.
  const address = /^[a-z][a-z0-9+.-]*:(?!\d)/iu.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return isSafeHostname(url.hostname) ? url.hostname.toLowerCase() : null;
}
