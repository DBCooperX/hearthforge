import { describe, expect, it } from 'vitest';
import { BIOMES } from '../../../shared/battlemap';
import { NEAR_RIM, sconceSpot, visibleFaces, wallBlocks } from './wallShapes';
import { softShade, warmth } from './boardLight';

const ROOM = [
  '#######',
  '#.....#',
  '#..#..#',
  '#.##..#',
  '#.....#',
  '#######',
];

describe('standing walls', () => {
  it('stands every wall square up, on every kind of board', () => {
    for (const biome of BIOMES) {
      const blocks = wallBlocks(ROOM, biome);
      expect(blocks.length).toBe(ROOM.join('').split('#').length - 1);
      for (const b of blocks) expect(b.h).toBeGreaterThan(0);
    }
  });

  it('keeps the near edge a low rim so it never hides the fight', () => {
    const blocks = wallBlocks(ROOM, 'dungeon');
    for (const b of blocks.filter((k) => k.y === ROOM.length - 1)) expect(b.h).toBe(NEAR_RIM);
    for (const b of blocks.filter((k) => k.y === 0)) expect(b.h).toBeGreaterThan(0.8);
  });

  it('is the same every time for the same map', () => {
    expect(wallBlocks(ROOM, 'ruin')).toEqual(wallBlocks(ROOM, 'ruin'));
  });

  it('stands a lone wall square as a slimmer pillar, a wall run as blocks', () => {
    const lone = ['#####', '#...#', '#.#.#', '#...#', '#####'];
    const pillar = wallBlocks(lone, 'dungeon').find((b) => b.x === 2 && b.y === 2)!;
    expect(pillar.pillar).toBe(true);
    expect(pillar.inset).toBeGreaterThan(0);
    const run = wallBlocks(ROOM, 'dungeon').find((b) => b.x === 3 && b.y === 2)!;
    expect(run.pillar).toBe(false);
    expect(run.inset).toBe(0);
  });

  it('town houses stand taller than dungeon walls, ruins lower', () => {
    const avg = (biome: 'town' | 'dungeon' | 'ruin') => { const b = wallBlocks(ROOM, biome).filter((k) => k.y === 0); return b.reduce((s, k) => s + k.h, 0) / b.length; };
    expect(avg('town')).toBeGreaterThan(avg('dungeon'));
    expect(avg('ruin')).toBeLessThan(avg('dungeon'));
  });

  it('shows the side facing the camera and hides sides against other walls', () => {
    const blocks = wallBlocks(ROOM, 'dungeon');
    const at = (x: number, y: number) => blocks.find((b) => b.x === x && b.y === y)!;
    // The square at (3,2) has a wall below it: no front side. (2,3) has open floor below: front side shows.
    expect(visibleFaces(ROOM, at(3, 2), 3.5).south).toBe(false);
    expect(visibleFaces(ROOM, at(2, 3), 3.5).south).toBe(true);
    // Camera to the right: the right side of (3,2) shows, its left side does not; camera to the left: the other way.
    expect(visibleFaces(ROOM, at(3, 2), 6)).toMatchObject({ east: true, west: false });
    expect(visibleFaces(ROOM, at(3, 2), 1)).toMatchObject({ east: false, west: true });
    // A side against another wall square is never drawn: (2,3) has a wall to its right.
    expect(visibleFaces(ROOM, at(2, 3), 6).east).toBe(false);
  });

  it('shows the side of a wall that stands over a lower one, like a house above the low near rim', () => {
    const house = wallBlocks(ROOM, 'town').find((b) => b.x === 3 && b.y === 2)!;
    // Below it (3,3) is wall too: hidden when as tall, shown when that wall is lower.
    expect(visibleFaces(ROOM, house, 3.5, () => house.h).south).toBe(false);
    expect(visibleFaces(ROOM, house, 3.5, () => 0.22).south).toBe(true);
  });

  it('hangs a wall torch on the side that faces the room', () => {
    expect(sconceSpot(ROOM, 3, 0, 1)).toMatchObject({ side: 'south', x: 3.5 });
    expect(sconceSpot(ROOM, 0, 2, 1)).toMatchObject({ side: 'east' });
    expect(sconceSpot(ROOM, 6, 2, 1)).toMatchObject({ side: 'west' });
    // On the near rim the room is behind the wall: the flame shows over its top.
    expect(sconceSpot(ROOM, 1, 5, NEAR_RIM)!.side).toBe('top');
    expect(sconceSpot(ROOM, 1, 5, NEAR_RIM)!.h).toBeGreaterThan(NEAR_RIM);
    expect(sconceSpot(ROOM, 2, 1, 1)).toBeNull();
  });
});

describe('board light', () => {
  it('keeps each square as dark as it is in its middle, with soft edges between', () => {
    const W = 6, H = 3, sub = 4;
    // Left half dark, right half lit.
    const alpha = Array.from({ length: W * H }, (_, i) => (i % W < 3 ? 0.7 : 0));
    const { data, w } = softShade(alpha, [], W, H, sub);
    const a = (x: number, y: number) => data[(y * w + x) * 4 + 3] / 255;
    const mid = Math.floor(sub / 2), row = sub + mid;
    expect(a(0 * sub + mid, row)).toBeCloseTo(0.7, 1);
    expect(a(5 * sub + mid, row)).toBeCloseTo(0, 1);
    // At the edge the dark fades out instead of stopping at a hard line.
    const edge = a(3 * sub - 1, row), after = a(3 * sub, row);
    expect(edge).toBeGreaterThan(0.05);
    expect(edge).toBeLessThan(0.7);
    expect(after).toBeGreaterThan(0.05);
  });

  it('shows what only darkvision sees in grey, true darkness near black', () => {
    const { data } = softShade([0.7, 0.4], [false, true], 2, 1, 4);
    // Middle of each square: blue channel is higher for the darkvision grey.
    const blue = (x: number) => data[(1 * 8 + x) * 4 + 2];
    expect(blue(6)).toBeGreaterThan(blue(1));
  });

  it('warms most at the flame and not at all past its reach', () => {
    expect(warmth(0, 4)).toBe(1);
    expect(warmth(2, 4)).toBeGreaterThan(0);
    expect(warmth(2, 4)).toBeLessThan(1);
    expect(warmth(4, 4)).toBe(0);
    expect(warmth(9, 4)).toBe(0);
  });
});
