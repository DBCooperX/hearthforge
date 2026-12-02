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

/**
 * Cleans a quest summary or note the Dungeon Master wrote. A tool argument that came out mangled leaves debris such as `")`
 * or `Find the thief."}`: the debris is cut off, and text with too few letters left is dropped (returns '').
 */
export function cleanQuestText(text: unknown, minLetters: number): string {
  let t = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  const count = (c: string) => t.split(c).length - 1;
  for (;;) {
    const last = t.slice(-1);
    const open = ({ ')': '(', '}': '{', ']': '[' } as Record<string, string>)[last];
    if (open ? count(last) > count(open) : last === '"' && count('"') % 2 === 1) t = t.slice(0, -1).trimEnd();
    else break;
  }
  const first = t.charAt(0);
  if ((first === '"' || first === "'") && !/\p{L}/u.test(t.slice(0, 1)) && count(first) === 1 && !t.slice(1).includes(first)) t = t.slice(1).trimStart();
  return (t.match(/\p{L}/gu) ?? []).length >= minLetters ? t : '';
}
