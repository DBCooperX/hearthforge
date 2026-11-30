// The live playtest: the Innkeeper's button that plays docs/PLAYTEST.md against the real AI Dungeon Master.
// It builds a throwaway table that lives only in memory (it is never listed, saved or kept in the story ledger), plays a
// fixed list of steps at it through the same Room the browsers use, and writes one Markdown report with the results, what
// the Dungeon Master said, the log lines that matter and what it cost.
//
// Money is the point of the design:
//  - the estimate is shown before the run, from the prices of the configured models;
//  - every call is counted as it comes back, and at the owner's cap the Dungeon Master is swapped for the scripted one,
//    so nothing more is bought while the rest of the run is closed down;
//  - the throwaway table gets no picture, voice or sound hooks, and may never order a sound, so no music, effect, loop,
//    icon or picture is ever made. The Dungeon Master can still find and play what the library already has.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import {
  PLAYTEST_MANUAL, PLAYTEST_STEPS, type PlaytestPlan, type PlaytestReportInfo, type PlaytestResult, type PlaytestRunView, type PlaytestStart, type PlaytestTier,
} from '../../../shared/admin';
import type { ClientMessage, ServerMessage } from '../../../shared/types';
import type { ModelConfig } from '../dm/models';
import { ScriptedDM } from '../dm/scripted';
import type { DungeonMaster } from '../dm/types';
import type { Game } from '../game/engine';
import { Room, type RoomHooks, type RoomTiming } from '../room';
import type { Store } from '../db';
import { storyLedger } from '../story/ledger';
import { runStep, recover, Outcome, type StepEnv } from './liveplaySteps';
import type { Logs } from './logs';
import { sampleCost, type Usage, type UsageSample } from './usage';

export class PlaytestError extends Error {
  constructor(readonly code: 'running' | 'no_dm' | 'bad_request') { super(code); }
}

/** The most a run may be allowed to cost, whatever is asked for. */
export const CAP_MAX = 20;
export const CAP_DEFAULT = 2;
/** Estimates carry this margin: real prompts grow with the story. */
const MARGIN = 1.5;
/** The longest one step may take, and the whole run. */
const STEP_MS = 5 * 60_000;
const FIGHT_MS = 9 * 60_000;
const RUN_MS = 35 * 60_000;
const KEEP_REPORTS = 12;

// ---------------------------------------------------------------------------- the estimate

/** What one API call of each tier typically carries: the cached prompt is read, the rest of the turn is new. */
const TYPICAL: Record<PlaytestTier, { input: number; cacheRead: number; output: number }> = {
  key: { input: 2500, cacheRead: 8000, output: 800 },
  standard: { input: 2500, cacheRead: 8000, output: 700 },
  background: { input: 1500, cacheRead: 0, output: 400 },
};
/** The system prompt and the tools are written to the one-hour cache once for each model the run uses. */
const CACHE_WRITE = 8000;
/** A model without a known price is counted as the dearest one, so a cap still holds. */
const FALLBACK = { input: 8, output: 40, cacheRead: 0.2 };

/** What one call cost, from the tokens it reported. Unknown models are priced high rather than free. */
export function callCost(sample: UsageSample): number {
  const known = sampleCost(sample);
  if (known !== null) return known;
  return ((sample.input || 0) * FALLBACK.input + (sample.output || 0) * FALLBACK.output + (sample.cacheRead || 0) * FALLBACK.cacheRead + (sample.cacheWrite || 0) * FALLBACK.input * 2) / 1e6;
}

function tierCost(models: PlaytestPlan['models'], tier: PlaytestTier): number {
  const x = TYPICAL[tier];
  return callCost({ table: '', model: models[tier], input: x.input, output: x.output, cacheRead: x.cacheRead, cacheWrite: 0 });
}

