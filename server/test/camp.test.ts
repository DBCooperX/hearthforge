import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/engine';
import { cleanWatch } from '../../shared/camp';
import { plainTalks, setCampTalks, watchPlan, describeCamp } from '../src/game/camp';

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function wild(lang: 'en' | 'de' = 'en') {
  const g = new Game('camp', seeded(5));
  g.upsertPlayer('p1', 'T', true);
  g.addCharacter('p1', 'fighter', ''); g.addCharacter('p1', 'rogue', '');
  g.start(); g.takeBeats();
  g.setLanguage('p1', lang);
  if (g.s.setting) g.s.setting.campaign = undefined;
  g.s.world!.placeId = null;
  return g;
}
const addCompanion = (g: Game) => {
  const tool = (g as unknown as { s: { companions: unknown[] } });
  g.s.companions.push({ ...structuredClone(g.s.characters[0]), id: 'cmp1', name: 'Hartwin', ownerId: '', companion: { npcId: null, role: 'Guide', template: 'scout', kind: 'Scout', stance: 'guard', baseAc: 12, joinedDay: 1 } } as never);
  void tool;
};

describe('campfire', () => {
  it('cleans the watch order', () => {
    expect(cleanWatch(['a', 'x', 'a', 'b'], ['a', 'b'])).toEqual(['a', 'b']);
    const g = wild();
    const ids = g.s.characters.map((c) => c.id);
    expect(watchPlan(g, [ids[1], 'nope'])).toEqual([ids[1]]);
    expect(watchPlan(g)).toEqual(ids);
  });

  it('writes talks only with companions, in both languages', () => {
    const g = wild();
    expect(plainTalks(g, 1)).toEqual([]);
    addCompanion(g);
    const en = plainTalks(g, 3);
    expect(en.length).toBe(2);
    expect(en.some((t) => t.to)).toBe(true);
    expect(en.every((t) => t.who === 'Hartwin')).toBe(true);
    const gd = wild('de'); addCompanion(gd);
    expect(plainTalks(gd, 3).map((t) => t.text)).not.toEqual(en.map((t) => t.text));
  });

  it('keeps a camp scene on a long rest in the wild and none in a safe place', () => {
    const g = wild();
    addCompanion(g);
    g.rng = () => 0.9 as never;
    (g as unknown as { rng: () => number }).rng = () => 0.9;
    g.s.lastLongRest = -99999;
    g.longRest([g.s.characters[1].id]);
    const e = g.s.log.filter((l) => l.event?.camp).pop()!;
    expect(e.event!.camp!.watch.map((w) => w.heroId)).toEqual([g.s.characters[1].id]);
    expect(g.campAsk).toBe(e.id);
    expect(setCampTalks(g, e.id, [{ who: 'Hartwin', npcId: null, text: 'A better line for the fire.' }])).toBe(true);
    expect(describeCamp(g).join('\n')).toContain('A better line');
  });

  it('puts the raid on the watcher, who rolls Perception', () => {
    const g = wild();
    (g as unknown as { rng: () => number }).rng = () => 0.1;
    g.s.lastLongRest = -99999;
    g.longRest([g.s.characters[0].id]);
    expect(g.s.phase).toBe('combat');
    expect(g.s.log.some((l) => /on watch and rolls Perception/.test(l.text))).toBe(true);
  });
});
