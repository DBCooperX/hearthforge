import { describe, expect, it } from 'vitest';
import { loreCards, loreIndex } from '../../shared/lore';

const found = (lang: 'en' | 'de', text: string) => {
  const ix = loreIndex(lang);
  return [...text.matchAll(ix.all)].map((m) => ix.find(m[0])?.id);
};

describe('rule tooltips', () => {
  it('has English and German text for every card', () => {
    for (const c of loreCards()) {
      expect(c.name.en && c.name.de, c.id).toBeTruthy();
      expect(c.text.en.length, c.id).toBeGreaterThan(5);
      expect(c.text.de.length, c.id).toBeGreaterThan(5);
      expect(c.text.de + c.name.de, c.id).not.toContain('ß');
    }
  });

  it('has unique ids and valid patterns', () => {
    const ids = loreCards().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of loreCards()) for (const l of ['en', 'de'] as const) expect(() => new RegExp(c.match[l], 'iu'), c.id).not.toThrow();
  });

  it('finds spells, conditions and rules words in English narration', () => {
    expect(found('en', 'Mira hurls a Fireball; the poisoned orc is prone. A Hold Person follows, then an opportunity attack.'))
      .toEqual(['spell:fireball', 'condition:poisoned', 'condition:prone', 'spell:hold_person', 'rule:opportunity']);
  });

  it('finds them in German narration, with endings', () => {
    expect(found('de', 'Der vergiftete Ork liegt am Boden, betäubt. Ein Gelegenheitsangriff, dann Feuerball.'))
      .toEqual(['condition:poisoned', 'condition:stunned', 'rule:opportunity', 'spell:fireball']);
  });

  it('leaves everyday words alone', () => {
    expect(found('en', 'The light fades. She shields her eyes and tells a sleeping dog to heel.')).toEqual([]);
    expect(found('de', 'Das Licht schwindet. Sie schützt ihre Augen.')).toEqual([]);
  });
});