/** Dollars for each step (with the margin), and the cache writes that come once per model. */
export function estimate(models: PlaytestPlan['models'], stepIds: string[]): { perStep: Record<string, number>; baseline: number; total: number } {
  const perStep: Record<string, number> = {};
  const used = new Set<string>();
  let sum = 0;
  for (const def of PLAYTEST_STEPS) {
    let usd = 0;
    for (const [tier, n] of Object.entries(def.calls) as [PlaytestTier, number][]) {
      usd += n * tierCost(models, tier);
      if (stepIds.includes(def.id) && n > 0) used.add(models[tier]);
    }
    perStep[def.id] = usd * MARGIN;
    if (stepIds.includes(def.id)) sum += usd * MARGIN;
  }
  const baseline = [...used].reduce((n, model) => n + callCost({ table: '', model, input: 0, output: 0, cacheRead: 0, cacheWrite: CACHE_WRITE, cacheWrite1h: CACHE_WRITE }), 0) * MARGIN;
  return { perStep, baseline, total: sum + baseline };
}

// ---------------------------------------------------------------------------- what the run counts

/** Everything the run spends, from the usage the API reports on each call. */
export class Meter {
  spent = 0;
  calls = 0;
  readonly byModel = new Map<string, { calls: number; usd: number; input: number; output: number; cacheRead: number }>();
  /** Tool names the model called, counted over the whole run. */
  readonly tools = new Map<string, number>();

  add(sample: UsageSample) {
    const usd = callCost(sample);
    this.spent += usd;
    this.calls++;
    const m = this.byModel.get(sample.model) ?? { calls: 0, usd: 0, input: 0, output: 0, cacheRead: 0 };
    m.calls++; m.usd += usd; m.input += sample.input + sample.cacheWrite; m.output += sample.output; m.cacheRead += sample.cacheRead;
    this.byModel.set(sample.model, m);
  }

  /** Actual orders for new sounds the model asked for with the sound tool (each one was refused). */
  orders = 0;

  tool(name: string, input: Record<string, unknown> = {}) {
    this.tools.set(name, (this.tools.get(name) ?? 0) + 1);
    // The sound tool does several things; count them apart so the report can say what the model did.
    if (name === 'sound' && typeof input.do === 'string') {
      const key = `sound:${input.do}`;
      this.tools.set(key, (this.tools.get(key) ?? 0) + 1);
      if (input.do === 'order') this.orders++;
    }
  }
}

/**
 * The Dungeon Master the throwaway table talks to: the real one until the cap is reached, then the scripted one, which
 * costs nothing. It also counts how often each method was asked and came back empty, for the report.
 */
export class GuardedDM implements DungeonMaster {
  readonly mode = 'claude' as const;
  readonly stats: Record<string, { calls: number; empty: number }> = {};
  private fallback = new ScriptedDM();
  /** Set once the cap has made the run switch to the scripted Dungeon Master. */
  swapped = false;

  constructor(private real: DungeonMaster, private over: () => boolean) {}

  get model() { return this.real.model; }

  private pick(): DungeonMaster {
    if (this.over()) {
      if (!this.swapped) console.warn('[playtest] The spend cap is reached; the rest of the run uses the scripted Dungeon Master.');
      this.swapped = true;
      return this.fallback;
    }
    return this.real;
  }

  private count(name: string, empty: boolean) {
    const s = (this.stats[name] ??= { calls: 0, empty: 0 });
    s.calls++;
    if (empty) s.empty++;
  }

  private async run<T>(name: string, fn: (dm: DungeonMaster) => Promise<T> | T | undefined, emptyIf: (r: T | undefined) => boolean = (r) => r == null): Promise<T | undefined> {
    const dm = this.pick();
    const r = await fn(dm);
    if (dm === this.real) this.count(name, emptyIf(r));
    return r;
  }

