// The rest scene: the screen of every rest, long or short, round a campfire in the open or the hearth of a room at the
// inn. The place is a picture painted once per kind of place for the whole server (shared/restScenes.ts); until it is
// there, the sky, the hills or the room and the fire are drawn here in the browser, the same every time for the same
// camp. Everyone in the party stands round the fire as their painted battle figure (the player's own hero too), or as
// the drawn one until it is painted, in warm flickering firelight. The first hero on watch carries the lantern;
// companions may say something short, or ask a hero a question the player can answer. Nobody ever speaks for a hero.
// Whatever the story says while the scene is open is shown here too, so the player never has to leave it to follow.
// Also here: the dialog where the players set the watch order.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { seeded } from '../../../shared/handouts';
import { MAX_WATCHES, campBackdrop, campSpot, type CampScene, type CampTalk } from '../../../shared/camp';
import { isIndoorRest, REST_FIRE_Y } from '../../../shared/restScenes';
import type { Character, GameState, LogEntry } from '../../../shared/types';
import type { Connection } from '../net';
import { artOfCharacter, companionFace, heroUrl } from '../game/heroArt';
import { figureFacing, onFigureLoaded, paintedFigure } from '../game/paintedFigures';
import { onRestArt, restArt } from '../game/restArt';
import { useT } from '../i18n';
import { sfx } from '../ui/sound';
import { CloseButton, Window } from '../ui/Window';
import { Sky, weatherLabel } from './Sky';
import { hourOf } from '../../../shared/hex';

const FIRE_TOP = `${REST_FIRE_Y * 100}%`;

