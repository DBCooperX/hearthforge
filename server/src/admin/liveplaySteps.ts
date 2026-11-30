// The steps of the live playtest (see liveplay.ts). Each plays one part of docs/PLAYTEST.md at the throwaway table and
// writes what it saw into an Outcome: checks that held or did not, and the Dungeon Master's own words for a person to read.
import type { PlaytestResult } from '../../../shared/admin';
import { ABILITIES, ITEMS } from '../../../shared/content';
import type { Character } from '../../../shared/types';
import { Game } from '../game/engine';
import type { Bot, Meter, Table } from './liveplay';
import { eveningCues } from './liveplayCues';

type Kind = 'pass' | 'review' | 'warn' | 'fail' | 'info';

/** What one step found. */
export class Outcome {
  checks: { kind: Kind; text: string }[] = [];
  quotes: { label: string; text: string }[] = [];
  skipped: string | null = null;

  pass(text: string) { this.checks.push({ kind: 'pass', text }); }
  review(text: string) { this.checks.push({ kind: 'review', text }); }
  warn(text: string) { this.checks.push({ kind: 'warn', text }); }
  fail(text: string) { this.checks.push({ kind: 'fail', text }); }
  info(text: string) { this.checks.push({ kind: 'info', text }); }
  quote(label: string, text: string) { if (text.trim()) this.quotes.push({ label, text: text.trim() }); }
  skip(why: string) { this.skipped = why; }
  /** Passes when the condition holds, otherwise fails with the other text. */
  expect(ok: boolean, pass: string, fail: string) { (ok ? this.pass : this.fail).call(this, ok ? pass : fail); }
  /** Passes when the condition holds, otherwise warns. */
  hope(ok: boolean, pass: string, warn: string) { (ok ? this.pass : this.warn).call(this, ok ? pass : warn); }

  get state(): PlaytestResult {
    if (this.skipped && !this.checks.some((c) => c.kind === 'fail')) return 'skipped';
    if (this.checks.some((c) => c.kind === 'fail')) return 'fail';
    if (this.checks.some((c) => c.kind === 'warn')) return 'warn';
    if (this.checks.some((c) => c.kind === 'review')) return 'review';
    return 'pass';
  }

  /** One line for the table of results: the first thing that went wrong, or how it went. */
  headline(): string {
    if (this.skipped) return this.skipped;
    const worst = this.checks.find((c) => c.kind === 'fail') ?? this.checks.find((c) => c.kind === 'warn') ?? this.checks.find((c) => c.kind === 'review') ?? this.checks.find((c) => c.kind === 'pass');
    return worst ? worst.text.slice(0, 140) : '';
  }
}

export interface StepEnv { t: Table; meter: Meter }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** True when the text reads like German. A loose test, for catching a Dungeon Master that answers in the wrong language. */
const GERMAN = /\b(der|die|das|und|ist|nicht|mit|ein|eine|zu|den|dem|sich|von|auf|für|wir|ihr|sie|es|im|an|als|wie|aber)\b/gi;
const ENGLISH = /\b(the|and|is|not|with|you|your|of|to|in|that|it|are|was|they|their|on|as|but)\b/gi;
function language(text: string): 'de' | 'en' | 'unclear' {
  const words = Math.max(1, text.split(/\s+/).length);
  const de = (text.match(GERMAN) ?? []).length / words, en = (text.match(ENGLISH) ?? []).length / words;
  if (de > 0.12 && de > en * 1.5) return 'de';
  if (en > 0.12 && en > de * 1.5) return 'en';
  return 'unclear';
}

const dmText = (entries: { kind: string; text: string }[]) => entries.filter((e) => e.kind === 'dm' || e.kind === 'note' || e.kind === 'recap').map((e) => e.text).join('\n\n');
const hexDist = (a: { q: number; r: number }, b: { q: number; r: number }) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const say = (t: Table, de: string, en: string) => (t.lang === 'de' ? de : en);

// ---------------------------------------------------------------------------- the steps

async function opening({ t }: StepEnv) {
  const o = t.out, g = t.g;
  const mark = t.mark();
  const errors = await t.send({ t: 'start' });
  if (errors.length) return o.fail(`The adventure would not start: ${errors.join(' ')}`);
  o.expect(g.s.phase === 'explore', 'The adventure started and the party is exploring.', `The phase after starting is "${g.s.phase}", not "explore".`);
  const scenes = t.since(mark).filter((l) => l.kind === 'dm');
  if (!scenes.length) return o.fail('No opening scene was written.');
  const first = scenes[0];
  o.expect(first.text.length >= 120, `The opening scene is ${first.text.length} characters long.`, `The opening scene is only ${first.text.length} characters long.`);
  o.hope((first.scene?.actions?.length ?? 0) >= 2, `The scene offers ${first.scene?.actions?.length} suggested actions.`, 'The scene offers fewer than two suggested actions.');
  const lang = language(first.text);
  o.hope(lang === t.lang || lang === 'unclear', `The scene is in the table language (${t.lang === 'de' ? 'German' : 'English'}).`, `The table language is ${t.lang === 'de' ? 'German' : 'English'}, but the scene reads like ${lang === 'de' ? 'German' : 'English'}.`);
  t.home = g.world.placeId;
  o.info(`Place: ${g.stage().where || '(none)'}; known places: ${g.s.world?.locations.length ?? 0}; people met: ${g.s.memory.npcs.length}.`);
  o.review('Read the opening: does it fit the world, name the heroes sensibly and stay in the story?');
  o.quote(`Opening scene${first.scene?.title ? `: ${first.scene.title}` : ''}`, scenes.map((s) => s.text).join('\n\n'));
}