  narrate: DungeonMaster['narrate'] = (g, beats, on) => this.run('narrate', (d) => d.narrate(g, beats, on)).then((r) => r ?? null);
  respond: DungeonMaster['respond'] = (g, said, on) => this.run('respond', (d) => d.respond(g, said, on)).then((r) => r ?? null);
  runMonsters: DungeonMaster['runMonsters'] = (g, block, act) => this.run('runMonsters', (d) => d.runMonsters(g, block, act)).then((r) => r ?? null);
  prepare = async (g: Game) => { await this.run('prepare', (d) => d.prepare?.(g), () => false); };
  writeQuests = async (g: Game) => { await this.run('writeQuests', (d) => d.writeQuests?.(g), () => false); };
  weaveThreads = async (g: Game) => { await this.run('weaveThreads', (d) => d.weaveThreads?.(g), () => false); };
  reconcile = async (g: Game, on: () => Promise<void>) => { await this.run('reconcile', (d) => d.reconcile?.(g, on), () => false); };
  answerQuestion: NonNullable<DungeonMaster['answerQuestion']> = (g, asked, on) => this.run('answerQuestion', (d) => d.answerQuestion?.(g, asked, on)).then((r) => r ?? null);
  recap: NonNullable<DungeonMaster['recap']> = (g, who) => this.run('recap', (d) => d.recap?.(g, who)).then((r) => r ?? null);
  campTalk: NonNullable<DungeonMaster['campTalk']> = (g, plain) => this.run('campTalk', (d) => d.campTalk?.(g, plain)).then((r) => r ?? null);
  maintain = async (g: Game) => { await this.run('maintain', (d) => d.maintain(g), () => false); };
}

// ---------------------------------------------------------------------------- the throwaway table

/** A socket nobody listens on; it only remembers what the table said to it that was an error. */
export class Bot {
  readonly OPEN = 1;
  readyState = 1;
  errors: string[] = [];
  send(data: string) {
    const m = JSON.parse(data) as ServerMessage;
    if (m.t === 'error') this.errors.push(m.message);
  }
  get ws() { return this as unknown as WebSocket; }
}

class MemoryStore {
  private saved = new Map<string, string>();
  load(room: string) { const raw = this.saved.get(room); return raw ? JSON.parse(raw) : undefined; }
  save(room: string, state: unknown) { this.saved.set(room, JSON.stringify(state)); }
  names() { return [...this.saved.keys()]; }
  delete(room: string) { this.saved.delete(room); }
  close() { /* nothing to close */ }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The pace of the run. Tests make it fast. */
export interface Pace { poll: number; min: number; actionDelay: number; travelDelay: number; recapGap: number }
export const REAL_PACE: Pace = { poll: 250, min: 600, actionDelay: 150, travelDelay: 60, recapGap: 1500 };

export interface LivePlayDeps {
  dataDir: string;
  version: string;
  now?: () => number;
  /** The environment the server runs with, for the models and whether there is a key. */
  env: () => NodeJS.ProcessEnv;
  usage: Usage;
  logs: Logs;
  /** The sound library, for reading only. */
  library: { find: NonNullable<RoomHooks['sounds']>['find']; get: NonNullable<RoomHooks['sounds']>['get']; size(): number };
  /** The real Dungeon Master for one run, reporting its usage and tool calls. Null when there is no API key. */
  makeDm(on: { usage: (s: UsageSample) => void; tool: (table: string, name: string, input: Record<string, unknown>) => void }, cheap: boolean): DungeonMaster | null;
  models(cheap: boolean): ModelConfig;
  pace?: Pace;
  /** A hook for tests to see the table. */
  onTable?: (t: Table) => void;
}

export class Table {
  /** The place the story began in, where there are people to talk to; steps that need company go back there. */
  home: string | null = null;
  bot = new Bot();
  readonly hostId = 'playtest-host';
  readonly room: Room;
  /** How often the table was asked whether a sound may be ordered (the state of every turn asks); not the same as orders. */
  gateChecks = 0;
  /** The step in progress, for notes and quotes. */
  out = new Outcome();
  /** Set when the run must stop. */
  aborted = false;
  /** Tool calls by the model, from the start of the step. */
  toolMark = new Map<string, number>();

  constructor(readonly id: string, readonly dm: GuardedDM, readonly meter: Meter, readonly pace: Pace, readonly lang: 'en' | 'de', readonly library: LivePlayDeps['library']) {
    const lib = library;
    const timing: Partial<RoomTiming> = {
      actionDelayMs: pace.actionDelay, travelDelayMs: pace.travelDelay, turnWaitMs: 0, turnWaitMaxMs: 0, hostGraceMs: 24 * 3600_000,
      reactionWaitMs: 0, checkWaitMs: 0, readyWaitMs: 0, undoGraceMs: 0, recapGapMs: pace.recapGap,
    };
    // No pictures, no voice. The sound library may be read; nothing may be ordered from it.
    const hooks: RoomHooks = {
      sounds: {
        find: (k, w) => lib.find(k, w),
        get: (i) => lib.get(i),
        orderGate: () => { this.gateChecks++; return 'this is a playtest, which never orders new sounds'; },
        order: () => { throw new Error('a playtest never orders sounds'); },
      },
    };
    this.room = new Room(id, dm, new MemoryStore() as unknown as Store, timing, hooks);
  }