/** The drawn place, while no painted one is there: the sky and the hills in the open, a dark room indoors. */
function Backdrop({ camp }: { camp: CampScene }) {
  const indoor = isIndoorRest(campSpot(camp));
  const art = useMemo(() => {
    const r = seeded(camp.seed);
    const stars = Array.from({ length: 70 }, () => ({ x: r() * 1000, y: r() * 340, s: 0.6 + r() * 1.6, d: r() * 4 }));
    const ridge = (base: number, amp: number, step: number) => {
      let d = `M0 ${base}`;
      for (let x = 0; x <= 1000; x += step) d += ` L${x} ${(base - r() * amp).toFixed(0)}`;
      return `${d} L1000 667 L0 667Z`;
    };
    const trees = Array.from({ length: 9 }, () => ({ x: 20 + r() * 960, h: 60 + r() * 70, side: r() }));
    return { stars, far: ridge(390, 60, 50), near: ridge(430, 40, 40), trees };
  }, [camp.seed]);
  const h = hourOf(camp.minutes);
  const dusk = h >= 17 && h < 21;
  const day = h >= 6 && h < 17;
  if (indoor) {
    return (
      <svg className="camp-art" viewBox="0 0 1000 667" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="camp-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c0805" /><stop offset="0.6" stopColor="#2a1a10" /><stop offset="1" stopColor="#3a2414" /></linearGradient>
          <radialGradient id="camp-floor" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#4a3020" /><stop offset="1" stopColor="#120c08" /></radialGradient>
          <radialGradient id="camp-glow" cx="50%" cy="66%" r="50%"><stop offset="0" stopColor="rgba(255,170,70,0.5)" /><stop offset="0.5" stopColor="rgba(255,110,30,0.14)" /><stop offset="1" stopColor="rgba(255,110,30,0)" /></radialGradient>
        </defs>
        <rect width="1000" height="667" fill="url(#camp-wall)" />
        {[120, 380, 620, 880].map((x) => <rect key={x} x={x} y="0" width="26" height="420" fill="#140d08" />)}
        <rect y="60" width="1000" height="22" fill="#140d08" />
        <ellipse cx="500" cy="520" rx="560" ry="190" fill="url(#camp-floor)" />
        <rect width="1000" height="667" fill="url(#camp-glow)" />
      </svg>
    );
  }
  return (
    <svg className="camp-art" viewBox="0 0 1000 667" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="camp-sky" x1="0" y1="0" x2="0" y2="1">
          {day ? <><stop offset="0" stopColor="#5c86b0" /><stop offset="0.7" stopColor="#a9c2cf" /><stop offset="1" stopColor="#d8cfae" /></>
            : dusk ? <><stop offset="0" stopColor="#1a1c4a" /><stop offset="0.6" stopColor="#5a3a6a" /><stop offset="1" stopColor="#c0683a" /></>
            : <><stop offset="0" stopColor="#05081c" /><stop offset="0.7" stopColor="#101a3c" /><stop offset="1" stopColor="#1c2448" /></>}
        </linearGradient>
        <radialGradient id="camp-glow" cx="50%" cy="66%" r="46%"><stop offset="0" stopColor={day ? 'rgba(255,170,70,0.18)' : 'rgba(255,170,70,0.55)'} /><stop offset="0.5" stopColor="rgba(255,110,30,0.12)" /><stop offset="1" stopColor="rgba(255,110,30,0)" /></radialGradient>
        <radialGradient id="camp-ground" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor={day ? '#6a6a3a' : '#3a2a1a'} /><stop offset="1" stopColor={day ? '#3a3a22' : '#14110d'} /></radialGradient>
      </defs>
      <rect width="1000" height="667" fill="url(#camp-sky)" />
      {!day && art.stars.map((s, i) => <circle key={i} className="camp-star" cx={s.x} cy={s.y} r={s.s} style={{ animationDelay: `${s.d}s` }} />)}
      {!day && <><circle cx="840" cy="96" r="26" fill="#f1ead0" opacity={dusk ? 0.55 : 0.9} /><circle cx="850" cy="90" r="24" fill="#05081c" opacity={dusk ? 0.2 : 0.55} /></>}
      <path d={art.far} fill={day ? '#4c6a5a' : '#0d1230'} />
      <path d={art.near} fill={day ? '#38523e' : '#0a0d20'} />
      {art.trees.map((tr, i) => <path key={i} d={`M${tr.x} 450 L${tr.x - tr.h * 0.22} 450 L${tr.x} ${450 - tr.h} L${tr.x + tr.h * 0.22} 450Z`} fill={day ? (tr.side > 0.5 ? '#25402c' : '#2c4a32') : tr.side > 0.5 ? '#08101a' : '#0b1420'} />)}
      <ellipse cx="500" cy="520" rx="540" ry="170" fill="url(#camp-ground)" />
      <rect width="1000" height="667" fill="url(#camp-glow)" />
    </svg>
  );
}

/** The drawn fire: logs, three tongues of flame that flicker out of step. Only while the place is not painted. */
function Fire() {
  return (
    <div className="camp-fire" aria-hidden="true">
      <svg viewBox="0 0 150 130" width="150" height="130">
        <ellipse cx="75" cy="116" rx="52" ry="9" fill="rgba(0,0,0,0.5)" />
        <g className="camp-flame f1"><path d="M75 8c6 22-18 34-18 62a22 22 0 0 0 44 2c8 8 10 16 10 24H46c-12-14-12-30-4-46 10-16 30-20 33-42Z" fill="#e8601c" /></g>
        <g className="camp-flame f2"><path d="M75 36c4 16-12 24-12 42a14 14 0 0 0 28 0c0-10-6-14-8-22-2-6-2-12-8-20Z" fill="#f6a22c" /></g>
        <g className="camp-flame f3"><path d="M75 62c2 10-6 14-6 22a7 7 0 0 0 14 0c0-6-4-8-5-14-1-3-1-6-3-8Z" fill="#ffe08a" /></g>
        <path d="M30 108 108 92M120 108 42 92" stroke="#3b2718" strokeWidth="10" strokeLinecap="round" />
        <path d="M30 108 108 92M120 108 42 92" stroke="#5b3b22" strokeWidth="3" strokeLinecap="round" opacity="0.7" />
      </svg>
    </div>
  );
}