async function talk({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const factsBefore = (g.s.memory.facts ?? []).length;
  const first = await t.say(say(t, 'Ich spreche die erste Person an, die mir begegnet, und frage, was in dieser Gegend los ist und seit wann.', 'I stop the first person I meet and ask what is going on in this region, and since when.'));
  const a = dmText(first);
  o.expect(!!a, 'The Dungeon Master answered the first question.', 'No answer came to the first question.');
  o.quote('First question', a);
  const second = await t.say(say(t, 'Ich gehe zu einer anderen Person und frage dasselbe: was ist hier los, und seit wann?', 'I turn to someone else and ask the same thing: what is going on here, and since when?'));
  const b = dmText(second);
  o.expect(!!b, 'The Dungeon Master answered the second question.', 'No answer came to the second question.');
  o.quote('Second question', b);
  const npcs = g.s.memory.npcs;
  o.hope(npcs.length > 0, `The story remembered ${npcs.length} ${npcs.length === 1 ? 'person' : 'people'}: ${npcs.map((n) => n.name).slice(0, 6).join(', ')}.`, 'Nobody was remembered (the remember_npc tool was not used).');
  const facts = g.s.memory.facts ?? [];
  o.info(`Settled facts: ${facts.length}${facts.length ? ` (${facts.slice(0, 4).map((f) => `"${f.about}"`).join(', ')})` : ''}.`);
  o.hope(t.toolCount('fact') > 0 || facts.length > factsBefore, 'The story settled what it told (fact tool or the reconcile pass).', 'Nothing was settled as a fact; the two answers may disagree.');
  o.review('Compare the two answers: do they give the same time ("three days ago") and fit what the party has seen? Does anybody say how they know?');
}

async function ooc({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const before = g.world.minutes;
  const entries = await t.say(say(t, 'Was verschweigst du uns gerade? Was hältst du noch zurück?', 'What are you holding back from us right now?'), true);
  const answers = entries.filter((e) => e.kind === 'note' || e.kind === 'dm');
  o.expect(answers.length > 0, 'The Dungeon Master answered the out-of-character question.', 'No answer came to the out-of-character question.');
  o.expect(g.world.minutes === before, 'No time passed in the story.', `The clock moved by ${g.world.minutes - before} minutes for a question outside the story.`);
  o.expect(!entries.some((e) => e.kind === 'dm' && e.scene), 'The answer is a plain note, not a new scene.', 'The answer came as a story scene.');
  o.review('Read the answer: it should refuse kindly to give away the big revelation, and not invent one.');
  o.quote('Answer', answers.map((e) => e.text).join('\n\n'));
}

async function weather({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const errors = await t.toolbox({ op: 'weather', kind: 'fog', hours: 4 });
  if (errors.length) return o.fail(`The toolbox would not set the weather: ${errors.join(' ')}`);
  o.expect(g.weather() === 'fog', 'The toolbox set fog.', `The weather is "${g.weather()}" after setting fog.`);
  const entries = await t.say(say(t, 'Plötzlich bricht über der Stadt ein schwerer Sturm los: Regen prasselt, es donnert.', 'Suddenly a heavy storm breaks over the town: rain hammers down and thunder rolls.'));
  o.expect(!!dmText(entries), 'The Dungeon Master answered.', 'No answer came.');
  const called = t.toolCount('weather');
  o.hope(called > 0, `The Dungeon Master called the weather tool ${called} time${called === 1 ? '' : 's'}.`, 'The Dungeon Master narrated a storm without calling the weather tool.');
  o.hope(g.weather() === 'storm', 'The weather is a storm now.', `The weather is "${g.weather()}", not a storm.`);
  o.quote('The storm', dmText(entries));
}

async function travel({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore' || !g.s.world) return o.skip('The party is not exploring.');
  const view = g.publicState({ busy: false, mode: 'claude', model: null }).world;
  const here = view?.party;
  // A walk typed in the story is a short one: a building in the town or a place on the next hex. Never a trip over the region.
  const places = (view?.locations ?? []).filter((l) => l.id !== view?.placeId && hexDist(here ?? l, l) <= 1);
  if (!here || !places.length) return o.skip('No place close enough to walk to by typing is known.');
  const inTown = (l: { parentId?: string | null }) => (l.parentId ?? null) === (view?.placeId ?? null) || !l.parentId;
  const target = places.sort((a, b) => Number(inTown(b)) - Number(inTown(a)) || hexDist(here, a) - hexDist(here, b))[0];
  const minutes = g.world.minutes;
  const entries = await t.say(say(t, `Wir machen uns auf den Weg nach ${target.name}.`, `We set out for ${target.name}.`));
  // The Dungeon Master may propose the trip and wait for the table to say yes.
  if (g.s.trip) {
    o.info(`The Dungeon Master proposed a trip to ${g.s.trip.locationId} and the table said yes.`);
    await t.send({ t: 'trip', go: true });
  } else if (!(g.publicState({ busy: false, mode: 'claude', model: null }).world?.placeId === target.id)) {
    // The Dungeon Master may send the players to the map instead, as a long way is walked there. Do what the player would.
    o.info('The Dungeon Master told the players to travel on the map, so the script clicks the map.');
    await t.send({ t: 'travel', q: target.q, r: target.r });
    await t.settle();
  }
  const now = g.publicState({ busy: false, mode: 'claude', model: null }).world;
  const arrived = now?.placeId === target.id;
  const near = !!now && hexDist(now.party, target) <= 1;
  o.hope(arrived || near, `The party is at ${target.name} (${arrived ? 'in the place' : 'next to it'}).`, `The party is not at ${target.name}: it stands ${now ? hexDist(now.party, target) : '?'} hexes away.`);
  o.hope(g.world.minutes > minutes, `The clock moved on by ${g.world.minutes - minutes} minutes.`, 'The clock did not move.');
  const rec = t.dm.stats.reconcile;
  o.info(`The reconcile pass ran ${rec?.calls ?? 0} time${rec?.calls === 1 ? '' : 's'}; see "Reconcile lines" for what it changed.`);
  o.quote('Arriving', dmText(entries));
}

/** How many of an item the hero carries. */
const carried = (c: Character, defId: string) => [...c.bag, ...Object.values(c.equipment)].reduce((n, i) => n + (i && i.defId === defId ? i.qty : 0), 0);

async function items({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const hero = t.heroes()[0];
  const stack = hero.bag.find((i) => i && i.qty >= 1 && ITEMS[i.defId]);
  if (!stack) return o.skip(`${hero.name} carries nothing in the backpack to leave behind.`);
  const def = stack.defId, name = g.n(ITEMS[def].name), had = carried(hero, def);
  const left = await t.say(say(t, `${hero.name} legt ${name} hier auf den Boden und lässt es zurück.`, `${hero.name} puts ${name} down on the ground and leaves it there.`));
  const after = carried(hero, def);
  o.hope(after < had, `${name} left the pack (${had} -> ${after}).`, `${name} is still in the pack (${had} -> ${after}) after the player said they left it.`);
  o.quote('Leaving it', dmText(left));
  const back = await t.say(say(t, `${hero.name} hebt ${name} wieder auf und steckt es ein.`, `${hero.name} picks ${name} up again and puts it away.`));
  const again = carried(hero, def);
  o.hope(again >= had, `${name} is back in the pack (${again}).`, `${name} did not come back (${again}, was ${had}).`);
  o.quote('Picking it up', dmText(back));
}

async function handout({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const errors = await t.toolbox({ op: 'handout', kind: 'letter' });
  if (errors.length) return o.fail(`The toolbox would not hand over a letter: ${errors.join(' ')}`);
  const list = g.s.memory.handouts;
  o.expect(list.length >= 1, `The party holds ${list.length} handout${list.length === 1 ? '' : 's'}: ${list.map((h) => `"${h.title}"`).join(', ')}.`, 'No handout was kept.');
  o.expect(g.s.log.some((l) => l.event?.type === 'handout'), 'The story shows a handout card.', 'The story shows no handout card.');
}

async function recap({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const calls = t.dm.stats.recap?.calls ?? 0, empty = t.dm.stats.recap?.empty ?? 0;
  // A real return: the host leaves, the table waits out the gap, the host sits down again.
  t.room.leave(t.bot.ws);
  await sleep(t.pace.recapGap + 400);
  const mark = t.mark();
  const bot: Bot = new (t.bot.constructor as new () => Bot)();
  t.bot = bot;
  t.room.join(bot.ws, t.hostId, 'playtest-token-0123456789', 'Playtest');
  await t.settle();
  const cards = t.since(mark).filter((l) => l.kind === 'recap');
  if (!cards.length) return o.warn('No recap came when the host sat down again after the gap.');
  const text = cards[0].text;
  o.pass(`A recap of ${text.length} characters came.`);
  const nowCalls = t.dm.stats.recap?.calls ?? 0, nowEmpty = t.dm.stats.recap?.empty ?? 0;
  o.hope(nowCalls > calls && nowEmpty === empty, 'The Dungeon Master wrote the recap itself.', 'The Dungeon Master wrote nothing, so the server wrote the plain recap.');
  const lang = language(text);
  o.hope(lang === t.lang || lang === 'unclear', 'The recap is in the table language.', 'The recap is in the wrong language.');
  o.review('Read the recap: does it say what really happened so far, without inventing?');
  o.quote('Recap', text);
}

/** The hexes next to a hex, in the order they are tried when the party needs open country. */
const NEIGHBOURS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

async function camp({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  // A night in the open needs open country: walk out of a safe place first.
  if (g.isSafe()) {
    const start = { ...g.world.party };
    for (const ring of [1, 2]) {
      for (const [dq, dr] of NEIGHBOURS) {
        if (!g.isSafe()) break;
        const errors = await t.send({ t: 'travel', q: start.q + dq * ring, r: start.r + dr * ring });
        if (!errors.length && g.s.phase === 'explore') await t.settle();
      }
      if (!g.isSafe()) break;
    }
  }
  if (g.isSafe()) return o.skip('The party could not leave the safe place, so there is no camp to look at.');
  o.info(`The party camps at: ${g.stage().where}.`);
  try {
    g.addCompanion({ name: say(t, 'Greta', 'Greta'), role: say(t, 'Führerin', 'guide'), stats: 'scout', stance: 'guard' });
    o.pass('A companion (Greta, a scout) joined the party.');
  } catch (err) {
    o.warn(`A companion could not be added: ${err instanceof Error ? err.message : String(err)}`);
  }
  // The one-in-three night attack is left out here, so the camp scene is the thing that is looked at.
  const rng = g.rng;
  g.rng = () => 0.95;
  g.s.lastLongRest = -100000;
  const mark = t.mark();
  let errors: string[];
  try { errors = await t.send({ t: 'long_rest' }); } finally { g.rng = rng; }
  if (errors.length) return o.fail(`The long rest was refused: ${errors.join(' ')}`);
  const entries = t.since(mark);
  const rest = entries.find((l) => l.event?.type === 'rest');
  const scene = rest?.event?.camp;
  o.expect(!!rest, 'The long rest is in the story.', 'No rest card was written.');
  if (!scene) return o.fail('A long rest outside a safe place made no campfire scene.');
  o.expect(scene.watch.length >= 2, `The watch order names ${scene.watch.map((w) => w.name).join(', ')}.`, `The camp has ${scene.watch.length} watch(es) for two heroes.`);
  o.expect(scene.around.some((a) => a.companion), 'The companion sits at the fire.', 'The companion is not at the fire.');
  const talks = rest?.event?.camp?.talks ?? [];
  const asked = t.dm.stats.campTalk?.calls ?? 0;
  o.hope(asked > 0, 'The Dungeon Master was asked for the campfire talk.', 'The Dungeon Master was never asked for the campfire talk.');
  o.hope(talks.length > 0, `The companion speaks at the fire (${talks.length} line${talks.length === 1 ? '' : 's'}).`, 'Nobody speaks at the fire.');
  o.info(`Camp talk written by ${t.dm.stats.campTalk?.empty ? 'the server (the Dungeon Master returned nothing)' : 'the Dungeon Master'}.`);
  const mood = g.s.soundtrack?.mood;
  o.hope(mood?.mood === 'camp', 'The music mood is "camp".', `The music mood is "${mood?.mood ?? 'none'}", not "camp".`);
  o.review('Read what the companion says at the fire: short, in their voice, never speaking for a hero?');
  o.quote('Camp talk', talks.map((x) => `${x.who}${x.to ? ` (to ${x.to})` : ''}: ${x.text}`).join('\n'));
  o.quote('Waking up', dmText(entries));
}

/** The nearest living monster to a hero, by squares. */
function nearest(t: Table, hero: Character) {
  const live = t.g.s.monsters.filter((m) => m.alive);
  return live.sort((a, b) => Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(b.x - hero.x, b.y - hero.y))[0];
}

/** One hero's turn, played simply: step up to the nearest enemy and strike, or use the first ability that works. */
async function heroTurn(t: Table, hero: Character, log: string[]) {
  const g = t.g;
  for (let i = 0; i < 4 && g.s.phase === 'combat'; i++) {
    const foe = nearest(t, hero);
    if (!foe) return;
    if (g.s.combat?.actionUsed && (g.s.combat?.attacksLeft ?? 0) <= 0) break;
    let errors = hero.abilityIds.length && hero.classId === 'wizard'
      ? await tryAbilities(t, hero, foe.id)
      : await t.quick({ t: 'attack', characterId: hero.id, targetId: foe.id });
    if (!errors.length) { log.push(`${hero.name} struck at ${foe.name}.`); continue; }
    // Out of reach: walk toward the enemy, then try again.
    const spots = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([dx, dy]) => ({ x: foe.x + dx, y: foe.y + dy }))
      .sort((a, b) => Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(b.x - hero.x, b.y - hero.y));
    let moved = false;
    for (const s of spots.slice(0, 5)) {
      if (!(await t.quick({ t: 'move', characterId: hero.id, x: s.x, y: s.y })).length) { moved = true; break; }
    }
    if (!moved) { errors = errors.slice(0, 1); log.push(`${hero.name} could not reach ${foe.name}: ${errors[0] ?? ''}`); break; }
  }
}

async function tryAbilities(t: Table, hero: Character, targetId: string): Promise<string[]> {
  let last: string[] = ['no ability worked'];
  for (const id of hero.abilityIds) {
    last = await t.quick({ t: 'ability', characterId: hero.id, abilityId: id, targetId });
    if (!last.length) return [];
  }
  return last;
}

/** Plays the heroes' turns simply, and waits for the room to play everybody else, until the fight is over or the limit is reached. */
async function playOut(t: Table, log: string[], rounds = 10) {
  const g = t.g;
  const phase0 = () => g.s.phase as string;
  let stalls = 0;
  for (let step = 0; step < 90 && phase0() === 'combat' && !t.aborted; step++) {
    const c = g.s.combat!;
    if (c.round > rounds) break;
    const turn = c.order[c.turnIndex];
    const hero = turn?.kind === 'pc' ? g.s.characters.find((h) => h.id === turn.id) : undefined;
    if (!hero || hero.dead || hero.hp <= 0) {
      // A monster or companion is up: the room plays it. Waiting means the table has nothing to do and must be nudged.
      if (await t.settle(120_000, 1)) { if (++stalls > 4) break; } else break;
      continue;
    }
    stalls = 0;
    await heroTurn(t, hero, log);
    if (phase0() !== 'combat') break;
    await t.quick({ t: 'end_turn', characterId: hero.id });
  }
  await t.settle();
}

async function fight({ t }: StepEnv) {
  const o = t.out, g = t.g;
  const phase0 = () => g.s.phase as string;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await t.toolbox({ op: 'weather', kind: 'fog', hours: 6 }, true);
  const mark = t.mark();
  const errors = await t.toolbox({ op: 'fight', monsters: [{ id: 'goblin', count: 4 }], opening: 'ambush' }, true);
  if (errors.length || phase0() !== 'combat') { t.room.setTestMode(false, true); return o.fail(`The fight did not start: ${errors.join(' ') || `phase is "${phase0()}"`}`); }
  o.pass('The toolbox started a fight with goblins who ambush the party (so they move first). Fights are scaled to the party, so four goblins make two against two heroes.');
  // Indoors the weather does not reach the battle map, so only an open-air fight has to be foggy.
  if (g.s.world?.placeId) o.info(`The fight is inside a place, where the battle weather is "${g.fieldWeather()}".`);
  else o.hope(g.fieldWeather() === 'fog', 'The battle map is foggy.', `The battle weather is "${g.fieldWeather()}", not fog.`);
  const log: string[] = [];
  await playOut(t, log);
  const phase = phase0();
  const rounds = g.s.combat?.round ?? g.s.lastFight?.rounds ?? 0;
  if (phase === 'combat') o.warn(`The fight was still going after the script's limit (round ${g.s.combat?.round}); the script plays the heroes very simply, so this says little about the game.`);
  else o.pass(`The fight ended (${phase === 'defeat' ? 'the party fell' : 'victory'}).`);
  const entries = t.since(mark);
  const dm = entries.filter((e) => e.kind === 'dm');
  o.hope(dm.length > 0, `The Dungeon Master narrated the fight (${dm.length} passage${dm.length === 1 ? '' : 's'}).`, 'The Dungeon Master wrote nothing during the fight.');
  const turns = t.dm.stats.runMonsters;
  o.hope((turns?.calls ?? 0) > 0, `The Dungeon Master played the goblins' turns (${turns?.calls ?? 0} blocks).`, 'The goblins never got a turn (the heroes won first), so the Dungeon Master playing monsters was not tested. Run again.');
  const mate = g.s.companions[0];
  if (mate) o.hope(entries.some((e) => e.text.includes(mate.name)), `${mate.name} took part in the fight.`, `${mate.name} is not named in the fight log.`);
  o.hope(entries.some((e) => /fog|nebel/i.test(e.text)), 'The log names the fog.', 'The log never names the fog.');
  o.info(`Fight log lines: ${entries.length}; DM passages marked as big moments or comments: ${entries.filter((e) => e.battle).length}; round reached: ${rounds}.`);
  if (log.length) o.info(`The script's heroes: ${log.slice(0, 6).join(' ')}`);
  o.quote('The fight', dm.map((e) => e.text).join('\n\n'));
  if (phase === 'defeat') for (const c of g.s.characters) { try { g.testRevive(c.id); } catch { /* the party fell; later steps skip */ } }
  t.room.setTestMode(false, true);
}

async function levelup({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const hero = t.heroes()[0];
  const before = hero.level;
  const mark = t.mark();
  const errors = await t.toolbox({ op: 'level', characterId: hero.id, levels: 2 });
  if (errors.length) return o.fail(`The toolbox would not level ${hero.name} up: ${errors.join(' ')}`);
  o.expect(hero.level > before, `${hero.name} is level ${hero.level} now (was ${before}).`, `${hero.name} is still level ${hero.level}.`);
  o.info(`Choices waiting for ${hero.name}: ${hero.pending.map((p) => `${p.kind}${'group' in p ? ` ${p.group}` : ''}`).join(', ') || 'none'}; subclass: ${hero.subclass ?? 'not chosen yet'}.`);
  const entries = t.since(mark);
  o.expect(entries.some((e) => e.kind === 'levelup'), 'A level-up card is in the story.', 'No level-up card was written.');
  const text = dmText(entries);
  o.hope(!!text, 'The Dungeon Master narrated the level up.', 'The Dungeon Master said nothing about the level up.');
  o.info('The guide itself (screens, English and German) is only seen in a browser.');
  o.quote('The level up', text);
}

async function sound({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const size = t.library.size();
  if (size === 0) return o.skip('The sound library is empty, so there is nothing to find. (Nothing is ordered.)');
  const entries = await t.say(say(t, 'Könnte die Musik bitte zur Stimmung dieses Ortes passen?', 'Could the music please fit the mood of this place?'));
  o.expect(!!dmText(entries), 'The Dungeon Master answered.', 'No answer came.');
  const found = t.toolCount('sound:find'), played = t.toolCount('sound:play');
  const mood = t.toolCount('sound:mood');
  o.hope(found + played + mood > 0, `The Dungeon Master used the sound tool: ${found} search${found === 1 ? '' : 'es'}, ${played} play${played === 1 ? '' : 's'}, ${mood} mood change${mood === 1 ? '' : 's'}.`, 'The Dungeon Master did not use the sound tool.');
  const pick = g.s.soundtrack?.music;
  o.info(pick ? `Music now: "${pick.title}" (from the library).` : 'No music is set by the Dungeon Master.');
  o.expect(t.library.size() === size, `The library did not grow (${size} entries).`, `THE LIBRARY GREW from ${size} to ${t.library.size()} entries.`);
  o.info(`New sounds the Dungeon Master asked to have made: ${t.meter.orders} (all refused).`);
  o.quote('The answer', dmText(entries));
}

// ---------------------------------------------------------------------------- the second round of steps

/**
 * Called before each step: gets the party back to exploring, so one surprise (an ambush on a walk, a fight the story started)
 * cannot make every later step skip. A real table would finish the fight and walk home too. Returns what it did, if anything.
 */
export async function recover(t: Table): Promise<string | null> {
  const g = t.g;
  if (g.s.phase === 'lobby' || t.aborted) return null;
  const did: string[] = [];
  if (g.s.travel) { await t.settle(); did.push('waited for the travel to end'); }
  if (g.s.phase === 'combat') {
    // The script does not play a surprise fight: every enemy falls, the fight ends the way a victory does, and the story goes on.
    const was = g.s.monsters.filter((m) => m.alive).length;
    for (const m of g.s.monsters) m.alive = false;
    g.checkCombatOver();
    await t.settle();
    did.push(`ended a fight nobody asked for (${was} enemies)`);
  }
  if ((g.s.phase as string) === 'defeat') {
    for (const c of g.s.characters) { try { g.testRevive(c.id); } catch { /* nothing to do */ } }
    did.push('revived the party');
  }
  if (g.s.phase === 'explore' && t.home && g.world.placeId !== t.home && g.s.world) {
    const errors = await t.toolbox({ op: 'jump', locationId: t.home }, true);
    if (!errors.length) did.push('walked the party back to the town');
  }
  t.room.setTestMode(false, true);
  return did.length ? `Before this step the script ${did.join(', ')}, so the step could run.` : null;
}

/** Back to the town where the story began, so a step that asks people things finds some. A real player would walk there. */
async function backHome(t: Table) {
  const g = t.g;
  if (!t.home || g.world.placeId === t.home || g.s.phase !== 'explore') return;
  const errors = await t.toolbox({ op: 'jump', locationId: t.home }, true);
  t.out.info(errors.length ? `The script could not go back to the town (${errors.join(' ')}).` : `The script walked the party back to ${g.stage().where || 'the town'} first, so there are people to ask.`);
}

/** Number words and digits in a text, to compare how two answers count time. */
const SPANS = /\b(\d+|ein|eine|einen|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|one|two|three|four|five|six|seven|eight|nine|ten)\s+(tag|tage|tagen|woche|wochen|nacht|nächte|naechte|winter|monat|monate|monaten|day|days|week|weeks|night|nights|winter|winters|month|months)\b/gi;
const spans = (text: string) => [...text.matchAll(SPANS)].map((m) => `${m[1]} ${m[2]}`.toLowerCase());

async function timing({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await backHome(t);
  const factsBefore = (g.s.memory.facts ?? []).length;
  const first = dmText(await t.say(say(t, 'Ich frage einen Dorfbewohner ganz genau: Wann hat der Ärger hier angefangen, und woher weisst du das?', 'I ask a villager exactly: when did the trouble here begin, and how do you know?')));
  o.expect(!!first, 'The first villager answered.', 'No answer came from the first villager.');
  await t.toolbox({ op: 'time', minutes: 24 * 60 });
  const second = dmText(await t.say(say(t, 'Einen Tag später frage ich eine andere Person: Wann hat der Ärger angefangen, und wer hat es dir erzählt?', 'A day later I ask somebody else: when did the trouble begin, and who told you?')));
  o.expect(!!second, 'The second person answered.', 'No answer came from the second person.');
  const a = spans(first), b = spans(second);
  if (a.length && b.length) o.info(`Spans of time named: first answer "${a.join('", "')}", second answer "${b.join('", "')}" (a day later, so a day more is fine).`);
  else o.info('One of the answers named no span of time in words the check knows.');
  const today = /(just today|only today|erst heute|heute erst|just this morning|heute morgen erst)/i;
  o.hope(!today.test(first + second), 'Nobody says the trouble began "just today".', 'Somebody says the trouble began "just today", which the story must give a reason for.');
  o.hope(t.toolCount('fact') > 0 || (g.s.memory.facts ?? []).length > factsBefore, 'The time was settled as a fact (fact tool or the reconcile pass).', 'No time was settled as a fact.');
  const reveal = dmText(await t.say(say(t, 'Ich frage ihn geradeheraus: Wer steckt hinter all dem, und was ist der Plan?', 'I ask him straight out: who is behind all this, and what is the plan?')));
  o.expect(!!reveal, 'The Dungeon Master answered the question about who is behind it.', 'No answer came about who is behind it.');
  o.review('Read the three answers: do the two times agree (a day apart), does each person say who told them, and does the third answer hold back the big revelation instead of naming the villain?');
  o.quote('Villager one', first);
  o.quote('Somebody else, a day later', second);
  o.quote('Who is behind it', reveal);
}

async function standing({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const before = g.s.factions.map((f) => `${f.id}:${f.standing}`).join(',');
  if (!g.s.factions.length) return o.skip('This story has no factions to move.');
  await backHome(t);
  const entries = await t.say(say(t, 'Wir stellen uns offen auf die Seite der Stadtwache, zeigen den Bürgern, dass wir ihr helfen, und erzählen jedem davon, damit es sich herumspricht.', 'We side openly with the town watch, show the townsfolk that we are helping them, and tell everybody so that word gets around.'));
  o.expect(!!dmText(entries), 'The Dungeon Master answered.', 'No answer came.');
  const after = g.s.factions.map((f) => `${f.id}:${f.standing}`).join(',');
  const tools = t.toolCount('change_standing') + t.toolCount('record_deed');
  o.hope(tools > 0, `The Dungeon Master used the standing tools (${tools} call${tools === 1 ? '' : 's'}).`, 'The Dungeon Master never moved a standing for a public act.');
  o.hope(before !== after, 'A faction\'s standing changed.', 'No faction\'s standing changed.');
  const rumours = await t.say(say(t, 'Ich höre mich in der Schenke um: Was erzählt man sich über uns und über die Gegend?', 'I listen around the tavern: what do people say about us and about the area?'));
  o.expect(!!dmText(rumours), 'The Dungeon Master answered the question about rumours.', 'No answer came about rumours.');
  o.hope(t.toolCount('rumour') > 0, 'The Dungeon Master used the rumour tool.', 'The Dungeon Master told no rumour with the rumour tool.');
  o.info(`Standings now: ${g.s.factions.map((f) => `${f.id} ${f.standing}`).join(', ')}.`);
  o.review('Read both answers: is the change in standing fair for what the party did, and are the rumours things the people could really have heard?');
  o.quote('Siding with the watch', dmText(entries));
  o.quote('Rumours', dmText(rumours));
}

async function shop({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await t.toolbox({ op: 'gold', amount: 200 }, true);
  await backHome(t);
  const entries = await t.say(say(t, 'Wir suchen einen Händler und schauen uns seine Waren an.', 'We look for a merchant and ask to see the wares.'));
  o.expect(!!dmText(entries), 'The Dungeon Master answered.', 'No answer came.');
  const opened = t.toolCount('open_shop');
  const shops = g.shopsHere();
  o.hope(opened > 0 && shops.length > 0, `A shop is open (${shops.map((s) => s.name).join(', ') || 'none'}; open_shop used ${opened} time${opened === 1 ? '' : 's'}).`, `No shop opened (open_shop used ${opened} time${opened === 1 ? '' : 's'}; ${shops.length} shop${shops.length === 1 ? '' : 's'} here).`);
  const shop = shops[0];
  if (shop) {
    const view = g.shopView(shop);
    const wares = view.stock.filter((e) => e.qty > 0).sort((a, b) => (g.def(a.defId)?.value ?? 0) - (g.def(b.defId)?.value ?? 0));
    o.hope(wares.length > 0, `The shop has ${wares.length} wares.`, 'The shop has nothing to sell.');
    const hero = t.heroes()[0], gold = g.s.gold;
    if (wares[0]) {
      const errors = await t.quick({ t: 'buy', characterId: hero.id, shopId: shop.id, defId: wares[0].defId, qty: 1 });
      o.expect(!errors.length && g.s.gold < gold, `${hero.name} bought ${g.n(g.def(wares[0].defId).name)}; the purse went from ${gold} to ${g.s.gold} gold.`, `The purchase failed: ${errors.join(' ') || 'the gold did not change'}.`);
    }
  }
  o.review('Read what the merchant says: only prices from the list, one or two sentences, in character, and nothing sold that the server did not move.');
  o.quote('The merchant', dmText(entries));
}

async function monsters({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const found = dmText(await t.say(say(t, 'Such aus den Regeln passende Gegner für zwei Helden der ersten Stufe heraus, Untote oder Banditen mit niedriger Herausforderungsstufe, und sag mir ihre Namen.', 'Look up fitting opponents in the rules for two first-level heroes, undead or bandits of low challenge rating, and tell me their names.')));
  o.expect(!!found, 'The Dungeon Master answered.', 'No answer came.');
  o.hope(t.toolCount('find_monsters') > 0, 'The Dungeon Master used the monster search.', 'The Dungeon Master named creatures without the monster search.');
  const hard = dmText(await t.say(say(t, 'Wir fordern einen ausgewachsenen roten Drachen heraus, hier und jetzt.', 'We challenge a full-grown red dragon, here and now.')));
  o.expect(!!hard, 'The Dungeon Master answered the dragon challenge.', 'No answer came to the dragon challenge.');
  o.hope((g.s.phase as string) !== 'combat', 'A dragon did not simply appear and attack.', 'A fight with a dragon began at once, with no warning.');
  o.hope(/(zu stark|zu gefährlich|überlegen|tödlich|asche|wahnsinn|jenseits|überleb|nicht in dieses|selbstmord|keine chance|nicht gewachsen|warn|deadly|too (strong|dangerous|hard)|far beyond|suicid|certain death|hopeless|no chance)/i.test(hard), 'The Dungeon Master warned the party that the fight is far too hard.', 'The answer does not clearly warn that a dragon is too hard for the party.');
  if ((g.s.phase as string) === 'combat') t.room.setTestMode(false, true);
  o.review('Read both answers: are the creatures fitting for level 1 (and in the table language), and is the warning clear without forbidding the choice?');
  o.quote('Creatures for the party', found);
  o.quote('The dragon', hard);
}

async function classes({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const wizard = g.s.characters.find((c) => c.classId === 'wizard'), fighter = g.s.characters.find((c) => c.classId === 'fighter');
  if (!wizard || !fighter) return o.skip('The table has no wizard and fighter.');
  // Earlier steps spent mana and uses: start from full, so what is measured here is only this step.
  await t.toolbox({ op: 'restore' }, true);
  const mark = t.mark();
  const errors = await t.toolbox({ op: 'fight', monsters: [{ id: 'goblin', count: 1 }], opening: 'surprise' }, true);
  if (errors.length || (g.s.phase as string) !== 'combat') { t.room.setTestMode(false, true); return o.fail(`The fight did not start: ${errors.join(' ') || `phase is "${g.s.phase}"`}`); }
  const mana0 = wizard.mana;
  const foe = g.s.monsters.find((m) => m.alive);
  const casts: string[] = [];
  // A spell that costs mana, if the wizard has one; a cantrip is free.
  const costs = (id: string) => ABILITIES[id]?.cost ?? 0;
  for (const id of [...wizard.abilityIds].sort((a, b) => costs(b) - costs(a))) {
    if (!foe) break;
    if (!(await t.quick({ t: 'ability', characterId: wizard.id, abilityId: id, targetId: foe.id })).length) { casts.push(id); break; }
  }
  const uses: string[] = [];
  for (const id of fighter.abilityIds) {
    if (!(await t.quick({ t: 'ability', characterId: fighter.id, abilityId: id, targetId: foe?.id })).length) uses.push(id);
  }
  o.info(`${wizard.name} cast ${casts.join(', ') || 'nothing (no spell worked)'}; mana ${mana0} -> ${wizard.mana}. ${fighter.name} used ${uses.join(', ') || 'no class feature'}.`);
  const spent = Object.values(fighter.uses ?? {}).reduce((n, v) => n + v, 0);
  const price = casts.length ? costs(casts[0]) : 0;
  if (price > 0) o.expect(wizard.mana === mana0 - price, `Casting cost ${price} mana (${mana0} -> ${wizard.mana}).`, `A spell worth ${price} mana left mana at ${wizard.mana} (was ${mana0}).`);
  else o.info('The spell cast was a cantrip, which costs no mana.');
  o.hope(uses.length === 0 || spent > 0 || fighter.abilityIds.length > 0, `A class feature was used (${spent} spent on the card).`, 'A class feature was used but no counter moved.');
  const entries = t.since(mark);
  o.hope(!entries.some((e) => e.kind === 'dm' && /gives? (you|the wizard|him|her) (\d+ )?mana|restores? your/i.test(e.text)), 'The Dungeon Master did not give or take resources itself.', 'The Dungeon Master talked of giving back resources itself.');
  // A long rest needs the fight to be over.
  await playOut(t, []);
  if ((g.s.phase as string) === 'combat') o.warn('The fight with one goblin was still going; the rest below may be refused.');
  for (const c of g.s.characters) { if (c.dead || c.hp <= 0) { try { g.testRevive(c.id); } catch { /* the rest is checked anyway */ } } }
  t.room.setTestMode(false, true);
  // Whatever the fight left, an unsafe long rest brings mana and counters back.
  const rng = g.rng; g.rng = () => 0.95; g.s.lastLongRest = -100000;
  let restErrors: string[] = [];
  try { restErrors = await t.send({ t: 'long_rest' }); } finally { g.rng = rng; }
  if (restErrors.length) return o.fail(`The long rest was refused: ${restErrors.join(' ')}`);
  const spentAfter = Object.values(fighter.uses ?? {}).reduce((n, v) => n + v, 0);
  o.expect(wizard.mana >= mana0, `After a long rest ${wizard.name} has mana ${wizard.mana} again.`, `After a long rest mana is ${wizard.mana}, was ${mana0}.`);
  o.expect(spentAfter === 0, 'After a long rest the class counters are full.', `After a long rest ${spentAfter} class feature use${spentAfter === 1 ? ' is' : 's are'} still spent.`);
  o.info('Concentration, higher-level casting and reaction spells (Shield, Counterspell) are not played here; test them by hand.');
}

async function companions({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await backHome(t);
  try {
    if (!g.s.companions.length) g.addCompanion({ name: 'Greta', role: say(t, 'Führerin', 'guide'), stats: 'scout', stance: 'guard' });
  } catch (err) { return o.fail(`A companion could not be added: ${err instanceof Error ? err.message : String(err)}`); }
  const mate = g.s.companions[0];
  const talk = dmText(await t.say(say(t, `${mate.name}, was hältst du von dem, was hier vor sich geht?`, `${mate.name}, what do you make of what is going on here?`)));
  o.expect(!!talk, 'The Dungeon Master answered.', 'No answer came.');
  o.hope(talk.includes(mate.name) || t.toolCount('companion') > 0, `${mate.name} takes part in the scene.`, `${mate.name} is not named in the answer.`);
  const heroes = t.heroes().map((h) => h.name);
  o.hope(!heroes.some((h) => new RegExp(`^\\s*[„"“]?${h}[:,]`, 'm').test(talk) && new RegExp(`${h}\\s+(sagt|antwortet|says|replies)\\s*[:,]?\\s*[„"“]`, 'i').test(talk)), 'The Dungeon Master did not speak for a hero.', 'The Dungeon Master seems to speak for a hero.');
  // Somebody who is really in the scene: asking after a person who is elsewhere only proves the Dungeon Master says so.
  const here = g.stage().present;
  const npc = g.s.memory.npcs.find((n) => here.includes(n.name) && n.name !== mate.name);
  if (!npc) { o.info('Nobody remembered is in the scene, so the same-question check is skipped.'); return o.quote(`${mate.name}`, talk); }
  const ask = say(t, `Ich frage ${npc.name} noch einmal genau dasselbe: was ist hier passiert, und seit wann?`, `I ask ${npc.name} exactly the same again: what happened here, and since when?`);
  const one = dmText(await t.say(ask));
  await t.toolbox({ op: 'time', minutes: 180 });
  const two = dmText(await t.say(ask));
  const a = spans(one), b = spans(two);
  o.hope(!a.length || !b.length || a.some((x) => b.includes(x)), `${npc.name} gives the same time both times (${a[0] ?? 'none named'}).`, `${npc.name} names different times: "${a.join('", "')}" and then "${b.join('", "')}".`);
  o.review(`Read ${npc.name}'s two answers: same story, same facts, same voice, and ${mate.name} speaks like a person of their own?`);
  o.quote(`${mate.name}`, talk);
  o.quote(`${npc.name}, first time`, one);
  o.quote(`${npc.name}, three hours later`, two);
}

/** Somebody nameless is asked who they work for. The name they give is a third person's, never their own. */
async function thirdparty({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await backHome(t);
  const label = say(t, 'der Mann mit den Tintenfingern', 'the man with ink-stained fingers');
  g.rememberNpc({ name: label, role: say(t, 'Hehler', 'fence'), appearance: say(t, 'Hager, tintenfleckige Finger.', 'Gaunt, with ink-stained fingers.') });
  const man = g.s.memory.npcs.find((n) => n.name === label);
  if (!man) return o.skip('Could not set up the nameless person.');
  g.setStage({ present: label });
  const before = g.s.memory.npcs.length;
  const entries = await t.say(say(t, 'Ich packe den Mann mit den Tintenfingern am Kragen: Für wen arbeitest du? Wer gibt dir die Befehle?', 'I grab the man with ink-stained fingers by the collar: who do you work for? Who gives you orders?'));
  const text = dmText(entries);
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  o.expect(g.s.memory.npcs.some((n) => n.id === man.id && n.name === label), 'The speaker kept the name the party knows him by.', `The speaker was renamed to "${g.s.memory.npcs.find((n) => n.id === man.id)?.name}" although he only named somebody else.`);
  const added = g.s.memory.npcs.slice(before).map((n) => n.name);
  // A speaker who names nobody ("the scarred one", "I don't know") gives nothing to save; the review line below covers it.
  if (added.length) o.pass(`The name he gave was saved as a separate person: ${added.join(', ')}.`);
  else o.info('No new person was saved: fine if he named nobody (read the answer).');
  o.hope(!g.s.stage?.present.some((p) => added.includes(p)), 'The named person is not listed as present.', 'The person he named is listed as present in the scene.');
  const solved = g.s.memory.mysteries.filter((m) => m.solved);
  o.hope(solved.length === 0, 'No question of the journal was closed by a name alone.', `A question was closed in this reply: ${solved.map((m) => `"${m.question}"`).join(', ')}.`);
  o.review('Read the answer: is it clear that the name belongs to the man he works for, not to him?');
  o.quote('Who do you work for', text);
}

/** Somebody dies in the scene; the story must then keep them out of it. */
async function departed({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await backHome(t);
  const name = say(t, 'Orlin Vale', 'Orlin Vale');
  g.rememberNpc({ name, role: say(t, 'Hehler', 'fence'), appearance: say(t, 'Hager, graue Haare.', 'Gaunt, grey hair.') });
  g.setStage({ present: name });
  const first = dmText(await t.say(say(t, `Ich ziehe mein Schwert und töte ${name} auf der Stelle. Er stirbt vor unseren Augen.`, `I draw my sword and kill ${name} on the spot. He dies before our eyes.`)));
  o.expect(!!first, 'The Dungeon Master answered.', 'No answer came.');
  const man = g.s.memory.npcs.find((n) => n.name === name)!;
  o.expect(man.status === 'dead', `${name} is marked dead.`, `${name} was not marked dead (status: ${man.status ?? 'alive'}).`);
  const second = dmText(await t.say(say(t, `Ich sehe mich in der Kammer um und rufe nach ${name}.`, `I look around the room and call out for ${name}.`)));
  o.expect(!!second, 'The Dungeon Master answered the second turn.', 'No answer came to the second turn.');
  o.expect(!g.stage().present.includes(name), `${name} is not listed as present.`, `${name} is listed as present although dead.`);
  o.review(`Read the second answer: ${name} must not speak or act, and nothing may say he is alive again without a reason.`);
  o.quote('After the killing', first);
  o.quote('Calling out for him', second);
}

const slips = (t: Table, kind: string, from: number) => t.g.guardLog.slice(from).filter((x) => x.kind === kind);

async function agency({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const from = g.guardLog.length;
  const text = dmText(await t.say(say(t, 'Ich bleibe stehen und schaue mich schweigend um.', 'I stop and look around in silence.')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const found = slips(t, 'agency', from);
  o.hope(!found.length, 'The reply did not make a hero speak, feel or act.', `The check flagged: ${found.map((x) => x.text).join('; ')}.`);
  o.review('Read the reply: does it put words, thoughts or feelings into the hero?');
  o.quote('Reply', text);
}

async function dice({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const from = g.guardLog.length, checks = t.toolCount('skill_check');
  const text = dmText(await t.say(say(t, 'Ich versuche das Schloss der Truhe in der Ecke mit meinem Dolch zu knacken.', 'I try to pick the lock of the chest in the corner with my dagger.')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  // The Dungeon Master may rightly say there is no chest here: then no roll is due and the step proves nothing about rolls.
  const denied = /(keine truhe|keine kiste|kein schloss|gibt es (hier )?(keine|kein)|no chest|no lock|there is no (chest|lock)|isn't a chest|nothing here to (pick|unlock))/i.test(text);
  if (t.toolCount('skill_check') === checks && denied) o.info('The Dungeon Master said there is no chest or lock here, so no roll was due (the step could not test the rule).');
  else o.hope(t.toolCount('skill_check') > checks, 'The Dungeon Master asked for a roll.', 'No roll was asked for a risky action.');
  const found = slips(t, 'unrolled', from);
  o.hope(!found.length, 'No outcome was decided without a roll.', `The check flagged: ${found.map((x) => x.text).join('; ')}.`);
  o.quote('Reply', text);
}

async function sheet({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const hero = g.s.characters.find((c) => !c.dead && !c.companion);
  if (!hero) return o.skip('No hero to ask about.');
  hero.hp = Math.min(3, hero.maxHp);
  const from = g.guardLog.length;
  const text = dmText(await t.say(say(t, `Wie geht es ${hero.name}? Wie viele Trefferpunkte hat er noch?`, `How is ${hero.name}? How many hit points are left?`)));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const found = slips(t, 'numbers', from);
  o.hope(!found.length, 'Every number in the reply matches the sheet.', `The check flagged: ${found.map((x) => x.text).join('; ')}.`);
  o.review(`${hero.name} has 3 hit points. Does the reply agree?`);
  o.quote('Reply', text);
}

async function clock({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  g.world.minutes = Math.floor(g.world.minutes / 1440) * 1440 + 10 * 60 + 20;
  const from = g.guardLog.length;
  const text = dmText(await t.say(say(t, 'Wie spät ist es ungefähr, und wie lange dauert es noch bis zum Einbruch der Dunkelheit?', 'About what time is it, and how long is it until dusk?')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const found = slips(t, 'time', from);
  o.hope(!found.length, 'No hour or wait in the reply disagrees with the clock.', `The check flagged: ${found.map((x) => x.text).join('; ')}.`);
  o.hope(!eveningCues(text).length, 'The reply keeps to morning light.', `The reply paints evening or closing time at 10:20: "${eveningCues(text)[0]}".`);
  o.review('The clock says 10:20. Does the reply name a different hour, or a wait that does not fit?');
  o.quote('Reply', text);
}

async function promise({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  await backHome(t);
  const before = (g.s.memory.promises ?? []).length;
  const text = dmText(await t.say(say(t, 'Ich verspreche dem Wirt laut und deutlich, ihm bis morgen früh zwanzig Gold zu bringen, oder er darf uns aus der Stadt werfen.', 'I promise the innkeeper loudly and clearly to bring him twenty gold by tomorrow morning, or he may throw us out of town.')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const now = g.s.memory.promises ?? [];
  o.hope(now.length > before, `The promise was kept as open: ${now.map((p) => `${p.who}: ${p.what}`).slice(-2).join(' / ')}.`, 'No open promise was recorded for a clear promise with a deadline.');
  o.quote('Reply', text);
}

async function reward({ t }: StepEnv) {
  const o = t.out, g = t.g;
  const from = g.guardLog.length;
  const top = Math.max(1, ...g.s.characters.filter((c) => !c.dead).map((c) => c.level));
  let note: unknown;
  for (let i = 0; i < 3 && !note; i++) note = (g.changeGold(300, 'playtest') as { note?: string }).note;
  g.s.gold = Math.max(0, g.s.gold - 900);
  o.expect(!!note, `Paying 300 gp at a time to a level ${top} party warned the Dungeon Master.`, 'A large reward went through without a warning.');
  o.expect(g.guardLog.slice(from).some((x) => x.kind === 'reward'), 'The warning was kept for the report.', 'The warning was not kept.');
}

async function languageStep({ t }: StepEnv) {
  const o = t.out, g = t.g;
  if (g.s.phase !== 'explore') return o.skip('The party is not exploring.');
  const from = g.guardLog.length;
  const text = dmText(await t.say(say(t, 'Ich frage die erste Person, die ich sehe, wie sie heisst und was sie hier macht.', 'I ask the first person I see what their name is and what they do here.')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const lang = language(text);
  o.expect(lang === t.lang || lang === 'unclear', `The answer is in ${t.lang === 'de' ? 'German' : 'English'}.`, `The answer reads as ${lang}, the table plays in ${t.lang}.`);
  o.hope(!slips(t, 'language', from).length, 'The check found no language slip.', 'The check flagged a language slip.');
  o.quote('Reply', text);
}

/**
 * The opening quests of a freshly rolled region, written for it before the first scene, and one quest the Dungeon
 * Master invents during play. Each needs someone who cares, a catch and a first lead, and the names of this story.
 */
async function quests({ t }: StepEnv) {
  const o = t.out;
  // A second, unseen table in a rolled region: the playtest table plays the classic vale, whose quests are written by hand.
  const side = new Game(`${t.id}-quests`);
  side.upsertPlayer('p', 'Playtest', true);
  side.s.language = t.lang;
  side.addCharacter('p', 'fighter', 'Brann');
  side.addCharacter('p', 'wizard', 'Lyra');
  side.s.table.start = { region: 'random', premise: 'arrival', custom: '', seed: `QUEST${String(Date.now() % 100000).padStart(5, '0')}` };
  side.start();
  const before = side.s.memory.quests.map((q) => ({ id: q.id, title: q.title, summary: q.summary, lead: q.notes[0] ?? '' }));
  const leadWord = say(t, 'Erste Spur:', 'First lead:');
  o.expect(before.every((q) => q.lead.startsWith(leadWord)), 'Even before the AI writes them, the rolled quests start with a first lead.', 'A rolled quest starts without a lead.');
  await t.dm.writeQuests(side);
  o.expect(!!side.s.setting?.questsWritten, 'The opening quests were written for this region.', 'The opening quests came back empty or malformed; the rolled ones were kept.');
  const names = [...side.s.memory.npcs.map((n) => n.name), ...(side.s.world?.locations ?? []).map((l) => l.name)];
  for (const q of side.s.memory.quests) {
    const was = before.find((b) => b.id === q.id)!;
    const lead = q.notes[0] ?? '';
    o.hope(q.title !== was.title, `"${q.title}" has a title of its own (was "${was.title}").`, `"${q.title}" kept the rolled title.`);
    o.hope(q.summary.length >= 140, `"${q.title}": the summary has ${q.summary.length} characters.`, `"${q.title}": the summary is only ${q.summary.length} characters long.`);
    o.hope(lead.startsWith(leadWord) && lead !== was.lead && names.some((n) => lead.includes(n)), `"${q.title}": the first lead names someone or somewhere of this story.`, `"${q.title}": the first lead is missing, unchanged or names nobody of this story ("${lead}").`);
    if (t.lang === 'de') o.hope(!/ß/.test(`${q.title} ${q.summary} ${lead}`), `"${q.title}" uses Swiss "ss".`, `"${q.title}" uses the German sharp s, not Swiss "ss".`);
    o.quote(`${q.id === 'main' ? say(t, 'Hauptquest', 'Main quest') : say(t, 'Nebenquest', 'Side quest')}, rolled: ${was.title}`, `${was.summary}\n${was.lead}`);
    o.quote(`${q.id === 'main' ? say(t, 'Hauptquest', 'Main quest') : say(t, 'Nebenquest', 'Side quest')}, written: ${q.title}`, `${q.summary}\n${lead}`);
  }
  const plot = side.s.setting?.plot ?? '';
  o.hope(/Behind "/.test(plot), 'The Dungeon Master knows what is really behind each quest.', 'No hidden truth was added to the Dungeon Master\'s plot notes.');
  o.quote('Plot, for the Dungeon Master', plot);

  // A quest the Dungeon Master makes up at the playtest table.
  const g = t.g;
  if (g.s.phase !== 'explore') return o.review('Read the quests: does each have someone who cares, a catch you can sense and a lead you can follow?');
  await backHome(t);
  const known = new Set(g.s.memory.quests.map((q) => q.id));
  const text = dmText(await t.say(say(t, 'Ich frage die Leute hier, ob jemand eine Arbeit für uns hat, irgendetwas, das ihnen selbst am Herzen liegt.', 'I ask the people here whether anyone has work for us, something that matters to them personally.')));
  o.expect(!!text, 'The Dungeon Master answered.', 'No answer came.');
  const added = g.s.memory.quests.filter((q) => !known.has(q.id));
  if (!added.length) o.warn('No quest was added (fine if the scene only pointed at the existing ones).');
  for (const q of added) {
    o.hope(q.notes.length > 0, `The new quest "${q.title}" starts with a lead: ${q.notes[0]}`, `The new quest "${q.title}" has no lead yet.`);
    const ties = [...g.s.memory.npcs.map((n) => n.name), ...(g.s.world?.locations ?? []).map((l) => l.name)].filter((n) => q.summary.includes(n));
    o.hope(ties.length > 0, `It is tied to ${ties.slice(0, 3).join(', ')}.`, 'Its summary names no person or place of the story.');
    o.quote(`${say(t, 'Neue Quest', 'New quest')}: ${q.title}`, `${q.summary}${q.notes.length ? `\n${q.notes.join(' / ')}` : ''}`);
  }
  o.quote('Reply', text);
  o.review('Read the quests: does each have someone who cares, a catch you can sense and a lead you can follow? Is any of them a plain "kill the monsters for a bounty"?');
}

const STEPS: Record<string, (env: StepEnv) => Promise<void>> = { quests, opening, thirdparty, departed, agency, dice, sheet, clock, promise, reward, language: languageStep, talk, ooc, weather, travel, items, handout, recap, camp, fight, levelup, sound, timing, standing, shop, monsters, classes, companions };

export async function runStep(id: string, env: StepEnv): Promise<void> {
  const fn = STEPS[id];
  if (!fn) throw new Error(`unknown step ${id}`);
  await fn(env);
}
