// Opening quests are rolled from building blocks (hook, catch, stake), written for the region by one call before the
// first scene, start with a first lead, and draw the pieces earlier tables of the server used least.
import { afterEach, describe, expect, it } from 'vitest';
import type { StartOptions } from '../../shared/start';
import { CATCHES, ERRANDS, STAKES } from '../src/data/regions';
import { ClaudeDM } from '../src/dm/claude';
import { DM_SYSTEM_PROMPT } from '../src/dm/context';
import type { ModelConfig } from '../src/dm/models';
import { Game } from '../src/game/engine';
import { generateWorld } from '../src/game/world';
import { StoryLedger, setLedger } from '../src/story/ledger';
import { MemoryStore } from './memoryStore';

const random = (seed: string): StartOptions => ({ region: 'random', premise: 'arrival', custom: '', seed });
const MODELS: ModelConfig = { background: 'bg', standard: 'std', key: 'key', forced: null };

function stubbed(reply: (req: any) => string) {
  const dm = new ClaudeDM({ models: MODELS, effort: 'low', apiKey: 'test' });
  const requests: any[] = [];
  (dm as any).client = { beta: { messages: { create: async (req: any) => { requests.push(JSON.parse(JSON.stringify(req))); return { stop_reason: 'end_turn', content: [{ type: 'text', text: reply(req) }] }; } } } };
  return { dm, requests };
}

function table(seed = 'RICH1', lang: 'en' | 'de' = 'de', room = 'rich') {
  const g = new Game(room, () => 0.42);
  g.upsertPlayer('p1', 'Chris', true);
  g.s.language = lang;
  g.addCharacter('p1', 'fighter', 'Brann');
  g.s.table.start = random(seed);
  g.start();
  return g;
}

describe('rolled opening quests', () => {
  afterEach(() => setLedger(null));

  it('start with a first lead, and give the Dungeon Master a catch and a stake for each', () => {
    for (let i = 0; i < 40; i++) {
      const en = generateWorld(random(`L${i}`), 'en'), de = generateWorld(random(`L${i}`), 'de');
      for (const q of en.memory.quests) expect(q.notes[0]).toMatch(/^First lead: ask \S/);
      for (const q of de.memory.quests) {
        expect(q.notes[0]).toMatch(/^Erste Spur: Fragt \S/);
        expect(q.notes[0]).not.toMatch(/[{}]|undefined/);
      }
      expect(en.setting.plot!.match(/ Catch: /g)).toHaveLength(2);
      expect(en.setting.plot!.match(/ What it means to /g)).toHaveLength(2);
      expect(en.setting.plot).not.toMatch(/\{\w+\}/);
      expect(en.setting.kit).toEqual(de.setting.kit);
      expect(en.setting.kit!.filter((k) => k.startsWith('catch:'))).toHaveLength(2);
      expect(new Set(en.setting.kit!.filter((k) => k.startsWith('catch:'))).size).toBe(2);
    }
  });

  it('draws every new side quest, catch and stake over enough tables', () => {
    const kits = Array.from({ length: 200 }, (_, i) => generateWorld(random(`K${i}`), 'en').setting.kit!).flat();
    for (const e of ERRANDS) expect(kits, e.id).toContain(`side:${e.id}`);
    for (const c of CATCHES) expect(kits, c.id).toContain(`catch:${c.id}`);
    for (const x of STAKES) expect(kits, x.id).toContain(`stake:${x.id}`);
  });

  it('draws what earlier tables used least, and the same as before when nothing is remembered', () => {
    const plain = generateWorld(random('SAME'), 'en');
    expect(generateWorld(random('SAME'), 'en', undefined, new Map()).setting.kit).toEqual(plain.setting.kit);
    const used = new Map(plain.setting.kit!.map((k) => [k, 1]));
    const fresh = generateWorld(random('SAME'), 'en', undefined, used);
    // Same map and people, other quest pieces.
    expect(fresh.world.locations.map((l) => l.name)).toEqual(plain.world.locations.map((l) => l.name));
    expect(fresh.memory.npcs.map((n) => n.name)).toEqual(plain.memory.npcs.map((n) => n.name));
    for (const k of fresh.setting.kit!.filter((k) => /^(hook|twist|catch|stake):/.test(k))) expect(used.has(k), k).toBe(false);
  });

  it('remembers the pieces across tables through the story ledger', () => {
    const ledger = new StoryLedger(new MemoryStore());
    setLedger(ledger);
    const a = table('LEDGER', 'en', 'a');
    ledger.record('a', a.s);
    expect([...ledger.usedKit().keys()]).toEqual(a.s.setting!.kit);
    expect(ledger.usedKit('a').size).toBe(0);
    // The same seed at a new table draws other pieces.
    const b = table('LEDGER', 'en', 'b');
    const hookA = a.s.setting!.kit!.find((k) => k.startsWith('hook:')), hookB = b.s.setting!.kit!.find((k) => k.startsWith('hook:'));
    expect(hookB).not.toBe(hookA);
    expect(b.s.setting!.kit!.filter((k) => k.startsWith('catch:')).some((k) => a.s.setting!.kit!.includes(k))).toBe(false);
  });
});

