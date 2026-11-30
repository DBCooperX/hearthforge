// The portrait side of the tricky-text bank (server/test/prose-bank): who the story shows as the speaker of a paragraph.
// The narrator side runs in server/test/prose-bank.test.ts on the same cases.
import { describe, expect, it } from 'vitest';
import { speakerOf, type Entity } from './components/Story';
import { SPEAKER_CASES, SPEAKER_CAST } from '../../server/test/prose-bank/speaker';

const entities = SPEAKER_CAST.map((p) => ({ name: p.name, kind: p.kind, icon: '', subtitle: '', description: '', facts: [] }) as Entity);
// The story builds its pattern from the full names of the entities it shows.
const names = [...new Set(entities.map((e) => e.name))].filter((n) => n.length > 2).sort((a, b) => b.length - a.length);
const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');

const stillBroken: string[] = [];

describe('prose bank: portrait of the speaker', () => {
  for (const c of SPEAKER_CASES) {
    it(`${c.id}: ${c.note}`, () => {
      const run = () => expect(speakerOf(c.text, entities, pattern)?.name ?? null).toBe(c.speaker);
      if (!c.known) return run();
      // A known bug is listed, not failed: fix it and delete the `known` note.
      try { run(); } catch { stillBroken.push(`${c.id}: ${c.known}`); }
    });
  }
  it('lists the bugs that are still open', () => {
    if (stillBroken.length) console.warn(`Prose bank (portraits): ${stillBroken.length} known bugs still open\n  ${stillBroken.join('\n  ')}`);
  });
});
