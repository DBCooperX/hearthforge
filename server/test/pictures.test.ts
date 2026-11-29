// Story illustrations: the Innkeeper's setup and limits, the request each service gets, and the way a picture the
// Dungeon Master asks for reaches the scene card and the players' credit.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { unzipSync, zipSync } from 'fflate';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PICTURE_CONFIG, pictureUsd, type PictureConfig } from '../../shared/illustrations';
import { Credits } from '../src/credits';
import { DM_TOOLS } from '../src/dm/claude';
import { Game } from '../src/game/engine';
import { askPicture, castOf, picturePrompt, pictureState, portraitKey } from '../src/game/pictures';
import { Illustrator, cleanConfig } from '../src/illustrations';
import { Room } from '../src/room';
import type { Store } from '../src/db';
import { ScriptedDM } from '../src/dm/scripted';
import { MemoryStore } from './memoryStore';

const dir = () => mkdtempSync(join(tmpdir(), 'hf-pictures-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function newGame() {
  let seed = 7;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game('pics', rng);
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.addCharacter('p1', 'cleric', 'Mira');
  g.start();
  return g;
}

/** A fetch that records each request and answers like the service would. */
function fakeFetch(answer: (url: string, body: any) => unknown) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, body });
    const out = answer(url, body);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const geminiAnswer = () => ({ candidates: [{ content: { parts: [{ text: 'Here it is.' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] });

function illustrator(config: Partial<PictureConfig>, answer: (url: string, body: any) => unknown = geminiAnswer, keys: Record<string, string> = { GEMINI_API_KEY: 'g-key' }) {
  let now = Date.UTC(2026, 10, 21, 18, 0);
  const f = fakeFetch(answer);
  const ill = new Illustrator(dir(), (k) => keys[k] ?? '', f.fn, () => now);
  ill.action({ do: 'config', config: { ...DEFAULT_PICTURE_CONFIG, on: true, ...config } });
  return { ill, calls: f.calls, later: (min: number) => { now += min * 60_000; } };
}

const job = (table = 't1') => ({ table, tableTitle: 'The Mill', entry: 5, ask: { moment: 'boss' as const, picture: 'A troll bursts through the mill wall in a cloud of flour.', cast: ['Brann: a dwarf man'] } });

describe('the Innkeeper setup', () => {
  it('keeps what is valid and ignores the rest', () => {
    const c = cleanConfig({ provider: 'nope' as never, style: 'woodcut', models: { gemini: 'rm -rf /' } as never, moments: { reveal: false } as never, usd: { 'gemini:gemini-3.1-flash-image': 0.05, 'bad key': 1 } as never }, DEFAULT_PICTURE_CONFIG);
    expect(c.provider).toBe('gemini');
    expect(c.style).toBe('woodcut');
    expect(c.models.gemini).toBe('gemini-3.1-flash-image');
    expect(c.moments).toMatchObject({ boss: true, reveal: false });
    expect(pictureUsd(c, 'gemini', 'gemini-3.1-flash-image')).toBe(0.05);
    expect(Object.keys(c.usd)).toEqual(['gemini:gemini-3.1-flash-image']);
    // Clearing a price goes back to the list price.
    expect(pictureUsd(cleanConfig({ usd: { 'gemini:gemini-3.1-flash-image': null } as never }, c), 'gemini', 'gemini-3.1-flash-image')).toBe(0.067);
  });

  it('is off until the Innkeeper switches it on, and needs a key for the chosen service', () => {
    const off = new Illustrator(dir(), () => 'key');
    expect(off.gate('t1', 'boss')).toBe('off');
    const { ill } = illustrator({ provider: 'fal' });
    expect(ill.gate('t1', 'boss')).toBe('no_key');
    expect(ill.library().keys).toEqual({ gemini: true, fal: false, replicate: false, openai: false });
  });

  it('holds to the moments ticked and the monthly budget, with no limit by count or gap', async () => {
    const { ill } = illustrator({ monthUsd: 0.2 });
    expect(ill.gate('t1', 'opening')).toBe('moment');
    // A first arrival at a new place is on by default, also for a setup saved before that moment existed.
    expect(ill.gate('t1', 'place')).toBeNull();
    expect(ill.gate('t1', 'boss')).toBeNull();
    let billed = 0;
    await ill.paint(job(), (usd) => { billed += usd; });
    expect(billed).toBeCloseTo(0.067);
    // No gap, no daily count: the next picture may follow at once.
    expect(ill.gate('t1', 'boss')).toBeNull();
    await ill.paint(job(), () => {});
    // A third picture would pass the budget of 20 cents.
    expect(ill.gate('t1', 'victory')).toBe('month');
    expect(ill.library().month).toEqual({ count: 2, usd: 0.134 });
  });
});

describe('the services', () => {
  it('asks Gemini with the prompt and, from the second picture on, the earlier pictures of the table', async () => {
    const { ill, calls, later } = illustrator({});
    const first = await ill.paint(job(), () => {});
    expect(first.url).toMatch(/^\/pictures\/[a-f0-9]{18}$/);
    expect(ill.file(first.id)?.mime).toBe('image/png');
    expect(calls[0].url).toContain('/models/gemini-3.1-flash-image:generateContent');
    expect(calls[0].headers['x-goog-api-key']).toBe('g-key');
    expect(calls[0].body.generationConfig).toMatchObject({ responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '3:2' } });
    const parts = calls[0].body.contents[0].parts;
    expect(parts).toHaveLength(1);
    expect(parts[0].text).toContain('black charcoal and graphite');
    expect(parts[0].text).toContain('A troll bursts through the mill wall');
    expect(parts[0].text).toContain('Brann: a dwarf man');
    later(1);
    await ill.paint(job(), () => {});
    expect(calls[1].body.contents[0].parts).toHaveLength(2);
    expect(calls[1].body.contents[0].parts[1].inline_data.mime_type).toBe('image/png');
    expect(calls[1].body.contents[0].parts[0].text).toContain('earlier moments of the same adventure');
    // Another table gets none of them.
    await ill.paint(job('t2'), () => {});
    expect(calls[2].body.contents[0].parts).toHaveLength(1);
  });

  it('asks again without the aspect ratio when an older Gemini model does not know it', async () => {
    let n = 0;
    const { ill, calls } = illustrator({}, () => (n++ === 0 ? new Response('{"error":{"message":"Unknown name \\"imageConfig\\""}}', { status: 400 }) : geminiAnswer()));
    await ill.paint(job(), () => {});
    expect(calls).toHaveLength(2);
    expect(calls[1].body.generationConfig.imageConfig).toBeUndefined();
  });

  it('does not bill a picture the service refused', async () => {
    const { ill } = illustrator({}, () => ({ candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }] }));
    let billed = 0;
    await expect(ill.paint(job(), (usd) => { billed += usd; })).rejects.toMatchObject({ code: 'refused' });
    expect(billed).toBe(0);
    expect(ill.library().error).toContain('IMAGE_SAFETY');
    expect(ill.library().recent).toHaveLength(0);
  });

  it('asks fal.ai and fetches the picture from its link', async () => {
    const { ill, calls } = illustrator({ provider: 'fal' }, (url) => (url.startsWith('https://fal.run/') ? { images: [{ url: 'https://v3.fal.media/files/x.png' }] } : new Response(PNG, { headers: { 'content-type': 'image/png' } })), { FAL_KEY: 'f-key' });
    await ill.paint(job(), () => {});
    expect(calls[0].url).toBe('https://fal.run/fal-ai/flux-2');
    expect(calls[0].headers.authorization).toBe('Key f-key');
    expect(calls[0].body).toMatchObject({ image_size: 'landscape_4_3', num_images: 1 });
    expect(calls[1].url).toBe('https://v3.fal.media/files/x.png');
  });

  it('asks Replicate and waits for the prediction', async () => {
    const { ill, calls } = illustrator({ provider: 'replicate' }, (url) => (url.includes('/predictions') ? { status: 'succeeded', output: 'https://replicate.delivery/x.webp' } : new Response(PNG, { headers: { 'content-type': 'image/webp' } })), { REPLICATE_API_TOKEN: 'r8_x' });
    const p = await ill.paint(job(), () => {});
    expect(calls[0].url).toBe('https://api.replicate.com/v1/models/black-forest-labs/flux-2-pro/predictions');
    expect(calls[0].headers).toMatchObject({ authorization: 'Bearer r8_x', prefer: 'wait=60' });
    expect(calls[0].body.input).toMatchObject({ aspect_ratio: '3:2' });
    expect(ill.file(p.id)?.mime).toBe('image/webp');
  });

  it('asks OpenAI for a new picture, and for an edit once it has earlier ones', async () => {
    const { ill, calls, later } = illustrator({ provider: 'openai' }, () => ({ data: [{ b64_json: PNG.toString('base64') }] }), { OPENAI_API_KEY: 'sk-x' });
    await ill.paint(job(), () => {});
    later(1);
    await ill.paint(job(), () => {});
    expect(calls[0].url).toBe('https://api.openai.com/v1/images/generations');
    expect(calls[0].body).toMatchObject({ model: 'gpt-image-2.5-flare', size: '1536x1024', quality: 'medium' });
    expect(calls[1].url).toBe('https://api.openai.com/v1/images/edits');
    expect(calls[1].body.images[0].image_url).toMatch(/^data:image\/webp;base64,/);
  });

  it('removes a picture when the Innkeeper deletes it', async () => {
    const { ill } = illustrator({});
    const p = await ill.paint(job(), () => {});
    expect(ill.action({ do: 'delete', id: p.id })).toEqual({ removed: { table: 't1', entry: 5 } });
    expect(ill.file(p.id)).toBeNull();
  });
});

describe('the Dungeon Master and the scene card', () => {
  it('paints the first arrival at a new place even when the Dungeon Master does not ask, and says why when it does not', () => {
    const g = newGame();
    const notes: string[] = [];
    const painted: { moment: string; picture: string; cast: number }[] = [];
    let gate: string | null = null;
    g.pictures = { gate: () => gate as never, paint: (_e, ask) => painted.push({ moment: ask.moment, picture: ask.picture, cast: ask.cast.length }), note: (m, o) => notes.push(`${m}:${o}`) };
    const here = g.place()!;
    g.s.phase = 'explore';
    g.newPlace = { id: here.id, name: here.name };
    // The state tells the Dungeon Master to ask.
    expect(pictureState(g)).toContain(`has just arrived at ${here.name} for the first time`);
    // It did not ask: the server does, from the place and the scene.
    g.addScene({ title: 'Arrival', mood: 'calm', text: 'Smoke rises from the chimneys.', actions: [] });
    expect(painted).toHaveLength(1);
    expect(painted[0]).toMatchObject({ moment: 'place', cast: 0 });
    expect(painted[0].picture).toContain(here.name);
    expect(g.newPlace).toBeNull();
    expect(notes).toContain('place:made_by_server');
    // A revisit gets nothing, and the next scene says the Dungeon Master simply did not ask.
    g.addScene({ title: 'Later', mood: 'calm', text: 'Nothing happens.', actions: [] });
    expect(painted).toHaveLength(1);
    expect(notes[notes.length - 1]).toBe('none:dm_skipped');
    expect(askPicture(g, { moment: 'place', picture: 'A village at dusk, smoke from chimneys.' })).toMatchObject({ painted: false });
    expect(notes).toContain('place:not_first_arrival');
    // A limit shows as the reason.
    gate = 'gap';
    g.addScene({ title: 'Still later', mood: 'calm', text: 'More nothing.', actions: [] });
    expect(notes[notes.length - 1]).toBe('none:gap');
  });

  it('offers illustrate as a small tool without a strict schema', () => {
    const tool = DM_TOOLS.find((t) => t.name === 'illustrate') as { strict?: boolean; input_schema: { properties: Record<string, { type: string }> } };
    expect(tool).toBeTruthy();
    expect(tool.strict).toBeUndefined();
    expect(Object.values(tool.input_schema.properties).every((p) => p.type === 'string')).toBe(true);
  });

  it('describes the heroes and people by their fixed looks', () => {
    const g = newGame();
    const cast = castOf(g, ['Brann', 'nobody', 'mira']);
    expect(cast).toHaveLength(2);
    expect(cast[0]).toMatch(/^Brann: a \w+ (man|woman|person), fighter, .* skin, /);
    expect(picturePrompt('Ink.', { picture: 'A duel.', cast }, { where: 'The mill', time: 'night', refs: 0 })).toContain('Place: The mill, night.');
  });

  it('paints only what the server allows, and puts the picture on the scene of the same reply', () => {
    const g = newGame();
    expect(askPicture(g, { moment: 'boss', picture: 'A troll bursts through the wall.' })).toMatchObject({ painted: false });
    const painted: { entry: number; moment: string; cast: number }[] = [];
    let gate: string | null = 'moment';
    g.pictures = { gate: () => gate as never, paint: (entry, ask) => painted.push({ entry, moment: ask.moment, cast: ask.cast.length }) };
    expect(() => askPicture(g, { moment: 'selfie', picture: 'A troll bursts through the wall.' })).toThrow(/moment must be one of/);
    expect(askPicture(g, { moment: 'reveal', picture: 'A troll bursts through the wall.' })).toMatchObject({ painted: false, reason: expect.stringContaining('does not get a picture') });
    expect(pictureState(g)).toBe('Illustrations: none available right now.');
    gate = null;
    expect(pictureState(g)).toContain('boss, victory, reveal');
    expect(askPicture(g, { moment: 'BOSS', picture: 'A troll bursts through the wall.', who: '' })).toMatchObject({ painted: true });
    expect(askPicture(g, { moment: 'boss', picture: 'And a second one, please.' })).toMatchObject({ painted: false });
    g.addScene({ title: 'The wall gives way', mood: 'danger', text: 'Stone and flour fly.', actions: [] });
    const entry = g.s.log[g.s.log.length - 1];
    expect(entry.scene?.painting).toBe(true);
    expect(painted).toEqual([{ entry: entry.id, moment: 'boss', cast: 2 }]);
    expect(g.setPicture(entry.id, 'abc')).toBe(true);
    expect(entry.scene).toMatchObject({ imageId: 'abc' });
    expect(entry.scene?.painting).toBeUndefined();
    // The next scene has no picture.
    g.addScene({ title: 'After', mood: 'calm', text: 'Quiet.', actions: [] });
    expect(g.s.log[g.s.log.length - 1].scene?.painting).toBeUndefined();
  });
});

describe('credits', () => {
  it('books pictures as their own kind of cost', () => {
    const c = new Credits(dir());
    c.setConfig({ currency: 'CHF', rate: 0.8 });
    c.charge(['acc_mira', 'acc_jonas'], 0.1, 'images');
    const row = c.report([{ id: 'acc_mira', username: 'Mira', role: 'player' }]).rows[0];
    expect(row.spentImages).toBeCloseTo(0.04);
    expect(row.spent).toBeCloseTo(0.04);
    expect(row.last30).toBeCloseTo(0.04);
  });
});

it('keeps pictures in their own folder', async () => {
  const d = dir();
  const ill = new Illustrator(d, () => 'k', fakeFetch(geminiAnswer).fn);
  ill.action({ do: 'config', config: { on: true } });
  await ill.paint(job(), () => {});
  expect(readdirSync(d).sort()).toEqual(expect.arrayContaining(['config.json', 'index.json']));
  expect(readdirSync(d).some((f) => f.endsWith('.png'))).toBe(true);
});

describe('hero portraits', () => {
  it('paints each hero once per look, square and in the shared portrait style, with no count limit', async () => {
    const g = newGame();
    const brann = g.s.characters[0];
    const { ill, calls } = illustrator({});
    expect(ill.portraitGate('pics', brann)).toBeNull();
    let billed = 0;
    const p = await ill.paintPortrait({ table: 'pics', tableTitle: 'Pics', account: 'acc_mira', hero: brann }, (usd) => { billed += usd; });
    expect(billed).toBeCloseTo(0.067);
    expect(p.key).toBe(portraitKey(brann));
    expect(p.moment).toBe('portrait');
    expect(calls[0].body.generationConfig.imageConfig.aspectRatio).toBe('1:1');
    const prompt = calls[0].body.contents[0].parts[0].text as string;
    expect(prompt).toContain('Painted fantasy character portrait');
    expect(prompt).toMatch(/Brann: a \w+ (man|woman|person), fighter/);
    expect(calls[0].body.contents[0].parts).toHaveLength(1);
    brann.portraitId = p.id; brann.portraitKey = p.key;
    expect(ill.portraitGate('pics', brann)).toBe('done');
    // A new look asks again, however many portraits the player has had today.
    brann.look = { ...brann.look, hairColor: brann.look.hairColor === 'white' ? 'black' : 'white' };
    expect(ill.portraitGate('pics', brann)).toBeNull();
    await ill.paintPortrait({ table: 'pics', tableTitle: 'Pics', account: 'acc_mira', hero: brann }, () => {});
    brann.look = { ...brann.look, beard: brann.look.beard === 'none' ? 'long' : 'none' };
    expect(ill.portraitGate('pics', brann)).toBeNull();
    expect(ill.portraitGate('pics', g.s.characters[1])).toBeNull();
    // Portraits do not count against the scene pictures of the table.
    expect(ill.gate('pics', 'boss')).toBeNull();
    ill.action({ do: 'config', config: { portraits: false } });
    expect(ill.portraitGate('pics', brann)).toBe('portraits');
  });

  it('keeps two heroes of the same name at different tables apart', async () => {
    // Hero ids (pc1 ...) start over at every table, so the same id and name turn up at table A and at table B.
    const a = newGame().s.characters[0], b = newGame().s.characters[0];
    expect(b.id).toBe(a.id);
    expect(b.name).toBe(a.name);
    const { ill } = illustrator({});
    const pa = await ill.paintPortrait({ table: 'table-a', tableTitle: 'A', account: 'acc_mira', hero: a }, () => {});
    a.portraitId = pa.id; a.portraitKey = pa.key;
    // The other table's hero is not "done" and not "busy": it gets its own portrait, with its own file.
    expect(ill.portraitGate('table-b', b)).toBeNull();
    const pb = await ill.paintPortrait({ table: 'table-b', tableTitle: 'B', account: 'acc_jonas', hero: b }, () => {});
    expect(pb.id).not.toBe(pa.id);
    expect(ill.info(pa.id)?.table).toBe('table-a');
    expect(ill.info(pb.id)?.table).toBe('table-b');
    // A refusal at one table does not stop the same id and look at the other.
    const { ill: refused } = illustrator({}, () => new Response('{"error":"blocked"}', { status: 400 }));
    const c = newGame().s.characters[0], d = newGame().s.characters[0];
    await expect(refused.paintPortrait({ table: 'table-a', tableTitle: 'A', account: 'acc_mira', hero: c }, () => {})).rejects.toMatchObject({ code: 'refused' });
    expect(refused.portraitGate('table-a', c)).toBe('busy');
    expect(refused.portraitGate('table-b', d)).toBeNull();
  });

  it('does not pay twice for a portrait the service refused', async () => {
    const g = newGame();
    const { ill } = illustrator({}, () => new Response('{"error":"blocked"}', { status: 400 }));
    await expect(ill.paintPortrait({ table: 'pics', tableTitle: 'Pics', account: 'acc_mira', hero: g.s.characters[0] }, () => {})).rejects.toMatchObject({ code: 'refused' });
    expect(ill.portraitGate('pics', g.s.characters[0])).toBe('busy');
  });

  it('passes the portraits of the heroes in a scene along first', async () => {
    const g = newGame();
    const { ill, calls, later } = illustrator({});
    const p = await ill.paintPortrait({ table: 'pics', tableTitle: 'Pics', account: 'acc_mira', hero: g.s.characters[0] }, () => {});
    g.s.characters[0].portraitId = p.id;
    g.pictures = { gate: () => null, paint: () => {} };
    askPicture(g, { moment: 'boss', picture: 'Brann holds the bridge against the troll.', who: 'Brann' });
    expect(g.pictureAsk?.portraits).toEqual([p.id]);
    later(1);
    await ill.paint({ table: 'pics', tableTitle: 'Pics', entry: 1, ask: g.pictureAsk! }, () => {});
    const parts = calls[1].body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[0].text).toContain("the heroes' portraits");
    expect(calls[1].body.generationConfig.imageConfig.aspectRatio).toBe('3:2');
  });
});

