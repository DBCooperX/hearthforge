// The maths of the rolling d20: an icosahedron whose faces are numbered like a real die (opposite faces
// add up to 21), the turn that brings a chosen face up to the viewer, and the spin that gets there.
// Pure functions, no DOM, so they can be tested.

export type V3 = [number, number, number];
/** Row-major 3x3 rotation matrix. */
export type M3 = [number, number, number, number, number, number, number, number, number];

const PHI = (1 + Math.sqrt(5)) / 2;
const VERTS: V3[] = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) { VERTS.push([0, a, b], [a, b, 0], [b, 0, a]); }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dist = (a: V3, b: V3) => len(sub(a, b));

export interface Face {
  /** The number printed on it, 1 to 20. */
  n: number;
  /** Outward unit normal. */
  normal: V3;
  /** Local axes of the face: x to the right of the number, y down, z out (a proper rotation). */
  x: V3;
  y: V3;
}

function buildFaces(): Face[] {
  const raw: { normal: V3; apex: V3; centre: V3 }[] = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    const [a, b, c] = [VERTS[i], VERTS[j], VERTS[k]];
    if (Math.abs(dist(a, b) - 2) > 1e-6 || Math.abs(dist(b, c) - 2) > 1e-6 || Math.abs(dist(a, c) - 2) > 1e-6) continue;
    const centre: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    raw.push({ normal: unit(centre), apex: a, centre });
  }
  // Number them: each face and the one opposite it get k and 21 - k.
  const nums = new Array<number>(raw.length).fill(0);
  let next = 1;
  // A fixed shuffle of 1..10 so neighbours are not in order, as on a real die.
  const order = [1, 7, 3, 9, 5, 2, 8, 4, 10, 6];
  raw.forEach((f, idx) => {
    if (nums[idx]) return;
    const opp = raw.findIndex((g) => dot(g.normal, f.normal) < -0.999);
    const k = order[(next++ - 1) % 10];
    nums[idx] = k;
    nums[opp] = 21 - k;
  });
  return raw.map((f, idx) => {
    const y = unit(sub(f.centre, f.apex)); // apex at the top, so "down" runs from the apex to the middle
    // Remove any part of y along the normal (it is zero for a regular face, but keep the frame exact).
    const yy = unit(sub(y, scale(f.normal, dot(y, f.normal))));
    const x = cross(yy, f.normal);
    return { n: nums[idx], normal: f.normal, x, y: yy };
  });
}
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

export const FACES: Face[] = buildFaces();
export const faceOf = (n: number): Face => FACES.find((f) => f.n === n) ?? FACES[0];

/** Distance from the middle of the die to the middle of a face, in units of one edge. */
export const INRADIUS = (3 * Math.sqrt(3) + Math.sqrt(15)) / 12;
/** Diameter across the corners, in units of one edge. */
export const SPAN = Math.sqrt(PHI * PHI + 1);

export const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mul = (a: M3, b: M3): M3 => {
  const r = new Array<number>(9).fill(0) as M3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};
export const transpose = (a: M3): M3 => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
export const apply = (m: M3, v: V3): V3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

/** Turn by `angle` around the unit `axis` (Rodrigues). */
export function axisAngle(axis: V3, angle: number): M3 {
  const [x, y, z] = unit(axis);
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
export const rotX = (a: number) => axisAngle([1, 0, 0], a);
export const rotY = (a: number) => axisAngle([0, 1, 0], a);

/** The axis and angle (0 to pi) of a rotation matrix. */
export function toAxisAngle(m: M3): { axis: V3; angle: number } {
  const tr = m[0] + m[4] + m[8];
  const angle = Math.acos(Math.min(1, Math.max(-1, (tr - 1) / 2)));
  if (angle < 1e-6) return { axis: [0, 1, 0], angle: 0 };
  if (Math.PI - angle < 1e-4) {
    // Half a turn: the axis is the column of (m + I) with the most weight.
    const cols: V3[] = [[m[0] + 1, m[3], m[6]], [m[1], m[4] + 1, m[7]], [m[2], m[5], m[8] + 1]];
    const best = cols.reduce((p, c) => (len(c) > len(p) ? c : p));
    return { axis: unit(best), angle };
  }
  return { axis: unit([m[7] - m[5], m[2] - m[6], m[3] - m[1]]), angle };
}

/** The slight lean the finished die rests at, so it still reads as a solid and not as a flat shape. */
export const REST_TILT = mul(rotX(-0.32), rotY(0.2));

/** The turn that leaves face `n` pointing at the viewer, number upright, leaning by REST_TILT. */
export function restingTurn(n: number): M3 {
  const f = faceOf(n);
  // Columns x, y, z carry the face frame into the world; the inverse brings the face to the front.
  const toWorld: M3 = [f.x[0], f.y[0], f.normal[0], f.x[1], f.y[1], f.normal[1], f.x[2], f.y[2], f.normal[2]];
  return mul(REST_TILT, transpose(toWorld));
}

/** The turn after `t` (0 to 1) of a roll that starts at `from` and settles at `to`, taking `extra` whole extra turns around its axis. */
export function spinBetween(from: M3, to: M3, t: number, extra: number, axisHint: V3 = [0.3, 1, 0.2]): M3 {
  const rel = mul(to, transpose(from));
  const { axis, angle } = toAxisAngle(rel);
  const useAxis = angle < 1e-6 ? unit(axisHint) : axis;
  const total = angle + Math.PI * 2 * extra;
  return mul(axisAngle(useAxis, total * easeOut(t)), from);
}

export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/** CSS matrix3d() for a rotation, optionally followed by a translation. */
export function css3d(m: M3, tx = 0, ty = 0, tz = 0): string {
  const f = (n: number) => (Math.abs(n) < 1e-9 ? 0 : +n.toFixed(5));
  return `matrix3d(${[f(m[0]), f(m[3]), f(m[6]), 0, f(m[1]), f(m[4]), f(m[7]), 0, f(m[2]), f(m[5]), f(m[8]), 0, f(tx), f(ty), f(tz), 1].join(',')})`;
}

/** How brightly a face with this outward normal is lit once the die is turned by `m` (0.35 to 1). */
export function lit(m: M3, normal: V3): number {
  const n = apply(m, normal);
  const light = unit([-0.35, -0.6, 0.72]);
  return 0.38 + 0.62 * Math.max(0, dot(n, light));
}

/** How long a roll takes from the throw to the die resting, in milliseconds. */
export const DICE_MS = 900;
