import { describe, expect, it } from 'vitest';
import { areaOutline } from './fx';

describe('the shape of a spell on the ground', () => {
  it('draws a sphere as a ring around its centre', () => {
    const pts = areaOutline('sphere', { x: 100, y: 100 }, { x: 100, y: 100 }, 40);
    expect(pts.length).toBeGreaterThan(20);
    for (const p of pts) expect(Math.hypot(p.x - 100, p.y - 100)).toBeCloseTo(40, 5);
  });
  it('draws a cone from its tip, opening towards the aim', () => {
    const pts = areaOutline('cone', { x: 0, y: 0 }, { x: 50, y: 0 }, 60);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    const far = pts.slice(1);
    for (const p of far) { expect(Math.hypot(p.x, p.y)).toBeCloseTo(60, 5); expect(p.x).toBeGreaterThan(0); }
    // As wide as the rules' cone: the edges lie about thirty degrees either side.
    const edge = far[0];
    expect(Math.atan2(edge.y, edge.x)).toBeCloseTo(-Math.acos(0.86), 5);
  });
  it('draws a line as a strip of the given width', () => {
    const [a, b, c, d] = areaOutline('line', { x: 0, y: 0 }, { x: 0, y: 10 }, 100, 10);
    expect(b.y - a.y).toBeCloseTo(100, 5);
    expect(Math.abs(a.x - d.x)).toBeCloseTo(10, 5);
    expect(c.y).toBeCloseTo(100, 5);
  });
});
