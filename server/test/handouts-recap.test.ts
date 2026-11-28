// Phase 4 of the immersion plan: letters, maps and posters the Dungeon Master hands over (the loose handout tool), and the
// "Previously on…" recap a player gets when they sit down again after hours away.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { HANDOUT_LIMITS, handoutKind, seeded } from '../../shared/handouts';
import { DM_PICTURE_MOMENTS, PICTURE_MOMENTS } from '../../shared/illustrations';
import type { ServerMessage } from '../../shared/types';
import type { Store } from '../src/db';
import { ClaudeDM, DM_TOOLS } from '../src/dm/claude';
import { describeWorld } from '../src/dm/context';
import { ScriptedDM } from '../src/dm/scripted';
import { Game } from '../src/game/engine';
import { giveHandout } from '../src/game/handouts';
import { askPicture, type PictureAsk } from '../src/game/pictures';
import { playtest } from '../src/game/playtest';
import { addRecap, plainRecap, recapDigest, wantsRecap } from '../src/game/recap';
import { Room, type RoomTiming } from '../src/room';

function newGame(lang: 'en' | 'de' = 'en') {
  let seed = 7;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game('props', rng);
  g.upsertPlayer('p1', 'Tester', true);
  if (lang === 'de') g.s.language = 'de';
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  g.takeBeats();
  return g;
}
const letter = { kind: 'letter', title: 'Letter from the reeve', text: 'Come to my house before the market bell. Bring your swords.', from: 'Reeve Halvard', extra: 'the heroes' };