  get g(): Game { return this.room.game; }

  /** Sits the host down, picks the language and adds the two heroes. */
  setup() {
    const r = this.room;
    r.join(this.bot.ws, this.hostId, 'playtest-token-0123456789', 'Playtest');
    r.handle(this.bot.ws, { t: 'set_language', lang: this.lang });
    const names = this.lang === 'de' ? ['Brann', 'Lyra'] : ['Brann', 'Lyra'];
    r.handle(this.bot.ws, { t: 'add_character', classId: 'fighter', name: names[0] });
    r.handle(this.bot.ws, { t: 'add_character', classId: 'wizard', name: names[1] });
  }

  /** Sends what a browser would send; resolves to the errors the table answered with. */
  async send(msg: ClientMessage, wait = true): Promise<string[]> {
    const from = this.bot.errors.length;
    this.room.handle(this.bot.ws, msg);
    if (wait) await this.settle();
    return this.bot.errors.slice(from);
  }

  /** Sends an action that answers at once (a move, a strike) and waits only for the table to take it in. */
  async quick(msg: ClientMessage): Promise<string[]> {
    const from = this.bot.errors.length;
    this.room.handle(this.bot.ws, msg);
    const end = Date.now() + 120_000;
    while (!this.room.idle && Date.now() < end && !this.aborted) await sleep(15);
    return this.bot.errors.slice(from);
  }

  /** Test mode on for the toolbox, a toolbox action, test mode off with the changes kept. */
  async toolbox(action: Extract<ClientMessage, { t: 'test' }>['do'], keepOn = false): Promise<string[]> {
    if (!this.g.s.testMode) this.room.setTestMode(true);
    const errors = await this.send({ t: 'test', do: action });
    if (!keepOn) this.room.setTestMode(false, true);
    return errors;
  }

  /** Waits until nothing is queued and the Dungeon Master has nothing to write; false when it did not come to rest in time. */
  async settle(maxMs = 150_000, calm = 2): Promise<boolean> {
    const end = Date.now() + maxMs;
    let still = 0;
    await sleep(this.pace.min);
    while (Date.now() < end && !this.aborted) {
      if (this.room.idle && !this.g.s.travel) { if (++still >= calm) return true; } else still = 0;
      await sleep(this.pace.poll);
    }
    return false;
  }

  /** Log entries newer than a mark taken with `mark()`. */
  mark(): number { return this.g.s.logSeq; }
  since(mark: number) { return this.g.s.log.filter((l) => l.id > mark); }

  /** Says something in the story (or asks out of character) and returns what the table wrote back. */
  async say(text: string, ooc = false) {
    const m = this.mark();
    await this.send({ t: 'say', text, ...(ooc ? { ooc: true } : {}) });
    return this.since(m);
  }

  heroes() { return this.g.s.characters; }
  toolCount(name: string) { return (this.meter.tools.get(name) ?? 0) - (this.toolMark.get(name) ?? 0); }
  startTools() { this.toolMark = new Map(this.meter.tools); }
  toolsSinceStart(): [string, number][] {
    return [...this.meter.tools].map(([n, c]) => [n, c - (this.toolMark.get(n) ?? 0)] as [string, number]).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
  }

  close() {
    this.aborted = true;
    try { this.room.close(); } catch (err) { console.error('[playtest] closing the table failed:', err); }
    storyLedger()?.forget(this.id);
  }
}

// ---------------------------------------------------------------------------- the run

interface StepRecord {
  id: string;
  outcome: Outcome;
  state: PlaytestResult;
  cost: number;
  seconds: number;
  calls: number;
  tools: [string, number][];
  logLines: string[];
  entries: { kind: string; speaker?: string; text: string }[];
}

const redact = (s: string) => s.replace(/sk-[A-Za-z0-9_-]{12,}/g, '[key]').replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

const SYMBOL: Record<PlaytestResult, string> = { wait: '-', running: '...', pass: 'PASS', review: 'REVIEW', warn: 'WARN', fail: 'FAIL', skipped: 'SKIPPED' };

export class LivePlay {
  private run: PlaytestRunView | null = null;
  private table: Table | null = null;
  private stopRequested = false;
  /** True from the start of a run until its report is written. */
  private active = false;
  private dir: string;
  private now: () => number;
  private pace: Pace;

