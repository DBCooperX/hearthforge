import { describe, expect, it } from 'vitest';
import { FACES, INRADIUS, REST_TILT, apply, faceOf, mul, restingTurn, spinBetween, toAxisAngle, transpose, axisAngle, IDENTITY } from './geometry';

describe('the d20', () => {
  it('has twenty faces numbered 1 to 20 with opposite faces adding up to 21', () => {
    expect(FACES.length).toBe(20);
    expect(FACES.map((f) => f.n).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    for (const f of FACES) {
      const opp = FACES.find((g) => g.normal[0] * f.normal[0] + g.normal[1] * f.normal[1] + g.normal[2] * f.normal[2] < -0.999)!;
      expect(f.n + opp.n).toBe(21);
    }
  });
  it('has right-handed face frames', () => {
    for (const f of FACES) {
      const c = [f.x[1] * f.y[2] - f.x[2] * f.y[1], f.x[2] * f.y[0] - f.x[0] * f.y[2], f.x[0] * f.y[1] - f.x[1] * f.y[0]];
      expect(c[0]).toBeCloseTo(f.normal[0], 5); expect(c[1]).toBeCloseTo(f.normal[1], 5); expect(c[2]).toBeCloseTo(f.normal[2], 5);
    }
    expect(INRADIUS).toBeCloseTo(0.7558, 3);
  });
  it('lands every number facing the viewer', () => {
    for (let n = 1; n <= 20; n++) {
      const m = restingTurn(n);
      const out = apply(m, faceOf(n).normal);
      const tilted = apply(REST_TILT, [0, 0, 1]);
      expect(out[0]).toBeCloseTo(tilted[0], 5); expect(out[1]).toBeCloseTo(tilted[1], 5); expect(out[2]).toBeCloseTo(tilted[2], 5);
      // No other face points closer to the viewer.
      const best = FACES.reduce((p, f) => (apply(m, f.normal)[2] > apply(m, p.normal)[2] ? f : p));
      expect(best.n).toBe(n);
    }
  });
  it('spins from anywhere and ends exactly on the target', () => {
    const from = axisAngle([1, 2, 3], 2.1);
    const to = restingTurn(17);
    const end = spinBetween(from, to, 1, 3);
    for (let i = 0; i < 9; i++) expect(end[i]).toBeCloseTo(to[i], 5);
    const start = spinBetween(from, to, 0, 3);
    for (let i = 0; i < 9; i++) expect(start[i]).toBeCloseTo(from[i], 5);
    expect(toAxisAngle(mul(IDENTITY, transpose(IDENTITY))).angle).toBe(0);
  });
});
