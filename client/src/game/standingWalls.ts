// Walls that stand up in the 2.5D battle view. Every wall square ('#') becomes a block: its top is the painted board
// lifted to the wall's height (so painted art and darkness show on it), its sides are stone, rock, timber or planks
// depending on the kind of place. Blocks sort with the miniatures, and go see-through when someone stands behind them.
import { Container, Graphics, MeshSimple, Texture } from 'pixi.js';
import type { Biome } from '../../../shared/battlemap';
import { LOOKS } from './battleTiles';
import { TILE } from './sprites';
import { project, type TiltCam } from './tilt';
import { hash01, visibleFaces, wallBlocks, wallStyle, type WallBlock, type WallFace } from './wallShapes';

type RGB = [number, number, number];
const hex = (s: string): RGB => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: RGB, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const INK: RGB = [26, 16, 22];
const PAPER: RGB = [255, 241, 214];

/** Pixels per square in the side picture. The picture is 4 squares wide (so long walls do not repeat) and 2 tall. */
const P = 128;

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The side of a wall, as a picture: the top of the picture is the top of the wall. */
export function wallFaceCanvas(biome: Biome): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = P * 4;
  c.height = P * 2;
  const g = c.getContext('2d')!;
  const look = LOOKS[biome] ?? LOOKS.dungeon;
  // Very dark wall colours (cave rock) are lifted a little, so the sides still read as rock in torchlight.
  const lift = (c: RGB): RGB => { const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; return l < 80 ? mix(c, [128, 116, 102], 0.38) : c; };
  const [base, light, dark] = look.wall.map((w) => lift(hex(w))) as [RGB, RGB, RGB];
  const face: WallFace = wallStyle(biome).face;
  const rnd = seeded(biome.length * 977 + face.length);
  const W = c.width, H = c.height;
  if (face === 'brick') {
    // Dressed stone in courses, mortar between, worn edges.
    g.fillStyle = css(mix(dark, INK, 0.35));
    g.fillRect(0, 0, W, H);
    const bh = P / 4, bw = P / 2;
    for (let row = 0, y = 0; y < H; row++, y += bh) {
      for (let x = (row % 2) * -bw / 2 - rnd() * 8; x < W; x += bw * (0.8 + rnd() * 0.45)) {
        const w = bw * (0.8 + rnd() * 0.4);
        const col = mix(base, rnd() > 0.5 ? light : dark, rnd() * 0.45);
        g.beginPath(); g.roundRect(x + 2, y + 2, w - 4, bh - 4, 3);
        g.fillStyle = css(col); g.fill();
        g.fillStyle = css(mix(col, PAPER, 0.22), 0.7); g.fillRect(x + 3, y + 3, w - 6, 2);
        g.fillStyle = css(mix(col, INK, 0.3), 0.6); g.fillRect(x + 3, y + bh - 5, w - 6, 2);
        if (rnd() < 0.25) { g.strokeStyle = css(INK, 0.35); g.lineWidth = 1; g.beginPath(); g.moveTo(x + w * rnd(), y + 3); g.lineTo(x + w * rnd(), y + bh - 3); g.stroke(); }
      }
    }
  } else if (face === 'rock') {
    // Bare rock: layered strata and cracks.
    g.fillStyle = css(base);
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 140; i++) {
      const x = rnd() * W, y = rnd() * H, rx = 10 + rnd() * 34, ry = 5 + rnd() * 12;
      g.beginPath(); g.ellipse(x, y, rx, ry, (rnd() - 0.5) * 0.4, 0, Math.PI * 2);
      g.fillStyle = css(mix(base, rnd() > 0.45 ? light : dark, 0.2 + rnd() * 0.5), 0.6); g.fill();
    }
    g.strokeStyle = css(INK, 0.4);
    for (let i = 0; i < 26; i++) {
      g.lineWidth = 1 + rnd() * 1.5;
      let x = rnd() * W, y = rnd() * H;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 40; y += 6 + rnd() * 18; g.lineTo(x, y); }
      g.stroke();
    }
    for (let y = 18; y < H; y += 22 + rnd() * 18) {
      g.strokeStyle = css(mix(dark, INK, 0.3), 0.35); g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= W; x += 32) g.lineTo(x, y + (rnd() - 0.5) * 8);
      g.stroke();
    }
  } else if (face === 'timber') {
    // A timber-framed house: pale plaster between dark beams, a stone footing.
    const plaster = mix(light, PAPER, 0.45), beam = mix(dark, INK, 0.45);
    g.fillStyle = css(plaster);
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 400; i++) { g.fillStyle = css(mix(plaster, rnd() > 0.5 ? PAPER : dark, 0.2), 0.5); g.fillRect(rnd() * W, rnd() * H, 3, 3); }
    g.fillStyle = css(beam);
    g.fillRect(0, 0, W, 12);
    g.fillRect(0, P * 0.62, W, 9);
    for (let x = 0; x < W; x += P / 2) {
      g.fillRect(x - 5, 0, 10, H);
      if ((x / (P / 2)) % 2 === 0) {
        g.save(); g.lineWidth = 8; g.strokeStyle = css(beam);
        g.beginPath(); g.moveTo(x, P * 0.62); g.lineTo(x + P / 2, 12); g.stroke(); g.restore();
      }
    }
    // A shuttered window now and then.
    for (let x = P * 0.15; x < W; x += P * (0.9 + rnd() * 0.6)) {
      g.fillStyle = css(mix(dark, INK, 0.6)); g.fillRect(x, P * 0.24, P * 0.18, P * 0.24);
      g.fillStyle = css([235, 180, 90], 0.55); g.fillRect(x + 3, P * 0.24 + 3, P * 0.18 - 6, P * 0.24 - 6);
      g.strokeStyle = css(beam); g.lineWidth = 3; g.strokeRect(x, P * 0.24, P * 0.18, P * 0.24);
    }
    g.fillStyle = css(mix(base, dark, 0.4));
    g.fillRect(0, P * 1.1, W, H);
    for (let y = P * 1.1, row = 0; y < H; y += 16, row++) for (let x = (row % 2) * -12; x < W; x += 26) { g.strokeStyle = css(INK, 0.35); g.lineWidth = 1; g.strokeRect(x, y, 26, 16); }
  } else {
    // Plank walls of an inn: vertical boards, a darker skirting.
    g.fillStyle = css(base);
    g.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 21) {
      const col = mix(base, rnd() > 0.5 ? light : dark, rnd() * 0.5);
      g.fillStyle = css(col); g.fillRect(x + 1, 0, 19, H);
      g.fillStyle = css(INK, 0.5); g.fillRect(x, 0, 1.5, H);
      for (let k = 0; k < 3; k++) { g.strokeStyle = css(mix(col, INK, 0.3), 0.4); g.lineWidth = 1; const gx = x + 4 + rnd() * 12; g.beginPath(); g.moveTo(gx, 0); g.lineTo(gx + (rnd() - 0.5) * 4, H); g.stroke(); }
    }
    g.fillStyle = css(mix(dark, INK, 0.4)); g.fillRect(0, 0, W, 10);
    g.fillStyle = css(mix(dark, INK, 0.3)); g.fillRect(0, P * 0.8, W, P * 0.2);
  }
  // Grime gathers low on every wall; the top edge catches the light.
  const grime = g.createLinearGradient(0, 0, 0, P);
  grime.addColorStop(0, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(10,6,8,0.32)');
  g.fillStyle = grime;
  for (let y = P * 0.4; y < H; y += P) g.fillRect(0, y - P * 0.4, W, P);
  g.fillStyle = css(PAPER, 0.18);
  g.fillRect(0, 0, W, 3);
  return c;
}