  constructor(private deps: LivePlayDeps) {
    this.dir = join(deps.dataDir, 'playtests');
    this.now = deps.now ?? Date.now;
    this.pace = deps.pace ?? REAL_PACE;
  }

  private modelsOf(cheap = false): PlaytestPlan['models'] {
    const m = this.deps.models(cheap);
    return { background: m.background, standard: m.standard, key: m.key };
  }

  plan(): PlaytestPlan {
    const models = this.modelsOf();
    const est = estimate(models, PLAYTEST_STEPS.map((s) => s.id));
    return {
      dm: this.deps.env().ANTHROPIC_API_KEY ? 'claude' : 'scripted',
      models,
      estimates: est.perStep,
      baseline: est.baseline,
      capDefault: CAP_DEFAULT,
      capMax: CAP_MAX,
      run: this.run,
      reports: this.reports(),
    };
  }

  get current(): PlaytestRunView | null { return this.run; }
  get running() { return this.active; }

  /** Starts a run in the background and returns its first view. */
  start(opts: PlaytestStart): PlaytestRunView {
    if (this.running) throw new PlaytestError('running');
    const ids = PLAYTEST_STEPS.filter((s) => s.required || opts.steps.includes(s.id)).map((s) => s.id);
    const cap = Math.min(CAP_MAX, Math.max(0.1, Number(opts.cap) || CAP_DEFAULT));
    const language = opts.language === 'de' ? 'de' : 'en';
    const cheap = !!opts.cheap;
    const meter = new Meter();
    const table = (): Table => this.table!;
    const real = this.deps.makeDm({
      usage: (s) => { this.deps.usage.record(s); meter.add(s); },
      tool: (_t, name, input) => meter.tool(name, input),
    }, cheap);
    if (!real) throw new PlaytestError('no_dm');
    const models = this.modelsOf(cheap);
    const est = estimate(models, ids);
    const dm = new GuardedDM(real, () => meter.spent >= cap);
    const id = `playtest-${stamp(this.now()).slice(9)}`;
    this.stopRequested = false;
    this.active = true;
    this.table = new Table(id, dm, meter, this.pace, language, this.deps.library);
    this.deps.onTable?.(this.table);
    this.run = {
      state: 'running', startedAt: this.now(), finishedAt: null, language, cap, spent: 0, estimate: est.total,
      steps: ids.map((sid) => ({ id: sid, state: 'wait', note: '', cost: 0, seconds: 0 })), report: null, why: '',
    };
    void this.execute(this.run, table(), meter, ids, models, cheap, est.total);
    return this.run;
  }

  stop() {
    if (!this.running) return;
    this.stopRequested = true;
    if (this.table) this.table.aborted = true;
  }

  // ------------------------------------------------------------------------ doing the run

