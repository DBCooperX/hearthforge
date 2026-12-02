// A mangled DM tool argument (a quest summary of just `")`) must not reach the journal, new or saved.
import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/engine';

function newGame() {
  const g = new Game('quest-text');
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  return g;
}

describe('quest text from the Dungeon Master', () => {
  it('rejects a junk summary on a new quest and asks the DM to retry', () => {
    const g = newGame();
    const r = g.setQuest({ title: 'Der Dieb in der Schankstube', summary: '")' }) as { hint?: string };
    const q = g.s.memory.quests.find((x) => x.title === 'Der Dieb in der Schankstube')!;
    expect(q.summary).toBe('');
    expect(r.hint).toMatch(/update_quest again/);
  });

  it('falls back to the first usable lead as summary', () => {
    const g = newGame();
    g.setQuest({ title: 'Der Dieb', summary: '")', note: 'Frag die Wirtin nach dem Fremden.' });
    expect(g.s.memory.quests.find((x) => x.title === 'Der Dieb')!.summary).toBe('Frag die Wirtin nach dem Fremden.');
  });

  it('keeps a good summary when a later one is junk, and drops junk notes', () => {
    const g = newGame();
    g.setQuest({ title: 'Der Dieb', summary: 'Finde den Dieb der Truhe.', note: 'Frag die Wirtin.' });
    g.setQuest({ title: 'Der Dieb', summary: '"}', note: '")' });
    const q = g.s.memory.quests.find((x) => x.title === 'Der Dieb')!;
    expect(q.summary).toBe('Finde den Dieb der Truhe.');
    expect(q.notes).toEqual(['Frag die Wirtin.']);
  });

  it('repairs quests saved with junk on load', () => {
    const g = newGame();
    g.setQuest({ title: 'Der Dieb', summary: 'Finde den Dieb der Truhe.', note: 'Frag die Wirtin.' });
    const q = g.s.memory.quests.find((x) => x.title === 'Der Dieb')!;
    q.summary = '")';
    q.notes.push('")');
    const again = new Game('quest-text', Math.random, JSON.parse(JSON.stringify(g.s)));
    const r = again.s.memory.quests.find((x) => x.title === 'Der Dieb')!;
    expect(r.summary).toBe('Frag die Wirtin.');
    expect(r.notes).toEqual(['Frag die Wirtin.']);
  });
});
