/**
 * The language of the game. The code is written in English and everything on
 * screen goes through tr(), so each player can have their own language even
 * though the host writes the events and the room writes the errors.
 */

type Texts = Record<string, string>;

/**
 * To add a language: copy a file in src/languages, translate the right-hand
 * side and add it here. The tests say if a text is missing.
 */
const LANGUAGE_FILES = {
  da: { name: 'Dansk', load: () => import('./languages/da') },
  en: { name: 'English', load: null },
  de: { name: 'Deutsch', load: () => import('./languages/de') },
  es: { name: 'Español', load: () => import('./languages/es') },
  fr: { name: 'Français', load: () => import('./languages/fr') },
  no: { name: 'Norsk', load: () => import('./languages/no') },
  sv: { name: 'Svenska', load: () => import('./languages/sv') },
} satisfies Record<string, { name: string; load: null | (() => Promise<{ default: Texts }>) }>;

export type Language = keyof typeof LANGUAGE_FILES;

export const LANGUAGES = Object.entries(LANGUAGE_FILES).map(([id, { name }]) => ({ id: id as Language, name }));

const STORAGE_KEY = 'opencatan_language';
const isLanguage = (id: string | null | undefined): id is Language => !!id && Object.hasOwn(LANGUAGE_FILES, id);

/** For those who haven't chosen; set VITE_DEFAULT_LANGUAGE when building to change it */
const configured = import.meta.env.VITE_DEFAULT_LANGUAGE;
const DEFAULT_LANGUAGE: Language = isLanguage(configured) ? configured : 'da';

function chosen(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    // Storage can be blocked
  }
  // Most browsers say English without anybody having asked for it, so that isn't taken as a wish
  const wished = navigator.language?.slice(0, 2).toLowerCase().replace(/^n[bn]$/, 'no');
  return isLanguage(wished) && wished !== 'en' ? wished : DEFAULT_LANGUAGE;
}

export const language: Language = chosen();

/** Loads the page again, so texts that are made only once change too. A game carries on by itself. */
export function setLanguage(next: Language): void {
  if (next === language) return;
  localStorage.setItem(STORAGE_KEY, next);
  window.location.reload();
}

// `{}` in a text stands for anything, such as a name; `{w}` for words that are translated as well
const HOLE = /\{w?\}/g;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RESOURCE_WORDS = /\b(brick|lumber|wood|ore|grain|wheat|wool|sheep)\b/g;
const cache = new Map<string, string>();

let texts: Texts = {};
let patterns: { regex: RegExp; words: boolean[]; translated: string }[] = [];

/** Has to be done before anything is drawn: some texts are made only once */
export async function loadLanguage(id: Language = language): Promise<void> {
  texts = (await LANGUAGE_FILES[id].load?.())?.default ?? {};
  cache.clear();
  patterns = Object.keys(texts)
    .filter((key) => key.search(HOLE) >= 0)
    // The more a pattern says, the better it fits
    .sort((a, b) => b.replace(HOLE, '').length - a.replace(HOLE, '').length)
    .map((key) => ({
      regex: new RegExp(`^${key.split(HOLE).map(escaped).join('(.*?)')}$`, 's'),
      words: (key.match(HOLE) ?? []).map((hole) => hole === '{w}'),
      translated: texts[key],
    }));
}

/** The text in the loaded language, or null when there is none. Exported for the tests. */
export function translate(text: string): string | null {
  const exact = texts[text];
  if (exact !== undefined) return exact;
  for (const { regex, words, translated } of patterns) {
    const match = regex.exec(text);
    if (!match) continue;
    let i = 0;
    return translated.replace(HOLE, () => {
      const value = match[i + 1];
      return words[i++] ? (translate(value) ?? value.replace(RESOURCE_WORDS, (w) => texts[w])) : value;
    });
  }
  return null;
}

/** The text in the player's language. Unknown texts are shown as they are. */
export function tr(text: string): string {
  if (language === 'en' || !text) return text;
  let result = cache.get(text);
  if (result === undefined) {
    const trimmed = text.trim();
    result = text.replace(trimmed, () => translate(trimmed) ?? trimmed);
    if (cache.size > 2000) cache.clear();
    cache.set(text, result);
  }
  return result;
}
