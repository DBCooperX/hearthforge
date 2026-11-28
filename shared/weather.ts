// Weather over the overworld: what the sky does where the party is, and what that means at the table.
// Shared, so the server rules with the same weather the browser draws and the narration names.
//
// The weather is not stored hour by hour. It follows from the world seed, the clock and the land
// under the party, in blocks of six hours, so a table replays the same skies from the same seed.
// The Dungeon Master can call for other weather when the story needs it (a storm on the night of
// the heist); that lasts a few hours and then the natural weather takes over again.
//
// Table rules, kept to the ones the 5e rules name:
//  - Fog: the area is heavily obscured. Creatures more than 30 feet apart cannot see each other
//    (blindsight still works within its range).
//  - Rain and snow: lightly obscured, which only hinders Perception by sight. The grid does not
//    roll Perception, so they change the narration and the scene, not the battle map.
//  - Strong wind, and the wind of a storm: Disadvantage on ranged weapon attacks, and open flames
//    such as torches go out. Lanterns keep burning.

import type { Biome } from './battlemap';
import type { TerrainCode } from './hex';
import { mulberry32 } from './start';

export const WEATHERS = ['clear', 'clouds', 'rain', 'storm', 'fog', 'snow', 'wind'] as const;
export type Weather = (typeof WEATHERS)[number];
export const isWeather = (v: unknown): v is Weather => typeof v === 'string' && (WEATHERS as readonly string[]).includes(v);

/** The natural weather changes at most every six hours. */
export const WEATHER_BLOCK_MINUTES = 6 * 60;
/** Weather the Dungeon Master calls for lasts this long unless it says otherwise. */
export const WEATHER_DEFAULT_HOURS = 6;
export const WEATHER_MAX_HOURS = 24;

/** Weather the Dungeon Master called for, until the world clock reaches `until`. Saved with the world. */
export interface WeatherOverride { kind: Weather; until: number }

export interface WeatherRule {
  /** Lightly or heavily obscured outdoors. */
  obscured: 'none' | 'light' | 'heavy';
  /** Heavily obscured beyond this many feet: creatures farther apart cannot see each other. */
  sightFeet?: number;
  /** Strong wind: Disadvantage on ranged weapon attacks. */
  rangedDisadvantage: boolean;
  /** Open flames such as torches go out. */
  flamesOut: boolean;
}

export const WEATHER_RULES: Record<Weather, WeatherRule> = {
  clear: { obscured: 'none', rangedDisadvantage: false, flamesOut: false },
  clouds: { obscured: 'none', rangedDisadvantage: false, flamesOut: false },
  rain: { obscured: 'light', rangedDisadvantage: false, flamesOut: false },
  storm: { obscured: 'light', rangedDisadvantage: true, flamesOut: true },
  fog: { obscured: 'heavy', sightFeet: 30, rangedDisadvantage: false, flamesOut: false },
  snow: { obscured: 'light', rangedDisadvantage: false, flamesOut: false },
  wind: { obscured: 'none', rangedDisadvantage: true, flamesOut: true },
};

/** A short English phrase for the Dungeon Master and the log; the browser translates it. */
export const WEATHER_TEXT: Record<Weather, string> = {
  clear: 'clear sky',
  clouds: 'overcast',
  rain: 'rain',
  storm: 'thunderstorm',
  fog: 'thick fog',
  snow: 'snowfall',
  wind: 'strong wind',
};

/** How likely each weather is in a block, by the land under the party. Snow only falls high up. */
const CLIMATE: Record<'lowland' | 'forest' | 'hills' | 'mountains' | 'swamp' | 'water', Partial<Record<Weather, number>>> = {
  lowland: { clear: 40, clouds: 26, rain: 16, storm: 5, fog: 6, wind: 7 },
  forest: { clear: 34, clouds: 28, rain: 20, storm: 5, fog: 9, wind: 4 },
  hills: { clear: 34, clouds: 26, rain: 15, storm: 6, fog: 8, wind: 11 },
  mountains: { clear: 28, clouds: 24, rain: 8, storm: 7, fog: 9, snow: 12, wind: 12 },
  swamp: { clear: 24, clouds: 28, rain: 20, storm: 5, fog: 21, wind: 2 },
  water: { clear: 34, clouds: 26, rain: 14, storm: 8, fog: 10, wind: 8 },
};

