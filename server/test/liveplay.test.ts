// The Innkeeper's live playtest: what it costs, how it stops, and that it never makes sound, pictures or voice.
// The "AI" here is the scripted Dungeon Master with a price tag, so the run is fast and free.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLAYTEST_STEPS } from '../../shared/admin';
import { CAP_MAX, GuardedDM, LivePlay, PlaytestError, callCost, estimate, type Table } from '../src/admin/liveplay';
import { playtest } from '../src/game/playtest';
import { recover } from '../src/admin/liveplaySteps';
import { Logs } from '../src/admin/logs';
import { Usage, type UsageSample } from '../src/admin/usage';
import { ScriptedDM } from '../src/dm/scripted';
import type { DungeonMaster } from '../src/dm/types';
import type { Game } from '../src/game/engine';

const MODELS = { background: 'claude-haiku-5-5', standard: 'claude-sonnet-5-5', key: 'claude-opus-5-5', forced: null };
const FAST = { poll: 4, min: 8, actionDelay: 0, travelDelay: 0, recapGap: 30 };

/** The scripted Dungeon Master, reporting usage as the real one does so the meter has something to count. */
class PricedDM extends ScriptedDM {
  constructor(private bill: (s: UsageSample) => void, private per: Partial<UsageSample> = {}) { super(); }
  private pay(game: Game) { this.bill({ table: game.s.room, model: 'claude-sonnet-5-5', input: 2500, output: 700, cacheRead: 8000, cacheWrite: 0, ...this.per }); }
  async narrate(g: Game, beats: Parameters<ScriptedDM['narrate']>[1]) { this.pay(g); return super.narrate(g, beats); }
  async respond(g: Game, said: Parameters<ScriptedDM['respond']>[1]) { this.pay(g); return super.respond(g, said); }
  async runMonsters(g: Game, block: Parameters<ScriptedDM['runMonsters']>[1], act: Parameters<ScriptedDM['runMonsters']>[2]) { this.pay(g); return super.runMonsters(g, block, act); }
}

let dir = '';
let table: Table | null = null;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hf-liveplay-')); table = null; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function rig(opts: { per?: Partial<UsageSample>; dm?: boolean; sounds?: number } = {}) {
  const usage = new Usage(dir);
  const sounds = opts.sounds ?? 3;
  const play = new LivePlay({
    dataDir: dir, version: '9.9.9', env: () => ({ ANTHROPIC_API_KEY: 'sk-ant-test' }), usage, logs: new Logs(),
    library: { find: () => [], get: () => null, size: () => sounds },
    models: () => MODELS,
    makeDm: (on) => (opts.dm === false ? null : (new PricedDM((s) => { on.usage(s); on.tool(s.table, 'scene', {}); }, opts.per) as unknown as DungeonMaster)),
    pace: FAST,
    onTable: (t) => { table = t; },
  });
  return { play, usage };
}

