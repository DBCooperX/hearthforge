import { describe, expect, it } from 'vitest';
import { Game, GameError } from '../src/game/engine';
import { DM_TOOLS } from '../src/dm/claude';
import { describeWeather } from '../src/dm/context';
import { WEATHERS, naturalWeather, weatherNow, type Weather } from '../../shared/weather';
import { ambientFor, type MusicTrack } from '../../shared/music';

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Vex the rogue and Brann the fighter, out in the open at noon. */
function party(seed = 7) {
  const g = new Game('test', seeded(seed));
  g.upsertPlayer('p1', 'Tester', true);
  g.addPremade('p1', 'vex', '');
  g.addCharacter('p1', 'fighter', '');
  g.start();
  g.takeBeats();
  const w = g.world;
  w.minutes = Math.floor(w.minutes / 1440) * 1440 + 12 * 60;
  const [vex, brann] = g.s.characters;
  return { g, vex, brann };
}

/** A fight on an open field with no walls, the ogre placed `feet` from Vex in a straight line. */
function fieldFight(weather: Weather, feet: number) {
  const { g, vex, brann } = party();
  g.setWeather(weather, 6);
  g.startEncounter([{ defId: 'ogre', count: 1 }], { source: 'story', context: 'test', setting: 'plains' });
  g.s.rows = g.s.rows.map((r) => '.'.repeat(r.length));
  const ogre = g.s.monsters[0];
  vex.x = 1; vex.y = 2; brann.x = 1; brann.y = 4;
  ogre.x = 1 + feet / 5; ogre.y = 2;
  return { g, vex, brann, ogre };
}

describe('weather', () => {
  it('follows from the seed and the clock, so the same world has the same skies', () => {
    const a = Array.from({ length: 40 }, (_, i) => naturalWeather(1234, i * 360, 'p'));
    const b = Array.from({ length: 40 }, (_, i) => naturalWeather(1234, i * 360, 'p'));
    expect(a).toEqual(b);
    expect(new Set(a).size).toBeGreaterThan(1);
    // It holds for a while: within one six-hour block it never changes.
    expect(naturalWeather(99, 360, 'p')).toBe(naturalWeather(99, 719, 'p'));
  });

  it('snows only high up, and burns fog off at midday', () => {
    for (let seed = 1; seed < 60; seed++) {
      for (let block = 0; block < 40; block++) {
        expect(naturalWeather(seed, block * 360, 'p')).not.toBe('snow');
        expect(naturalWeather(seed, block * 360, 'f')).not.toBe('snow');
        const noon = naturalWeather(seed, block * 1440 + 12 * 60, 's');
        expect(noon).not.toBe('fog');
      }
    }
    const high = new Set(Array.from({ length: 400 }, (_, i) => naturalWeather(7, i * 360, 'm')));
    expect(high.has('snow')).toBe(true);
  });

  it('lets the Dungeon Master call for weather for some hours, then goes back to nature', () => {
    const { g } = party();
    const w = g.world;
    const r = g.setWeather('storm', 3);
    expect(r.weather).toBe('storm');
    expect(g.weather()).toBe('storm');
    g.advanceTime(3 * 60);
    expect(g.weather()).toBe(weatherNow({ seed: w.seed, minutes: w.minutes }, g.world.terrain[w.party.r * w.width + w.party.q]));
    g.setWeather('fog');
    expect(g.weather()).toBe('fog');
    g.setWeather('natural');
    expect(w.weather).toBeNull();
    expect(g.setWeather('thunderstorm').weather).toBe('storm');
    expect(() => g.setWeather('locusts')).toThrow(GameError);
  });

  it('shows in the state, the scene header and the Dungeon Master\'s view', () => {
    const { g } = party();
    g.setWeather('rain');
    expect(g.publicState({ busy: false, mode: 'scripted', model: null }).world?.weather).toBe('rain');
    expect(describeWeather(g)).toMatch(/^Weather: rain, as you called for it, until about Day \d+, \d\d:\d\d\. lightly obscured/);
  });

  it('is a small loose tool for the Dungeon Master', () => {
    const tool = DM_TOOLS.find((t) => t.name === 'weather');
    expect(tool).toBeDefined();
    expect(tool!.strict).toBeUndefined();
    expect(JSON.stringify(tool!.input_schema)).not.toContain('enum');
  });

  it('fog hides everything farther than 30 feet on the battle map', () => {
    const far = fieldFight('fog', 40);
    expect(far.g.s.fieldWeather).toBe('fog');
    expect(far.g.heroSees(far.vex, far.ogre)).toBe(false);
    expect(far.g.monsterSees(far.ogre, far.vex)).toBe(false);
    const near = fieldFight('fog', 25);
    expect(near.g.heroSees(near.vex, near.ogre)).toBe(true);
    const clear = fieldFight('clear', 40);
    expect(clear.g.heroSees(clear.vex, clear.ogre)).toBe(true);
  });

  it('keeps the weather out of dungeons', () => {
    const { g } = party();
    g.setWeather('fog');
    g.startEncounter([{ defId: 'ogre', count: 1 }], { source: 'story', context: 'test', setting: 'dungeon' });
    expect(g.s.fieldWeather).toBe('clear');
    expect(g.publicState({ busy: false, mode: 'scripted', model: null }).map.weather).toBe('clear');
  });

  it('strong wind gives ranged weapon attacks Disadvantage, and blows torches out', () => {
    const windy = fieldFight('wind', 30);
    windy.vex.equipment.mainHand = { uid: 'bow1', defId: 'shortbow', qty: 1 } as never;
    const odds = windy.g.attackOdds(windy.vex, windy.ogre);
    expect(odds.mode).toBe('disadvantage');
    expect(odds.reasons.map((r) => r.code)).toContain('wind');
    const calm = fieldFight('clouds', 30);
    calm.vex.equipment.mainHand = { uid: 'bow1', defId: 'shortbow', qty: 1 } as never;
    expect(calm.g.attackOdds(calm.vex, calm.ogre).reasons.map((r) => r.code)).not.toContain('wind');
  });

  it('puts out a torch in the wind at night, but a lantern keeps burning', () => {
    const night = (light: string) => {
      const { g, vex } = party();
      g.world.minutes = Math.floor(g.world.minutes / 1440) * 1440 + 23 * 60;
      g.s.characters = g.s.characters.filter((c) => c.id === vex.id);
      g.grantItem(vex.id, light, 1);
      g.setWeather('wind');
      g.startEncounter([{ defId: 'goblin', count: 1 }], { source: 'story', context: 'test', setting: 'plains' });
      return { g, vex };
    };
    const torch = night('torch');
    expect(torch.g.s.ambient).toBe('dark');
    expect(torch.vex.light).toBeNull();
    expect(torch.g.s.log.some((l) => /torch burn/.test(l.text))).toBe(true);
    expect(night('lantern_hooded').vex.light).toBe('lantern');
  });
});

