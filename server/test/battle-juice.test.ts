import { describe, expect, it } from 'vitest';
import { XP_THRESHOLDS, type ClassId } from '../../shared/types';
import { Game } from '../src/game/engine';
import { MONSTERS } from '../src/data/monsters';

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

const ROOM = Array.from({ length: 13 }, (_, y) => (y === 0 || y === 12 ? '#'.repeat(22) : `#${'.'.repeat(20)}#`));

function scene(cls: ClassId, level: number, monsters: { defId: string; count: number }[], spells: string[]) {
  const g = new Game('test', seeded(7));
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', cls, '');
  g.start();
  g.grantXp(XP_THRESHOLDS[level - 1] - g.s.characters[0].xp, 'a test');
  const c = g.s.characters[0];
  c.pending = []; c.abilityIds.unshift(...spells); c.mana = c.maxMana;
  g.startEncounter(monsters, { source: 'story', context: 'test', setting: 'dungeon', light: 'bright' });
  g.s.rows = [...ROOM];
  g.s.lights = [];
  c.x = 4; c.y = 5;
  g.s.monsters.forEach((m, i) => { m.x = 8 + i; m.y = 5; m.hp = m.maxHp = 500; });
  const combat = g.s.combat!;
  combat.turnIndex = combat.order.findIndex((o) => o.id === c.id);
  combat.movementLeft = 6; combat.actionUsed = false; combat.bonusUsed = false; combat.attacksLeft = 0; combat.once = [];
  return { g, c };
}

describe('battle juice: what the map is told', () => {
  it('marks a Fireball with the ground it covers, in its damage colour, on its first roll line', () => {
    const { g, c } = scene('wizard', 9, [{ defId: 'goblin', count: 3 }], ['fireball']);
    const n = g.s.log.length;
    g.useAbility('p1', c.id, 'fireball', g.s.monsters[0].id, 3);
    const fresh = g.s.log.slice(n).filter((l) => l.area);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].area).toMatchObject({ shape: 'sphere', x: 8, y: 5, size: 20, type: 'fire' });
  });

  it('marks nothing for a single-target spell', () => {
    const { g, c } = scene('wizard', 5, [{ defId: 'goblin', count: 1 }], ['fire_bolt']);
    const n = g.s.log.length;
    g.useAbility('p1', c.id, 'fire_bolt', g.s.monsters[0].id);
    expect(g.s.log.slice(n).some((l) => l.area)).toBe(false);
  });

  it('keeps a Web on the ground while it is held, and clears it when concentration ends', () => {
    const { g, c } = scene('wizard', 5, [{ defId: 'goblin', count: 1 }], ['web', 'fog_cloud']);
    const m = g.s.monsters[0];
    g.useAbility('p1', c.id, 'web', m.id);
    expect(c.zone).toMatchObject({ spell: 'web', radius: 10 });
    const combat = g.s.combat!;
    combat.actionUsed = false;
    g.useAbility('p1', c.id, 'fog_cloud', m.id);
    // A new concentration spell ends the old one.
    expect(c.zone).toBeNull();
    expect(c.haze).toMatchObject({ spell: 'fog_cloud', radius: 20, x: m.x, y: m.y });
  });

  it('marks a breath weapon with its cone, starting at the dragon and aimed at the hero', () => {
    const { g, c } = scene('fighter', 5, [{ defId: 'adult_red_dragon', count: 1 }], []);
    const dragon = g.s.monsters[0];
    dragon.x = 8; dragon.y = 5;
    const sp = MONSTERS.adult_red_dragon.specials!.find((x) => x.area?.shape === 'cone')!;
    const n = g.s.log.length;
    (g as unknown as { resolveSpecial: (m: unknown, s: unknown, t: unknown[]) => string }).resolveSpecial(dragon, sp, [c]);
    const area = g.s.log.slice(n).find((l) => l.area)?.area;
    expect(area).toMatchObject({ shape: 'cone', ax: 4, ay: 5, type: 'fire' });
    expect(area!.size).toBe(sp.area!.size);
    // The dragon is bigger than one square: the cone starts from the middle of its space.
    expect(area!.x).toBeGreaterThanOrEqual(8);
  });
});
