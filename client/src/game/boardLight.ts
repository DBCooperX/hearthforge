// Light on the battle board: darkness with soft edges instead of hard grey squares, and warm pools round flames.

/** The darkness picture's resolution: this many pixels per square, blurred, then stretched smoothly over the board. */
export const SHADE_SUB = 4;

/** The two colours of darkness: true darkness, and the cold grey of what only darkvision shows. */
const DARK: [number, number, number] = [5, 4, 10];
const GREY: [number, number, number] = [29, 32, 38];

/**
 * The darkness over the board as RGBA pixels (SHADE_SUB per square). `alpha` holds how dark each square is (0 = lit),
 * `grey` whether darkvision is what shows it. Each square keeps its darkness in its middle; the edges between light
 * and dark blur over about half a square, and corners round off.
 */
export function softShade(alpha: ArrayLike<number | undefined>, grey: ArrayLike<boolean | undefined>, W: number, H: number, sub = SHADE_SUB): { data: Uint8ClampedArray; w: number; h: number } {
  const w = W * sub, h = H * sub, n = w * h;
  let a: Float32Array = new Float32Array(n), g: Float32Array = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = Math.floor(y / sub) * W + Math.floor(x / sub);
    const v = alpha[i] ?? 0;
    a[y * w + x] = v;
    g[y * w + x] = grey[i] ? v : 0;
  }
  // Two box blurs, across then down, twice: close to a soft Gaussian, cheap on a picture this small.
  const r = Math.max(1, Math.round(sub / 2));
  const blur = (src: Float32Array): Float32Array => {
    const tmp = new Float32Array(n), out = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += src[y * w + Math.min(w - 1, Math.max(0, x + d))];
      tmp[y * w + x] = s / (2 * r + 1);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += tmp[Math.min(h - 1, Math.max(0, y + d)) * w + x];
      out[y * w + x] = s / (2 * r + 1);
    }
    return out;
  };
  for (let pass = 0; pass < 2; pass++) { a = blur(a); g = blur(g); }
  const data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const t = a[i] > 1e-4 ? Math.min(1, g[i] / a[i]) : 0;
    data[i * 4] = DARK[0] + (GREY[0] - DARK[0]) * t;
    data[i * 4 + 1] = DARK[1] + (GREY[1] - DARK[1]) * t;
    data[i * 4 + 2] = DARK[2] + (GREY[2] - DARK[2]) * t;
    data[i * 4 + 3] = Math.round(a[i] * 255);
  }
  return { data, w, h };
}

/** How much a light warms a point `d` squares away, from 0 to 1: full near the flame, fading out at its reach. */
export function warmth(d: number, reach: number): number {
  if (reach <= 0 || d >= reach) return 0;
  const t = 1 - d / reach;
  return t * t * (3 - 2 * t);
}

let poolCanvas: HTMLCanvasElement | null = null;
/** A soft round pool of light, white in the middle, fading to nothing: tinted and added onto the board. */
export function lightPoolCanvas(): HTMLCanvasElement {
  if (poolCanvas) return poolCanvas;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  poolCanvas = c;
  return c;
}