describe('ambient loops and the sky', () => {
  const loop = (id: string, context: MusicTrack['context'], tags: string[]): MusicTrack => ({ id, context, layer: 'ambient', title: id, artist: '', license: '', src: `/${id}.mp3`, tags });
  const tracks = [
    loop('forest-day', 'overworld', ['forest', 'birds', 'day']),
    loop('forest-night', 'overworld', ['forest', 'night', 'owl']),
    loop('plains-wind', 'overworld', ['plains', 'wind']),
    loop('rain', 'overworld', ['rain', 'weather']),
    loop('storm', 'overworld', ['storm', 'thunder', 'rain', 'weather']),
    loop('tavern-crowd', 'tavern', ['tavern', 'crowd']),
    loop('tavern-rain', 'tavern', ['tavern', 'rain']),
  ];
  const ids = (l: MusicTrack[]) => l.map((t) => t.id).sort();

  it('plays the weather outdoors and keeps rain loops quiet in clear weather', () => {
    expect(ids(ambientFor(tracks, 'overworld', { weather: 'storm', night: false }))).toEqual(['storm']);
    expect(ids(ambientFor(tracks, 'town', { weather: 'rain', night: false }))).toEqual(['rain', 'storm']);
    expect(ids(ambientFor(tracks, 'overworld', { weather: 'clear', night: false }))).toEqual(['forest-day', 'plains-wind']);
  });

  it('prefers night loops at night', () => {
    expect(ids(ambientFor(tracks, 'overworld', { weather: 'clouds', night: true }))).toEqual(['forest-night']);
  });

  it('under a roof plays the scene\'s own rain loop', () => {
    expect(ids(ambientFor(tracks, 'tavern', { weather: 'rain', night: false }))).toEqual(['tavern-rain']);
    expect(ids(ambientFor(tracks, 'tavern', { weather: 'clear', night: false }))).toEqual(['tavern-crowd']);
  });

  it('knows every weather', () => {
    for (const w of WEATHERS) expect(() => ambientFor(tracks, 'overworld', { weather: w, night: false })).not.toThrow();
  });
});
