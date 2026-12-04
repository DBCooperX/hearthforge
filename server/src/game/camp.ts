// The rest scene: what every rest looks like, long or short, round a campfire in the open or the hearth of a room at the
// inn. The server picks who keeps which watch (only a long rest in the open has watches) and what the companions say;
// the browser shows the painted place and the people. The small talk is written here from plain lines
// (English with a German version), and a cheap model may replace it with lines that fit the story (see DungeonMaster.campTalk).
// A companion only talks, or asks a hero a question the player may answer; nobody ever speaks for a hero.
import { CampScene, CampTalk, MAX_WATCHES, TALKS_MAX, TALK_MAX, campSeed, cleanWatch } from '../../../shared/camp';
import { tr } from '../../../shared/i18n';
import { chooseBiome } from '../../../shared/battlemap';
import { isIndoorRest, restPlaceOf } from '../../../shared/restScenes';
import { trueTerrain } from './world';
import type { Character } from '../../../shared/types';
import type { Game } from './engine';

/** A small seeded random source, so the same camp always says the same things. */
function rngOf(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Kind = 'martial' | 'light' | 'faith' | 'civil';
const KIND: Record<string, Kind> = {
  guard: 'martial', warrior_infantry: 'martial', warrior_veteran: 'martial', knight: 'martial', bandit: 'martial', tough: 'martial',
  scout: 'light', spy: 'light', priest_acolyte: 'faith', commoner: 'civil', noble: 'civil',
};

/** Lines about the night itself, by the kind of person. English keys; the German versions are in the dictionary. */
const SAY: Record<Kind | 'any', string[]> = {
  any: [
    'The fire is burning low. I will put on another log.',
    'I have not slept well since the road. Too many shadows out there.',
    'It is quiet tonight. I do not trust it, but I like it.',
  ],
  martial: ['I have stood many watches. This one feels quiet.', 'Keep your blade near tonight. Old habit.'],
  light: ['There are fresh tracks beyond the ridge. Nothing to worry about yet.', 'Did you hear that? An owl, I think.'],
  faith: ['I will say a prayer for the watch. It costs nothing.', 'May the night be kind to us.'],
  civil: ['I am not used to the open sky. It is so big.', 'At home I would be asleep in a warm bed by now.'],
};

const WEATHER_SAY: Record<string, string> = {
  rain: 'Rain on the cloth. At least the fire holds.',
  storm: 'That thunder is close. Stay near the fire.',
  fog: 'I cannot see past the fire in this fog.',
  snow: 'Snow settles on everything. Keep your feet dry.',
  wind: 'The wind carries every sound away. Mind the watch.',
};

const ASK = [
  '{hero}, what do you hope to find at the end of this road?',
  '{hero}, may I ask you something? Are you ever afraid out here?',
  '{hero}, who taught you what you know?',
  '{hero}, what would you do with the reward, if it were yours?',
  '{hero}, what do you miss most, out here on the road?',
];
const ASK_HURT = 'Let me look at that wound, {hero}, before you sleep.';

const cut = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The heroes who can keep watch: awake and on their feet. */
const watchers = (g: Game): Character[] => g.s.characters.filter((c) => g.conscious(c));

/** The night's watches: the order the players chose, or every hero in party order. */
export function watchPlan(g: Game, raw?: unknown): string[] {
  const able = watchers(g).map((c) => c.id);
  const chosen = cleanWatch(raw, able);
  return chosen.length ? chosen : able.slice(0, MAX_WATCHES);
}

/** Plain camp talk for the companions at the fire, as many lines as a camp may have. */
export function plainTalks(g: Game, seed: number, indoor = false): CampTalk[] {
  const lang = g.lang;
  const rng = rngOf(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)];
  const alive = g.s.companions.filter((c) => g.conscious(c));
  const heroes = watchers(g);
  if (!alive.length) return [];
  const weather = g.weather();
  const line = (c: Character, key: string, hero?: Character): CampTalk => ({
    who: c.name,
    npcId: c.companion?.npcId ?? null,
    text: cut(tr(lang, key, { hero: hero?.name ?? '' }), TALK_MAX),
    ...(hero ? { to: hero.name } : {}),
  });
  const say = (c: Character) => {
    const kind = KIND[c.companion?.template ?? ''] ?? 'civil';
    // Under a roof the lines about the open sky, the tracks outside and the rain on the cloth do not fit.
    const pool = indoor ? [...SAY.any, ...SAY.faith] : [...SAY.any, ...SAY[kind], ...(WEATHER_SAY[weather] ? [WEATHER_SAY[weather], WEATHER_SAY[weather]] : [])];
    return line(c, pick(pool));
  };
  const ask = (c: Character) => {
    if (!heroes.length) return say(c);
    const hurt = heroes.filter((h) => h.hp * 2 < h.maxHp);
    const hero = hurt.length && rng() < 0.6 ? pick(hurt) : pick(heroes);
    return line(c, hurt.includes(hero) ? ASK_HURT : pick(ASK), hero);
  };
  const first = alive[0], second = alive[1];
  const talks = second ? [say(first), ask(second)] : [say(first), ask(first)];
  return talks.slice(0, TALKS_MAX);
}

