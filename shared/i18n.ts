// Translations. English is the source language: the English text is the lookup key,
// so untranslated strings fall back to English instead of breaking.
import { metric } from './units';
export { feetToMetres, metric } from './units';
import { CLASS_ABILITIES_DE } from './classAbilities';
import { SPELLS_DE } from './spells';
import { MAGIC_ITEMS_DE, PLUS_TEXT_DE, plusName } from './magicItems';
import { CLASS_DE, CLASS_FEATURES, CLASS_IDS, OPTIONS, featureLine, optionLine } from './classes';

/**
 * German for what the class tables generate: feature and option names, their sheet lines, and the class actions.
 * Kept as the live tables, not a copy: the magic item names are filled in when the item catalogue is built.
 */
const DE_GENERATED: Record<string, string>[] = [
  SPELLS_DE,
  MAGIC_ITEMS_DE,
  PLUS_TEXT_DE,
  CLASS_DE,
  CLASS_ABILITIES_DE,
  Object.fromEntries(CLASS_IDS.flatMap((id) => CLASS_FEATURES[id]).map((f) => [featureLine(f), `${f.de}: ${f.text.de}`])),
  Object.fromEntries(Object.values(OPTIONS).map((o) => [optionLine(o), `${o.de}: ${o.text.de}`])),
];

export type Lang = 'en' | 'de';

export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'de', label: 'Deutsch' },
];
export const isLang = (x: unknown): x is Lang => x === 'en' || x === 'de';

/** The big German dictionaries, once they are in (addGerman). They win over the generated tables. */
let DE_TEXT: Record<string, string> = {};

/** A German entry, or undefined. */
function deEntry(key: string): string | undefined {
  const hit = DE_TEXT[key];
  if (hit !== undefined) return hit;
  for (let i = DE_GENERATED.length - 1; i >= 0; i--) { const g = DE_GENERATED[i][key]; if (g !== undefined) return g; }
  return undefined;
}

/** One entry of a language's dictionary; English has none, its text is the key. */
const entry = (lang: Lang, key: string) => (lang === 'de' ? deEntry(key) : undefined);

let german = false;
const germanListeners = new Set<() => void>();

/** Add the big German dictionaries (shared/i18n-de-all.ts). Until then German falls back to English for most texts. */
export function addGerman(dict: Record<string, string>) {
  DE_TEXT = dict;
  german = true;
  for (const fn of germanListeners) fn();
}

/** Whether the German dictionaries are in. */
export const germanReady = () => german;

/** Be told once the German dictionaries arrive. Returns the way to stop listening. */
export function onGerman(fn: () => void): () => void {
  germanListeners.add(fn);
  return () => { germanListeners.delete(fn); };
}

let loading: Promise<void> | null = null;
/** Fetch the German dictionaries if they are not in yet (in the browser: a separate file, only for German players). */
export function loadGerman(): Promise<void> {
  if (german) return Promise.resolve();
  return (loading ??= import('./i18n-de-all').then((m) => addGerman(m.DE_ALL)));
}

/** Translate `text`, filling `{name}` placeholders from `vars`. */
/** The translation of a key, if there is one. "Longsword +2" is the German of "Longsword", +2. */
function lookup(lang: Lang, key: string): string | undefined {
  if (lang === 'en') return undefined;
  const hit = entry(lang, key);
  if (hit !== undefined) return hit;
  const plus = plusName(key);
  const base = plus ? entry(lang, plus[0]) : undefined;
  return plus && base ? `${base} +${plus[1]}` : undefined;
}

export function tr(lang: Lang, text: string, vars?: Record<string, string | number>): string {
  const tpl = lookup(lang, text) ?? text;
  const out = vars ? tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : tpl;
  return lang === 'de' ? metric(out) : out;
}

/** The lookup key of a tagged template: its literal parts joined by `{0}`, `{1}`, … */
export const templateKey = (strings: readonly string[]) => strings.reduce((out, s, i) => `${out}{${i - 1}}${s}`);

/**
 * A template tag that translates the whole sentence and then fills in the values,
 * so a translation may reorder them: t`${who} hits ${whom}.` looks up "{0} hits {1}."
 */
export function tagged(lang: Lang) {
  return (strings: TemplateStringsArray, ...values: unknown[]): string => {
    const key = templateKey(strings);
    const tpl = entry(lang, key) ?? key;
    const out = tpl.replace(/\{(\d+)\}/g, (_, i: string) => String(values[Number(i)]));
    return lang === 'de' ? metric(out) : out;
  };
}

/**
 * A class name for one hero. German has a feminine form of each class (Magierin, Kämpferin);
 * the dictionary lists it as "<Class> (female)". Other languages and genders use the plain name.
 */
export function classLabel(lang: Lang, className: string, gender?: string): string {
  const feminine = gender === 'female' ? entry(lang, `${className} (female)`) : undefined;
  return feminine ?? tr(lang, className);
}

export const hasTranslation = (lang: Lang, key: string) => lang === 'en' || !!lookup(lang, key);
