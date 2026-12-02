// Lines the Dungeon Master says again. PR 186 caught one kind, the stalling line after a fight ("just a scout, the camp
// is right ahead"); the same habit shows everywhere: an arrival described in the same words, a farewell, an NPC's
// catchphrase, the opening of every rest. The server keeps the sentences of the last scenes per table, notices when a
// new scene says one of them again almost word for word, and puts those lines into the per-turn context with a note
// not to say them again. No AI call, and nothing in the base prompt. Covered by the tricky-text bank (prose-bank/echoes.ts).
import type { Game } from './engine';

/** A sentence the Dungeon Master said, remembered to catch it being said again. */
export interface EchoLine {
  text: string;
  day: number;
  /** How many times it was said in all, 2 or more for a repeat. */
  times?: number;
}

/** What the table remembers: the latest sentences, and those that were said again. */
export interface EchoMemory {
  recent: EchoLine[];
  repeated: EchoLine[];
}

const RECENT = 80;
const REPEATED = 12;
const SHOWN = 4;
const FRESH_DAYS = 2;
/** Fewer content words than this: a line like "Marrit nods." repeats naturally. */
const MIN_WORDS = 5;
/** Share of the shorter line's content words that the longer one must have. */
const OVERLAP = 0.7;

const STOP = new Set([
  'the', 'and', 'but', 'for', 'with', 'from', 'that', 'this', 'there', 'then', 'than', 'into', 'onto', 'your', 'you', 'his', 'her', 'its', 'their', 'they', 'them',
  'was', 'were', 'are', 'has', 'have', 'had', 'will', 'would', 'can', 'could', 'just', 'only', 'what', 'who', 'how', 'why', 'when', 'where', 'not', 'all', 'one',
  'says', 'said', 'asks', 'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder', 'aber', 'ist', 'sind', 'war', 'waren',
  'hat', 'haben', 'mit', 'von', 'vom', 'zum', 'zur', 'auf', 'aus', 'bei', 'für', 'nach', 'noch', 'nur', 'auch', 'sich', 'ihr', 'ihre', 'ihren', 'euch', 'euer',
  'sie', 'wir', 'ich', 'dich', 'dir', 'mich', 'mir', 'sagt', 'fragt', 'wie', 'was', 'wer', 'wo', 'dass', 'als', 'wenn', 'nicht', 'kein', 'keine', 'ganz', 'ganzen',
]);

/** The words that carry a sentence: lower case, possessive 's cut, short and common words left out. */
export function echoWords(sentence: string): Set<string> {
  const words = sentence.toLocaleLowerCase().replace(/['’]s\b/g, '').split(/[^\p{L}]+/u);
  return new Set(words.filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** True when the later sentence says the earlier one again: nearly the same words, in any order. */
export function isEcho(earlier: string, later: string): boolean {
  const a = echoWords(earlier), b = echoWords(later);
  if (a.size < MIN_WORDS || b.size < MIN_WORDS) return false;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / Math.min(a.size, b.size) >= OVERLAP;
}

/** The sentences of a scene, quotes included: an NPC's catchphrase is a line too. */
export function sentencesOf(text: string): string[] {
  return String(text ?? '').split(/(?<=[.!?…])["“”„»«'’]*\s+|\n+/u).map((x) => x.trim()).filter(Boolean);
}

function memory(g: Game): EchoMemory {
  g.s.memory.echoes ??= { recent: [], repeated: [] };
  return g.s.memory.echoes;
}

/** Read a new scene: a sentence said before goes on the repeated list; every sentence joins the recent ones. */
export function noteEchoes(g: Game, text: string) {
  const mem = memory(g);
  const day = g.day();
  const fresh: EchoLine[] = [];
  for (const s of sentencesOf(text)) {
    if (echoWords(s).size < MIN_WORDS) continue;
    const before = mem.recent.find((r) => isEcho(r.text, s));
    if (before) {
      const known = mem.repeated.find((r) => isEcho(r.text, s));
      if (known) { known.times = (known.times ?? 2) + 1; known.day = day; known.text = s.slice(0, 200); }
      else mem.repeated.push({ text: s.slice(0, 200), day, times: 2 });
    }
    fresh.push({ text: s.slice(0, 200), day });
  }
  mem.recent.push(...fresh);
  if (mem.recent.length > RECENT) mem.recent.splice(0, mem.recent.length - RECENT);
  if (mem.repeated.length > REPEATED) mem.repeated.splice(0, mem.repeated.length - REPEATED);
}

/** The per-turn note: lines said more than once lately, so the next reply finds new words. */
export function describeEchoes(g: Game): string[] {
  const mem = g.s.memory.echoes;
  if (!mem?.repeated.length) return [];
  const day = g.day();
  const lines = mem.repeated.filter((r) => day - r.day <= FRESH_DAYS).slice(-SHOWN);
  if (!lines.length) return [];
  return ['You have said these lines more than once lately. Do not say them, or anything close, again: find new words, or move the story on.', ...lines.map((r) => `- "${r.text}"`)];
}