/** Embers that rise from the fire, painted or drawn. */
function Embers({ seed }: { seed: number }) {
  const embers = useMemo(() => { const r = seeded(seed + 7); return Array.from({ length: 12 }, () => ({ x: -40 + r() * 80, d: r() * 3, s: 2.4 + r() * 2.4 })); }, [seed]);
  return <div className="camp-embers" aria-hidden="true">{embers.map((e, i) => <i key={i} className="camp-ember" style={{ left: e.x, animationDelay: `${e.d}s`, animationDuration: `${e.s}s` }} />)}</div>;
}

/** Where someone stands round the fire, in shares of the stage: an arc behind and beside the fire, never in front of it. */
export function campSpots(n: number): { x: number; y: number; depth: number; side: -1 | 1 }[] {
  const out: { x: number; y: number; depth: number; side: -1 | 1 }[] = [];
  for (let i = 0; i < n; i++) {
    // From the left front, round the back, to the right front. Nobody stands right in front, hiding the fire.
    const f = n === 1 ? 0.18 : i / (n - 1);
    const a = Math.PI * (0.88 + 1.24 * f);
    const x = 0.5 + Math.cos(a) * 0.3, y = REST_FIRE_Y + Math.sin(a) * 0.1;
    const depth = 0.75 + (y - (REST_FIRE_Y - 0.1)) / 0.2 * 0.35;
    // Everyone looks at the fire, also those right behind it: they turn to the side they stand on.
    out.push({ x, y, depth, side: x < 0.5 ? -1 : 1 });
  }
  return out;
}

/**
 * The whole figure of someone at the fire, at rest: the painted battle figure without the weapons the battle map draws
 * into its hands (hero figures are painted empty-handed), or the drawn one with its weapon and shield put away.
 * Both look to the right unless their painting says otherwise, like on the battle map, so they can be turned to the fire.
 */
function useFigure(c: Character | null, items: GameState['items']): { src: string; facing: number; painted: boolean } | null {
  const [, bump] = useState(0);
  useEffect(() => onFigureLoaded(() => bump((n) => n + 1)), []);
  const base = c ? paintedFigure(c.figureId) : null;
  return useMemo(() => {
    if (!c) return null;
    if (base && c.figureId) {
      try { return { src: base.toDataURL(), facing: c.figureFacing ?? (figureFacing(c.figureId) || 1), painted: true }; } catch { /* unreadable: the drawn one */ }
    }
    const art = artOfCharacter(c, items);
    return { src: heroUrl({ ...art, atEase: true, gear: { ...art.gear, weapon: 'none', shield: false } }), facing: 1, painted: false };
  }, [c?.id, c?.figureId, base, items]);
}

function personOf(state: GameState, id: string, name: string): Character | null {
  return state.characters.find((c) => c.id === id) ?? (state.companions ?? []).find((c) => c.id === id || c.name === name) ?? null;
}

function Person({ state, p, first, spot }: { state: GameState; p: CampScene['around'][number]; first: boolean; spot: ReturnType<typeof campSpots>[number] }) {
  const t = useT();
  const c = personOf(state, p.id, p.name);
  const fig = useFigure(c, state.items);
  // Everyone looks at the fire: a figure on the left that looks left (or one on the right that looks right) is turned.
  const flip = !!fig && fig.facing !== 0 && fig.facing !== -spot.side;
  const style = { left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, '--depth': spot.depth, zIndex: Math.round(spot.y * 100) } as React.CSSProperties;
  return (
    <figure className={`camp-person${first ? ' watching' : ''}${p.companion ? ' along' : ''}${fig?.painted ? ' painted' : ''}`} style={style}>
      {fig ? <img className={`camp-figure${flip ? ' flip' : ''}`} src={fig.src} alt="" draggable={false} /> : <span className="camp-face"><b>{p.name.charAt(0).toUpperCase()}</b></span>}
      {first && <span className="camp-lantern" aria-hidden="true" />}
      <figcaption>{p.name}{first && <small>{t('On watch')}</small>}</figcaption>
    </figure>
  );
}

