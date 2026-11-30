// Handouts: something the party holds in its hands and reads, such as a letter, a hand-drawn map, a wanted poster or a
// scrap of paper. The Dungeon Master hands one over with the handout tool (plain strings, checked by the server); the
// players open it from the story card or from the journal. The browser draws it as a prop (paper, ink, seal, nails),
// so no picture is bought and nothing is downloaded.

export const HANDOUT_KINDS = ['letter', 'map', 'poster', 'note'] as const;
type HandoutKind = (typeof HANDOUT_KINDS)[number];

export const HANDOUT_LABELS: Record<HandoutKind, string> = {
  letter: 'Letter',
  map: 'Map',
  poster: 'Poster',
  note: 'Note',
};

export interface Handout {
  id: string;
  kind: HandoutKind;
  /** Short heading: who or what it is about, "Letter from the reeve", "Wanted: Old Garn". */
  title: string;
  /** What it says, in the table language. A map: a few words of what it shows. */
  text: string;
  /** Who wrote or signed it (letter, note), or who put it up (poster). Empty when nobody did. */
  from: string;
  /** A map: the places drawn on it. A poster: the reward line. Letter and note: who it is for. */
  extra: string[];
  /** Story day it was handed over. */
  day: number;
  /** Fixes the look of the paper and of the drawn map, so it is the same every time it is opened. */
  seed: number;
}

export const HANDOUT_LIMITS = { title: 70, text: 900, from: 60, place: 30, places: 8, perTable: 40 } as const;

const ALIASES: Record<string, HandoutKind> = {
  letter: 'letter', message: 'letter', missive: 'letter', mail: 'letter', note_letter: 'letter',
  map: 'map', sketch: 'map', chart: 'map', plan: 'map',
  poster: 'poster', wanted: 'poster', notice: 'poster', bill: 'poster', placard: 'poster', 'wanted_poster': 'poster', proclamation: 'poster',
  note: 'note', scrap: 'note', page: 'note', diary: 'note', journal: 'note', scroll: 'note', paper: 'note',
};

/** The kind a word means, or null. */
export function handoutKind(raw: unknown): HandoutKind | null {
  const k = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIASES[k] ?? null;
}

/** A small deterministic random stream (mulberry32), so a prop looks the same every time, and a seed from a text. */
export { mulberry32 as seeded } from './start';
export { hashText } from './zone';
