import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Game } from '../src/game/engine';
import { campBackdrop } from '../../shared/camp';
import { REST_PLACES, REST_SUBJECTS, parseRestSubject, restLightAt, restPlaceOf, restScenePrompt, restSubject } from '../../shared/restScenes';
import { IconLibrary, type IconPainter } from '../src/iconLibrary';
import { hasTranslation } from '../../shared/i18n';

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function game() {
  const g = new Game('rest', seeded(5));
  g.upsertPlayer('p1', 'T', true);
  g.addCharacter('p1', 'fighter', ''); g.addCharacter('p1', 'rogue', '');
  g.start(); g.takeBeats();
  if (g.s.setting) g.s.setting.campaign = undefined;
  (g as unknown as { rng: () => number }).rng = () => 0.9;
  g.s.lastLongRest = -99999;
  return g;
}
const lastCamp = (g: Game) => g.s.log.filter((l) => l.event?.camp).pop()?.event?.camp;

function png(w: number, h: number, salt = 0) {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  b.writeUInt32BE(salt, 40);
  return b;
}
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('rest scenes', () => {
  it('has a backdrop for every place a party can rest, day and night outdoors, one indoors', () => {
    expect(REST_PLACES).not.toContain('town');
    for (const id of REST_SUBJECTS) expect(parseRestSubject(id), id).toBeTruthy();
    expect(REST_SUBJECTS).toContain('rest:forest:day');
    expect(REST_SUBJECTS).toContain('rest:forest:night');
    expect(REST_SUBJECTS).toContain('rest:tavern:night');
    expect(REST_SUBJECTS).not.toContain('rest:tavern:day');
    expect(parseRestSubject('rest:tavern:day')).toBeNull();
    expect(parseRestSubject('rest:town:night')).toBeNull();
    // Indoors the hour does not matter; a town is always the inn.
    expect(restSubject('cave', 'day')).toBe('rest:cave:night');
    expect(restPlaceOf('town', false)).toBe('tavern');
    expect(restPlaceOf('forest', true)).toBe('tavern');
    expect(restLightAt('forest', 12 * 60)).toBe('day');
    expect(restLightAt('forest', 22 * 60)).toBe('night');
    expect(restLightAt('forest', 24 * 60 + 5 * 60)).toBe('night');
  });

  it('asks for an empty place with the fire where the figures stand round it', () => {
    const p = restScenePrompt('forest', 'night', 'more fog');
    expect(p).toMatch(/Nobody is in the picture/);
    expect(p).toMatch(/two thirds of the way down/);
    expect(p).toMatch(/more fog/);
    expect(restScenePrompt('tavern', 'night')).toMatch(/hearth/);
    expect(restScenePrompt('plains', 'day')).toMatch(/It is day/);
  });

  it('gives every rest a scene: long in the wild with watches, in town by the hearth, short ones too', () => {
    const g = game();
    // Town: the inn room, no watches.
    g.longRest();
    let camp = lastCamp(g)!;
    expect(camp.spot).toBe('tavern');
    expect(camp.rest).toBe('long');
    expect(camp.watch).toEqual([]);
    expect(camp.around.map((p) => p.id)).toEqual(g.s.characters.map((c) => c.id));
    g.shortRest();
    camp = lastCamp(g)!;
    expect(camp.rest).toBe('short');
    expect(camp.watch).toEqual([]);
    // In the wild: the kind of place round it, with watches.
    g.s.world!.placeId = null;
    g.s.lastLongRest = -99999;
    g.longRest([g.s.characters[1].id]);
    camp = lastCamp(g)!;
    expect(camp.spot).not.toBe('tavern');
    expect(camp.watch.map((w) => w.heroId)).toEqual([g.s.characters[1].id]);
    expect(REST_SUBJECTS).toContain(campBackdrop(camp));
  });

  it('a story rest keeps the hour the party sat down', () => {
    const g = game();
    g.s.world!.placeId = null;
    const at = g.world.minutes;
    g.storyRest('short');
    expect(lastCamp(g)!.minutes).toBe(at);
    expect(lastCamp(g)!.rest).toBe('short');
  });

  it('a scene kept before this change still shows: a camp in the open', () => {
    expect(campBackdrop({ minutes: 23 * 60 })).toBe('rest:camp:night');
  });

  it('paints a backdrop wide, once, billed to the table, and lists it for the Innkeeper', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-rests-'));
    dirs.push(dir);
    const shapes: (string | undefined)[] = [];
    const costs: { usd: number; table?: string }[] = [];
    let changes = 0;
    const painter: IconPainter = { label: 'gemini test', usd: 0.067, paint: async (_p, shape) => { shapes.push(shape); return { data: png(1536, 1024, shapes.length), mime: 'image/png' }; } };
    const lib = new IconLibrary(dir, { painter: () => painter, onCost: (usd, payer) => costs.push({ usd, table: payer.table }), onRestChange: () => { changes++; } });
    expect(lib.restWanted('rest:forest:night')).toBe(true);
    expect(lib.restWanted('rest:nowhere:night')).toBe(false);
    lib.paintRest('rest:forest:night', '', { table: 't1' });
    expect(lib.restWanted('rest:forest:night')).toBe(false);
    await lib.whenIdle();
    expect(shapes).toEqual(['wide']);
    expect(costs).toEqual([{ usd: 0.067, table: 't1' }]);
    expect(changes).toBe(1);
    expect(lib.restRefs()['rest:forest:night']).toMatch(/^\/icons\//);
    expect(lib.restWanted('rest:forest:night')).toBe(false);
    const v = lib.restView();
    expect(v.missing).toBe(REST_SUBJECTS.length - 1);
    lib.setRestEnabled('rest:forest:night', false);
    expect(lib.restRefs()['rest:forest:night']).toBeUndefined();
    // Reload: kept.
    const again = new IconLibrary(dir, { painter: () => painter });
    expect(again.restView().scenes.find((s) => s.subject === 'rest:forest:night')?.src).toBeTruthy();
  });

  it('does not ask again for a backdrop that failed, until the Innkeeper paints it by hand', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-rests-'));
    dirs.push(dir);
    const painter: IconPainter = { label: 'x', usd: 0.05, paint: async () => { throw new Error('refused'); } };
    const lib = new IconLibrary(dir, { painter: () => painter });
    lib.paintRest('rest:cave:night', '', { table: 't' });
    await lib.whenIdle();
    expect(lib.restWanted('rest:cave:night')).toBe(false);
    expect(lib.restView().scenes.find((s) => s.subject === 'rest:cave:night')?.error).toMatch(/refused/);
  });

  it('has German for every new word on the screen', () => {
    for (const k of ['By the hearth', 'Move on', 'Say something at the fire…', 'Rest scenes', 'Rest scene', 'In daylight', 'At night', 'Indoors', 'The story moves on', 'Back to the story', 'Paint rest scenes']) expect(hasTranslation('de', k), k).toBe(true);
  });
});
