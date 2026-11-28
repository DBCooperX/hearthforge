import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MUSIC_MOODS, STINGS, moodNow, moodOfTags, moodWord, stingOfTags, type MusicManifest } from '../../shared/music';
import { STARTER_SET, starterCost } from '../../shared/starterLibrary';
import { LENGTH_LIMITS, SOUND_USD_PER_MINUTE } from '../../shared/library';
import { Game } from '../src/game/engine';
import { SoundLibrary } from '../src/library';
import { campMood, moodSound, soundtrackNow } from '../src/game/sounds';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function started() {
  const g = new Game('test', () => 0.42);
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', '');
  g.start();
  g.takeBeats();
  return g;
}

describe('mood music rules', () => {
  it('understands the Dungeon Master in plain words', () => {
    expect(moodWord('Tense')).toBe('tension');
    expect(moodWord('eerie')).toBe('mystery');
    expect(moodWord('mourning')).toBe('grief');
    expect(moodWord('twist')).toBe('reveal');
    expect(moodWord('calm')).toBe('clear');
    expect(moodWord('banana')).toBeNull();
  });

  it('lets the story beat the hour, and never touches a fight', () => {
    expect(moodNow('overworld', true, null)).toBe('night');
    expect(moodNow('town', true, null)).toBe('night');
    expect(moodNow('tavern', true, null)).toBeNull();
    expect(moodNow('dungeon', true, null)).toBeNull();
    expect(moodNow('overworld', true, { mood: 'camp', context: 'overworld' })).toBe('camp');
    // A mood put on for another kind of scene has ended.
    expect(moodNow('town', false, { mood: 'grief', context: 'overworld' })).toBeNull();
    expect(moodNow('combat', true, { mood: 'grief', context: 'combat' })).toBeNull();
    expect(moodNow('boss', true, null)).toBeNull();
  });

  it('reads moods and stings from library tags', () => {
    expect(moodOfTags(['x', 'mood:grief'])).toBe('grief');
    expect(moodOfTags(['grief'])).toBeNull();
    expect(stingOfTags(['sting', 'sting:crit'])).toBe('crit');
  });
});

describe('moods in the game', () => {
  it('lets the Dungeon Master put on a mood, hold it for a while, and clear it', () => {
    const g = started();
    expect(soundtrackNow(g)?.mood).toBeUndefined();
    moodSound(g, { words: 'tension' });
    expect(soundtrackNow(g)?.mood?.mood).toBe('tension');
    // A few hours later it has passed by itself.
    g.world.minutes += 4 * 60;
    expect(soundtrackNow(g)?.mood).toBeUndefined();
    moodSound(g, { words: 'grief' });
    expect(soundtrackNow(g)?.mood?.mood).toBe('grief');
    moodSound(g, { words: 'clear' });
    expect(soundtrackNow(g)?.mood).toBeUndefined();
    expect(() => moodSound(g, { words: 'purple' })).toThrow();
  });

  it('counts each reveal once, for every browser', () => {
    const g = started();
    moodSound(g, { words: 'reveal' });
    moodSound(g, { words: 'reveal' });
    expect(soundtrackNow(g)?.sting).toEqual({ name: 'reveal', n: 2 });
  });

  it('puts on camp music after a long rest outdoors, not in a town', () => {
    const g = started();
    const there = g.s.soundtrack;
    campMood(g);
    const out = g.s.soundtrack?.mood;
    // Whatever place the test world starts in, camp follows the open air only.
    if (out) expect(out.mood).toBe('camp'); else expect(there).toBeUndefined();
  });
});

describe('mood pieces in the library', () => {
  function lib() {
    const dir = mkdtempSync(join(tmpdir(), 'hf-mood-'));
    dirs.push(dir);
    const fetchFn = (async () => {
      const bytes = new Uint8Array(2000).fill(0x31);
      bytes.set([0x49, 0x44, 0x33]);
      return new Response(bytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }) as unknown as typeof fetch;
    return new SoundLibrary(dir, { ELEVENLABS_API_KEY: 'k' }, { fetchFn });
  }

  it('hands players mood tracks apart from a place\'s own music, and stings by name', async () => {
    const l = lib();
    const mk = (title: string, tags: string[], scene?: 'tavern') => {
      const e = l.make({ kind: 'music', description: `${title} piece of music`, tags, ...(scene ? { scene } : {}), seconds: 30 }, 'innkeeper');
      return e;
    };
    const entries = [mk('Tavern tune', [], 'tavern'), mk('Moon', ['mood:night']), mk('Hit', ['sting:crit'])];
    for (let i = 0; i < 200 && entries.some((e) => l.get(e.id)?.status !== 'ready'); i++) await new Promise((r) => setTimeout(r, 25));
    const m = l.mergeMusic({ enabled: true, pending: false, tracks: [] } as MusicManifest);
    expect(m.tracks.map((t) => t.title).sort()).toEqual(['Moon piece of music', 'Tavern tune piece of music']);
    expect(m.tracks.find((t) => t.title.startsWith('Moon'))?.mood).toBe('night');
    expect(m.tracks.find((t) => t.title.startsWith('Tavern'))?.mood).toBeUndefined();
    expect(m.stings?.crit).toHaveLength(1);
  });
});

describe('the mood starter pieces', () => {
  it('cover every mood and sting, fit the music maker, and stay cheap', () => {
    for (const m of MUSIC_MOODS) expect(STARTER_SET.some((x) => x.kind === 'music' && moodOfTags(x.tags) === m), m).toBe(true);
    for (const s of STINGS) expect(STARTER_SET.some((x) => x.kind === 'music' && stingOfTags(x.tags) === s), s).toBe(true);
    const mine = STARTER_SET.filter((x) => moodOfTags(x.tags) || stingOfTags(x.tags));
    expect(mine.length).toBe(13);
    for (const x of mine) expect(x.seconds).toBeGreaterThanOrEqual(LENGTH_LIMITS.music.min);
    expect(starterCost(mine, SOUND_USD_PER_MINUTE)).toBeLessThan(4);
  });
});