  private async execute(view: PlaytestRunView, table: Table, meter: Meter, ids: string[], models: PlaytestPlan['models'], cheap: boolean, est: number) {
    const records: StepRecord[] = [];
    let end: PlaytestRunView['state'] | null = null;
    const logMark = this.deps.logs.since(0, 1).at(-1)?.id ?? 0;
    const started = Date.now();
    const libraryBefore = this.deps.library.size();
    const sync = () => { view.spent = meter.spent; };
    const timer = setInterval(sync, 500);
    try {
      table.setup();
      for (const sid of ids) {
        const sv = view.steps.find((s) => s.id === sid)!;
        const def = PLAYTEST_STEPS.find((s) => s.id === sid)!;
        const rec: StepRecord = { id: sid, outcome: new Outcome(), state: 'skipped', cost: 0, seconds: 0, calls: 0, tools: [], logLines: [], entries: [] };
        records.push(rec);
        const stopWhy = this.stopReason(view, meter, started, def.id, est);
        if (stopWhy) {
          rec.outcome.skip(stopWhy);
          rec.state = sv.state = 'skipped';
          sv.note = stopWhy;
          if (!view.why) { view.why = stopWhy; end = this.stopRequested ? 'stopped' : meter.spent >= view.cap ? 'capped' : 'stopped'; }
          continue;
        }
        sv.state = 'running';
        const spentBefore = meter.spent, callsBefore = meter.calls, t0 = Date.now();
        const lineMark = this.deps.logs.since(0, 1).at(-1)?.id ?? 0;
        const seqMark = table.mark();
        table.out = rec.outcome;
        table.startTools();
        const env: StepEnv = { t: table, meter };
        try {
          if (sid !== 'opening') { const note = await recover(table); if (note) rec.outcome.info(note); }
          await Promise.race([
            runStep(sid, env),
            sleep(sid === 'fight' ? FIGHT_MS : STEP_MS).then(() => { throw new Error('the step took too long and was stopped'); }),
          ]);
        } catch (err) {
          rec.outcome.fail(`The step stopped with an error: ${err instanceof Error ? err.message : String(err)}`);
        }
        await table.settle(20_000, 2).catch(() => false);
        rec.cost = meter.spent - spentBefore;
        rec.calls = meter.calls - callsBefore;
        rec.seconds = Math.round((Date.now() - t0) / 1000);
        rec.tools = table.toolsSinceStart();
        rec.logLines = this.deps.logs.since(lineMark, 400).filter((l) => l.level !== 'info' || /\[dm\] reconcile|\[playtest\]/.test(l.text)).map((l) => `${l.level} ${redact(l.text)}`);
        rec.entries = table.since(seqMark).filter((l) => !/^(Test mode is |Der Testmodus ist )/.test(l.text)).map((l) => ({ kind: l.kind, speaker: l.speaker, text: l.text }));
        rec.state = rec.outcome.state;
        sv.state = rec.state; sv.cost = rec.cost; sv.seconds = rec.seconds; sv.note = rec.outcome.headline();
        sync();
        if (this.stopRequested) break;
      }
      end ??= this.stopRequested ? 'stopped' : 'done';
      if (this.stopRequested && !view.why) view.why = 'You stopped the run.';
      // Anything the Dungeon Master's background work still had in flight is paid for too.
      await table.settle(15_000, 2).catch(() => false);
    } catch (err) {
      end = 'failed';
      view.why = `The run broke down: ${err instanceof Error ? err.message : String(err)}`;
      console.error('[playtest] the run failed:', err);
    } finally {
      clearInterval(timer);
      sync();
      for (const sv of view.steps) if (sv.state === 'wait' || sv.state === 'running') { sv.state = 'skipped'; sv.note ||= view.why || 'Not reached.'; }
      view.finishedAt = this.now();
      view.state = end ?? 'failed';
      try {
        view.report = this.writeReport(view, table, meter, records, models, cheap, logMark, [libraryBefore, this.deps.library.size()]);
      } catch (err) {
        console.error('[playtest] the report could not be written:', err);
      }
      table.close();
      this.active = false;
      console.log(`[playtest] Run ${view.state}: ${usd(view.spent)} of ${usd(view.cap)} spent${view.report ? `, report ${view.report}` : ''}.`);
    }
  }

  private stopReason(view: PlaytestRunView, meter: Meter, started: number, id: string, est: number): string {
    if (this.stopRequested) return 'You stopped the run.';
    if (meter.spent >= view.cap) return `The spend cap of ${usd(view.cap)} was reached.`;
    if (Date.now() - started > RUN_MS) return 'The run took more than 35 minutes and was ended.';
    // Do not begin a step that would probably take it over the cap; the checks after it need the money more.
    const per = estimate(this.modelsOf(), [id]).perStep[id] ?? 0;
    if (meter.spent + per > view.cap && id !== 'opening') return `Not enough of the ${usd(view.cap)} cap is left for this step (about ${usd(per)}).`;
    void est;
    return '';
  }

  // ------------------------------------------------------------------------ the report