const faceTextures = new Map<Biome, Texture>();
function faceTexture(biome: Biome): Texture {
  let t = faceTextures.get(biome);
  if (!t) {
    t = Texture.from({ resource: wallFaceCanvas(biome), autoGenerateMipmaps: true, scaleMode: 'linear' });
    faceTextures.set(biome, t);
  }
  return t;
}

const QUAD = new Uint32Array([0, 1, 2, 0, 2, 3]);
const quad = (texture: Texture) => new MeshSimple({ texture, vertices: new Float32Array(8), uvs: new Float32Array(8), indices: QUAD });

interface Built {
  b: WallBlock;
  root: Container;
  top: MeshSimple;
  south: MeshSimple;
  east: MeshSimple;
  west: MeshSimple;
  edge: Graphics;
  fade: number;
  /** Screen box of the block last frame, for culling and for seeing who is behind it. */
  box: { x0: number; x1: number; y0: number; y1: number };
  z: number;
}

/** Where a figure is on screen: its foot and the box it takes up. */
export interface FigureBox { x0: number; x1: number; y0: number; foot: number }

export interface WallLight {
  /** How dark the square in front of a side is, 0 lit to about 0.7 black. */
  dark: (x: number, y: number) => number;
  /** Warm light reaching a point (squares), 0 to 1, flicker included. */
  warm: (x: number, y: number) => number;
}