/** A companion's line, and the way to answer when it is a question for a hero. */
function Talk({ state, talk, onAnswer }: { state: GameState; talk: CampTalk; onAnswer: (text: string) => void }) {
  const t = useT();
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const along = (state.companions ?? []).find((c) => c.name === talk.who);
  const src = along ? companionFace(along, state.items) : null;
  const send = () => { if (text.trim() && !sent) { setSent(true); onAnswer(text.trim()); } };
  return (
    <li className="camp-talk">
      <span className="camp-face small">{src ? <img className="hero-art" src={src} alt="" /> : <b>{talk.who.charAt(0).toUpperCase()}</b>}</span>
      <div>
        <b>{talk.who}{talk.to && <i>{t('to {name}', { name: talk.to })}</i>}</b>
        <p>{talk.text}</p>
        {talk.to && !sent && (
          <form className="camp-answer" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input value={text} maxLength={300} placeholder={t('Your answer, or leave it')} aria-label={t('Your answer, or leave it')} onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={!text.trim()}>{t('Answer')}</button>
          </form>
        )}
        {sent && <small className="muted">{t('Answered.')}</small>}
      </div>
    </li>
  );
}

/** What the story says while this screen is open: the lines after the rest, so nobody has to leave the fire to follow. */
export const campFollowUp = (log: LogEntry[], entryId: number) => log.filter((l) => l.id > entryId && (l.kind === 'dm' || l.kind === 'chat' || l.kind === 'roll' || l.kind === 'note' || (l.kind === 'system' && !!l.event)));

interface CampProps {
  state: GameState;
  entryId: number;
  conn: Connection;
  onClose: () => void;
  /** Draws a story line the way the story feed does, with its speaker, voice and pictures. */
  renderEntry?: (entry: LogEntry) => ReactNode;
}