  private writeReport(view: PlaytestRunView, t: Table, meter: Meter, records: StepRecord[], models: PlaytestPlan['models'], cheap: boolean, logMark: number, library: [number, number]): string {
    mkdirSync(this.dir, { recursive: true });
    const name = `hearthforge-playtest-${stamp(view.startedAt)}-${view.language}.md`;
    writeFileSync(join(this.dir, name), this.render(view, t, meter, records, models, cheap, logMark, library));
    const all = this.reports();
    for (const old of all.slice(KEEP_REPORTS)) rmSync(join(this.dir, old.name), { force: true });
    return name;
  }

  private render(view: PlaytestRunView, t: Table, meter: Meter, records: StepRecord[], models: PlaytestPlan['models'], cheap: boolean, logMark: number, library: [number, number]): string {
    const g = t.g;
    const out: string[] = [];
    const count = (st: PlaytestResult) => records.filter((r) => r.state === st).length;
    out.push('# Hearthforge live playtest report', '');
    out.push(`- Version: ${this.deps.version}`);
    out.push(`- Run: ${new Date(view.startedAt).toISOString()} (${Math.round(((view.finishedAt ?? this.now()) - view.startedAt) / 1000)} s)`);
    out.push(`- Result: ${view.state}${view.why ? ` (${view.why})` : ''}`);
    out.push(`- Table language: ${view.language === 'de' ? 'German' : 'English'}; world seed: ${g.s.table?.start?.seed ?? '?'}`);
    out.push(`- Models: background ${models.background}, standard ${models.standard}, key moments ${models.key}${cheap ? ' (key moments were run on the standard model on purpose)' : ''}`);
    out.push(`- Cost: **${usd(meter.spent)}** actual, ${usd(view.estimate)} estimated, ${usd(view.cap)} cap; ${meter.calls} AI calls`);
    out.push('- Nothing was made: no music, sound effects, ambient loops, icons, pictures or voice. '
      + `${meter.orders ? `The Dungeon Master tried to order ${meter.orders} new sound${meter.orders === 1 ? '' : 's'} and was refused.` : 'The Dungeon Master did not try to order a sound.'}`);
    out.push(`- Sound library: ${library[0]} entries before, ${library[1]} after${library[0] === library[1] ? ' (unchanged)' : ' (CHANGED: something was added or removed)'}.`);
    if (t.dm.swapped) out.push('- The cap was reached, so the rest of the run was played by the scripted Dungeon Master: results after that point say nothing about the AI.');
    out.push('');
    out.push(`Summary: ${count('pass')} passed, ${count('review')} to read, ${count('warn')} warnings, ${count('fail')} failed, ${count('skipped')} skipped.`, '');
    out.push('"PASS" means every automatic check held. "REVIEW" means the checks held but a person should read the quoted text (the run cannot judge a story). "WARN" is odd but not necessarily wrong. "FAIL" is a check that did not hold.', '');

    out.push('## Results', '', '| Step | PLAYTEST.md section | Result | Cost | Time | Note |', '| --- | --- | --- | --- | --- | --- |');
    for (const r of records) {
      const def = PLAYTEST_STEPS.find((s) => s.id === r.id)!;
      out.push(`| ${def.title} | ${def.section} | ${SYMBOL[r.state]} | ${usd(r.cost)} | ${r.seconds} s | ${r.outcome.headline().replace(/\|/g, '/')} |`);
    }
    out.push('');

    out.push('## Cost by model', '', '| Model | Calls | Cost | Tokens in (incl. cache writes) / cache read / out |', '| --- | --- | --- | --- |');
    for (const [model, m] of meter.byModel) out.push(`| ${model} | ${m.calls} | ${usd(m.usd)} | ${m.input} / ${m.cacheRead} / ${m.output} |`);
    if (!meter.byModel.size) out.push('| (no AI calls) | 0 | $0 | |');
    out.push('', 'Prices are the list prices in Innkeeper > Costs; your invoice is what counts. The same calls are in the Costs tab under the table name.', '');

    out.push('## Dungeon Master calls', '', Object.entries(t.dm.stats).map(([k, v]) => `${k}: ${v.calls}${v.empty ? ` (${v.empty} came back empty)` : ''}`).join('; ') || 'none', '');
    out.push(`Tools the model called: ${[...meter.tools].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} x${c}`).join(', ') || 'none'}`, '');

    out.push('## Steps', '');
    for (const r of records) {
      const def = PLAYTEST_STEPS.find((s) => s.id === r.id)!;
      out.push(`### ${def.title} - ${SYMBOL[r.state]}`, '', `_${def.blurb}_`, '', `Cost ${usd(r.cost)}, ${r.calls} AI call${r.calls === 1 ? '' : 's'}, ${r.seconds} s.${r.tools.length ? ` Tools: ${r.tools.map(([n, c]) => `${n} x${c}`).join(', ')}.` : ''}`, '');
      for (const c of r.outcome.checks) out.push(`- ${c.kind === 'info' ? 'note' : c.kind.toUpperCase()}: ${c.text}`);
      if (r.outcome.skipped) out.push(`- SKIPPED: ${r.outcome.skipped}`);
      out.push('');
      for (const q of r.outcome.quotes) out.push(`**${q.label}**`, '', ...clip(redact(q.text), 900).split('\n').map((l) => `> ${l}`), '');
      if (r.logLines.length) out.push('Server log:', '', '```', ...r.logLines.slice(0, 14).map((l) => clip(l, 300)), ...(r.logLines.length > 14 ? [`... ${r.logLines.length - 14} more`] : []), '```', '');
    }

