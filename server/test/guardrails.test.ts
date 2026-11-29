// Where the story and the game part ways: the check of a reply flags it and tells the DM next turn.
import { describe, expect, it } from 'vitest';
import { describeWorld } from '../src/dm/context';
import { applyFindings, type TurnRecord } from '../src/dm/reconcile';
import { Game } from '../src/game/engine';

function newGame() {
  let seed = 7;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game('guard', rng);
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  g.takeBeats();
  return g;
}
const turn = (g: Game, calls: TurnRecord['calls'] = []): TurnRecord => ({ said: [{ player: 'Tester', text: 'Ich gehe hinein.' }], narration: 'x', startMinutes: g.world.minutes, calls });

describe('guardrails after a reply', () => {
  it('flags a clock hour that disagrees with the game clock, and tells the DM', () => {
    const g = newGame();
    g.world.minutes = 10 * 60 + 20;
    applyFindings(g, { clock: '11:00', wait: 540 }, turn(g));
    expect(g.guardLog.map((x) => x.kind)).toContain('time');
    expect(g.nudges[0]).toContain('11:00');
    expect(describeWorld(g)).toContain('Corrections from the check');
    // A matching hour is fine, and the nudges do not pile up.
    applyFindings(g, { clock: '10:30' }, turn(g));
    expect(g.nudges).toEqual([]);
  });

  it('flags a wait that differs from the planned event on the timeline', () => {
    const g = newGame();
    g.world.minutes = 10 * 60 + 20;
    g.s.memory.timeline.push({ id: 'ev1', at: 10 * 60 + 20 + 240, what: 'pickup', where: '', knownBy: '', by: 'story', planned: true } as never);
    applyFindings(g, { wait: 540 }, turn(g));
    expect(g.guardLog.some((x) => x.kind === 'time')).toBe(true);
    applyFindings(g, { wait: 250 }, turn(g));
    expect(g.nudges).toEqual([]);
  });

  it('flags a hero who is made to act, and a risky action with no roll', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    applyFindings(g, { hero_acts: [{ hero: hero.id, what: 'smiles at the guard' }], unrolled: [{ hero: hero.id, what: 'picks the lock' }] }, turn(g));
    expect(g.guardLog.map((x) => x.kind).sort()).toEqual(['agency', 'unrolled']);
    // With a roll asked for, the second is not a slip.
    applyFindings(g, { unrolled: [{ hero: hero.id, what: 'picks the lock' }] }, turn(g, [{ name: 'skill_check', input: {} }]));
    expect(g.nudges).toEqual([]);
  });

  it('flags hit points, spell points and conditions that the sheet does not show', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    hero.hp = 7;
    applyFindings(g, { stated: [{ hero: hero.id, hp: 3, conditions: ['poisoned'] }] }, turn(g));
    expect(g.guardLog[0]).toMatchObject({ kind: 'numbers' });
    expect(g.guardLog[0].text).toContain('hit points');
    expect(g.guardLog[0].text).toContain('poisoned');
    applyFindings(g, { stated: [{ hero: hero.id, hp: 7 }] }, turn(g));
    expect(g.nudges).toEqual([]);
  });
});

describe('skill names from the DM', () => {
  it('turns free text into a known skill and never shows junk on a card', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    const rolled = (skill: string) => { g.skillCheck(hero.id, 'dex', skill, 10); return g.s.log.filter((l) => l.roll).slice(-1)[0].roll!.label; };
    expect(rolled('Sleight_of_Hand')).toBe('Sleight of hand check');
    expect(rolled('stealth.')).toBe('Stealth check');
    // A stray quote mark or an unknown word is a plain ability check.
    expect(rolled('"')).toBe('Dexterity check');
    expect(rolled('lockpicking')).toBe('Dexterity check');
  });
});
