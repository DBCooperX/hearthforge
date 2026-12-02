// Small readers of words the Dungeon Master wrote. Each one is covered by the tricky-text bank in server/test/prose-bank/.

/** Words that start a description, not a name: "the gaunt figure", "die Wirtin", "einen Fremden". */
const DESCRIPTION_START = /^(?:the|a|an|der|die|das|den|dem|des|ein|eine|einen|einem|einer)\s/i;
/** Particles of a family name that are written in lower case: "von Hagen", "van der Berg". */
const NAME_PARTICLE = /^(?:von|van|vom|zu|zur|de|del|della|di|da|du|le|la|ten|ter|op|af)\s+\p{L}/iu;

/** True when a saved name is only a description the party uses ("the gaunt figure", "die Wirtin"), not a name. */
export function looksNameless(name: string): boolean {
  const n = name.trim();
  if (DESCRIPTION_START.test(n)) return true;
  return /^\p{Ll}/u.test(n) && !NAME_PARTICLE.test(n);
}

const DEATH_WORDS = [
  'died', 'dies', 'dead', 'death', 'killed', 'slain', 'murdered', 'executed', 'perished',
  'starb', 'stirbt', 'gestorben', 'tot', 'getötet', 'ermordet', 'erschlagen', 'hingerichtet', 'erschossen', 'umgekommen', 'verstorben',
];
const DEATH = new RegExp(`(?<![\\p{L}])(?:${DEATH_WORDS.join('|')})(?![\\p{L}])`, 'iu');

/** What happened to a person who left the scene, from the check's own word for it. Whole words only: "total" and "diese" are not death. */
export function departureStatus(how: string): 'dead' | 'gone' {
  return DEATH.test(how) ? 'dead' : 'gone';
}

/** True when a name in the story uses the name of the game ("Dorn Hearthforge"). The game is not a person or a place of the world. */
export function usesGameName(name: string): boolean {
  return /hearth[\s\-_]*forge/i.test(name);
}

/** Every kind of quotation mark the Dungeon Master writes: English straight and curly, German low-high, guillemets. */
const QUOTES = '"“”„«»';
const PAIRS: Record<string, string> = { ')': '(', '}': '{', ']': '[' };

/**
 * Cleans any text the Dungeon Master wrote through a tool: a quest summary, a person's note, a description, a fact. A
 * tool argument that came out mangled leaves debris such as `")` or `Find the thief."}`, and a missing field can arrive
 * as the word "undefined": the debris is cut off, and text with fewer than `minLetters` letters left is dropped ('').
 */
export function cleanDmText(text: unknown, minLetters: number): string {
  let t = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (/^(?:undefined|null|nan|\[object object\])$/i.test(t)) return '';
  const count = (c: string) => t.split(c).length - 1;
  const quotes = () => [...t].filter((ch) => QUOTES.includes(ch)).length;
  for (;;) {
    const last = t.slice(-1);
    const open = PAIRS[last];
    if (open ? count(last) > count(open) : QUOTES.includes(last) && quotes() % 2 === 1) t = t.slice(0, -1).trimEnd();
    else break;
  }
  const first = t.charAt(0);
  if (QUOTES.includes(first) ? quotes() % 2 === 1 : first === "'" && count("'") === 1) t = t.slice(1).trimStart();
  return (t.match(/\p{L}/gu) ?? []).length >= minLetters ? t : '';
}

/** Quest summaries and notes: the first text the clean-up was written for (PR 185). */
export const cleanQuestText = cleanDmText;

/**
 * The debris of a mangled tool argument cut from every string the Dungeon Master sends, ids and numbers included, before
 * any tool sees it. Nothing is dropped for being short: an id or a number has no letters. A missing field that arrived as
 * the word "undefined" becomes empty.
 */
export function cleanToolInput<T>(v: T): T {
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return t as T;
    if (/^(?:undefined|null|\[object object\])$/i.test(t)) return '' as T;
    // Ids, numbers and words keep their shape; only text with a stray mark at its ends is cut.
    const cut = cleanDmText(t, 0);
    return (cut || (/[\p{L}\p{N}]/u.test(t) ? t : '')) as T;
  }
  if (Array.isArray(v)) return v.map((x) => cleanToolInput(x)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanToolInput(x)])) as T;
  return v;
}

