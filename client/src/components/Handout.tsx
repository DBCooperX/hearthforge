// Handouts as props: a letter with a wax seal, a hand-drawn map, a wanted poster nailed up, a torn scrap. Everything is
// drawn here in the browser (paper, ink, seal, nails, the map's coast and roads), the same every time it is opened,
// so no picture is bought or downloaded. The Dungeon Master's words are the only content.
import { StoryPeek } from './StoryPeek';
import { useEffect, useId, useMemo, type CSSProperties, type ReactNode } from 'react';
import { HANDOUT_LABELS, seeded, type Handout } from '../../../shared/handouts';
import { useT } from '../i18n';
import { sfx } from '../ui/sound';
import { CloseButton } from '../ui/Window';

const paragraphs = (text: string) => text.split(/\n+/).map((p) => p.trim()).filter(Boolean);

/** The ragged edge of old paper: the paper layer is displaced by noise, the writing on it is not. */
function Rough({ id, seed, scale = 7 }: { id: string; seed: number; scale?: number }) {
  return (
    <svg className="ho-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <filter id={id} x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed={seed % 997} result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale={scale} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

/** A wax seal in the colour of the writer: a ring, a pressed rim and the first letter of the name. */
function Seal({ name, seed }: { name: string; seed: number }) {
  const r = seeded(seed + 3);
  const hue = [352, 8, 28, 210][Math.floor(r() * 4)];
  const letter = (name.replace(/^(Reeve|Lord|Lady|Sir|Old|Vogt|Herr|Frau)\s+/iu, '').trim().charAt(0) || '·').toUpperCase();
  const id = useId().replace(/:/g, '');
  return (
    <svg className="ho-seal" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <radialGradient id={`w${id}`} cx="38%" cy="32%" r="70%"><stop offset="0" stopColor={`hsl(${hue} 62% 46%)`} /><stop offset="1" stopColor={`hsl(${hue} 70% 22%)`} /></radialGradient>
      </defs>
      <path d="M32 4c5 0 7 4 12 5 6 1 10 5 9 11 0 4 4 7 3 12-1 5-5 6-6 11-1 6-6 9-12 9-4 0-6 3-11 2-6-1-8-6-10-10-3-4-7-6-6-12 1-5 4-7 5-12 1-6 7-8 11-9 2 0 3-7 5-7Z" fill={`url(#w${id})`} />
      <circle cx="32" cy="33" r="17" fill="none" stroke="rgba(0,0,0,0.28)" strokeWidth="2" />
      <circle cx="32" cy="33" r="14.500" fill="none" stroke="rgba(255,220,200,0.22)" strokeWidth="1" />
      <text x="32" y="40" textAnchor="middle" fontFamily="Cinzel, Georgia, serif" fontWeight="700" fontSize="21" fill="rgba(20,4,0,0.55)">{letter}</text>
    </svg>
  );
}

/** A map drawn from the seed: a coast, hills, a river, and the places on it joined by a dotted way. */
function MapDrawing({ h }: { h: Handout }) {
  const art = useMemo(() => {
    const r = seeded(h.seed);
    const W = 420, H = 300;
    // The land: a closed blob around the middle, smoothed through its points.
    const n = 11, cx = W / 2, cy = H / 2;
    const pts = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      const k = 0.78 + r() * 0.34;
      return [cx + Math.cos(a) * (W * 0.42) * k, cy + Math.sin(a) * (H * 0.4) * k] as const;
    });
    const mid = (a: readonly [number, number], b: readonly [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
    let land = `M${mid(pts[n - 1], pts[0]).map((x) => x.toFixed(1)).join(' ')}`;
    for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); land += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`; }
    land += 'Z';
    // Places on a jittered 4 x 3 grid, picked in a shuffled order so they never share a cell.
    const cells = Array.from({ length: 12 }, (_, i) => i).sort(() => r() - 0.5);
    const spots = h.extra.slice(0, 8).map((name, i) => {
      const c = cells[i % cells.length];
      return { name, x: 62 + (c % 4) * 88 + r() * 26, y: 56 + Math.floor(c / 4) * 78 + r() * 22 };
    });
    // A river from the top edge of the land to the bottom, bending twice.
    const rx = 120 + r() * 180;
    const river = `M${rx.toFixed(0)} 30 C${(rx - 60 + r() * 120).toFixed(0)} 100 ${(rx - 60 + r() * 120).toFixed(0)} 190 ${(rx + (r() - 0.5) * 80).toFixed(0)} 272`;
    // Hills as small tufts of strokes, away from the places.
    const hills = Array.from({ length: 9 }, () => ({ x: 50 + r() * 320, y: 44 + r() * 210 })).filter((p) => spots.every((s) => Math.hypot(s.x - p.x, s.y - p.y) > 34));
    const way = spots.length > 1 ? `M${spots.map((s) => `${s.x.toFixed(0)} ${s.y.toFixed(0)}`).join(' L')}` : '';
    const rose = { x: W - 48, y: H - 48 };
    return { W, H, land, spots, river, hills, way, rose };
  }, [h.seed, h.extra]);
  return (
    <svg className="ho-mapdraw" viewBox={`0 0 ${art.W} ${art.H}`} role="img" aria-label={h.title}>
      <path d={art.land} className="ho-land" />
      <path d={art.land} className="ho-shore" />
      <path d={art.river} className="ho-river" />
      {art.hills.map((p, i) => <path key={i} className="ho-hill" d={`M${p.x - 9} ${p.y + 5} L${p.x} ${p.y - 7} L${p.x + 9} ${p.y + 5} M${p.x - 3} ${p.y + 5} L${p.x + 4} ${p.y - 1} L${p.x + 13} ${p.y + 5}`} />)}
      {art.way && <path d={art.way} className="ho-way" />}
      {art.spots.map((s, i) => (
        <g key={i} transform={`translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`}>
          <path d="M-5 -5 L5 5 M5 -5 L-5 5" className="ho-x" />
          <text x="0" y="-11" textAnchor="middle" className="ho-place">{s.name}</text>
        </g>
      ))}
      <g transform={`translate(${art.rose.x} ${art.rose.y})`} className="ho-rose">
        <path d="M0 -22 L5 0 L0 22 L-5 0Z M-22 0 L0 -5 L22 0 L0 5Z" />
        <circle r="9" fill="none" />
        <text y="-26" textAnchor="middle">N</text>
      </g>
    </svg>
  );
}

/** One handout as a prop. `large` is the size it opens at. */
export function HandoutProp({ handout: h, large }: { handout: Handout; large?: boolean }) {
  const t = useT();
  const id = `ho${useId().replace(/:/g, '')}`;
  const r = seeded(h.seed);
  const tilt = (r() - 0.5) * (h.kind === 'poster' ? 2.2 : 3.4);
  const style = { '--ho-tilt': `${tilt.toFixed(2)}deg` } as CSSProperties;
  const body = paragraphs(h.text);
  let inner: ReactNode;
  if (h.kind === 'letter') {
    inner = (
      <>
        {h.extra[0] && <p className="ho-to">{t('To {name}', { name: h.extra[0] })}</p>}
        {body.map((p, i) => <p key={i}>{p}</p>)}
        {h.from && <p className="ho-sign">{h.from}</p>}
        {h.from && <Seal name={h.from} seed={h.seed} />}
      </>
    );
  } else if (h.kind === 'poster') {
    inner = (
      <>
        <p className="ho-wanted">{t('Wanted')}</p>
        <h3 className="ho-name">{h.title}</h3>
        <div className="ho-rule" aria-hidden="true" />
        {body.map((p, i) => <p key={i}>{p}</p>)}
        {h.extra[0] && <p className="ho-reward"><small>{t('Reward')}</small>{h.extra[0]}</p>}
        {h.from && <p className="ho-by">{h.from}</p>}
      </>
    );
  } else if (h.kind === 'map') {
    inner = (
      <>
        <MapDrawing h={h} />
        <p className="ho-cartouche">{h.title}</p>
        {body.map((p, i) => <p key={i} className="ho-caption">{p}</p>)}
        {h.from && <p className="ho-by">{h.from}</p>}
      </>
    );
  } else {
    inner = (
      <>
        {body.map((p, i) => <p key={i}>{p}</p>)}
        {h.from && <p className="ho-sign">{h.from}</p>}
      </>
    );
  }
  return (
    <figure className={`handout-prop ho-${h.kind}${large ? ' large' : ''}`} style={style} aria-label={h.title}>
      <Rough id={id} seed={h.seed} scale={h.kind === 'map' ? 5 : h.kind === 'note' ? 9 : 7} />
      <div className="ho-paper" style={{ filter: `url(#${id})` }} aria-hidden="true" />
      {h.kind === 'poster' && <>{['tl', 'tr', 'bl', 'br'].map((c) => <i key={c} className={`ho-nail ${c}`} />)}</>}
      <div className="ho-body">
        {h.kind !== 'poster' && h.kind !== 'map' && <h3 className="ho-title">{h.title}</h3>}
        {inner}
      </div>
    </figure>
  );
}

/** The prop opened large over the story, with its title and a way out (Esc, the button, a click beside it). */
export function HandoutViewer({ handout, onClose }: { handout: Handout; onClose: () => void }) {
  const t = useT();
  useEffect(() => {
    sfx('page');
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="handout-viewer" role="dialog" aria-modal="true" aria-label={handout.title} onClick={onClose}>
      <div className="handout-stage" onClick={(e) => e.stopPropagation()}>
        <div className="handout-bar"><span>{t(HANDOUT_LABELS[handout.kind])}</span><CloseButton onClose={onClose} /></div>
        <HandoutProp handout={handout} large />
      </div>
      <StoryPeek onBack={onClose} />
    </div>
  );
}