describe('handouts', () => {
  it('keeps what the Dungeon Master hands over, and shows the party a card for it', () => {
    const g = newGame();
    const out = giveHandout(g, letter);
    expect(out).toMatchObject({ id: 'h1', given: true });
    const h = g.s.memory.handouts[0];
    expect(h).toMatchObject({ kind: 'letter', title: 'Letter from the reeve', from: 'Reeve Halvard', extra: ['the heroes'], day: 1 });
    const card = g.s.log.at(-1)!;
    expect(card).toMatchObject({ kind: 'system', text: 'Letter from the reeve', event: { type: 'handout', handoutId: 'h1' } });
    expect(g.publicState({ busy: false, mode: 'scripted', model: null }).memory.handouts).toEqual([h]);
  });

  it('never hands the same paper over twice, and never changes its words', () => {
    const g = newGame();
    giveHandout(g, letter);
    const again = giveHandout(g, { ...letter, title: 'letter from the Reeve!', text: 'Something else entirely, written later.' });
    expect(again).toMatchObject({ id: 'h1', kept: true });
    expect(g.s.memory.handouts).toHaveLength(1);
    expect(g.s.memory.handouts[0].text).toMatch(/market bell/);
    expect(g.s.log.filter((l) => l.event?.type === 'handout')).toHaveLength(1);
  });

  it('accepts the words a model uses for the kinds, and refuses nonsense', () => {
    expect(['wanted', 'Wanted poster', 'notice', 'sketch', 'message', 'scrap', 'LETTER'].map(handoutKind)).toEqual(['poster', 'poster', 'poster', 'map', 'letter', 'note', 'letter']);
    const g = newGame();
    expect(() => giveHandout(g, { ...letter, kind: 'sword' })).toThrow(/kind must be/);
    expect(() => giveHandout(g, { ...letter, title: '  ' })).toThrow(/title/);
    expect(() => giveHandout(g, { ...letter, text: 'hi' })).toThrow(/what it says/);
  });

  it('cuts everything to size and keeps map places and the reward in extra', () => {
    const g = newGame();
    giveHandout(g, { kind: 'map', title: 'M'.repeat(200), text: 'x'.repeat(2000), from: 'f'.repeat(200), extra: 'mill, old bridge, cave, a, b, c, d, e, f, g, h' });
    giveHandout(g, { kind: 'poster', title: 'Old Garn', text: 'For robbing the toll road, dead or alive.', extra: '100 gold, 200 gold' });
    const [map, poster] = g.s.memory.handouts;
    expect(map.title.length).toBe(HANDOUT_LIMITS.title);
    expect(map.text.length).toBe(HANDOUT_LIMITS.text);
    expect(map.from.length).toBe(HANDOUT_LIMITS.from);
    expect(map.extra).toHaveLength(HANDOUT_LIMITS.places);
    expect(map.extra.slice(0, 3)).toEqual(['mill', 'old bridge', 'cave']);
    expect(poster.extra).toEqual(['100 gold']);
  });

  it('holds only so many papers', () => {
    const g = newGame();
    for (let i = 0; i < HANDOUT_LIMITS.perTable; i++) giveHandout(g, { kind: 'note', title: `Scrap ${i}`, text: 'A few words on a scrap of paper.' });
    expect(() => giveHandout(g, { kind: 'note', title: 'One more', text: 'A few words on a scrap of paper.' })).toThrow(/cannot carry/);
  });

  it('lists the papers for the Dungeon Master each turn, and old saves have none', () => {
    const g = newGame();
    expect(describeWorld(g)).not.toMatch(/Papers the party holds/);
    giveHandout(g, letter);
    expect(describeWorld(g)).toMatch(/Papers the party holds[\s\S]*letter "Letter from the reeve" \(Reeve Halvard\): Come to my house/);
    const old = JSON.parse(JSON.stringify(g.s));
    delete old.memory.handouts;
    const loaded = new Game('props', Math.random, old);
    expect(loaded.s.memory.handouts).toEqual([]);
  });

  it('is a plain-string tool that is not strict', () => {
    const tool = DM_TOOLS.find((t) => t.name === 'handout')!;
    expect(tool.strict).toBeFalsy();
    expect(JSON.stringify(tool.input_schema)).not.toContain('enum');
    expect(Object.keys((tool.input_schema as any).properties)).toEqual(['kind', 'title', 'text', 'from', 'extra']);
  });

  it('draws the same prop every time', () => {
    const a = seeded(42), b = seeded(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('can be handed over from the test toolbox in German too', () => {
    const g = newGame('de');
    for (const kind of ['letter', 'map', 'poster', 'note']) playtest(g, { op: 'handout', kind });
    expect(g.s.memory.handouts.map((h) => h.kind)).toEqual(['letter', 'map', 'poster', 'note']);
    expect(g.s.memory.handouts[0].title).toBe('Brief des Vogts');
    expect(g.s.memory.handouts[1].extra).toEqual(['Mühle', 'alte Brücke', 'Ruine', 'Höhle']);
    expect(() => playtest(g, { op: 'handout', kind: 'nope' })).toThrow();
  });
});

describe('the handout tool through the Dungeon Master', () => {
  it('runs the tool and returns what the model is told', async () => {
    const g = newGame();
    const dm = new ClaudeDM({ models: { background: 'b', standard: 's', key: 'k', forced: null }, effort: 'low', apiKey: 'test' });
    const replies = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'handout', input: letter }] },
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'scene', input: { title: 'The reeve', mood: 'calm', narration: 'A boy hands you a letter.', suggested_actions: [], journal_entry: '', important: false } }] },
    ];
    const requests: any[] = [];
    (dm as any).client = { beta: { messages: { create: async (req: any) => { requests.push(JSON.parse(JSON.stringify(req))); return replies.shift(); } } } };
    const scene = await dm.respond(g, [{ player: 'Tester', text: 'I open the door' }], async () => {});
    expect(scene?.text).toBe('A boy hands you a letter.');
    expect(g.s.memory.handouts).toHaveLength(1);
    const result = JSON.parse(requests[1].messages.at(-1).content[0].content);
    expect(result).toMatchObject({ id: 'h1', given: true });
  });
});

describe('the recap picture', () => {
  it('is made by the server, never asked for by the Dungeon Master', () => {
    expect(PICTURE_MOMENTS).toContain('recap');
    expect(DM_PICTURE_MOMENTS).not.toContain('recap');
    const g = newGame();
    expect(() => askPicture(g, { moment: 'recap', picture: 'A long quiet picture of the party by the fire.' })).toThrow(/moment must be one of/);
  });
});

