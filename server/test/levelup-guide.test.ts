import { describe, expect, it } from 'vitest';
import { GameError, Game } from '../src/game/engine';
import { XP_THRESHOLDS } from '../../shared/types';

function party() {
  const g = new Game('test', () => 0.42);
  g.upsertPlayer('p1', 'Tester', true);
  g.upsertPlayer('p2', 'Other', true);
  g.addCharacter('p1', 'wizard', '');
  g.start();
  return g;
}

describe('level-up guide', () => {
  it('keeps what each new level brought until the player has read it', () => {
    const g = party();
    const c = g.s.characters[0];
    const hp = c.maxHp;
    g.grantXp(XP_THRESHOLDS[2], 'a test');
    expect(c.level).toBe(3);
    expect(c.levelNews?.map((n) => n.level)).toEqual([2, 3]);
    expect(c.levelNews!.reduce((s, n) => s + n.hp, 0)).toBe(c.maxHp - hp);
    expect(() => g.levelSeen('p2', c.id, 3)).toThrow(GameError);
    g.levelSeen('p1', c.id, 2);
    expect(c.levelNews?.map((n) => n.level)).toEqual([3]);
    g.levelSeen('p1', c.id, 3);
    expect(c.levelNews).toBeUndefined();
    // Choices stay waiting: reading the news does not make them.
    expect(c.pending.length).toBeGreaterThan(0);
  });
});
