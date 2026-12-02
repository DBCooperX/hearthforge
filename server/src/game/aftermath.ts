// What the party fought lately and how the story closed each fight. A Dungeon Master left to itself ends a small fight
// with "that was just a scout, the camp is right ahead", and does it again after the next one. The server remembers the
// last few fights per table, spots those stalling lines, and puts a short note into the Dungeon Master's context, so the
// next aftermath moves the story on. The note lives in the per-turn context, never in the base prompt.
import { oneLine as clean } from '../text';
import type { Game } from './engine';

/** One won fight and what the story did afterwards. */
export interface FightNote {
  day: number;
  /** World minutes when it ended. */
  at: number;
  place: string;
  /** Kinds of foes, each name once, in the language they were shown in. */
  foes: string[];
  /** How many foes there were in all. */
  count: number;
  /** Why the fight began, as the Dungeon Master or the server gave it. */
  reason: string;
  /** The first words of the Dungeon Master's aftermath. */
  lead: string;
  /** Sentences of the aftermath that stall the story: "just a scout", "the camp is right ahead". */
  stalls: string[];
  /** How many scenes after the fight have been read for this note. */
  scenes: number;
}

const MAX_NOTES = 8;
const SCENES_READ = 3;
const SHOWN = 3;
/** A fight older than this many days is out of mind. */
const FRESH_DAYS = 3;

// A small thing standing in for something bigger. English nouns need a word before them, so the verb ("Marrit scouts
// ahead") is not taken for one; the German nouns are capitalised and cannot be mistaken for a verb.
const SMALL_EN = '(?:scouts?|runners?|outriders?|forerunners?|stragglers?|sentr(?:y|ies)|lookouts?|messengers?|harbingers?)';
const SMALL_DE = '(?:Sp(?:ä|ae)her(?:in|trupp)?|Kundschafter(?:in)?|Nachz(?:ü|ue)gler|Wachposten|Vorreiter|Vorbote[n]?)';
const SMALL_NOUN = new RegExp(`\\b(?:a|an|the|just|only|merely|mere|lone|single|first|its|their|his|her|these|those|some|of|for)\\s+(?:\\w+\\s+)?${SMALL_EN}\\b|\\b${SMALL_DE}\\b|\\b(?:vanguard|advance guard|Vorhut)\\b`, 'iu');
// Something bigger waits close by: "the camp is right ahead", "the rest are close behind", "das Lager ist nicht weit".
const NEAR = /\b(?:right ahead|just ahead|lies ahead|is ahead|are ahead|close behind|not (?:be )?far|nearby|just beyond|beyond the|the rest|main (?:force|band|body)|the (?:camp|pack|others)|gleich vor|vor uns|nicht weit|nahe|in der N(?:ä|ae)he|weiter n(?:ö|oe)rdlich|weiter (?:s(?:ü|ue)dlich|(?:ö|oe)stlich|westlich)|der Rest|das Lager|das Rudel|die anderen|dahinter)\b/iu;
const LITTLE = /\b(?:just|only|merely|lone|first|probably|likely|nur|bloss|blo(?:ss|ß)|erst\w*|wohl|vermutlich|einzig\w*)\b/iu;

/** Whether one sentence stalls: a small stand-in for the real danger ("just a scout"), or the real thing said to be near. */
export function stalls(sentence: string): boolean {
  const s = sentence.trim();
  if (!s || !SMALL_NOUN.test(s)) return false;
  return NEAR.test(s) || LITTLE.test(s);
}