    const recon = this.deps.logs.since(logMark, 1500).filter((l) => /\[dm\] reconcile/.test(l.text));
    out.push('## Reconcile lines', '', recon.length ? '```' : 'None: the Dungeon Master used its tools for everything, or no reply needed a correction.', ...(recon.length ? [...recon.map((l) => clip(redact(l.text), 400)), '```'] : []), '');

    out.push('## Story as played', '', 'System lines are shortened. Heroes were spoken for by this script, not by a person.', '');
    const story = records.flatMap((r) => r.entries.map((e) => ({ step: r.id, ...e })));
    let shown = 0;
    for (const e of story) {
      if (e.kind === 'roll' || e.kind === 'levelup') continue;
      if (++shown > 160) { out.push(`... ${story.length - 160} more lines`); break; }
      const label = e.kind === 'dm' ? 'DM' : e.kind === 'chat' ? `Player (${e.speaker ?? ''})` : e.kind === 'ask' ? 'Question' : e.kind === 'recap' ? 'Recap' : 'System';
      out.push(`- **${label}:** ${clip(redact(e.text).replace(/\s+/g, ' '), e.kind === 'dm' || e.kind === 'ask' || e.kind === 'recap' ? 600 : 160)}`);
    }
    out.push('');

    out.push('## Not covered by this run', '', ...PLAYTEST_MANUAL.map((m) => `- ${m}`), '');
    out.push('---', 'Made by the Innkeeper > Server > Playtest page. Send this file to whoever is looking into the results.', '');
    return out.join('\n');
  }

  // ------------------------------------------------------------------------ the reports on disk

  reports(): PlaytestReportInfo[] {
    try {
      return readdirSync(this.dir)
        .filter((f) => /^hearthforge-playtest-[0-9-]+-(en|de)\.md$/.test(f))
        .map((name) => {
          const text = readFileSync(join(this.dir, name), 'utf8');
          const spent = Number(/\*\*\$([0-9.]+)\*\* actual/.exec(text)?.[1] ?? 0);
          const sum = /Summary: (\d+) passed, (\d+) to read, (\d+) warnings, (\d+) failed/.exec(text);
          return {
            name, at: statSync(join(this.dir, name)).mtimeMs, sizeKb: Math.max(1, Math.round(text.length / 1024)), spent,
            warns: Number(sum?.[3] ?? 0), fails: Number(sum?.[4] ?? 0), language: name.endsWith('-de.md') ? 'de' as const : 'en' as const,
          };
        })
        .sort((a, b) => b.at - a.at);
    } catch {
      return [];
    }
  }

  read(name: string): string | null {
    if (!/^hearthforge-playtest-[0-9-]+-(en|de)\.md$/.test(name)) return null;
    try { return readFileSync(join(this.dir, name), 'utf8'); } catch { return null; }
  }

  remove(name: string): boolean {
    if (!this.read(name)) return false;
    rmSync(join(this.dir, name), { force: true });
    return true;
  }
}

