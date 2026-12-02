// Everything the Dungeon Master sends through its tools, checked the same way for every tool: debris of a mangled
// argument, names where ids are expected, names that are no names of the story world. Each of these was first fixed
// for one tool only (quests in PR 185, skills in PR 169, the game's name in PR 178).
import { describe, expect, it } from 'vitest';
import { Game, abilityKey, findByRef } from '../src/game/engine';
import { cleanToolInput } from '../src/game/prose';

function newGame() {
  const g = new Game('dm-input');
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann Eisenbart');
  g.addCharacter('p1', 'wizard', 'Zarek');
  g.start();
  return g;
}

describe('tool input clean-up', () => {
  it('cuts debris and the word undefined from every string, nested ones too, and keeps ids and numbers', () => {
    expect(cleanToolInput({ name: 'Mara Voss"}', note: 'undefined', id: 'pc1', dc: '15', look: ['red', 'null'], deep: { text: '")' } }))
      .toEqual({ name: 'Mara Voss', note: '', id: 'pc1', dc: '15', look: ['red', ''], deep: { text: '' } });
  });

  it('never stores junk in a person, a place, a deed, a clue or a fact', () => {
    const g = newGame();
    g.rememberNpc({ name: 'Mara Voss', role: '")', description: '"}', note: 'undefined' });
    const mara = g.s.memory.npcs.find((n) => n.name === 'Mara Voss')!;
    expect(mara.role).toBe('');
    expect(mara.description).toBe('');
    expect(mara.notes).toEqual([]);
    expect(() => g.recordDeed('")')).toThrow();
    expect(() => g.noteClue({ question: 'Wer stahl die Truhe?', clue: '")', source: 'Mara' })).toThrow();
    expect(g.s.memory.mysteries.flatMap((m) => m.clues)).toEqual([]);
  });

  it('repairs junk saved before, on load', () => {
    const g = newGame();
    g.rememberNpc({ name: 'Mara Voss', description: 'Eine Wirtin mit Mehl an den Händen.', note: 'Kennt den Dieb.' });
    const mara = g.s.memory.npcs.find((n) => n.name === 'Mara Voss')!;
    mara.notes.push('")');
    mara.role = '"}';
    g.s.memory.deeds.push({ id: 'd1', day: 1, text: '")' });
    const back = new Game('dm-input', Math.random, JSON.parse(JSON.stringify(g.s)));
    const again = back.s.memory.npcs.find((n) => n.name === 'Mara Voss')!;
    expect(again.notes).toEqual(['Kennt den Dieb.']);
    expect(again.role).toBe('');
    expect(back.s.memory.deeds.some((d) => d.id === 'd1')).toBe(false);
  });
});

describe('names where the game expects an id', () => {
  it('finds a hero by id, full name, first name or "Name [id]", and never guesses between two', () => {
    const g = newGame();
    const brann = g.s.characters.find((c) => c.name === 'Brann Eisenbart')!;
    expect(g.char('Brann').id).toBe(brann.id);
    expect(g.char('brann eisenbart').id).toBe(brann.id);
    expect(g.char(`Brann [${brann.id}]`).id).toBe(brann.id);
    expect(() => g.char('Nobody')).toThrow();
    expect(findByRef([{ id: 'a', name: 'Mara Voss' }, { id: 'b', name: 'Mara Klee' }], 'Mara')).toBeUndefined();
  });

  it('reads abilities by key, name and abbreviation in English and German', () => {
    for (const [raw, key] of [['str', 'str'], ['Strength', 'str'], ['STÄRKE', 'str'], ['Weisheit (Wahrnehmung)', 'wis'], ['Geschicklichkeit', 'dex'], ['CHA', 'cha'], ['Konstitution', 'con']] as const) {
      expect(abilityKey(raw)).toBe(key);
    }
    expect(abilityKey('Luck')).toBeNull();
  });
});

describe('names that are no names of the story world', () => {
  it('refuses a hero\'s name and placeholders for new people and places', () => {
    const g = newGame();
    expect(() => g.rememberNpc({ name: 'Brann' })).toThrow(/hero/);
    expect(() => g.rememberNpc({ name: 'Unbekannt' })).toThrow(/not a name/);
    expect(() => g.rememberNpc({ name: 'Dorn Hearthforge' })).toThrow(/Hearthforge/);
    expect(() => g.createLocation({ name: 'Zarek', kind: 'landmark', description: 'A tall stone.', direction: 'here', distance: 0 })).toThrow(/hero/);
    expect(g.rememberNpc({ name: 'der hagere Fremde' }).created).toBe(true);
    expect(g.rememberNpc({ name: 'Mara Voss' }).created).toBe(true);
  });
});

describe('built-in labels follow the table language', () => {
  it('turns shop and faction names German when the host switches, and keeps names the story gave', () => {
    const g = newGame();
    g.s.shops.x1 = { ...Object.values(g.s.shops)[0] ?? {}, id: 'x1', name: 'General store', kind: 'general' } as never;
    g.s.shops.x2 = { ...(g.s.shops.x1 as object), id: 'x2', name: "Griet's Kram", kind: 'general' } as never;
    g.s.factions = g.s.factions.map((f) => ({ ...f }));
    const guild = g.s.factions.find((f) => f.id === 'guild');
    g.setLanguage('p1', 'de');
    expect(g.s.shops.x1.name).toBe('Gemischtwarenladen');
    expect(g.s.shops.x2.name).toBe("Griet's Kram");
    if (guild) expect(g.s.factions.find((f) => f.id === 'guild')!.blurb).not.toMatch(/Merchants, smiths/);
    g.setLanguage('p1', 'en');
    expect(g.s.shops.x1.name).toBe('General store');
  });
});
