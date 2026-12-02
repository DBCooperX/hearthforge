import { describe, expect, it } from 'vitest';
import { GREEN, MAGENTA, borderColour, keyOut, likelyKey } from './game/chromaKey';

/** A w×h picture of one colour with a rectangle of another in the middle. */
function picture(w: number, h: number, bg: number[], fig: number[], box: { x: number; y: number; w: number; h: number }) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
    d.set([...(inside ? fig : bg), 255], (y * w + x) * 4);
  }
  return d;
}

describe('taking the key colour out of a painted figure', () => {
  it('clears a magenta background and finds the figure', () => {
    const d = picture(40, 60, [252, 4, 250], [90, 60, 40], { x: 10, y: 8, w: 20, h: 44 });
    expect(borderColour(d, 40, 60)).toEqual([252, 4, 250]);
    expect(keyOut(d, 40, 60)).toEqual({ x: 10, y: 8, w: 20, h: 44 });
    expect(d[3]).toBe(0);
    expect(d[(30 * 40 + 20) * 4 + 3]).toBe(255);
    expect(Array.from(d.slice((30 * 40 + 20) * 4, (30 * 40 + 20) * 4 + 3))).toEqual([90, 60, 40]);
  });

  it('softens a pink fringe and takes the magenta out of it', () => {
    const d = picture(20, 20, [255, 0, 255], [40, 40, 40], { x: 5, y: 5, w: 10, h: 10 });
    // Half figure, half magenta: the anti-aliased edge an image model paints.
    const i = (5 * 20 + 10) * 4;
    d.set([148, 20, 148, 255], i);
    keyOut(d, 20, 20);
    expect(d[i + 3]).toBeGreaterThan(0);
    expect(d[i + 3]).toBeLessThan(255);
    expect(d[i]).toBeLessThan(110);
  });

  it('leaves a picture with a clear border alone, and keeps green figures on a green key', () => {
    const clear = picture(10, 10, [0, 0, 0], [200, 0, 0], { x: 3, y: 3, w: 4, h: 4 });
    for (let p = 0; p < 100; p++) { const x = p % 10, y = Math.floor(p / 10); if (x < 3 || x > 6 || y < 3 || y > 6) clear[p * 4 + 3] = 0; }
    expect(borderColour(clear, 10, 10)).toBeNull();
    expect(keyOut(clear, 10, 10)).toEqual({ x: 3, y: 3, w: 4, h: 4 });
    const pink = picture(20, 20, [0, 255, 0], [230, 80, 200], { x: 4, y: 4, w: 12, h: 12 });
    expect(keyOut(pink, 20, 20)).toEqual({ x: 4, y: 4, w: 12, h: 12 });
  });

  it('returns null when nothing but background is left', () => {
    const d = picture(8, 8, [255, 0, 255], [255, 0, 255], { x: 0, y: 0, w: 0, h: 0 });
    expect(keyOut(d, 8, 8)).toBeNull();
  });

  it('clears a backdrop that fades towards the edges, and a hole it only half reaches, but keeps purple parts of a figure', () => {
    const w = 60, h = 60;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // A vignette: pure magenta in the middle, a duller violet pink at the border (far beyond the plain distance limit).
      const r = Math.min(1, Math.hypot(x - 30, y - 30) / 42);
      d.set([255 - 70 * r, 20 * r + 30 * r * r, 255 - 60 * r, 255], (y * w + x) * 4);
    }
    // A figure: a brown ring (hole in the middle shows backdrop) with a purple gem.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 30, y - 30);
      if (r > 14 && r < 22) d.set([110, 70, 40, 255], (y * w + x) * 4);
      if (Math.abs(x - 30) < 3 && Math.abs(y - 8) < 2) d.set([120, 50, 190, 255], (y * w + x) * 4);
    }
    keyOut(d, w, h);
    expect(d[3]).toBe(0);
    expect(d[(0 * w + 59) * 4 + 3]).toBe(0);
    expect(d[(30 * w + 30) * 4 + 3]).toBe(0);
    expect(d[(30 * w + 30 + 18) * 4 + 3]).toBe(255);
  });

  it('clears a dark magenta vignette and the shaded magenta inside a ring, but keeps pink and violet', () => {
    const w = 60, h = 60;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // Bright magenta in the middle, nearly black-purple at the border: the vignette image models add.
      const r = Math.min(1, Math.hypot(x - 30, y - 30) / 42);
      d.set([255 - 160 * r, 8, 250 - 150 * r, 255], (y * w + x) * 4);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 30, y - 30);
      if (r > 10 && r < 22) d.set([110, 70, 40, 255], (y * w + x) * 4); // the ring
      if (r <= 10) d.set([168, 18, 166, 255], (y * w + x) * 4); // its hole, magenta in shadow
    }
    d.set([230, 80, 200, 255], (30 * w + 13) * 4); // a pink gem on the ring
    d.set([140, 20, 175, 255], (30 * w + 47) * 4); // a violet one
    keyOut(d, w, h);
    expect(d[3]).toBe(0);
    expect(d[(59 * w + 59) * 4 + 3]).toBe(0);
    expect(d[(30 * w + 30) * 4 + 3]).toBe(0);
    expect(d[(30 * w + 13) * 4 + 3]).toBeGreaterThan(0);
    expect(d[(30 * w + 47) * 4 + 3]).toBeGreaterThan(0);
  });

  it('clears magenta inside a frame the image model painted around the tile, when told the key is magenta', () => {
    const w = 60, h = 60;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const edge = Math.min(x, y, w - 1 - x, h - 1 - y);
      // A dark margin, a thin gold frame, magenta inside it, and a grey helmet in the middle with a pink plume.
      const c = edge < 4 ? [30, 24, 20] : edge < 6 ? [180, 140, 60] : [250, 6, 246];
      d.set([...c, 255], (y * w + x) * 4);
      if (Math.hypot(x - 30, y - 32) < 12) d.set([120, 120, 125, 255], (y * w + x) * 4);
    }
    d.set([230, 80, 200, 255], (32 * w + 30) * 4);
    keyOut(d, w, h, [255, 0, 255]);
    expect(d[(8 * w + 8) * 4 + 3]).toBe(0);
    expect(d[(30 * w + 50) * 4 + 3]).toBe(0);
    expect(d[(32 * w + 25) * 4 + 3]).toBe(255);
    expect(d[(32 * w + 30) * 4 + 3]).toBe(255);
  });

  it('guesses the key a battle figure was painted on, so framed figures get the same second pass as icons', () => {
    const framed = picture(40, 40, [30, 24, 20], [250, 6, 246], { x: 4, y: 4, w: 32, h: 32 });
    expect(likelyKey(framed, 40, 40)).toEqual(MAGENTA);
    const green = picture(20, 20, [0, 255, 0], [230, 80, 200], { x: 4, y: 4, w: 12, h: 12 });
    expect(likelyKey(green, 20, 20)).toEqual(GREEN);
    // A pink figure on its green key keeps all of its pink with the guessed key.
    expect(keyOut(green, 20, 20, likelyKey(green, 20, 20))).toEqual({ x: 4, y: 4, w: 12, h: 12 });
    // A figure on magenta with a frame round it: the magenta inside the frame goes too.
    for (let y = 15; y < 25; y++) for (let x = 15; x < 25; x++) framed.set([120, 120, 125, 255], (y * 40 + x) * 4);
    keyOut(framed, 40, 40, likelyKey(framed, 40, 40));
    expect(framed[(8 * 40 + 8) * 4 + 3]).toBe(0);
    expect(framed[(20 * 40 + 20) * 4 + 3]).toBe(255);
  });
});
