// Fights the party won lately and how the story closed them: the server keeps them and tells the Dungeon Master not to
// repeat "that was just a scout" after the next one. The base prompt does not grow: it is all per-turn context.
import { describe, expect, it } from 'vitest';
import { describeWorld } from '../src/dm/context';
import { Game } from '../src/game/engine';
import { describeAftermath, noteFight, noteScene, repeatNote } from '../src/game/aftermath';

function newGame() {
  let seed = 7;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game('aftermath', rng);
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  g.takeBeats();
  return g;
}
const win = (g: Game) => { g.s.lastFight = { seq: 1, result: 'victory', xp: 0, xpEach: 0, gold: 0, loot: [], slain: [], rounds: 1, boss: false, leveled: [] }; };

describe('aftermath notes', () => {
  it('says nothing before any fight', () => {
    expect(describeAftermath(newGame())).toEqual([]);
  });

  it('remembers a fight, reads the first scenes after it and flags the stalling line', () => {
    const g = newGame();
    noteFight(g, { foes: ['Wolf'], reason: 'a wolf stalks the road' });
    win(g);
    noteScene(g, 'Marrit wipes her blade. "That was just a scout. The camp lies right ahead."');
    const text = describeAftermath(g).join('\n');
    expect(text).toContain('Wolf');
    expect(text).toContain('a wolf stalks the road');
    expect(text).toMatch(/Stalling lines already used/);
    expect(text).toMatch(/Do not say it again/);
    expect(describeWorld(g)).toContain('Fights the party has won lately');
  });

  it('only reads the first few scenes and only after a victory', () => {
    const g = newGame();
    noteFight(g, { foes: ['Wolf'] });
    noteScene(g, 'It was just a scout. The camp is ahead.'); // no victory recorded: not read
    expect(g.s.memory.fights![0].scenes).toBe(0);
    win(g);
    for (let i = 0; i < 6; i++) noteScene(g, `Scene ${i}.`);
    expect(g.s.memory.fights![0].scenes).toBe(3);
  });

  it('asks for something different when the same foe comes again', () => {
    const g = newGame();
    noteFight(g, { foes: ['Wolf'] });
    expect(repeatNote(g, ['Wolf'])).toMatch(/again and again/);
    expect(repeatNote(g, ['Goblin'])).toBeNull();
    noteFight(g, { foes: ['Wolf'] });
    expect(describeAftermath(g).join('\n')).toMatch(/all against Wolf/);
  });

  it('keeps the last eight fights and forgets old ones', () => {
    const g = newGame();
    for (let i = 0; i < 12; i++) noteFight(g, { foes: [`Foe${i}`] });
    expect(g.s.memory.fights).toHaveLength(8);
    g.world.minutes += 6 * 1440;
    expect(describeAftermath(g)).toEqual([]);
  });

});