it('asks for a portrait of each hero whose look has none, from the room', () => {
  const asked: string[] = [];
  const room = new Room('t', new ScriptedDM(), new MemoryStore() as unknown as Store, {}, { pictures: { gate: () => null, paint: () => {}, portrait: (_r, hero) => asked.push(hero.name) } });
  room.game.upsertPlayer('acc_mira', 'Mira', true);
  room.game.addCharacter('acc_mira', 'wizard', 'Ilse');
  room.flush();
  expect(asked).toEqual(['Ilse']);
  const ilse = room.game.s.characters[0];
  ilse.portraitId = 'a1b2c3d4e5f6a7b8c9'; ilse.portraitKey = portraitKey(ilse);
  room.flush();
  expect(asked).toEqual(['Ilse']);
});

describe('keeping a copy of the pictures', () => {
  // A PNG header with a size, enough to pass for a picture.
  const png = (n: number) => { const b = Buffer.alloc(40); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(8, 16); b.writeUInt32BE(8, 20); b.writeUInt8(n, 39); return b; };

  it('puts every picture in one zip and brings them back, skipping the ones that are there', async () => {
    const answers = [png(1), png(2)];
    const { ill } = illustrator({}, () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: answers.shift()!.toString('base64') } }] } }] }));
    const a = await ill.paint(job('t1'), () => {});
    const b = await ill.paint(job('t2'), () => {});
    // archive() writes to a response; collect what it writes.
    const chunks: Buffer[] = [];
    const res = { writeHead: () => {}, write: (c: Uint8Array) => { chunks.push(Buffer.from(c)); return true; }, end: () => {}, destroy: () => {} };
    await new Promise<void>((done) => { res.end = () => done(); ill.archive(res as never); });
    const files = unzipSync(new Uint8Array(Buffer.concat(chunks)));
    expect(Object.keys(files).sort()).toEqual(['pictures.json', `pictures/${a.id}.png`, `pictures/${b.id}.png`].sort());
    const zip = Buffer.concat(chunks);

    // A new, empty server takes them all, and a second restore adds nothing.
    const fresh = new Illustrator(dir(), () => '', fakeFetch(() => ({})).fn);
    expect(fresh.restoreZip(new Uint8Array(zip))).toEqual({ added: 2, skipped: 0 });
    expect(fresh.info(a.id)).toMatchObject({ table: 't1', caption: a.caption });
    expect(readFileSync(fresh.file(b.id)!.path)).toEqual(png(2));
    expect(fresh.restoreZip(new Uint8Array(zip))).toEqual({ added: 0, skipped: 2 });

    // Rubbish is refused, and so are names and files that are not ours.
    expect(() => fresh.restoreZip(new Uint8Array([1, 2, 3]))).toThrow();
    const evil = zipSync({ 'pictures.json': new TextEncoder().encode(JSON.stringify({ format: 'hearthforge-pictures', pictures: [{ id: 'c'.repeat(18), file: '../../x.png', mime: 'image/png', provider: 'gemini' }, { id: 'd'.repeat(18), file: `${'d'.repeat(18)}.png`, mime: 'image/png', provider: 'gemini' }] })), [`pictures/${'d'.repeat(18)}.png`]: new TextEncoder().encode('not a picture') });
    expect(new Illustrator(dir(), () => '', fakeFetch(() => ({})).fn).restoreZip(evil)).toEqual({ added: 0, skipped: 2 });
  });

  it('takes the list back from a backup when the files are in the folder', async () => {
    const folder = dir();
    const answer = () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png(3).toString('base64') } }] } }] });
    const ill = new Illustrator(folder, (k) => (k === 'GEMINI_API_KEY' ? 'g' : ''), fakeFetch(answer).fn);
    const a = await ill.paint(job(), () => {});
    const saved = JSON.parse(JSON.stringify(ill.exportable()));
    expect(ill.mediaFiles().map((f) => f.rel)).toEqual([`pictures/${a.id}.png`]);
    expect(ill.mediaTarget(`${a.id}.png`)).toBe(join(folder, `${a.id}.png`));
    expect(ill.mediaTarget('../../etc/passwd')).toBeNull();
    // The index is lost, the file stays: the list brings the picture back.
    const again = new Illustrator(dir(), () => '', fakeFetch(answer).fn);
    expect(again.restoreList(saved, false)).toBe(0);          // no file in this folder: nothing to show
    writeFileSync(again.mediaTarget(`${a.id}.png`)!, png(3));
    expect(again.restoreList(saved, true)).toBe(1);
    expect(again.info(a.id)?.table).toBe('t1');
  });
});
