// Painted battle figures come from the image model on one flat key colour (magenta, or green for pink and purple
// figures), because image models cannot paint a transparent background. This takes the colour out again: everything
// of the key colour that touches the edge of the picture goes, the outline of the figure is softened against it, and
// the colour that bled into that outline is taken back out, so no pink fringe is left on the battle map.

/** How close to the key colour a pixel must be to count as background, and where the soft edge ends. */
const HARD = 70;
const SOFT = 220;
/** Pixels this close to the key colour go even when the figure encloses them (between an arm and the body). */
const ENCLOSED = 40;

export type RGB = [number, number, number];
/** The key colour the server asks the image model for on icon sheets. */
export const MAGENTA: RGB = [255, 0, 255];
/** The key colour for figures that are pink or purple themselves. */
export const GREEN: RGB = [0, 255, 0];

/**
 * The key colour a painted figure was asked for, when the caller cannot know: green when the border is clearly green,
 * otherwise magenta, which the server asks for unless the figure is pink or purple itself. Lets the frame-aware second
 * pass (PR 166, first only for icons) clean battle figures too.
 */
export function likelyKey(d: Uint8ClampedArray, w: number, h: number): RGB {
  const b = borderColour(d, w, h);
  return b && b[1] > b[0] + 40 && b[1] > b[2] + 40 ? GREEN : MAGENTA;
}

/**
 * How much of the key colour's cast a pixel has: red and blue together above green for magenta, green above red and
 * blue for green. The painted backdrop is never one exact colour (image models add a vignette, a gradient, noise), so
 * background is told by this cast as well as by the distance to the median colour of the border.
 */
function cast(d: Uint8ClampedArray, i: number, key: RGB): number {
  const high = [0, 1, 2].filter((c) => key[c] >= 128), low = [0, 1, 2].filter((c) => key[c] < 128);
  if (!high.length || !low.length) return 0;
  const hs = high.map((c) => d[i + c]);
  // The cast must sit on all the high channels alike: pink and orange have it on one only.
  if (Math.max(...hs) - Math.min(...hs) > 90 || Math.min(...hs) < 110) return 0;
  // Pink has a cast too, but with far more of the low channel in it than the key colour ever has.
  if (Math.max(...low.map((c) => d[i + c])) > Math.min(...hs) * 0.35) return 0;
  return Math.min(...hs) - Math.max(...low.map((c) => d[i + c]));
}

/**
 * Whether a pixel is magenta in hue whatever its brightness: red and blue alike, green far below both. The plain
 * distance and cast tests miss the darker magenta an image model paints into a vignette or the shaded inside of a
 * ring, a handle or a chain link, and those stayed on the icons. Pink (more green) and violet (more blue) do not count.
 * `strict` is for pixels the figure encloses, which must be clearly key colour before they go.
 */
function magentaish(d: Uint8ClampedArray, i: number, strict: boolean): boolean {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  const hi = Math.max(r, b), lo = Math.min(r, b);
  if (hi < (strict ? 90 : 60)) return false;
  return Math.abs(r - b) < hi * (strict ? 0.15 : 0.2) && g < lo * (strict ? 0.2 : 0.3);
}
const isMagentaKey = (key: RGB) => key[0] >= 128 && key[2] >= 128 && key[1] < 128;

/** The cast of the key colour itself. */
const castOf = (key: RGB) => cast(new Uint8ClampedArray([...key, 255]), 0, key);

const dist = (d: Uint8ClampedArray, i: number, k: RGB) =>
  Math.hypot(d[i] - k[0], d[i + 1] - k[1], d[i + 2] - k[2]);

/**
 * Take the key colour's cast out of one outline pixel: for magenta, red and blue together above green; for green,
 * green above red and blue. A dark outline painted against magenta otherwise keeps a purple rim.
 */
function despill(d: Uint8ClampedArray, i: number, key: RGB) {
  const high = [0, 1, 2].filter((c) => key[c] >= 128), low = [0, 1, 2].filter((c) => key[c] < 128);
  if (!high.length || !low.length) return;
  const spill = Math.min(...high.map((c) => d[i + c])) - Math.max(...low.map((c) => d[i + c]));
  if (spill > 0) for (const c of high) d[i + c] -= spill;
}

/** The key colour, read from the border of the picture: the median of its opaque pixels. Null when the border is already clear. */
export function borderColour(d: Uint8ClampedArray, w: number, h: number): RGB | null {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  let clear = 0, total = 0;
  const take = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    total++;
    if (d[i + 3] < 128) { clear++; return; }
    rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]);
  };
  const step = Math.max(1, Math.floor(Math.min(w, h) / 64));
  for (let x = 0; x < w; x += step) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += step) { take(0, y); take(w - 1, y); }
  if (clear > total * 0.6 || !rs.length) return null;
  const mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  return [mid(rs), mid(gs), mid(bs)];
}

/**
 * Take the key colour out of RGBA pixels, in place. Returns the box around what is left of the figure, or null when
 * nothing is left (a picture that was all background).
 */