/** The stalling sentences of a text. */
export function stallSentences(text: string): string[] {
  return String(text ?? '').split(/(?<=[.!?…])["“”„»«'’]*\s+|;\s+/u).map((x) => x.trim()).filter(stalls).slice(0, 3);
}

/** The kinds of foes of a fight, each once and sorted, as one line: "Goblin, Wolf". Empty without foes. */
export function foeKey(foes: string[]): string {
  return [...new Set(foes)].sort((a, b) => a.localeCompare(b)).join(', ');
}

/** When the newest fights were all against the same kinds of foes, those kinds; otherwise null. Needs at least two fights. */
export function repeatedFoes(fights: string[][], from = 3): string | null {
  const last = fights.slice(-from).map(foeKey);
  if (last.length < 2) return null;
  const newest = last[last.length - 1];
  return newest && last.every((k) => k === newest) ? newest : null;
}

/** Remember a won fight. Called when the last foe falls. */
export function noteFight(g: Game, input: { foes: string[]; reason?: string }) {
  const mem = g.s.memory;
  mem.fights ??= [];
  const kinds = [...new Set(input.foes)];
  mem.fights.push({ day: g.day(), at: g.world.minutes, place: g.place()?.name ?? '', foes: kinds, count: input.foes.length, reason: clean(input.reason, 160), lead: '', stalls: [], scenes: 0 });
  if (mem.fights.length > MAX_NOTES) mem.fights.splice(0, mem.fights.length - MAX_NOTES);
}

/** Read a scene told after a fight: its first words and any stalling lines go on the newest fight's note. */
export function noteScene(g: Game, text: string) {
  const note = g.s.memory.fights?.[g.s.memory.fights.length - 1];
  if (!note || note.scenes >= SCENES_READ || g.s.phase !== 'explore') return;
  if (g.s.lastFight?.result !== 'victory') return;
  if (!note.scenes) note.lead = clean(text, 200);
  note.scenes++;
  for (const x of stallSentences(text)) if (!note.stalls.includes(clean(x, 160)) && note.stalls.length < 4) note.stalls.push(clean(x, 160));
}

/** A reminder for the Dungeon Master when it starts another fight against what the party has just fought. Null when it is new. */
export function repeatNote(g: Game, foes: string[]): string | null {
  const past = (g.s.memory.fights ?? []).filter((f) => g.day() - f.day <= FRESH_DAYS).map((f) => f.foes);
  const same = repeatedFoes([...past, [...new Set(foes)]]);
  return same ? `The party has just fought ${same} again and again. Make this fight different: a different foe, the whole pack or its leader, or a reason the story gives. Do not stage another lone stand-in.` : null;
}

/** Lines for the Dungeon Master: the last fights and the rule not to close the next one the same way. Empty without recent fights. */
export function describeAftermath(g: Game): string[] {
  const recent = (g.s.memory.fights ?? []).filter((f) => g.day() - f.day <= FRESH_DAYS).slice(-SHOWN);
  if (!recent.length) return [];
  const lines = ['Fights the party has won lately (oldest first). Never close the next fight the same way: the story moves on, it does not repeat its beats:'];
  for (const f of recent) {
    lines.push(`- Day ${f.day}${f.place ? `, ${f.place}` : ''}: ${f.foes.join(', ')}${f.count > 1 ? ` (${f.count} foes)` : ''}${f.reason ? `, because ${f.reason}` : ''}.${f.lead ? ` Afterwards you told: "${f.lead}"` : ''}${f.stalls.length ? ` Stalling lines already used: ${f.stalls.map((x) => `"${x}"`).join(' / ')}` : ''}`);
  }
  const used = recent.reduce((n, f) => n + f.stalls.length, 0);
  lines.push(used
    ? 'You have already said "it was just a scout / the real thing is further ahead" after a fight. Do not say it again, and let nobody else say it: the foes they fought were the real danger, or the answer to what they are looking for is now in their hands.'
    : 'After a fight, advance the story with something new: a clue found on the foes, a cost, a change of place, an arrival. Do not play down the fight as a scout or an advance party.');
  const same = repeatedFoes(recent.map((f) => f.foes));
  if (same) lines.push(`The last ${recent.length} fights were all against ${same}. Pick a different kind of trouble, or let the story reach what the fights led up to.`);
  return lines;
}
