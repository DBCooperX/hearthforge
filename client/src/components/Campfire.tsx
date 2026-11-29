// The campfire: the screen of a long rest in the open. The fire, the stars, the hills, the weather and the people round it are
// all drawn here in the browser (SVG and CSS), the same every time for the same camp, so no picture is bought or downloaded.
// The first hero on watch stands up with the lantern; companions may say something short, or ask a hero a question that
// the player can answer or leave. Nobody ever speaks for a hero. Also here: the dialog where the players set the watch order.
import { useEffect, useMemo, useState } from 'react';
import { seeded } from '../../../shared/handouts';
import { MAX_WATCHES, type CampScene, type CampTalk } from '../../../shared/camp';
import type { Character, GameState } from '../../../shared/types';
import type { Connection } from '../net';
import { artOfCharacter, companionFace, heroPortraitUrl } from '../game/heroArt';
import { useT } from '../i18n';
import { sfx } from '../ui/sound';
import { CloseButton, Window } from '../ui/Window';
import { Sky, weatherLabel } from './Sky';

const hourOf = (minutes: number) => (((minutes % 1440) + 1440) % 1440) / 60;

/** The sky over the camp: dusk when the rest starts early in the evening, then night; the stars come from the seed. */
function Backdrop({ camp }: { camp: CampScene }) {
  const art = useMemo(() => {
    const r = seeded(camp.seed);
    const stars = Array.from({ length: 70 }, () => ({ x: r() * 1000, y: r() * 300, s: 0.6 + r() * 1.6, d: r() * 4 }));
    const ridge = (base: number, amp: number, step: number) => {
      let d = `M0 ${base}`;
      for (let x = 0; x <= 1000; x += step) d += ` L${x} ${(base - r() * amp).toFixed(0)}`;
      return `${d} L1000 560 L0 560Z`;
    };
    const trees = Array.from({ length: 9 }, () => ({ x: 20 + r() * 960, h: 60 + r() * 70, side: r() }));
    return { stars, far: ridge(360, 60, 50), near: ridge(400, 40, 40), trees };
  }, [camp.seed]);
  const h = hourOf(camp.minutes);
  const dusk = h >= 17 && h < 21;
  return (
    <svg className="camp-art" viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="camp-sky" x1="0" y1="0" x2="0" y2="1">
          {dusk ? <><stop offset="0" stopColor="#1a1c4a" /><stop offset="0.6" stopColor="#5a3a6a" /><stop offset="1" stopColor="#c0683a" /></> : <><stop offset="0" stopColor="#05081c" /><stop offset="0.7" stopColor="#101a3c" /><stop offset="1" stopColor="#1c2448" /></>}
        </linearGradient>
        <radialGradient id="camp-glow" cx="50%" cy="68%" r="46%"><stop offset="0" stopColor="rgba(255,170,70,0.55)" /><stop offset="0.5" stopColor="rgba(255,110,30,0.16)" /><stop offset="1" stopColor="rgba(255,110,30,0)" /></radialGradient>
        <radialGradient id="camp-ground" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#3a2a1a" /><stop offset="1" stopColor="#14110d" /></radialGradient>
      </defs>
      <rect width="1000" height="560" fill="url(#camp-sky)" />
      {art.stars.map((s, i) => <circle key={i} className="camp-star" cx={s.x} cy={s.y} r={s.s} style={{ animationDelay: `${s.d}s` }} />)}
      <circle cx="840" cy="86" r="26" fill="#f1ead0" opacity={dusk ? 0.55 : 0.9} />
      <circle cx="850" cy="80" r="24" fill="#05081c" opacity={dusk ? 0.2 : 0.55} />
      <path d={art.far} fill="#0d1230" />
      <path d={art.near} fill="#0a0d20" />
      {art.trees.map((t, i) => <path key={i} d={`M${t.x} 420 L${t.x - t.h * 0.22} 420 L${t.x} ${420 - t.h} L${t.x + t.h * 0.22} 420Z`} fill={t.side > 0.5 ? '#08101a' : '#0b1420'} />)}
      <ellipse cx="500" cy="470" rx="470" ry="110" fill="url(#camp-ground)" />
      <rect width="1000" height="560" fill="url(#camp-glow)" />
    </svg>
  );
}

