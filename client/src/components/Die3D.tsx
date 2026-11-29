// A d20 that really turns: twenty numbered faces in CSS 3D, thrown, bouncing and settling on the number
// the server rolled. The animation never decides anything; it always ends on `value`.
// Reduced motion, or the dice switched to flat in Settings, shows the die already at rest.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DICE_MS, FACES, INRADIUS, SPAN, axisAngle, css3d, easeOut, lit, mul, restingTurn, spinBetween, type M3, type V3 } from '../dice/geometry';
import type { DiceSkin } from '../dice/skins';

export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

interface Props {
  /** The number it settles on. While null the die spins in the air (waiting for the server). */
  value: number | null;
  /** While `value` is null: turn slowly (waiting to be thrown) or fast (in the air, waiting for the server). */
  spin?: 'slow' | 'fast';
  /** Throw it: from off to the side, bouncing. Without it the die turns on the spot. */
  fly?: boolean;
  skin: DiceSkin;
  /** Width in pixels of the whole die. */
  size?: number;
  /** A dimmed die, such as the roll advantage or disadvantage left out. */
  dim?: boolean;
  /** Seed for where the throw comes from, so two dice in one throw differ. */
  lane?: number;
  onLanded?: () => void;
  className?: string;
}

const rand = () => Math.random();

export function Die3D({ value, spin = 'fast', fly = false, skin, size = 120, dim = false, lane = 0, onLanded, className = '' }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const faceEls = useRef<(HTMLDivElement | null)[]>([]);
  const turn = useRef<M3>(axisAngle([rand() - 0.5, rand() - 0.5 + 0.2, rand() - 0.5], rand() * 6));
  const [done, setDone] = useState(false);
  const landed = useRef(onLanded);
  landed.current = onLanded;

  const edge = size / SPAN;
  const w = edge * 1.015; // a hair more than an edge so the faces meet without seams
  const h = (w * Math.sqrt(3)) / 2;
  const faces = useMemo(() => FACES, []);

  const paint = (m: M3, x = 0, y = 0, z = 0, lift = 0, squash = 1) => {
    const el = body.current;
    if (!el) return;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${(y - lift).toFixed(1)}px, ${z.toFixed(1)}px) ${css3d(m)} scale3d(1, ${squash.toFixed(3)}, 1)`;
    faces.forEach((f, i) => { faceEls.current[i]?.style.setProperty('--lit', lit(m, f.normal).toFixed(3)); });
  };

  useEffect(() => {
    let raf = 0;
    setDone(false);
    const stop = () => cancelAnimationFrame(raf);
    // Every die is thrown from the left and a little above, its own way.
    const startX = (fly ? -1 : 0) * (size * 2.6 + lane * 40);
    const hop = size * 0.55;
    const axis: V3 = [rand() - 0.5, 1 + rand(), rand() - 0.5];
    const dir = lane % 2 ? -1 : 1;

    if (value === null) {
      // Waiting for the result: keeps turning, a little above its place.
      if (reducedMotion()) { paint(turn.current); return stop; }
      let last = performance.now();
      const loop = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000); last = now;
        turn.current = mul(axisAngle(axis, dir * dt * (spin === 'fast' ? 9 : 1.1)), turn.current);
        paint(turn.current, 0, 0, 0, spin === 'fast' ? Math.abs(Math.sin(now / 160)) * size * 0.08 : 0);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      return stop;
    }

    const target = restingTurn(value);
    if (reducedMotion()) { turn.current = target; paint(target); setDone(true); landed.current?.(); return stop; }
    const from = turn.current;
    const extra = 2 + Math.floor(rand() * 2);
    const t0 = performance.now();
    const ms = fly ? DICE_MS : DICE_MS * 0.7;
    const loop = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const m = spinBetween(from, target, t, extra, axis);
      // Along the floor: slides in fast and slows. Up and down: bounces that die away.
      const slide = fly ? startX * (1 - easeOut(t)) : 0;
      const bounce = Math.abs(Math.sin(t * Math.PI * 3.2)) * Math.pow(1 - t, 1.6);
      const lift = bounce * hop * (fly ? 1 : 0.4);
      paint(m, slide, 0, 0, lift, 1 - Math.max(0, 0.06 - lift / hop) * 0.5);
      if (t < 1) raf = requestAnimationFrame(loop);
      else { turn.current = target; paint(target); setDone(true); landed.current?.(); }
    };
    raf = requestAnimationFrame(loop);
    return stop;
  }, [value, fly, spin]);

  const shadowStyle = { width: size * 0.8, height: size * 0.16 };
  return (
    <div className={`die3d${dim ? ' dim' : ''} ${className}`} data-skin={skin} style={{ width: size, height: size * 1.1 }} aria-hidden>
      <div className="die3d-stage">
        <div className="die3d-shadow" style={shadowStyle} />
        <div className="die3d-body" ref={body}>
          {faces.map((f, i) => (
            <div key={f.n} ref={(el) => { faceEls.current[i] = el; }} className={`die3d-face${f.n === 6 || f.n === 9 ? ' underline' : ''}`}
              style={{
                width: w, height: h, left: -w / 2, top: -(2 * h) / 3,
                transform: css3d([f.x[0], f.y[0], f.normal[0], f.x[1], f.y[1], f.normal[1], f.x[2], f.y[2], f.normal[2]], f.normal[0] * INRADIUS * edge, f.normal[1] * INRADIUS * edge, f.normal[2] * INRADIUS * edge),
                fontSize: edge * 0.36,
              }}>
              <span>{f.n}</span>
            </div>
          ))}
        </div>
      </div>
      {value !== null && <b className={`die3d-value${done ? ' on' : ''}`}>{value}</b>}
    </div>
  );
}