export function CampfireScreen({ state, entryId, conn, onClose, renderEntry }: CampProps) {
  const t = useT();
  const entry = state.log.find((l) => l.id === entryId);
  const camp = entry?.event?.camp;
  const [, bump] = useState(0);
  useEffect(() => onRestArt(() => bump((n) => n + 1)), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  useEffect(() => { sfx('page'); }, []);
  const follow = useMemo(() => (renderEntry ? campFollowUp(state.log, entryId) : []), [state.log, entryId, renderEntry]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [follow.length, state.dmBusy]);
  const [text, setText] = useState('');
  if (!camp) return null;
  const spot = campSpot(camp);
  const indoor = isIndoorRest(spot);
  const backdrop = restArt(campBackdrop(camp));
  const first = camp.watch[0]?.heroId;
  const people = camp.around;
  const spots = campSpots(people.length);
  const h = hourOf(camp.minutes);
  const light = indoor ? 'indoor' : h >= 6 && h < 17 ? 'day' : h >= 17 && h < 21 ? 'dusk' : h >= 4 && h < 6 ? 'dawn' : 'night';
  const short = camp.rest === 'short';
  const title = indoor && spot === 'tavern' ? t('By the hearth') : short ? t('Short rest') : t('Campfire');
  const answer = (talk: CampTalk) => (line: string) => conn.send({ t: 'say', text: t('To {name}: {text}', { name: talk.who, text: line }) });
  const say = (e: React.FormEvent) => { e.preventDefault(); if (text.trim()) { conn.send({ t: 'say', text: text.trim() }); setText(''); } };
  // On the page itself, not inside the story column: a column laid out with a transform would hold it in its own box.
  return createPortal(
    <div className={`camp-viewer light-${light}${backdrop ? ' has-art' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="camp-stage">
        <div className="camp-scene">
          {backdrop ? <img className="camp-art camp-painted" src={backdrop} alt="" draggable={false} /> : <Backdrop camp={camp} />}
        </div>
        {!indoor && <Sky weather={camp.weather} className="camp-sky" />}
        <div className="camp-tint" aria-hidden="true" />
        <div className="camp-glow" style={{ top: FIRE_TOP }} aria-hidden="true" />
        {!backdrop && <div className="camp-fire-at" style={{ top: FIRE_TOP }}><Fire /></div>}
        <div className="camp-fire-at" style={{ top: FIRE_TOP }}><Embers seed={camp.seed} /></div>
        {people.map((p, i) => <Person key={p.id} state={state} p={p} first={p.id === first} spot={spots[i]} />)}
        <header className="camp-bar">
          <span><b>{title}</b>{camp.place ? ` · ${camp.place}` : ''}{indoor ? '' : ` · ${weatherLabel(camp.weather, t)}`}</span>
          <CloseButton onClose={onClose} />
        </header>
      </div>
      <footer className="camp-foot">
        {camp.watch.length > 0 && (
          <p className="camp-watch"><b>{t('Watch')}</b> {camp.watch.map((w, i) => <span key={w.heroId}>{i + 1}. {w.name}</span>)}</p>
        )}
        <div className="camp-convo">
          {camp.talks.length > 0 && <ul className="camp-talks">{camp.talks.map((tk, i) => <Talk key={`${i}-${tk.who}-${tk.text.length}`} state={state} talk={tk} onAnswer={answer(tk)} />)}</ul>}
          {follow.length > 0 && <div className="camp-story story compact">{follow.map((l) => <div key={l.id}>{renderEntry!(l)}</div>)}</div>}
          {state.dmBusy && <p className="line typing">{t('The Dungeon Master is writing…')}</p>}
          <div ref={end} />
        </div>
        <div className="camp-actions">
          {renderEntry && (
            <form className="camp-say" onSubmit={say}>
              <input value={text} maxLength={500} placeholder={t('Say something at the fire…')} aria-label={t('Say something at the fire…')} onChange={(e) => setText(e.target.value)} />
              <button type="submit" disabled={!text.trim()}>{t('Send')}</button>
            </form>
          )}
          <button type="button" className="camp-go primary" onClick={onClose}>{short ? t('Move on') : t('Morning')}</button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}

/** Before a long rest in the open: who keeps watch, and in which order. The raiders, if they come, find whoever has that watch. */
export function CampPlan({ state, conn, onClose }: { state: GameState; conn: Connection; onClose: () => void }) {
  const t = useT();
  const able = state.characters.filter((c) => !c.dead && c.hp > 0);
  const [order, setOrder] = useState<string[]>(() => able.slice(0, MAX_WATCHES).map((c) => c.id));
  const toggle = (id: string) => setOrder((o) => (o.includes(id) ? (o.length > 1 ? o.filter((x) => x !== id) : o) : o.length < MAX_WATCHES ? [...o, id] : o));
  const move = (id: string, by: -1 | 1) => setOrder((o) => { const i = o.indexOf(id), j = i + by; if (i < 0 || j < 0 || j >= o.length) return o; const n = [...o]; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const go = () => { conn.send({ t: 'long_rest', watch: order }); onClose(); };
  return (
    <Window title={t('Make camp')} icon="map" size="small" onClose={onClose}
      footer={<><button type="button" onClick={onClose}>{t('Cancel')}</button><button type="button" className="primary" onClick={go}>{t('Sleep')}</button></>}>
      <p className="muted">{t('The night is split into watches. If something comes in the night, whoever keeps that watch rolls Perception to wake the camp in time.')}</p>
      <ol className="camp-plan">
        {able.map((c) => {
          const i = order.indexOf(c.id);
          return (
            <li key={c.id} className={i >= 0 ? 'on' : ''}>
              <label><input type="checkbox" checked={i >= 0} onChange={() => toggle(c.id)} /> <span className="camp-no">{i >= 0 ? i + 1 : ''}</span> <b>{c.name}</b></label>
              {i >= 0 && (
                <span className="camp-move">
                  <button type="button" disabled={i === 0} aria-label={t('Earlier watch')} title={t('Earlier watch')} onClick={() => move(c.id, -1)}><svg viewBox="0 0 12 12" width="12" height="12"><path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg></button>
                  <button type="button" disabled={i === order.length - 1} aria-label={t('Later watch')} title={t('Later watch')} onClick={() => move(c.id, 1)}><svg viewBox="0 0 12 12" width="12" height="12"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg></button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </Window>
  );
}
