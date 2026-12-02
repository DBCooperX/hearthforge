// Dice thrown across the table for every roll in the story that is not a check the player pressed Roll
// for (attacks, saves, monsters' rolls). They tumble in from the side and settle on the number the server
// rolled, then fade. Two dice for advantage or disadvantage, the one that counted bright.
import { useEffect, useRef, useState } from 'react';
import type { GameState, RollInfo } from '../../../shared/types';
import { usePrefs } from '../ui/prefs';
import { dieHoldMs } from '../../../shared/battlePace';
import { Die3D } from './Die3D';

/** Throws waiting behind the one on the table are cut short at this many, so a long fight never lags behind. */
const MAX_WAITING = 6;

interface Throw { id: number; roll: RollInfo; landed: boolean }

export function DiceTray({ state }: { state: GameState }) {
  const prefs = usePrefs();
  const seen = useRef(state.log[state.log.length - 1]?.id ?? 0);
  const [thrown, setThrown] = useState<Throw | null>(null);
  // Every roll of a turn is thrown in order; a multi-attack or a push of rolls is not reduced to its last die.
  const [waiting, setWaiting] = useState<Throw[]>([]);

  const last = state.log[state.log.length - 1]?.id ?? 0;
  useEffect(() => {
    if (last < seen.current) { seen.current = last; return; } // a new adventure starts the log again
    const fresh = state.log.filter((e) => e.id > seen.current && e.roll && !e.roll.checkId);
    seen.current = last;
    if (!prefs.dice3d || !fresh.length || document.hidden) return;
    const throws = fresh.map((e) => ({ id: e.id, roll: e.roll!, landed: false }));
    setWaiting((w) => [...w, ...throws].slice(-MAX_WAITING));
  }, [last]);

  // The next die comes out as soon as the table is clear.
  useEffect(() => {
    if (thrown || !waiting.length) return;
    setThrown(waiting[0]);
    setWaiting(waiting.slice(1));
  }, [thrown, waiting]);

  useEffect(() => {
    if (!thrown?.landed) return;
    const timer = window.setTimeout(() => setThrown((cur) => (cur?.id === thrown.id ? null : cur)), dieHoldMs(prefs.battleSpeed, waiting.length > 0));
    return () => window.clearTimeout(timer);
  }, [thrown?.landed, thrown?.id, waiting.length > 0, prefs.battleSpeed]);

  if (!thrown || !prefs.dice3d) return null;
  const { roll } = thrown;
  const dice = roll.rolls.length > 1 ? roll.rolls : [roll.die];
  const good = roll.outcome === 'hit' || roll.outcome === 'crit' || roll.outcome === 'success';
  return (
    <div className={`dice-tray${thrown.landed ? ' landed' : ''}${roll.die === 20 ? ' nat20' : roll.die === 1 ? ' nat1' : ''}`} aria-hidden>
      {dice.map((n, i) => {
        // Of two dice only the one that counted lights up.
        const counted = dice.length === 1 || (n === roll.die && dice.indexOf(n) === i);
        return <Die3D key={`${thrown.id}-${i}`} fly lane={i} skin={prefs.diceSkin} size={dice.length > 1 ? 84 : 104} value={n} dim={thrown.landed && !counted}
          onLanded={i === 0 ? () => setThrown((cur) => (cur?.id === thrown.id ? { ...cur, landed: true } : cur)) : undefined} />;
      })}
      <span className={`dice-tray-total ${good ? 'good' : 'bad'}`}>{roll.total}</span>
    </div>
  );
}
