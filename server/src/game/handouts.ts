// The handout tool: a letter, a map, a poster or a scrap of paper the party holds and can read again from the journal.
// The Dungeon Master sends plain strings; everything is checked and cut to size here. The browser draws the prop.
import { HANDOUT_KINDS, HANDOUT_LIMITS, hashText, handoutKind, type Handout } from '../../../shared/handouts';
import { GameError, type Game } from './engine';
import { cleanDmText } from './prose';

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, max);
const one = (v: unknown, max: number) => cleanDmText(clean(v, 2000), 1).slice(0, max);
const same = (a: string, b: string) => a.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === b.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Hand something over to the party. The same title twice gives the same handout back, never a second copy, and the
 * text of a handout never changes: a letter that was read stays as it was written.
 */
export function giveHandout(g: Game, raw: { kind?: unknown; title?: unknown; text?: unknown; from?: unknown; extra?: unknown }) {
  const kind = handoutKind(raw.kind);
  if (!kind) throw new GameError(`kind must be one of: ${HANDOUT_KINDS.join(', ')}`);
  const title = one(raw.title, HANDOUT_LIMITS.title);
  if (!title) throw new GameError('Give the handout a short title, for example "Letter from the reeve".');
  const text = clean(raw.text, HANDOUT_LIMITS.text);
  if (text.length < 8) throw new GameError('Write out what it says, in the table language: this is exactly what the players read.');
  const have = g.s.memory.handouts;
  const old = have.find((h) => same(h.title, title));
  if (old) return { id: old.id, kept: true, note: 'The party already holds this handout, unchanged. Do not hand it over again.' };
  if (have.length >= HANDOUT_LIMITS.perTable) throw new GameError('The party cannot carry any more papers. Let the story use up an old one first.');
  const extra = String(raw.extra ?? '').split(/[,;\n]/).map((x) => one(x, HANDOUT_LIMITS.place)).filter(Boolean);
  const day = g.day();
  let n = have.length + 1;
  while (have.some((h) => h.id === `h${n}`)) n++;
  const handout: Handout = {
    id: `h${n}`,
    kind,
    title,
    text,
    from: one(raw.from, HANDOUT_LIMITS.from),
    extra: kind === 'poster' ? extra.slice(0, 1) : extra.slice(0, HANDOUT_LIMITS.places),
    day,
    seed: hashText(`${g.s.room}|${title}|${day}`),
  };
  have.push(handout);
  g.log('system', title, { event: { type: 'handout', handoutId: handout.id } });
  return {
    id: handout.id,
    given: true,
    note: 'The players see a card with a button to read it, and it is kept in their journal under Lore. Narrate that they receive or find it, but do not copy its text into your scene. Hand a letter or map over to a hero with give_story_item as well when they carry it.',
  };
}

/** What the Dungeon Master is told each turn about the papers the party holds, so it does not hand out a second copy or contradict one. */
export function describeHandouts(g: Game): string[] {
  const have = g.s.memory.handouts;
  if (!have.length) return [];
  const lines = ['Papers the party holds (handouts; their text is fixed, never contradict it):'];
  for (const h of have.slice(-12)) lines.push(`- ${h.kind} "${h.title}"${h.from ? ` (${h.from})` : ''}: ${h.text.replace(/\s+/g, ' ').slice(0, 220)}`);
  if (have.length > 12) lines.push(`(${have.length - 12} older ones not shown.)`);
  return lines;
}
