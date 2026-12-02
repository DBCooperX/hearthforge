// How long the table waits after a turn the server plays (a companion, a monster) before the next one begins.
// The engine plays a whole turn at once, so without a pause the next actor's dice and steps would land on top of
// it. The pause covers what the screen shows for that turn: the walk, each die thrown, and a short beat.
// Settings → Game → Battle speed picks Normal or Fast; with several players the table follows the slowest.

export const BATTLE_SPEEDS = ['normal', 'fast'] as const;
export type BattleSpeed = (typeof BATTLE_SPEEDS)[number];
export const DEFAULT_BATTLE_SPEED: BattleSpeed = 'normal';

export function isBattleSpeed(v: unknown): v is BattleSpeed {
  return v === 'normal' || v === 'fast';
}

/** What a played turn did, as far as the screen is concerned. */
export interface TurnSummary {
  /** Squares walked in total (everyone who moved, pushes included). */
  tiles: number;
  /** Dice thrown on the table: attacks, saves, damage-bearing rolls. */
  rolls: number;
}

const BEAT_MS = 650;
const PER_TILE_MS = 140;
const MAX_WALK_MS = 1400;
/** A die flies in for about a second and then sits long enough to read. */
const PER_ROLL_MS = 1700;
const MAX_PAUSE_MS = 9000;
const FAST = 0.45;

/** The pause after a played turn. 0 stays 0 so tests and the playtest run at full speed. */
export function turnPauseMs(turn: TurnSummary, speed: BattleSpeed): number {
  const walk = Math.min(MAX_WALK_MS, Math.max(0, turn.tiles) * PER_TILE_MS);
  const dice = Math.max(0, turn.rolls) * PER_ROLL_MS;
  const total = Math.min(MAX_PAUSE_MS, BEAT_MS + walk + dice);
  return Math.round(speed === 'fast' ? total * FAST : total);
}

/** The beat before a played turn begins, so the last hero's blow can finish first. */
export function leadInMs(speed: BattleSpeed): number {
  return speed === 'fast' ? 200 : 450;
}

/** The table's speed: Fast only when every player present chose it. */
export function tableSpeed(choices: Iterable<BattleSpeed | undefined>): BattleSpeed {
  let any = false;
  for (const c of choices) {
    any = true;
    if (c !== 'fast') return 'normal';
  }
  return any ? 'fast' : DEFAULT_BATTLE_SPEED;
}

/** How long one die stays on the table after it lands, when more dice are waiting and when not. */
export function dieHoldMs(speed: BattleSpeed, queued: boolean): number {
  const base = queued ? 500 : 1500;
  return speed === 'fast' ? Math.round(base * 0.5) : base;
}
