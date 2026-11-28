// The sky over a map: the light of the hour (warm at dawn and dusk, dark blue at night) and the
// weather (rain, a storm with lightning, snow, drifting fog, gusts of wind, cloud shadows), drawn
// by the browser on a canvas laid over the map. Nothing is downloaded. The canvas never takes a
// click, pauses while the tab is hidden or the map is off screen, and draws one still frame when
// the player asked for reduced motion. Settings → Game → Weather and time of day switches it off.
import { useEffect, useRef } from 'react';
import { WEATHER_TEXT, type Weather } from '../../../shared/weather';
import type { Translate } from '../i18n';
import { usePrefs } from '../ui/prefs';

/** "Thick fog", "Dichter Nebel": the weather as a label. */
export function weatherLabel(w: Weather, t: Translate): string {
  const s = t(WEATHER_TEXT[w]);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A small sign for the weather; the clear sky shows the moon at night. */
export function weatherEmoji(w: Weather, minutes?: number): string {
  const night = minutes !== undefined && isNight(minutes);
  switch (w) {
    case 'clear': return night ? '🌙' : '☀️';
    case 'clouds': return '☁️';
    case 'rain': return '🌧️';
    case 'storm': return '⛈️';
    case 'fog': return '🌫️';
    case 'snow': return '❄️';
    case 'wind': return '💨';
  }
}

const hourOf = (minutes: number) => (((minutes % 1440) + 1440) % 1440) / 60;
const isNight = (minutes: number) => { const h = hourOf(minutes); return h >= 21 || h < 5; };

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

interface Drop { x: number; y: number; v: number; len: number; phase: number; r: number }

/** The tint of the hour, as layers from the top of the map down. Day is untinted. */
function hourTint(minutes: number): { top: string; bottom: string } | null {
  const h = hourOf(minutes);
  if (h >= 21 || h < 4.5) return { top: 'rgba(8, 14, 44, 0.5)', bottom: 'rgba(10, 18, 52, 0.36)' };
  if (h < 5.5) return { top: 'rgba(30, 28, 70, 0.42)', bottom: 'rgba(60, 40, 80, 0.26)' };
  if (h < 7) return { top: 'rgba(120, 90, 150, 0.2)', bottom: 'rgba(255, 160, 90, 0.16)' };
  if (h >= 19) return { top: 'rgba(70, 40, 100, 0.3)', bottom: 'rgba(255, 110, 50, 0.18)' };
  if (h >= 17.5) return { top: 'rgba(255, 170, 80, 0.06)', bottom: 'rgba(255, 130, 50, 0.12)' };
  return null;
}

/** How much the weather darkens the map, on top of the hour. */
const GLOOM: Record<Weather, number> = { clear: 0, clouds: 0.1, rain: 0.18, storm: 0.3, fog: 0.04, snow: 0.06, wind: 0.04 };

/** Particles per 10,000 square pixels, and the most there may be. Phones get fewer by their smaller size. */
const DENSITY: Partial<Record<Weather, { per: number; max: number }>> = {
  rain: { per: 4, max: 220 },
  storm: { per: 7, max: 380 },
  snow: { per: 2.6, max: 170 },
  wind: { per: 0.9, max: 46 },
  fog: { per: 0.06, max: 8 },
  clouds: { per: 0.04, max: 5 },
};

export interface SkyProps {
  weather: Weather | undefined | null;
  /** World minutes, for the light of the hour. Leave out to draw only the weather (the battle map has its own light). */
  minutes?: number;
  className?: string;
}

export function Sky({ weather, minutes, className }: SkyProps) {
  const prefs = usePrefs();
  const canvas = useRef<HTMLCanvasElement>(null);
  const kind: Weather = weather ?? 'clear';
  // The hour only matters in steps; a new minute does not restart the animation.
  const tintKey = minutes === undefined ? 'none' : JSON.stringify(hourTint(minutes));
  const on = prefs.weatherFx && (kind !== 'clear' || (minutes !== undefined && hourTint(minutes) !== null));

  useEffect(() => {
    const el = canvas.current;
    if (!el || !on) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const still = reducedMotion();
    const tint = minutes === undefined ? null : hourTint(minutes);
    // Fog at night is grey-blue, not white: it takes the dark of the hour instead of lighting the map up.
    const mist = minutes !== undefined && isNight(minutes) ? '92, 102, 122' : '214, 218, 222';
    let w = 0, h = 0, dpr = 1;
    let drops: Drop[] = [];
    let raf = 0, last = 0, visible = true, flash = 0, nextFlash = 3 + Math.random() * 6;

    const seed = () => {
      const d = DENSITY[kind];
      const n = d ? Math.min(d.max, Math.max(kind === 'fog' || kind === 'clouds' ? 3 : 8, Math.round((w * h) / 10000 * d.per))) : 0;
      drops = Array.from({ length: n }, () => newDrop(true));
    };
    const newDrop = (anywhere: boolean): Drop => {
      const r = Math.random();
      switch (kind) {
        case 'rain': case 'storm':
          return { x: Math.random() * (w + 80) - 40, y: anywhere ? Math.random() * h : -20, v: (kind === 'storm' ? 780 : 560) + r * 240, len: (kind === 'storm' ? 14 : 10) + r * 8, phase: 0, r };
        case 'snow':
          return { x: Math.random() * w, y: anywhere ? Math.random() * h : -6, v: 26 + r * 42, len: 0, phase: Math.random() * Math.PI * 2, r: 0.9 + r * 1.8 };
        case 'wind':
          return { x: anywhere ? Math.random() * w : -80, y: Math.random() * h, v: 520 + r * 380, len: 30 + r * 50, phase: Math.random() * Math.PI * 2, r };
        default: // fog banks and cloud shadows: big soft blobs that drift
          return { x: anywhere ? Math.random() * w : -w * 0.4, y: Math.random() * h, v: (kind === 'fog' ? 8 : 12) + r * 10, len: 0, phase: 0, r: Math.max(w, h) * (0.28 + r * 0.3) };
      }
    };

    const resize = () => {
      const box = el.getBoundingClientRect();
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      w = Math.max(1, Math.round(box.width)); h = Math.max(1, Math.round(box.height));
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (still) frame(0);
    };

    const paint = () => {
      ctx.clearRect(0, 0, w, h);
      if (tint) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, tint.top); g.addColorStop(1, tint.bottom);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      if (GLOOM[kind]) { ctx.fillStyle = `rgba(28, 32, 40, ${GLOOM[kind]})`; ctx.fillRect(0, 0, w, h); }
      if (kind === 'fog') { ctx.fillStyle = `rgba(${mist}, 0.2)`; ctx.fillRect(0, 0, w, h); }
      switch (kind) {
        case 'rain': case 'storm': {
          const slant = kind === 'storm' ? 0.32 : 0.14;
          ctx.strokeStyle = kind === 'storm' ? 'rgba(200, 212, 235, 0.5)' : 'rgba(190, 205, 230, 0.42)';
          ctx.lineWidth = 1; ctx.lineCap = 'round';
          ctx.beginPath();
          for (const d of drops) { ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * slant, d.y - d.len); }
          ctx.stroke();
          break;
        }
        case 'snow':
          ctx.fillStyle = 'rgba(245, 248, 255, 0.85)';
          ctx.beginPath();
          for (const d of drops) { ctx.moveTo(d.x + d.r, d.y); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); }
          ctx.fill();
          break;
        case 'wind':
          ctx.strokeStyle = 'rgba(235, 230, 215, 0.2)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
          ctx.beginPath();
          for (const d of drops) { const sway = Math.sin(d.phase) * 4; ctx.moveTo(d.x, d.y + sway); ctx.quadraticCurveTo(d.x - d.len / 2, d.y + sway - 3, d.x - d.len, d.y + sway); }
          ctx.stroke();
          break;
        case 'fog': case 'clouds':
          for (const d of drops) {
            const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r);
            const c = kind === 'fog' ? `rgba(${mist}, ${0.22 + d.v / 200})` : 'rgba(20, 24, 32, 0.12)';
            g.addColorStop(0, c); g.addColorStop(1, kind === 'fog' ? `rgba(${mist}, 0)` : 'rgba(20, 24, 32, 0)');
            ctx.fillStyle = g; ctx.fillRect(d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
          }
          break;
      }
      if (flash > 0) { ctx.fillStyle = `rgba(235, 240, 255, ${Math.min(0.42, flash)})`; ctx.fillRect(0, 0, w, h); }
    };

    const step = (dt: number) => {
      for (let i = 0; i < drops.length; i++) {
        const d = drops[i];
        switch (kind) {
          case 'rain': case 'storm':
            d.y += d.v * dt; d.x += d.v * dt * (kind === 'storm' ? 0.32 : 0.14);
            if (d.y - d.len > h) drops[i] = newDrop(false);
            break;
          case 'snow':
            d.phase += dt * (0.8 + d.r * 0.3); d.y += d.v * dt; d.x += Math.sin(d.phase) * 14 * dt + 6 * dt;
            if (d.y > h + 6) drops[i] = newDrop(false);
            break;
          case 'wind':
            d.x += d.v * dt; d.phase += dt * 3;
            if (d.x - d.len > w) drops[i] = newDrop(false);
            break;
          default:
            d.x += d.v * dt;
            if (d.x - d.r > w) drops[i] = newDrop(false);
        }
      }
      if (kind === 'storm') {
        nextFlash -= dt;
        // A double flicker, then darkness again for six to fourteen seconds.
        if (nextFlash <= 0) { flash = 0.42; nextFlash = Math.random() < 0.35 ? 0.16 : 6 + Math.random() * 8; }
        flash = Math.max(0, flash - dt * 1.8);
      }
    };

    const frame = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      if (!still) step(dt);
      paint();
      if (!still && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (still || !visible || document.hidden) return; cancelAnimationFrame(raf); last = 0; raf = requestAnimationFrame(frame); };

    const sizeWatch = new ResizeObserver(resize);
    sizeWatch.observe(el);
    const seen = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((e) => { visible = e.some((x) => x.isIntersecting); wake(); }) : null;
    seen?.observe(el);
    document.addEventListener('visibilitychange', wake);
    resize();
    wake();
    return () => { cancelAnimationFrame(raf); sizeWatch.disconnect(); seen?.disconnect(); document.removeEventListener('visibilitychange', wake); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, tintKey, on]);

  if (!on) return null;
  return <canvas ref={canvas} className={`sky${className ? ` ${className}` : ''}`} data-weather={kind} aria-hidden="true" />;
}