async function finished(play: LivePlay, ms = 120_000) {
  const end = Date.now() + ms;
  while (play.running && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(play.running).toBe(false);
  return play.current!;
}

const ALL = PLAYTEST_STEPS.map((s) => s.id);

describe('the estimate', () => {
  it('is about the price of a coffee for the whole list, and nothing for a step without the AI', () => {
    const e = estimate(MODELS, ALL);
    expect(e.total).toBeGreaterThan(0.2);
    expect(e.total).toBeLessThan(2);
    expect(e.perStep.handout).toBe(0);
    expect(e.perStep.levelup).toBeGreaterThan(e.perStep.opening * 0.2);
    // The key-moment model costs more than the standard one for the same number of calls.
    expect(estimate(MODELS, ['levelup']).total).toBeGreaterThan(estimate({ ...MODELS, key: MODELS.standard }, ['levelup']).total);
  });

  it('counts a model without a known price as the dearest one, so the cap still holds', () => {
    const sample = { table: 't', input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 };
    expect(callCost({ ...sample, model: 'some-future-model' })).toBeGreaterThan(callCost({ ...sample, model: 'claude-opus-5-5' }));
  });
});

describe('a run', () => {
  it('plays every step at a throwaway table, writes one report and leaves nothing behind', async () => {
    const { play, usage } = rig();
    const view = play.start({ steps: ALL, language: 'en', cap: 5, cheap: false });
    expect(view.state).toBe('running');
    const done = await finished(play);
    expect(done.state).toBe('done');
    expect(done.steps.map((s) => s.id)).toEqual(ALL);
    expect(done.steps.some((s) => s.state === 'wait' || s.state === 'running')).toBe(false);
    expect(done.spent).toBeGreaterThan(0);
    expect(done.report).toMatch(/^hearthforge-playtest-\d{8}-\d{6}-en\.md$/);
    const text = play.read(done.report!)!;
    for (const h of ['# Hearthforge live playtest report', '## Results', '## Cost by model', '## Steps', '## Not covered by this run']) expect(text).toContain(h);
    expect(text).toContain('Version: 9.9.9');
    expect(text).toContain('no music, sound effects, ambient loops, icons, pictures or voice');
    expect(text).toContain('Sound library: 3 entries before, 3 after (unchanged)');
    expect(text).toContain('Opening scene');
    // The throwaway table is closed, and what it cost shows in the Costs tab like any table.
    expect(table!.aborted).toBe(true);
    expect(usage.totals('', table!.id).calls).toBeGreaterThan(0);
    expect(play.plan().reports.map((r) => r.name)).toEqual([done.report]);
  });

  it('puts the party back to exploring after a surprise fight, so later steps do not skip', async () => {
    const { play } = rig();
    play.start({ steps: ['opening'], language: 'en', cap: 5, cheap: false });
    await finished(play);
    const t = table!;
    t.aborted = false;
    playtest(t.g, { op: 'fight', monsters: [{ id: 'goblin', count: 2 }], opening: 'ambush' });
    expect(t.g.s.phase).toBe('combat');
    const note = await recover(t);
    expect(t.g.s.phase).toBe('explore');
    expect(note).toMatch(/ended a fight/);
    expect(await recover(t)).toBeNull();
  });

  it('opens the story, plays it in the chosen language and keeps the table out of the lobby', async () => {
    const { play } = rig();
    play.start({ steps: ['opening'], language: 'de', cap: 5, cheap: false });
    const done = await finished(play);
    expect(done.steps).toHaveLength(1);
    expect(table!.g.s.language).toBe('de');
    expect(table!.g.s.characters.map((c) => c.classId)).toEqual(['fighter', 'wizard']);
    expect(done.report).toMatch(/-de\.md$/);
  });

  it('stops buying at the cap: the rest is played by the scripted Dungeon Master and the steps left are skipped', async () => {
    // Every call costs about a dollar, the cap is a dollar and a half.
    const { play } = rig({ per: { input: 150_000, output: 0, cacheRead: 0 } });
    play.start({ steps: ALL, language: 'en', cap: 0.2, cheap: false });
    const done = await finished(play);
    expect(done.state).toBe('capped');
    expect(done.why).toMatch(/cap/);
    expect(done.steps.filter((s) => s.state === 'skipped').length).toBeGreaterThan(0);
    const text = play.read(done.report!)!;
    expect(text).toMatch(/Result: capped/);
    expect(text).toMatch(/SKIPPED/);
  });

  it('refuses to start twice at once, and without an API key', async () => {
    const { play } = rig();
    play.start({ steps: ['opening'], language: 'en', cap: 5, cheap: false });
    expect(() => play.start({ steps: ['opening'], language: 'en', cap: 5, cheap: false })).toThrow(PlaytestError);
    await finished(play);
    const none = rig({ dm: false }).play;
    expect(() => none.start({ steps: ALL, language: 'en', cap: 5, cheap: false })).toThrow(/no_dm/);
  });

  it('can be stopped, and says so in the report', async () => {
    const { play } = rig();
    play.start({ steps: ALL, language: 'en', cap: 5, cheap: false });
    play.stop();
    const done = await finished(play);
    expect(done.state).toBe('stopped');
    expect(play.read(done.report!)).toMatch(/You stopped the run/);
  });

  it('never lets the table order a sound, picture or voice', async () => {
    const { play } = rig();
    play.start({ steps: ['opening'], language: 'en', cap: 5, cheap: false });
    await finished(play);
    const hooks = (table!.room as unknown as { hooks: { sounds: { orderGate(r: unknown): string | null; order(): never }; pictures?: unknown } }).hooks;
    expect(hooks.pictures).toBeUndefined();
    expect(hooks.sounds.orderGate(table!.room)).toMatch(/never orders/);
    expect(table!.gateChecks).toBe(1);
    expect(() => hooks.sounds.order()).toThrow();
  });

  it('keeps the cap within bounds, whatever is asked for', async () => {
    const { play } = rig();
    const view = play.start({ steps: ['opening'], language: 'en', cap: 9999, cheap: false });
    expect(view.cap).toBe(CAP_MAX);
    await finished(play);
  });
});

describe('the guarded Dungeon Master', () => {
  it('swaps to the scripted one at the cap and counts empty answers', async () => {
    let over = false;
    const real = new ScriptedDM();
    const dm = new GuardedDM(real, () => over);
    expect(dm.swapped).toBe(false);
    over = true;
    await dm.maintain({} as Game);
    expect(dm.swapped).toBe(true);
    expect(dm.stats.maintain).toBeUndefined();
  });
});

describe('the report', () => {
  it('lists, reads and removes only its own files', async () => {
    const { play } = rig();
    play.start({ steps: ['opening'], language: 'en', cap: 5, cheap: false });
    const done = await finished(play);
    expect(play.read('../../etc/passwd')).toBeNull();
    expect(play.read('server.log')).toBeNull();
    expect(readFileSync(join(dir, 'playtests', done.report!), 'utf8')).toContain('# Hearthforge');
    expect(play.remove(done.report!)).toBe(true);
    expect(play.reports()).toEqual([]);
  });
});
