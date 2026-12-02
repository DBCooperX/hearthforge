// The painted battle ground's own art: per kind of place, a few ground textures (open ground, rough ground, paths or
// floors, water, wall tops) and painted things that stand on the board (trees, boulders, crates and tables), upright
// like the miniatures, on a flat key colour that the browser takes out. Painted once on the server and shared by every
// table (see shared/groundLibrary.ts). While a kind of place has none yet, the board is painted in the browser as before.

import { MAGENTA, keyOut } from './chromaKey';
import type { Biome } from '../../../shared/battlemap';
import type { BoardPicture, BoardSet, GroundLayer, GroundThing } from '../../../shared/groundLibrary';

export type { GroundLayer, GroundThing };

export interface GroundArt {
  layers: Partial<Record<GroundLayer, HTMLCanvasElement>>;
  things: Partial<Record<GroundThing, HTMLCanvasElement[]>>;
  /** Changes whenever a picture arrives, so a cached board is painted again. */
  stamp: string;
}

type GroundPicture = BoardPicture | { src: string; rect?: BoardPicture['rect'] };
type GroundSet = BoardSet;

const sets = new Map<Biome, GroundArt>();
const listeners = new Set<() => void>();
let index: Promise<Partial<Record<Biome, GroundSet>>> | null = null;

export function onGroundLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const images = new Map<string, Promise<HTMLImageElement | null>>();
function image(src: string): Promise<HTMLImageElement | null> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((done) => {
      const img = new Image();
      img.onload = () => done(img);
      img.onerror = () => done(null);
      img.src = src;
    });
    images.set(src, p);
  }
  return p;
}

function crop(img: HTMLImageElement, rect?: GroundPicture['rect']): HTMLCanvasElement {
  const r = rect ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  c.getContext('2d')!.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}

/** A painted thing with its key colour taken out, cropped to what is left; null when nothing is. */
function cutThing(img: HTMLImageElement, rect?: GroundPicture['rect']): HTMLCanvasElement | null {
  const c = crop(img, rect);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const data = g.getImageData(0, 0, c.width, c.height);
  // Things sheets are always asked for on magenta (shared/groundLibrary.ts), like the icons.
  const box = keyOut(data.data, c.width, c.height, MAGENTA);
  if (!box) return null;
  g.putImageData(data, 0, 0);
  const out = document.createElement('canvas');
  out.width = box.w;
  out.height = box.h;
  out.getContext('2d')!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out;
}

/**
 * A painted swatch made to repeat without a seam: the quarter's edge is trimmed (the painter's swatches bleed into
 * each other there), and the swatch is laid over itself shifted by half, the shifted copy showing only near the middle
 * of each side, where the original's edges would meet.
 */
export function seamless(src: HTMLCanvasElement): HTMLCanvasElement {
  const trim = Math.round(Math.min(src.width, src.height) * 0.04);
  const n = Math.max(16, Math.min(src.width, src.height) - trim * 2);
  const out = document.createElement('canvas');
  out.width = out.height = n;
  const g = out.getContext('2d')!;
  g.drawImage(src, trim, trim, n, n, 0, 0, n, n);
  const shifted = document.createElement('canvas');
  shifted.width = shifted.height = n;
  const s = shifted.getContext('2d')!;
  const h = n / 2;
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.drawImage(out, dx ? -h : h, dy ? -h : h);
  // Only where the original's edges are: a soft frame, clear in the middle.
  const mask = document.createElement('canvas');
  mask.width = mask.height = n;
  const m = mask.getContext('2d')!;
  const img = m.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.min(x, n - 1 - x, y, n - 1 - y) / (n * 0.22);
    const a = Math.max(0, 1 - d);
    img.data[(y * n + x) * 4 + 3] = Math.round(a * a * (3 - 2 * a) * 255);
  }
  m.putImageData(img, 0, 0);
  s.globalCompositeOperation = 'destination-in';
  s.drawImage(mask, 0, 0);
  g.drawImage(shifted, 0, 0);
  return out;
}

async function load(biome: Biome, set: GroundSet, art: GroundArt) {
  const jobs: Promise<void>[] = [];
  for (const [layer, pic] of Object.entries(set.layers ?? {}) as [GroundLayer, GroundPicture][]) {
    jobs.push(image(pic.src).then((img) => { if (img) { art.layers[layer] = seamless(crop(img, pic.rect)); art.stamp += layer[0]; } }));
  }
  for (const [thing, pics] of Object.entries(set.things ?? {}) as [GroundThing, GroundPicture[]][]) {
    for (const pic of pics) {
      jobs.push(image(pic.src).then((img) => {
        const cut = img ? (() => { try { return cutThing(img, pic.rect); } catch { return null; } })() : null;
        if (cut) { (art.things[thing] ??= []).push(cut); art.stamp += thing[0]; }
      }));
    }
  }
  await Promise.all(jobs);
  // Same order every time, whatever finished first, so a board looks the same for everyone.
  for (const list of Object.values(art.things)) list?.sort((a, b) => a.width * 7 + a.height - (b.width * 7 + b.height));
  if (art.stamp && sets.get(biome) === art) for (const fn of listeners) fn();
}

/** Fetches which kinds of place have painted ground. Called again after the Innkeeper paints more. */
export function refreshGroundArt() {
  index = fetch('/api/ground', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : {}))
    .then((j: { biomes?: Partial<Record<Biome, GroundSet>> }) => j.biomes ?? {})
    .catch(() => ({}));
  const had = sets.size > 0;
  sets.clear();
  // Boards on screen ask again and are painted anew when the new pictures are in.
  if (had) for (const fn of listeners) fn();
}

/** The painted art for a kind of place, once it is ready; null while it loads or when there is none. */
export function groundArt(biome: Biome): GroundArt | null {
  if (typeof Image === 'undefined') return null;
  const got = sets.get(biome);
  if (got) return got.stamp ? got : null;
  const art: GroundArt = { layers: {}, things: {}, stamp: '' };
  sets.set(biome, art);
  if (!index) refreshGroundArt();
  void index!.then((all) => { const set = all[biome]; if (set) return load(biome, set, art); });
  return null;
}