export function keyOut(d: Uint8ClampedArray, w: number, h: number, expected?: RGB): { x: number; y: number; w: number; h: number } | null {
  const key = borderColour(d, w, h);
  if (key) clear(d, w, h, key, false);
  // The image model sometimes paints a tile with its own frame or dark margin around the key colour, so the border of
  // the picture is not the key colour at all and the first pass only takes the frame away. When the caller knows which
  // key colour was asked for, a second pass takes that colour out from wherever the background now reaches.
  if (expected && (!key || Math.hypot(key[0] - expected[0], key[1] - expected[1], key[2] - expected[2]) > 120)) {
    const inner = innerColour(d, w, h, expected);
    // Without a backdrop next to what is clear (a frame still stands in between), the asked-for colour itself is used:
    // the enclosed-hole step below still takes out every patch of it.
    clear(d, w, h, inner ?? expected, true);
  }
  // 5. The box around the figure.
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  return x1 < x0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * The key colour as it sits just inside what is already clear (or on the border): the median of the opaque pixels
 * there that are near the expected key colour in hue. Null when there are too few of them to be a backdrop.
 */
function innerColour(d: Uint8ClampedArray, w: number, h: number, expected: RGB): RGB | null {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  let edge = 0;
  for (let p = 0; p < w * h; p++) {
    if (d[p * 4 + 3] < 128) continue;
    const x = p % w, y = (p - x) / w;
    const open = x === 0 || y === 0 || x === w - 1 || y === h - 1
      || d[(p - 1) * 4 + 3] < 128 || d[(p + 1) * 4 + 3] < 128 || d[(p - w) * 4 + 3] < 128 || d[(p + w) * 4 + 3] < 128;
    if (!open) continue;
    edge++;
    const i = p * 4;
    const near = isMagentaKey(expected)
      ? Math.min(d[i], d[i + 2]) - d[i + 1] > 60 && Math.abs(d[i] - d[i + 2]) < Math.max(d[i], d[i + 2]) * 0.25
      : dist(d, i, expected) < SOFT;
    if (near) { rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]); }
  }
  if (rs.length < Math.max(16, edge * 0.2)) return null;
  const mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  return [mid(rs), mid(gs), mid(bs)];
}

/** One pass: flood the key colour in from the edges (and, with `fromClear`, from what is already transparent). */
function clear(d: Uint8ClampedArray, w: number, h: number, key: RGB, fromClear: boolean) {
  {
    // 1. Flood the background in from the edges.
    const bg = new Uint8Array(w * h);
    const stack: number[] = [];
    if (fromClear) for (let p = 0; p < w * h; p++) if (d[p * 4 + 3] < 128) { bg[p] = 1; stack.push(p); }
    const kc = castOf(key);
    const mk = isMagentaKey(key);
    // Darker magenta counts only inside a patch of it, never as the one- or two-pixel rim where an outline meets the
    // backdrop: that rim is softened and cleaned below instead of cut away.
    const deep = (p: number, strict = false) => {
      if (!magentaish(d, p * 4, strict)) return false;
      const x = p % w;
      for (const q of [p - 1, p + 1, p - w, p + w, p - 2, p + 2, p - 2 * w, p + 2 * w]) {
        if (q < 0 || q >= w * h || Math.abs((q % w) - x) > 2) continue;
        if (!magentaish(d, q * 4, false) && dist(d, q * 4, key) >= HARD) return false;
      }
      return true;
    };
    const looksKey = (p: number) => dist(d, p * 4, key) < HARD || (kc > 0 && cast(d, p * 4, key) > Math.max(kc * 0.55, 130)) || (mk && deep(p));
    const seed = (p: number) => { if (!bg[p] && looksKey(p)) { bg[p] = 1; stack.push(p); } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      if (x > 0) seed(p - 1);
      if (x < w - 1) seed(p + 1);
      if (y > 0) seed(p - w);
      if (y < h - 1) seed(p + w);
    }
    // 2. Enclosed holes of almost exactly the key colour.
    for (let p = 0; p < w * h; p++) if (!bg[p] && (dist(d, p * 4, key) < ENCLOSED || (kc > 0 && cast(d, p * 4, key) > Math.max(kc * 0.85, 170)) || (mk && deep(p, true)))) bg[p] = 1;
    for (let p = 0; p < w * h; p++) if (bg[p]) d[p * 4 + 3] = 0;
    // 3. The outline: pixels next to the background are part key colour. Soften them and take the key colour out.
    for (let p = 0; p < w * h; p++) {
      if (bg[p]) continue;
      const x = p % w, y = (p - x) / w;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && bg[ny * w + nx]) { near = true; break; }
        }
      }
      if (!near) continue;
      const i = p * 4;
      const dd = dist(d, i, key);
      if (dd >= SOFT) { despill(d, i, key); continue; }
      const a = Math.max(0.05, (dd - HARD * 0.6) / (SOFT - HARD * 0.6));
      for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, Math.min(255, Math.round((d[i + c] - (1 - a) * key[c]) / a)));
      d[i + 3] = Math.round(d[i + 3] * Math.min(1, a));
      despill(d, i, key);
    }
  }
  // 4. A magenta glow further in than the outline (an image model's rim light) loses its cast too.
  if (isMagentaKey(key)) for (let p = 0; p < w * h; p++) if (d[p * 4 + 3] > 0 && magentaish(d, p * 4, false)) despill(d, p * 4, key);
}