const tintOf = (bright: number, dark: number, warm: number): number => {
  let c: RGB = [255 * bright, 255 * bright, 255 * bright];
  c = mix(c, [42, 44, 56], Math.min(0.85, dark));
  c = mix(c, [255, 196, 130], Math.min(0.55, warm * 0.55));
  return (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2]);
};

export class StandingWalls {
  private blocks: Built[] = [];
  private rows: string[];
  private faceTex: Texture;
  private ground: Texture = Texture.EMPTY;
  private mapW: number;
  private mapH: number;
  /** The camera the blocks were last laid out for: while it holds still only light and fading change. */
  private camKey = '';

  constructor(layer: Container, rows: string[], biome: Biome) {
    this.rows = rows;
    this.mapW = rows[0]?.length ?? 0;
    this.mapH = rows.length;
    this.faceTex = faceTexture(biome);
    for (const b of wallBlocks(rows, biome)) {
      const root = new Container();
      const top = quad(Texture.EMPTY), south = quad(this.faceTex), east = quad(this.faceTex), west = quad(this.faceTex);
      const edge = new Graphics();
      root.addChild(west, east, south, top, edge);
      layer.addChild(root);
      this.heights.set(b.y * this.mapW + b.x, b.h);
      this.blocks.push({ b, root, top, south, east, west, edge, fade: 1, box: { x0: 0, x1: 0, y0: 0, y1: 0 }, z: 0 });
    }
  }

  get count() { return this.blocks.length; }

  private heights = new Map<number, number>();
  private readonly heightOf = (x: number, y: number) => this.heights.get(y * this.mapW + x) ?? 0;

  /** Height of the wall on a square, in squares; 0 when there is none. */
  heightAt(x: number, y: number): number {
    return this.heightOf(x, y);
  }

  /** The screen depth (for sorting) of the block on a square. */
  zAt(x: number, y: number): number {
    return this.blocks.find((k) => k.b.x === x && k.b.y === y)?.z ?? 0;
  }

  destroy() {
    for (const k of this.blocks) k.root.destroy({ children: true });
    this.blocks = [];
  }