/** The kind of place the party rests in now: the inn room in a safe place, else the kind of place it stands in. */
export function restSpot(g: Game) {
  const place = g.place();
  const biome = chooseBiome({ placeKind: place?.kind, terrain: trueTerrain(g.world, g.world.party) });
  return restPlaceOf(biome, g.isSafe());
}

/**
 * The scene of a rest, ready to be kept in the story log. Only a long rest in the open has watches; `raw` is the watch
 * order the players chose. Built when the rest begins, so the hour is the hour the party sat down.
 */
export function buildCamp(g: Game, raw?: unknown, rest: 'long' | 'short' = 'long'): CampScene {
  const w = g.world;
  const spot = restSpot(g);
  const wild = rest === 'long' && !g.isSafe();
  const plan = wild ? watchPlan(g, raw) : [];
  const seed = campSeed(`${g.s.room}|${w.minutes}|${g.s.characters.map((c) => c.id).join(',')}`);
  const heroes = g.s.characters.filter((c) => !c.dead);
  const along = g.s.companions.filter((c) => !c.dead);
  return {
    place: g.stage().where,
    minutes: w.minutes,
    weather: g.weather(),
    rest,
    spot,
    watch: plan.map((id) => ({ heroId: id, name: g.nameOf(id) })),
    around: [
      ...heroes.map((c) => ({ id: c.id, name: c.name })),
      ...along.map((c) => ({ id: c.id, name: c.name, companion: true, npcId: c.companion?.npcId ?? null })),
    ],
    talks: plainTalks(g, seed, isIndoorRest(spot)),
    seed,
  };
}

/** Replaces the talk of a camp already in the log, for example with lines the cheap model wrote. Quietly does nothing when the card is gone. */
export function setCampTalks(g: Game, entryId: number, talks: CampTalk[]): boolean {
  const entry = g.s.log.find((l) => l.id === entryId);
  const camp = entry?.event?.camp;
  if (!camp || !talks.length) return false;
  camp.talks = talks.slice(0, TALKS_MAX).map((t) => ({ who: cut(t.who, 60), npcId: t.npcId ?? null, text: cut(t.text, TALK_MAX), ...(t.to ? { to: cut(t.to, 60) } : {}) }));
  return true;
}

/** Lines for the Dungeon Master: what the party's camp talk was, so it can answer a hero who answers it. Empty when none is fresh. */
export function describeCamp(g: Game): string[] {
  const recent = g.s.log.slice(-12).reverse().find((l) => l.event?.camp?.talks.length);
  const camp = recent?.event?.camp;
  if (!camp) return [];
  const lines = ['At the campfire tonight (the players saw this; a hero may answer it, never speak for a hero):'];
  for (const t of camp.talks) lines.push(`- ${t.who}${t.to ? ` to ${t.to}` : ''}: "${t.text}"`);
  return lines;
}
