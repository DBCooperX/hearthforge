import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BIOMES, buildBattleMap } from '../../shared/battlemap';
import { mulberry32 } from '../../shared/start';
import { BOARD_LAYERS, BOARD_SUBJECTS, BOARD_THINGS, groundSheetPrompt, parseBoardSubject, thingsSheetPrompt } from '../../shared/groundLibrary';
import { IconError, IconLibrary, type IconPainter } from '../src/iconLibrary';

function png(w: number, h: number, salt = 0) {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  b.writeUInt32BE(salt, 40);
  return b;
}
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function make(noKey = false) {
  const dir = mkdtempSync(join(tmpdir(), 'hf-boards-'));
  dirs.push(dir);
  const prompts: string[] = [];
  let n = 0, boards = 0, icons = 0;
  const painter: IconPainter = { label: 'gemini test', usd: 0.067, paint: async (prompt) => { prompts.push(prompt); return { data: png(1024, 1024, ++n), mime: 'image/png' }; } };
  const lib = new IconLibrary(dir, { painter: () => (noKey ? null : painter), onChange: () => { icons++; }, onBoardChange: () => { boards++; } });
  return { lib, dir, prompts, changes: () => ({ boards, icons }) };
}

describe('painted battle boards', () => {
  it('has a texture for every kind of ground and a picture for everything that stands on each map', () => {
    const layerOf: Record<string, string> = { '.': 'ground', ',': 'rough', '=': 'deck', '~': 'water', W: 'water', '#': 'wall' };
    const thingOf: Record<string, string> = { T: 'tree', o: 'rock', t: 'prop' };
    for (const biome of BIOMES) {
      const seen = new Set<string>();
      for (let s = 1; s < 30; s++) for (const row of buildBattleMap(biome, mulberry32(s))) for (const ch of row) seen.add(ch);
      for (const ch of seen) {
        if (layerOf[ch]) expect(BOARD_LAYERS[biome], `${biome} ${ch}`).toContain(layerOf[ch]);
        if (thingOf[ch]) expect(BOARD_THINGS[biome], `${biome} ${ch}`).toContain(thingOf[ch]);
      }
      expect(BOARD_LAYERS[biome].length).toBeLessThanOrEqual(4);
      expect([0, 4]).toContain(BOARD_THINGS[biome].length);
    }
  });

  it('asks for seamless textures from above, and upright things on magenta', () => {
    const g = groundSheetPrompt('cave');
    expect(g).toMatch(/2 by 2/);
    expect(g).toMatch(/top left: .+top right: .+bottom left: .+bottom right: /);
    expect(g).toMatch(/seamless/);
    expect(g).toMatch(/No text/);
    expect(groundSheetPrompt('tavern')).toMatch(/remaining quarters/);
    const t = thingsSheetPrompt('forest', 'snowy');
    expect(t).toMatch(/upright/);
    expect(t).toMatch(/magenta/);
    expect(t).toMatch(/snowy/);
    expect(parseBoardSubject('board:forest:things')).toEqual({ biome: 'forest', part: 'things' });
    expect(parseBoardSubject('board:moon:ground')).toBeNull();
    expect(BOARD_SUBJECTS).not.toContain('board:dungeon:things');
  });

  it('paints the missing sheets once, hands them out by layer and thing, and repaints on request', async () => {
    const { lib, prompts, changes } = make();
    expect(lib.boardView().missing).toBe(BOARD_SUBJECTS.length);
    expect(lib.makeBoards()).toBe(BOARD_SUBJECTS.length);
    await lib.whenIdle();
    expect(prompts.length).toBe(BOARD_SUBJECTS.length);
    expect(changes()).toEqual({ boards: BOARD_SUBJECTS.length, icons: 0 });
    expect(lib.boardView().missing).toBe(0);
    expect(lib.makeBoards()).toBe(0);
    const refs = lib.boardRefs();
    expect(Object.keys(refs.cave!.layers!)).toEqual(['ground', 'rough', 'water', 'wall']);
    expect(refs.cave!.layers!.wall!.rect).toEqual({ x: 512, y: 512, w: 512, h: 512 });
    expect(refs.forest!.things!.tree!.length).toBe(3);
    expect(refs.forest!.things!.rock!.length).toBe(1);
    expect(refs.dungeon!.things).toBeUndefined();
    // Icons are not touched.
    expect(lib.view().missing).toBe(lib.view().icons.length);
    const before = refs.forest!.things!.tree![0].src;
    lib.repaintBoard('forest', 'things', 'birches');
    expect(() => lib.repaintBoard('forest', 'things', '')).toThrow(IconError);
    await lib.whenIdle();
    expect(prompts.at(-1)).toMatch(/birches/);
    expect(lib.boardRefs().forest!.things!.tree![0].src).not.toBe(before);
    lib.setBoardEnabled('forest', false);
    expect(lib.boardRefs().forest).toBeUndefined();
    expect(lib.boardView().places.find((p) => p.biome === 'forest')!.disabled).toBe(true);
    expect(() => lib.repaintBoard('moon', 'ground', '')).toThrow(IconError);
  });

  it('keeps its boards through a backup list', async () => {
    const a = make();
    a.lib.makeBoards();
    await a.lib.whenIdle();
    const b = new IconLibrary(a.dir, { painter: () => null });
    expect(b.boardView().missing).toBe(0);
    expect(() => b.makeBoards()).toThrow(IconError);
  });
});