/** Words that stand in for a name nobody gave: "Unknown", "NSC 2", "Unnamed guard". An article in front ("die Unbekannte") makes it a description. */
const PLACEHOLDER = /^(?:unknown|unbekannte?[rnms]?|unnamed|namenlose?[rnms]?|npc|nsc|n\/a|tbd|tba|name|noname|placeholder|platzhalter|todo)$/i;

/**
 * Why a name the story gives a new person, place or companion is no name of the story world, or null when it is fine:
 * the name of the game, a hero's name (the full name, or the hero's first name as a word of it), or a placeholder.
 * A possessive ("Brann's Rest") is the story honouring a hero and is allowed.
 */
export function storyNameProblem(name: string, heroes: string[]): 'game' | 'hero' | 'placeholder' | null {
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n) return null;
  if (usesGameName(n)) return 'game';
  if (!/\p{L}/u.test(n)) return 'placeholder';
  const words = n.toLocaleLowerCase().split(' ').map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’]+$/gu, '')).filter(Boolean);
  if (words[0] && PLACEHOLDER.test(words[0])) return 'placeholder';
  for (const hero of heroes) {
    const h = hero.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    const first = h.split(' ')[0];
    if (!h) continue;
    if (words.join(' ') === h || (first.length >= 2 && words.includes(first))) return 'hero';
  }
  return null;
}

/** Quoted speech is the world talking ("Mir fehlt das Werkzeug", says the smith): it is never read as the DM's own words. */
const QUOTED = /„[^“”]*[“”]|“[^”]*”|"[^"]*"|»[^«]*«|«[^»]*»/g;
const META_RULES: RegExp[] = [
  /\b[a-z]+_[a-z_]+\b/, // a tool name: skill_check, monster_action
  /\b(?:scene|szenen)[- ]?(?:tool|werkzeug)\b/i,
  /\b(?:system ?prompt|tool ?calls?|function ?calls?|tool[- ]?use)\b/i,
  /\bas an? (?:AI|A\.I\.|language model|assistant)\b/i,
  /\bals (?:KI|Sprachmodell|Assistent)\b/i,
];
const FIRST_PERSON_EN = /\b(?:I|I'm|I've|me|my)\b/;
const FIRST_PERSON_DE = /\b(?:ich|mir|mich|mein\w*)\b/i;
const MACHINERY = /\b(?:tools?|functions?|werkzeuge?s?|funktion(?:en)?)\b/i;
const LACK = /\b(?:don't|do not|cannot|can't|lack|missing|no|unable|available|call|fehlt|fehlen|nicht|kein\w*|verfügbar|verfügung|aufrufen)\b/i;

/** True when a sentence of the Dungeon Master talks about its tools, functions or prompt instead of the story. */
export function isMetaTalk(sentence: string): boolean {
  const s = sentence.replace(QUOTED, ' ');
  if (META_RULES.some((r) => r.test(s))) return true;
  return (FIRST_PERSON_EN.test(s) || FIRST_PERSON_DE.test(s)) && MACHINERY.test(s) && LACK.test(s);
}

/**
 * Takes the sentences that talk about the machinery (missing tools, functions, "as an AI") out of a passage meant for
 * the players. Paragraphs are kept; a paragraph that was only such talk goes. Returns the clean text and what was cut.
 */
export function dropMetaTalk(text: string): { text: string; dropped: string[] } {
  const dropped: string[] = [];
  const paragraphs = text.split('\n').map((p) => {
    const parts = p.split(/(?<=[.!?…][)"”“»«]?)\s+/);
    const kept = parts.filter((x) => {
      if (x.trim() && isMetaTalk(x)) { dropped.push(x.trim()); return false; }
      return true;
    });
    // null: a paragraph that held only such talk, and goes.
    return kept.length === parts.length ? p : kept.join(' ').trim() || null;
  });
  if (!dropped.length) return { text, dropped };
  return { text: paragraphs.filter((p): p is string => p !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped };
}