describe('when a recap is wanted', () => {
  const play = (g: Game) => { for (let i = 0; i < 3; i++) g.addScene({ title: `Scene ${i}`, mood: 'calm', text: `Something happened in scene ${i}.`, actions: [] }); };

  it('needs hours away, an adventure that has a story, and a quiet moment', () => {
    const g = newGame();
    const HOUR = 3600 * 1000;
    expect(wantsRecap(g, 10 * HOUR)).toBe(false); // too little story yet
    play(g);
    expect(wantsRecap(g, 5 * HOUR)).toBe(false);
    expect(wantsRecap(g, 6 * HOUR)).toBe(true);
    expect(wantsRecap(g, 10 * HOUR, 0)).toBe(false); // switched off
    g.s.phase = 'combat';
    expect(wantsRecap(g, 10 * HOUR)).toBe(false);
  });

  it('writes a plain recap from the table notes, in the table language', () => {
    const g = newGame();
    play(g);
    g.recordDeed('The party drove the goblins from the mill.');
    g.setQuest({ title: 'Silence the Warren', status: 'active', summary: 'Find the goblin lair.', note: 'The lair is in the hills.' });
    const en = plainRecap(g);
    expect(en).toMatch(/drove the goblins/);
    expect(en).toMatch(/The task at hand: Silence the Warren\. The lair is in the hills\./);
    expect(en).toMatch(/on day 1/);
    expect(recapDigest(g)).toMatch(/Deeds so far[\s\S]*goblins[\s\S]*Open quests[\s\S]*The last scenes[\s\S]*Scene 2/);
    g.s.language = 'de';
    expect(plainRecap(g)).toMatch(/Die aktuelle Aufgabe: Silence the Warren/);
  });

  it('adds a recap card for one player, with a picture when illustrations allow', () => {
    const g = newGame();
    play(g);
    addRecap(g, 'p1', 'The party freed the mill and now looks for the lair.');
    const card = g.s.log.at(-1)!;
    expect(card).toMatchObject({ kind: 'recap', forPlayer: 'p1', scene: { title: 'Previously on…', imageId: null } });
    expect(card.scene!.painting).toBeUndefined();
    const asked: { id: number; ask: PictureAsk }[] = [];
    g.pictures = { gate: () => null, paint: (id, ask) => { asked.push({ id, ask }); } };
    addRecap(g, 'p1', 'A second recap, this time with a picture.');
    const next = g.s.log.at(-1)!;
    expect(next.scene!.painting).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ id: next.id, ask: { moment: 'recap' } });
    expect(asked[0].ask.cast.join(' ')).toMatch(/Brann/);
    expect(g.setPicture(next.id, 'abc123')).toBe(true);
    expect(next.scene).toMatchObject({ imageId: 'abc123' });
    // A closed gate paints nothing.
    g.pictures = { gate: () => 'moment', paint: () => { throw new Error('should not paint'); } };
    addRecap(g, 'p1', 'No picture this time.');
    expect(g.s.log.at(-1)!.scene!.painting).toBeUndefined();
  });

  it('keeps the recap out of what the Dungeon Master reads as the story so far', async () => {
    const { transcriptLines } = await import('../src/dm/context');
    const g = newGame();
    play(g);
    addRecap(g, 'p1', 'A recap that must not echo into the next scene.');
    expect(transcriptLines(g).join('\n')).not.toContain('must not echo');
  });
});

// ------------------------------------------------------------------ at the table

class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  get state() { return this.sent.filter((m): m is Extract<ServerMessage, { t: 'state' }> => m.t === 'state').at(-1)!.state; }
}
const ws = (s: FakeSocket) => s as unknown as WebSocket;

class RecapDM extends ScriptedDM {
  recaps: string[] = [];
  next: string | null = 'Last time, the party freed the mill and found a map.';
  async respond() { return { title: 'Reply', mood: 'calm' as const, text: 'The story goes on.', actions: [] }; }
  async recap(_g: Game, forPlayer: string) { this.recaps.push(forPlayer); return this.next; }
}

class MemoryStore {
  saved = new Map<string, string>();
  load(room: string) { const raw = this.saved.get(room); return raw ? JSON.parse(raw) : undefined; }
  save(room: string, state: unknown) { this.saved.set(room, JSON.stringify(state)); }
  names() { return [...this.saved.keys()]; }
  delete(room: string) { this.saved.delete(room); }
  close() {}
}

