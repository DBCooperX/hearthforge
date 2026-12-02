import { describe, expect, it } from 'vitest';
import { nameSeeds, nameSeedNote, nameWords } from '../src/data/nameSeeds';

const rngFrom = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

describe('name seeds', () => {
  it('differ from table to table', () => {
    const sets = Array.from({ length: 10 }, (_, i) => nameSeeds('en', rngFrom(i + 1)).join('|'));
    expect(new Set(sets).size).toBe(10);
  });
  it('never repeat a taken name, in either language', () => {
    for (const lang of ['en', 'de'] as const) {
      const taken = nameWords(['Mara Voss', 'Griet', 'Hauptmann Tolland']);
      for (let i = 1; i <= 40; i++) for (const n of nameSeeds(lang, rngFrom(i), taken)) for (const w of nameWords([n])) expect(taken.has(w)).toBe(false);
    }
  });
  it('are many and varied', () => {
    const n = nameSeeds('de', rngFrom(7));
    expect(n.length).toBeGreaterThanOrEqual(12);
    expect(new Set(n).size).toBe(n.length);
  });
  it('make a short note that never says the game name', () => {
    const note = nameSeedNote('en', rngFrom(3), []);
    expect(note.length).toBeLessThan(900);
    expect(note.toLowerCase()).not.toContain('hearthforge');
  });
});