describe('writing the opening quests', () => {
  const answer = (g: Game) => JSON.stringify({
    main: { title: 'Ein Preis für einen Kopf', summary: `${g.s.memory.npcs[1].name} zahlt gut für den Kopf. Doch ${g.s.memory.npcs[2].name} schwört, das sei nicht die ganze Wahrheit, und will es wissen, bevor jemand den Kopf bringt. Grosse Sorge, keine Spur von Gnade.`, lead: `Erste Spur: ${g.s.memory.npcs[2].name} hat alles gesehen.`, truth: 'The patrol sold a captured cub; the pack wants it back. The heroes choose between the bounty and the truth.' },
    side: { title: 'Der Ring der Witwe', summary: 'Ein Ring ist fort, und die Wache soll jeden Gast durchsuchen. Der Wirt bittet um Hilfe, denn seine eigene Tochter war als Letzte im Zimmer. Strasse und Gasse schweigen.', lead: 'Erste Spur: Die Tochter des Wirts weiss mehr, als sie sagt.', truth: 'The daughter took it back: it was her dead mother\'s ring, stolen long ago.' },
  });

  it('gives each quest its own title, summary, lead and hidden truth, in Swiss spelling', async () => {
    const g = table();
    const [main, side] = g.s.memory.quests;
    const oldMain = main.title;
    const { dm, requests } = stubbed(() => answer(g).replace('Grosse', 'Große'));
    await dm.writeQuests(g);
    expect(requests).toHaveLength(1);
    expect(requests[0].model).toBe('std');
    expect(requests[0].messages[0].content).toContain('Catch:');
    expect(main.title).toBe('Ein Preis für einen Kopf');
    expect(side.title).toBe('Der Ring der Witwe');
    expect(main.summary).toContain('Grosse Sorge');
    expect(main.summary).not.toContain('ß');
    expect(main.notes).toEqual([`Erste Spur: ${g.s.memory.npcs[2].name} hat alles gesehen.`]);
    const plot = g.s.setting!.plot!;
    expect(plot).toContain('quest "Ein Preis für einen Kopf"');
    expect(plot).not.toContain(`quest "${oldMain}"`);
    expect(plot).toContain('Behind "Der Ring der Witwe": The daughter took it back');
    expect(g.s.setting!.questsWritten).toBe(true);
    // Once written, never again.
    await dm.writeQuests(g);
    expect(requests).toHaveLength(1);
  });

  it('keeps the rolled quests when the answer is malformed, and leaves the quests out of the cheap rewording', async () => {
    const g = table('RICH2');
    const before = g.s.memory.quests.map((q) => ({ ...q, notes: [...q.notes] }));
    const { dm, requests } = stubbed((req) => (req.model === 'std' ? 'no json here {' : JSON.stringify({ premise: '', places: {}, people: {} })));
    await dm.prepare(g);
    expect(g.s.memory.quests.map((q) => ({ ...q, notes: [...q.notes] }))).toEqual(before);
    expect(g.s.setting!.questsWritten).toBeUndefined();
    const cheap = requests.find((r) => r.model === 'bg' && String(r.messages[0].content).includes('freshly rolled region'));
    expect(cheap).toBeDefined();
    expect(String(cheap.messages[0].content)).not.toContain('"quests"');
  });

  it('does nothing for the classic vale', async () => {
    const g = new Game('classic', () => 0.42);
    g.addCharacter('p1', 'fighter', 'Brann');
    g.start();
    const { dm, requests } = stubbed(() => '{}');
    await dm.writeQuests(g);
    expect(requests).toHaveLength(0);
  });
});

describe('quests the Dungeon Master invents', () => {
  it('are told to grow from what the party knows, with a stake, a catch and a first lead', () => {
    expect(DM_SYSTEM_PROMPT).toContain('grows from someone or something the party knows');
    expect(DM_SYSTEM_PROMPT).toContain('Put a concrete first lead in its note');
  });

  it('get a hint when one is created without a lead', () => {
    const g = table('HINT', 'en');
    expect(g.setQuest({ title: 'A Favour for Old Teg', summary: 'Teg wants his boat back.' })).toHaveProperty('hint');
    expect(g.setQuest({ title: 'A Favour for Old Teg', note: 'Teg drinks at the harbour.' })).not.toHaveProperty('hint');
    expect(g.setQuest({ title: 'Another Job', summary: 'x', note: 'Ask the miller.' })).not.toHaveProperty('hint');
  });
});
