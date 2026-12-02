// Standing walls for the 2.5D battle view: which squares stand up as blocks, how tall, and which of their sides the
// camera can see. Pure, so it can be tested without a canvas. Everything is read from the map's wall squares ('#'), so
// every board of every kind of place gets its walls standing without any per-map work.
import type { Biome } from '../../../shared/battlemap';

/** How a kind of place builds its walls: dressed stone, bare rock, timber-framed houses or plank walls. */
export type WallFace = 'brick' | 'rock' | 'timber' | 'plank';

interface WallStyle {
  face: WallFace;
  /** Height in squares, and how much it may vary from square to square. */
  h: number;
  vary: number;
}

/** A hero miniature stands about 1.75 squares tall: walls stay a little lower, like a cut-away model, so the fight stays in view. */
const STYLES: Partial<Record<Biome, WallStyle>> = {
  dungeon: { face: 'brick', h: 0.95, vary: 0.04 },
  ruin: { face: 'brick', h: 0.68, vary: 0.3 },
  cave: { face: 'rock', h: 1.0, vary: 0.22 },
  mountains: { face: 'rock', h: 1.05, vary: 0.22 },
  town: { face: 'timber', h: 1.3, vary: 0.06 },
  tavern: { face: 'plank', h: 1.0, vary: 0 },
};
const OUTDOOR: WallStyle = { face: 'rock', h: 0.9, vary: 0.2 };

export const wallStyle = (biome: Biome): WallStyle => STYLES[biome] ?? OUTDOOR;

/** The near edge of the board: a full wall there would stand between the player and the fight, so it is a low rim. */
export const NEAR_RIM = 0.22;

export interface WallBlock {
  x: number;
  y: number;
  /** Height in squares. */
  h: number;
  /** A lone wall square inside the room stands as a pillar: a little slimmer than its square. */
  inset: number;
  pillar: boolean;
}

const isWall = (rows: string[], x: number, y: number) => rows[y]?.[x] === '#';

/** A stable number from 0 to 1 for a square, so the same map always stands the same way. */
export function hash01(x: number, y: number, salt = 0): number {
  let h = Math.imul(x * 73856093 ^ y * 19349663 ^ salt * 83492791, 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return (h % 10000) / 10000;
}

/** Every wall square of the map as a standing block. */
export function wallBlocks(rows: string[], biome: Biome): WallBlock[] {
  const H = rows.length, W = rows[0]?.length ?? 0;
  const st = wallStyle(biome);
  const out: WallBlock[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isWall(rows, x, y)) continue;
    const border = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    const pillar = !border && !isWall(rows, x - 1, y) && !isWall(rows, x + 1, y) && !isWall(rows, x, y - 1) && !isWall(rows, x, y + 1);
    let h = st.h + (hash01(x, y) * 2 - 1) * st.vary;
    if (pillar) h = Math.max(h, st.h) * 1.05;
    if (y === H - 1) h = NEAR_RIM;
    out.push({ x, y, h, inset: pillar ? 0.16 : 0, pillar });
  }
  return out;
}

export interface Faces { south: boolean; east: boolean; west: boolean }

/**
 * The sides of a block the camera sees. The camera looks from the near edge of the board, so the far (north) side is
 * always hidden; east and west show when the camera is past that side. A side against an equally tall wall is never drawn.
 * `camX` is the camera's position across the map, in squares.
 */
export function visibleFaces(rows: string[], b: WallBlock, camX: number, heightAt?: (x: number, y: number) => number): Faces {
  // A side shows over open ground, and over a lower neighbouring wall (a house above the board's low rim, a broken ruin).
  const open = (x: number, y: number) => b.pillar || !isWall(rows, x, y) || (!!heightAt && heightAt(x, y) < b.h - 0.04);
  return {
    south: open(b.x, b.y + 1),
    east: open(b.x + 1, b.y) && b.x + 1 - b.inset < camX,
    west: open(b.x - 1, b.y) && b.x + b.inset > camX,
  };
}

/** Where a light hung on a wall sits: on the side facing the open ground, at this height (squares). Null for a light on the floor. */
export function sconceSpot(rows: string[], x: number, y: number, wallH: number): { x: number; y: number; h: number; side: 'south' | 'east' | 'west' | 'top' } | null {
  if (!isWall(rows, x, y)) return null;
  const free = (dx: number, dy: number) => { const c = rows[y + dy]?.[x + dx]; return c !== undefined && c !== '#'; };
  const h = Math.max(0.3, wallH * 0.68);
  if (free(0, 1)) return { x: x + 0.5, y: y + 1.02, h, side: 'south' };
  if (free(1, 0)) return { x: x + 1.02, y: y + 0.5, h, side: 'east' };
  if (free(-1, 0)) return { x: x - 0.02, y: y + 0.5, h, side: 'west' };
  // Facing away from the camera: the flame shows over the top of the wall.
  return { x: x + 0.5, y: y + 0.5, h: wallH + 0.08, side: 'top' };
}