/** The fire itself: logs, three tongues of flame that flicker out of step, and a few embers that rise. */
function Fire({ seed }: { seed: number }) {
  const embers = useMemo(() => { const r = seeded(seed + 7); return Array.from({ length: 9 }, () => ({ x: 44 + r() * 60, d: r() * 3, s: 2.4 + r() * 2.4 })); }, [seed]);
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
      {embers.map((e, i) => <i key={i} className="camp-ember" style={{ left: e.x, animationDelay: `${e.d}s`, animationDuration: `${e.s}s` }} />)}
    </div>
  );
}

function faceOf(state: GameState, id: string, name: string): { src: string | null; c: Character | null } {
  const hero = state.characters.find((c) => c.id === id);
  if (hero) return { src: heroPortraitUrl(artOfCharacter(hero, state.items)), c: hero };
  const along = (state.companions ?? []).find((c) => c.id === id || c.name === name);
  return { src: along ? companionFace(along, state.items) : null, c: along ?? null };
}

function Person({ state, p, first, style }: { state: GameState; p: CampScene['around'][number]; first: boolean; style: React.CSSProperties }) {
  const t = useT();
  const { src } = faceOf(state, p.id, p.name);
  return (
    <figure className={`camp-person${first ? ' watching' : ''}${p.companion ? ' along' : ''}`} style={style}>
      <span className="camp-face">{src ? <img className="hero-art" src={src} alt="" /> : <b>{p.name.charAt(0).toUpperCase()}</b>}</span>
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

export function CampfireScreen({ state, entryId, conn, onClose }: { state: GameState; entryId: number; conn: Connection; onClose: () => void }) {
  const t = useT();
  const entry = state.log.find((l) => l.id === entryId);
  const camp = entry?.event?.camp;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  useEffect(() => { sfx('page'); }, []);
  if (!camp) return null;
  const first = camp.watch[0]?.heroId;
  // Everyone sits on an arc in front of the fire; the one on first watch stands at the back.
  const people = camp.around;
  const spot = (i: number, n: number): React.CSSProperties => {
    const a = Math.PI * (0.12 + (0.76 * (n === 1 ? 0.5 : i / (n - 1))));
    return { left: `${50 - Math.cos(a) * 40}%`, top: `${58 + Math.sin(a) * 26}%` };
  };
  const answer = (talk: CampTalk) => (text: string) => conn.send({ t: 'say', text: t('To {name}: {text}', { name: talk.who, text }) });
  return (
    <div className="camp-viewer" role="dialog" aria-modal="true" aria-label={t('Campfire')}>
      <div className="camp-stage">
        <Backdrop camp={camp} />
        <Sky weather={camp.weather} className="camp-sky" />
        <Fire seed={camp.seed} />
        {people.map((p, i) => <Person key={p.id} state={state} p={p} first={p.id === first} style={spot(i, people.length)} />)}
        <header className="camp-bar">
          <span><b>{t('Campfire')}</b>{camp.place ? ` · ${camp.place}` : ''} · {weatherLabel(camp.weather, t)}</span>
          <CloseButton onClose={onClose} />
        </header>
      </div>
      <footer className="camp-foot">
        {camp.watch.length > 0 && (
          <p className="camp-watch"><b>{t('Watch')}</b> {camp.watch.map((w, i) => <span key={w.heroId}>{i + 1}. {w.name}</span>)}</p>
        )}
        {camp.talks.length > 0 && <ul className="camp-talks">{camp.talks.map((tk, i) => <Talk key={`${i}-${tk.who}-${tk.text.length}`} state={state} talk={tk} onAnswer={answer(tk)} />)}</ul>}
        <button type="button" className="camp-go" onClick={onClose}>{t('Morning')}</button>
      </footer>
    </div>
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