  /** Lay every block out for this camera. `ground` is the board picture the tops are cut from. */
  update(cam: TiltCam, ground: Texture, screen: { w: number; h: number }, figs: FigureBox[], hover: { x: number; y: number } | null, light: WallLight, dt: number, reduced: boolean) {
    if (ground !== this.ground) {
      this.ground = ground;
      for (const k of this.blocks) k.top.texture = ground;
    }
    const camX = cam.fx / TILE;
    const key = `${cam.fx.toFixed(2)},${cam.fy.toFixed(2)},${cam.k.toFixed(4)},${cam.cx},${cam.cy},${screen.w},${screen.h}`;
    const moved = key !== this.camKey;
    this.camKey = key;
    const ease = reduced ? 1 : Math.min(1, dt * 8);
    const W = this.mapW, H = this.mapH;
    for (const k of this.blocks) {
      const { b } = k;
      if (!moved) { this.light(k, light); this.fadeFor(k, figs, hover, ease); continue; }
      const x0 = b.x + b.inset, x1 = b.x + 1 - b.inset, y0 = b.y + b.inset, y1 = b.y + 1 - b.inset;
      const p = (x: number, y: number, h: number) => project(cam, x * TILE, y * TILE, h * TILE);
      const t0 = p(x0, y0, b.h), t1 = p(x1, y0, b.h), t2 = p(x1, y1, b.h), t3 = p(x0, y1, b.h);
      const g2 = p(x1, y1, 0), g3 = p(x0, y1, 0);
      const box = { x0: Math.min(t0.x, t3.x, g3.x), x1: Math.max(t1.x, t2.x, g2.x), y0: Math.min(t0.y, t1.y), y1: Math.max(g2.y, g3.y) };
      k.box = box;
      const on = box.x1 > 0 && box.x0 < screen.w && box.y1 > 0 && box.y0 < screen.h;
      k.root.visible = on;
      if (!on) continue;
      const centre = p(b.x + 0.5, b.y + 0.5, 0);
      k.z = centre.y - 0.3;
      k.root.zIndex = k.z;

      // Top: the painted board itself, lifted.
      set(k.top, [t0, t1, t2, t3], [x0 / W, y0 / H, x1 / W, y0 / H, x1 / W, y1 / H, x0 / W, y1 / H]);
      const f = visibleFaces(this.rows, b, camX, this.heightOf);
      const vh = b.h / 2;
      const col = (n: number) => ((n % 4) + 4) % 4 / 4;
      const pillarCol = Math.floor(hash01(b.x, b.y, 3) * 4) / 4;
      k.south.visible = f.south;
      if (f.south) {
        const u = b.pillar ? pillarCol : col(b.x);
        set(k.south, [t3, t2, g2, g3], [u + (x0 - b.x) / 4, 0, u + (x1 - b.x) / 4, 0, u + (x1 - b.x) / 4, vh, u + (x0 - b.x) / 4, vh]);
      }
      k.east.visible = f.east;
      if (f.east) {
        const u = col(b.y + 1);
        const g1 = p(x1, y0, 0);
        set(k.east, [t2, t1, g1, g2], [u, 0, u + 0.25, 0, u + 0.25, vh, u, vh]);
      }
      k.west.visible = f.west;
      if (f.west) {
        const u = col(b.y + 2);
        const g0 = p(x0, y0, 0);
        set(k.west, [t0, t3, g3, g0], [u, 0, u + 0.25, 0, u + 0.25, vh, u, vh]);
      }

      // Edges: an inked outline round the top and a light catch along its front edge, so the blocks read clearly.
      const e = k.edge;
      e.clear();
      const lw = Math.max(0.6, cam.k * centre.s * 0.22);
      e.poly([t0.x, t0.y, t1.x, t1.y, t2.x, t2.y, t3.x, t3.y]).stroke({ width: lw, color: 0x1a1016, alpha: 0.55 });
      if (f.south) {
        e.moveTo(t3.x, t3.y).lineTo(t2.x, t2.y).stroke({ width: lw * 1.2, color: 0xfff1d6, alpha: 0.22 });
        e.moveTo(g3.x, g3.y).lineTo(g2.x, g2.y).stroke({ width: lw * 1.6, color: 0x0c080a, alpha: 0.5 });
      }
      if (f.east || f.south) e.moveTo(t2.x, t2.y).lineTo(g2.x, g2.y).stroke({ width: lw, color: 0x1a1016, alpha: 0.35 });
      if (f.west || f.south) e.moveTo(t3.x, t3.y).lineTo(g3.x, g3.y).stroke({ width: lw, color: 0x1a1016, alpha: 0.35 });

      this.light(k, light);
      this.fadeFor(k, figs, hover, ease);
    }
  }

  /** Each side lit by its own angle to the key light, darkened by the dark in front of it, warmed by flames near it. */
  private light(k: Built, light: WallLight) {
    if (!k.root.visible) return;
    const { b } = k, W = this.mapW, H = this.mapH;
    if (k.south.visible) k.south.tint = tintOf(0.8, light.dark(b.x, Math.min(H - 1, b.y + 1)), light.warm(b.x + 0.5, b.y + 1.3));
    if (k.east.visible) k.east.tint = tintOf(0.6, light.dark(Math.min(W - 1, b.x + 1), b.y), light.warm(b.x + 1.3, b.y + 0.5));
    if (k.west.visible) k.west.tint = tintOf(0.92, light.dark(Math.max(0, b.x - 1), b.y), light.warm(b.x - 0.3, b.y + 0.5));
  }

  /** See-through when a figure (or the square under the pointer) is behind the block. */
  private fadeFor(k: Built, figs: FigureBox[], hover: { x: number; y: number } | null, ease: number) {
    const box = k.box;
    const behind = (footY: number) => footY < k.z;
    const hides = k.root.visible && (figs.some((fg) => behind(fg.foot) && fg.x1 > box.x0 && fg.x0 < box.x1 && fg.foot > box.y0 && fg.y0 < box.y1)
      || (!!hover && behind(hover.y) && hover.x > box.x0 && hover.x < box.x1 && hover.y > box.y0 && hover.y < box.y1));
    k.fade += ((hides ? 0.32 : 1) - k.fade) * ease;
    k.root.alpha = k.fade;
  }
}

function set(m: MeshSimple, pts: { x: number; y: number }[], uv: number[]) {
  const v = m.vertices as Float32Array;
  for (let i = 0; i < 4; i++) { v[i * 2] = pts[i].x; v[i * 2 + 1] = pts[i].y; }
  m.vertices = v;
  const u = m.geometry.uvs as Float32Array;
  let changed = false;
  for (let i = 0; i < 8; i++) if (u[i] !== uv[i]) { u[i] = uv[i]; changed = true; }
  if (changed) m.geometry.getBuffer('aUV').update();
}
