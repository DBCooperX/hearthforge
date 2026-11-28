// Background music: which kind of track fits what the party is doing right now.
import type { GameState } from './types';
import type { Weather } from './weather';

export const MUSIC_CONTEXTS = ['tavern', 'town', 'overworld', 'dungeon', 'combat', 'boss'] as const;
export type MusicContext = (typeof MUSIC_CONTEXTS)[number];

export type MusicLayer = 'music' | 'ambient';

/**
 * Moods: music that follows how the story feels instead of where the party stands. Night and camp come from the
 * world (the clock, a long rest outdoors); tension, mystery and grief are put on by the Dungeon Master with a word.
 * A library track belongs to a mood with the tag `mood:night` and so on.
 */
export const MUSIC_MOODS = ['night', 'tension', 'mystery', 'camp', 'grief'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];
/** Short pieces for big moments, played over the music (tag `sting:crit` and so on). Victory is a fanfare. */
export const STINGS = ['crit', 'down', 'level', 'reveal', 'victory'] as const;
export type Sting = (typeof STINGS)[number];

export const moodOfTags = (tags: readonly string[] | undefined): MusicMood | null =>
  MUSIC_MOODS.find((m) => tags?.includes(`mood:${m}`)) ?? null;
export const stingOfTags = (tags: readonly string[] | undefined): Sting | null =>
  STINGS.find((m) => tags?.includes(`sting:${m}`)) ?? null;

/** What the Dungeon Master's word means. The words are free; the server only maps them. "clear" ends a mood. */
export function moodWord(raw: unknown): MusicMood | 'reveal' | 'clear' | null {
  const w = String(raw ?? '').toLowerCase().replace(/[^a-z ]+/g, ' ').trim();
  if (/^(clear|calm|none|off|normal|end|stop|neutral|back)$/.test(w)) return 'clear';
  if (/^(tension|tense|suspense|danger|dread|threat|menace|unease|foreboding)$/.test(w)) return 'tension';
  if (/^(mystery|mysterious|eerie|uncanny|strange|wonder|curious|enigma|haunting)$/.test(w)) return 'mystery';
  if (/^(grief|sad|sorrow|mourning|loss|somber|sombre|melancholy|farewell|elegy)$/.test(w)) return 'grief';
  if (/^(camp|campfire|rest|night|peace|peaceful)$/.test(w)) return w === 'night' ? 'night' : 'camp';
  if (/^(reveal|revelation|twist|surprise|discovery|shock)$/.test(w)) return 'reveal';
  return null;
}

/** A mood the story has put on: held for one kind of scene at one place, and for a few hours of game time. */
export interface MoodPick { mood: MusicMood; context: string; place?: string | null; /** World minutes at which it ends. */ until?: number | null }

/**
 * The mood the music should have now. A fight has its own music. The story's mood (Dungeon Master, camp) beats
 * the hour; night only colours the open air (road and town), not a tavern or a dungeon.
 */
export function moodNow(context: MusicContext, night: boolean, story: Pick<MoodPick, 'mood' | 'context'> | null | undefined): MusicMood | null {
  if (context === 'combat' || context === 'boss') return null;
  if (story && story.context === context) return story.mood;
  return night && (context === 'overworld' || context === 'town') ? 'night' : null;
}

export interface MusicTrack {
  id: string;
  context: MusicContext;
  /** Music is the tune; ambient is a quiet loop under it (crowd, fire, wind). */
  layer: MusicLayer;
  title: string;
  /** Empty for files the server owner dropped in by hand. */
  artist: string;
  license: string;
  src: string;
  /** Library sounds: their tags, so the ambient loop can follow the weather and the hour ("rain", "night"). */
  tags?: string[];
  /** Mood music plays only while the story has that mood; it is never picked as a scene's everyday music. */
  mood?: MusicMood;
}

export interface MusicManifest {
  /** Short pieces per big moment. */
  stings?: Partial<Record<Sting, string[]>>;
  enabled: boolean;
  /** The server is still fetching tracks, so more may appear. */
  pending: boolean;
  tracks: MusicTrack[];
}

/** Tags that mark a loop as weather: it only plays while that weather is on. */
export const WEATHER_TAGS: Record<Weather, string[]> = {
  clear: [], clouds: [],
  rain: ['rain'], storm: ['thunder', 'storm', 'rain'], fog: ['fog', 'mist'], snow: ['snow', 'blizzard'], wind: ['wind'],
};
/** Weather words a loop may not play without: rain on the windows in clear weather would be wrong. Wind is everyday. */
const WEATHER_ONLY = new Set(['rain', 'storm', 'thunder', 'snow', 'blizzard', 'fog', 'mist']);

/**
 * The ambient loops that fit the sky: in the open, a loop of the weather when the library has one; under a
 * roof (the tavern) a loop of the scene that hears the weather ("tavern in the rain"). Loops tagged for
 * weather that is not on are left out, and at night the night loops win over the day ones.
 */
export function ambientFor(tracks: MusicTrack[], context: MusicContext, sky: { weather?: Weather | null; night: boolean }): MusicTrack[] {
  const weather = sky.weather ?? 'clear';
  const want = WEATHER_TAGS[weather];
  const has = (t: MusicTrack, words: string[]) => !!t.tags?.some((x) => words.includes(x));
  const open = context === 'overworld' || context === 'town';
  // The closest word first: a storm wants thunder before it settles for rain.
  for (const word of want) {
    const inScene = tracks.filter((t) => t.context === context && has(t, [word]));
    if (inScene.length) return inScene;
    // Weather loops that belong to no scene go with every scene under the open sky.
    const any = open ? tracks.filter((t) => has(t, [word]) && (t.context === 'overworld' || t.context === 'town')) : [];
    if (any.length) return any;
  }
  const mine = tracks.filter((t) => t.context === context && !t.tags?.some((x) => WEATHER_ONLY.has(x) && !want.includes(x)));
  const hour = mine.filter((t) => (sky.night ? !has(t, ['day', 'market']) : !has(t, ['night'])));
  const night = sky.night ? hour.filter((t) => has(t, ['night'])) : [];
  return night.length ? night : hour.length ? hour : mine;
}

/** What to play when a context has no track of its own. An empty list means silence. */
export const MUSIC_FALLBACK: Record<MusicContext, MusicContext[]> = {
  tavern: ['town'],
  town: ['tavern'],
  overworld: ['town'],
  dungeon: [],
  combat: ['boss'],
  boss: ['combat'],
};

/** The music that fits the game right now. The join and party screens sit in the tavern. */
export function musicContext(state: Pick<GameState, 'phase' | 'world' | 'bossFight'> | null): MusicContext {
  if (!state || state.phase === 'lobby' || !state.world) return 'tavern';
  if (state.phase === 'combat') return state.bossFight ? 'boss' : 'combat';
  if (state.phase === 'defeat') return 'dungeon';
  const place = state.world.locations.find((l) => l.id === state.world!.placeId);
  switch (place?.kind) {
    case 'tavern': return 'tavern';
    case 'town': case 'village': case 'shop': case 'temple': return 'town';
    case 'dungeon': case 'ruin': case 'cave': return 'dungeon';
    default: return 'overworld';
  }
}
