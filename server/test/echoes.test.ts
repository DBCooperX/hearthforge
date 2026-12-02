// Any line the Dungeon Master says again shows up in its next turn's context (PR 186 did this only after fights).
import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/engine';
import { describeEchoes } from '../src/game/echoes';

function newGame() {
  const g = new Game('echoes');
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  return g;
}

describe('lines said again', () => {
  it('lists a farewell said twice, not a line said once', () => {
    const g = newGame();
    g.addScene({ title: 'Inn', mood: 'calm', text: 'The innkeeper raises a hand: "May the road be kind to you, travellers." Rain taps on the shutters.', actions: [] });
    expect(describeEchoes(g)).toEqual([]);
    g.addScene({ title: 'Road', mood: 'calm', text: 'Mud sucks at your boots on the north road.', actions: [] });
    g.addScene({ title: 'Inn', mood: 'calm', text: '"May the road be kind to you, travellers," the innkeeper calls after you.', actions: [] });
    const note = describeEchoes(g);
    expect(note[0]).toMatch(/more than once/);
    expect(note.join('\n')).toMatch(/May the road be kind/);
    expect(note.join('\n')).not.toMatch(/Mud sucks/);
  });

  it('forgets a repeat after a few days', () => {
    const g = newGame();
    for (let i = 0; i < 2; i++) g.addScene({ title: 'Camp', mood: 'calm', text: 'The fire crackles low as the night settles over your camp.', actions: [] });
    expect(describeEchoes(g).length).toBeGreaterThan(0);
    g.advanceTime(4 * 1440);
    expect(describeEchoes(g)).toEqual([]);
  });
});