async function playing(timing: Partial<RoomTiming> = {}) {
  const dm = new RecapDM();
  const r = new Room('friday', dm, new MemoryStore() as unknown as Store, { actionDelayMs: 0, travelDelayMs: 0, turnWaitMs: 8000, hostGraceMs: 20000, recapGapMs: 6 * 3600_000, ...timing }, {});
  const chris = new FakeSocket(), mira = new FakeSocket();
  r.join(ws(chris), 'chris', 'token-chris-0123456789', 'Chris');
  r.join(ws(mira), 'mira', 'token-mira-0123456789', 'Mira');
  r.handle(ws(chris), { t: 'add_character', classId: 'fighter', name: '' });
  r.handle(ws(mira), { t: 'add_character', classId: 'cleric', name: '' });
  r.handle(ws(chris), { t: 'start' });
  await vi.advanceTimersByTimeAsync(50);
  for (let i = 0; i < 3; i++) r.game.addScene({ title: `Scene ${i}`, mood: 'calm', text: `Something happened in scene ${i}.`, actions: [] });
  return { r, dm, chris, mira };
}

describe('a player sits down again', () => {
  afterEach(() => vi.useRealTimers());
  const hours = (n: number) => n * 3600_000;
  const recaps = (s: FakeSocket) => s.state.log.filter((l) => l.kind === 'recap');

  it('gets a recap after hours away, written for them, and nobody else is asked', async () => {
    vi.useFakeTimers();
    const { r, dm, chris } = await playing();
    r.leave(ws(chris));
    await vi.advanceTimersByTimeAsync(hours(7));
    const back = new FakeSocket();
    r.join(ws(back), 'chris', 'token-chris-0123456789', 'Chris');
    await vi.advanceTimersByTimeAsync(50);
    expect(dm.recaps).toEqual(['Chris']);
    expect(recaps(back)).toMatchObject([{ kind: 'recap', forPlayer: 'chris', text: 'Last time, the party freed the mill and found a map.', scene: { title: 'Previously on…' } }]);
    // Leaving and coming back at once does not repeat it.
    r.leave(ws(back));
    await vi.advanceTimersByTimeAsync(1000);
    const again = new FakeSocket();
    r.join(ws(again), 'chris', 'token-chris-0123456789', 'Chris');
    await vi.advanceTimersByTimeAsync(50);
    expect(recaps(again)).toHaveLength(1);
    expect(dm.recaps).toHaveLength(1);
  });

  it('gets none after a short break, a second tab, or when the table has it switched off', async () => {
    vi.useFakeTimers();
    const { r, dm, chris, mira } = await playing();
    r.leave(ws(chris));
    await vi.advanceTimersByTimeAsync(hours(2));
    const back = new FakeSocket();
    r.join(ws(back), 'chris', 'token-chris-0123456789', 'Chris');
    // Mira opens a second window while she is still here.
    r.join(ws(new FakeSocket()), 'mira', 'token-mira-0123456789', 'Mira');
    await vi.advanceTimersByTimeAsync(hours(8));
    expect(dm.recaps).toEqual([]);
    expect(recaps(mira)).toHaveLength(0);
    expect(recaps(back)).toHaveLength(0);
  });

  it('writes a plain recap itself when the Dungeon Master has none, and skips a brand-new player', async () => {
    vi.useFakeTimers();
    const { r, dm, chris } = await playing();
    dm.next = null;
    r.game.recordDeed('The party drove the goblins from the mill.');
    r.leave(ws(chris));
    await vi.advanceTimersByTimeAsync(hours(9));
    const back = new FakeSocket();
    r.join(ws(back), 'chris', 'token-chris-0123456789', 'Chris');
    await vi.advanceTimersByTimeAsync(50);
    expect(recaps(back).at(-1)!.text).toMatch(/drove the goblins/);
    // Somebody who has never sat here is not "coming back".
    const stranger = new FakeSocket();
    r.join(ws(stranger), 'nina', 'token-nina-0123456789', 'Nina');
    await vi.advanceTimersByTimeAsync(50);
    expect(dm.recaps).toEqual(['Chris']);
  });
});
