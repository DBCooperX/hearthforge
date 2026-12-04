// The painted backdrops of the rest scenes: for every kind of place a party can rest in, one wide picture of the spot
// round the fire, empty, painted once for the whole server by the picture service and shared by every table. Places
// under the open sky have one by day and one by night; an inn room, a dungeon and a cave look the same at any hour.
// The people round the fire are not in the picture: the browser stands the painted battle figures of the heroes and
// companions round it, so the same picture serves every party. The pictures live with the server's own icons
// (subjects "rest:<place>:<day|night>"), so backups and serving come for free.
import { BIOMES, type Biome } from './battlemap';

export type RestLight = 'day' | 'night';

/** Kinds of place that are indoors or underground: no sky, the same picture at any hour. */
export const INDOOR_RESTS: readonly Biome[] = ['tavern', 'dungeon', 'cave'];
/** Town streets are no place to sleep: a rest in a town is a room at the inn. */
export const REST_PLACES: readonly Biome[] = BIOMES.filter((b) => b !== 'town');

/** Where a party rests, from the kind of place it stands in. A safe place (a town, a village, an inn) is a room at the inn. */
export function restPlaceOf(biome: Biome, safe: boolean): Biome {
  if (safe || biome === 'town') return 'tavern';
  return biome;
}

export const isIndoorRest = (place: Biome) => INDOOR_RESTS.includes(place);

/** Day or night for the picture: under the open sky it is day from six in the morning until six in the evening. */
export function restLightAt(place: Biome, minutes: number): RestLight {
  if (isIndoorRest(place)) return 'night';
  const h = Math.floor(((minutes % 1440) + 1440) % 1440 / 60);
  return h >= 6 && h < 18 ? 'day' : 'night';
}

export const restSubject = (place: Biome, light: RestLight) => `rest:${place}:${isIndoorRest(place) ? 'night' : light}`;
export function parseRestSubject(id: string): { place: Biome; light: RestLight } | null {
  const m = /^rest:([a-z]+):(day|night)$/.exec(id);
  if (!m || !(REST_PLACES as readonly string[]).includes(m[1])) return null;
  const place = m[1] as Biome, light = m[2] as RestLight;
  return isIndoorRest(place) && light === 'day' ? null : { place, light };
}
/** Every rest backdrop there is: day and night for the open places, one for the indoor ones. */
export const REST_SUBJECTS: string[] = REST_PLACES.flatMap((p) => (isIndoorRest(p) ? [restSubject(p, 'night')] : [restSubject(p, 'day'), restSubject(p, 'night')]));

/** How far down the picture the fire is, as a share of its height. The prompt asks for it there; the browser seats people round it. */
export const REST_FIRE_Y = 0.66;
/** The picture's width to its height (the picture service's wide 3:2). */
export const REST_ASPECT = 1.5;

const SPOT: Record<Biome, string> = {
  dungeon: 'a dry corner of an old stone dungeon: worn flagstones, a vaulted ceiling, pillars and dark doorways at the back, chains and an old banner on the walls',
  cave: 'a wide, dry cave chamber: a sandy rock floor, rough walls, stalactites, a narrow opening to the outside far behind',
  ruin: 'the inside of an overgrown ruin: broken walls and arches with ivy, a fallen column, grass between old paving stones',
  tavern: 'a rented room at a country inn with a low open hearth in the middle of the floor: timber beams, plastered walls, two simple beds with straw mattresses and wool blankets against the walls, a small shuttered window, packs and boots by the wall',
  town: 'a rented room at a country inn',
  road: 'a camp beside a country road through woodland: the dirt road runs past in the distance, a milestone, an old oak',
  bridge: 'a camp on a grassy riverbank beside an old wooden bridge: reeds, willows, the river behind',
  camp: 'a sheltered clearing used as a camp before: a ring of logs to sit on, a woodpile, a few saplings around',
  plains: 'a camp in open grassland: rolling meadows to a wide horizon, a lone tree and a few bushes far off',
  forest: 'a small clearing in a dark pine forest: tall firs and spruces all round, moss, ferns, fallen needles',
  hills: 'a camp in a hollow between rocky hills: grassy slopes, boulders and a stone ridge behind',
  mountains: 'a camp on a ledge of a high mountain pass: grey rock walls, scree, far peaks with snow',
  swamp: 'a camp on a raised patch of firm ground in a swamp: dead trees with hanging moss, reeds and dark water around',
};

const FIRE: Record<'indoor' | RestLight, string> = {
  night: 'It is night. A bright campfire of crackling logs in a ring of stones is the main light: warm orange firelight falls on the ground around it and fades into deep blue darkness at the edges. A starry night sky where there is sky.',
  day: 'It is day, soft afternoon light under a clear sky. A small cooking fire of logs in a ring of stones burns with low flames and a thin line of smoke.',
  indoor: 'The fire is the main light: warm orange firelight falls on the floor around it and fades into deep shadow at the edges of the room.',
};

const NO_TEXT = 'No text, no letters, no numbers, no labels, no frame, no border, no watermark, no signature.';

/** The prompt for one rest backdrop. */
export function restScenePrompt(place: Biome, light: RestLight, hint = ''): string {
  const spot = SPOT[place];
  const extra = hint ? ` Make it look like this: ${hint}.` : '';
  const fire = isIndoorRest(place) ? (place === 'tavern' ? FIRE.indoor.replace('The fire', 'The hearth fire') : FIRE.indoor) : FIRE[light];
  return [
    `A wide painted scene for a fantasy role-playing game, in the same look as Hearthforge's painted hero portraits and miniatures: oil brushwork over a fine ink underdrawing, rich but muted colours, atmospheric light.`,
    `The place: ${spot}. ${fire}${extra}`,
    `Composition: seen from a standing person's eye height, looking slightly down at the fire. The fire sits exactly at the horizontal centre, two thirds of the way down the picture. Around it is a wide ring of flat, empty, open ground (or floor) to the left, to the right and in front of the fire, where people will be added later, so nothing stands there. The scenery fills the background and the far edges.`,
    `Nobody is in the picture: no people, no animals, no creatures, no figures, no silhouettes, no faces. ${NO_TEXT}`,
  ].join('\n\n');
}

/** The rest backdrops for the game: per subject that is painted and switched on, its picture. */
export type RestRefs = Record<string, string>;

/** One rest backdrop as the Innkeeper sees it. */
export interface RestView { subject: string; place: Biome; light: RestLight; indoor: boolean; src?: string; painting: boolean; error?: string; disabled?: boolean }
export interface RestLibraryView { canPaint: boolean; painter: string; usdPerSheet: number; scenes: RestView[]; missing: number; queued: number }