const climateOf = (terrain: string): keyof typeof CLIMATE => {
  switch (terrain as TerrainCode) {
    case 'f': return 'forest';
    case 'h': return 'hills';
    case 'm': return 'mountains';
    case 's': return 'swamp';
    case 'w': return 'water';
    default: return 'lowland';
  }
};

/** Weather that may follow weather in the next block: storms clear or ease into rain, fog lifts by day. */
const FOLLOWS: Partial<Record<Weather, Weather[]>> = {
  storm: ['rain', 'clouds', 'wind'],
  rain: ['clouds', 'storm', 'rain', 'fog'],
  fog: ['clouds', 'clear'],
  snow: ['clouds', 'snow', 'wind'],
  wind: ['clouds', 'clear', 'storm'],
};

function draw(table: Partial<Record<Weather, number>>, x: number): Weather {
  const rows = Object.entries(table) as [Weather, number][];
  const total = rows.reduce((n, [, w]) => n + w, 0);
  let at = x * total;
  for (const [kind, w] of rows) { at -= w; if (at < 0) return kind; }
  return rows[rows.length - 1][0];
}

/** One block's weather, from the seed alone. */
function blockWeather(seed: number, block: number, terrain: string, before: Weather | null): Weather {
  const rng = mulberry32((Math.imul(seed | 0, 2654435761) ^ Math.imul(block + 1, 40503)) >>> 0);
  const table = CLIMATE[climateOf(terrain)];
  // Weather holds for a while: most blocks keep what the one before had.
  let kind: Weather;
  const next = before ? FOLLOWS[before]?.filter((w) => w in table) : undefined;
  if (before && rng() < 0.55) kind = before;
  else if (next?.length && rng() < 0.6) kind = next[Math.floor(rng() * next.length)];
  else kind = draw(table, rng());
  // Fog rises in the cool hours and is burned off by the midday sun.
  const hour = ((block * WEATHER_BLOCK_MINUTES) / 60) % 24;
  if (kind === 'fog' && hour >= 10 && hour < 18) kind = 'clouds';
  return kind;
}

/**
 * The natural weather at a moment, over a hex of the given terrain. Each block looks back a few blocks
 * so the weather holds and changes gradually, without keeping any history.
 */
export function naturalWeather(seed: number, minutes: number, terrain: string): Weather {
  const block = Math.floor(Math.max(0, minutes) / WEATHER_BLOCK_MINUTES);
  let kind: Weather | null = null;
  for (let b = Math.max(0, block - 6); b <= block; b++) kind = blockWeather(seed, b, terrain, kind);
  return kind ?? 'clear';
}

/** The weather now: what the Dungeon Master called for while it lasts, otherwise the natural weather. */
export function weatherNow(world: { seed: number; minutes: number; weather?: WeatherOverride | null }, terrain: string): Weather {
  const o = world.weather;
  if (o && isWeather(o.kind) && world.minutes < o.until) return o.kind;
  return naturalWeather(world.seed, world.minutes, terrain);
}

/** When the weather is next due to change: the end of the override, or the next block. In world minutes. */
export function weatherUntil(world: { minutes: number; weather?: WeatherOverride | null }): number {
  const o = world.weather;
  if (o && world.minutes < o.until) return o.until;
  return (Math.floor(world.minutes / WEATHER_BLOCK_MINUTES) + 1) * WEATHER_BLOCK_MINUTES;
}

/** Battle maps under the open sky, where the weather counts. */
const OPEN_SKY: Partial<Record<Biome, true>> = { plains: true, forest: true, hills: true, mountains: true, swamp: true, road: true, bridge: true, camp: true, town: true, ruin: true };
export const underOpenSky = (biome: Biome | undefined | null): boolean => !!biome && !!OPEN_SKY[biome];

/** The weather that counts on a battle map: none indoors and underground. */
export const battleWeather = (biome: Biome | undefined | null, weather: Weather | undefined | null): Weather =>
  (underOpenSky(biome) && weather ? weather : 'clear');
