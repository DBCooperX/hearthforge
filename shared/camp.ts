// The rest scene: what every rest looks like, long or short, in the open or in a room at the inn. The party sits round a
// fire, in the open someone keeps each watch of the night, and a companion or two may say something short. The server
// makes the scene and keeps it in the story log; the browser shows the painted backdrop of the place (shared/
// restScenes.ts) with everyone's painted figure round the fire. Nothing here is rules text except the watch order.
import type { Biome } from './battlemap';
import { restLightAt, restSubject } from './restScenes';
import type { Weather } from './weather';

/** The night is cut into this many watches at most, one hero each. */
export const MAX_WATCHES = 4;
/** One companion talk is cut to this many characters. */
export const TALK_MAX = 220;
/** At most this many camp talks per rest. */
export const TALKS_MAX = 2;

export interface CampTalk {
  /** The companion who speaks. */
  who: string;
  /** Their person in the party's memory, so the browser can show their portrait. Null for someone nameless. */
  npcId: string | null;
  text: string;
  /** The hero they ask something. Set when the line is a question the player may answer. */
  to?: string;
}

interface CampWatch {
  heroId: string;
  name: string;
}

export interface CampScene {
  /** Where the party camps, for the caption. */
  place: string;
  /** World minutes at which the rest began, for the light of the hour. */
  minutes: number;
  weather: Weather;
  /** Who keeps watch, first watch first. */
  watch: CampWatch[];
  /** Who sits round the fire: heroes first, then companions. */
  around: { id: string; name: string; companion?: boolean; npcId?: string | null }[];
  talks: CampTalk[];
  /** Fixes the flicker and the stars, so the picture is the same when it is opened again. */
  seed: number;
  /** A long rest (the night's sleep) or a short one (an hour's break). Scenes from before this was kept are long. */
  rest?: 'long' | 'short';
  /** The kind of place the party rests in, for the painted backdrop. Scenes from before this was kept are a camp in the open. */
  spot?: Biome;
}

/** The kind of place of a rest scene, also for scenes kept before it was. */
export const campSpot = (camp: Pick<CampScene, 'spot'>): Biome => camp.spot ?? 'camp';
/** The painted backdrop a rest scene shows (see shared/restScenes.ts). */
export const campBackdrop = (camp: Pick<CampScene, 'spot' | 'minutes'>): string => restSubject(campSpot(camp), restLightAt(campSpot(camp), camp.minutes));

/** The night's watches as a list of hero ids, checked against who may keep watch. Unknown and repeated ids are dropped. */
export function cleanWatch(raw: unknown, able: readonly string[]): string[] {
  const out: string[] = [];
  if (Array.isArray(raw)) for (const id of raw) if (typeof id === 'string' && able.includes(id) && !out.includes(id)) out.push(id);
  return out.slice(0, MAX_WATCHES);
}

/** A small stable hash for seeding the picture. */
export function campSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
