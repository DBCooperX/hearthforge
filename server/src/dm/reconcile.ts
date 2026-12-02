// Keeps the game in step with the story. After each Dungeon Master reply a small background model
// reads the narration next to the game state and lists what the story says happened that the
// game does not know yet: the party walked somewhere, time passed, a hero pocketed, handed over
// or drew something, the party rested, people left. The server applies each change through the
// same checks as the DM's own tools, and anything it cannot place is skipped, not guessed.
import { COMPASS, DAY_BANDS, HEX_MILES, dayCues, direction, formatTime, hexDistance, inBand } from '../../../shared/hex';
import { cleanDmText } from '../game/prose';
import { LOCATION_KINDS, SLOT_IDS, type LocationKind } from '../../../shared/types';
import type { Game } from '../game/engine';
import type { Compass } from '../../../shared/hex';
import type { PlayerLine } from './types';
import { logEvent, secret } from '../game/timeline';
import { departureStatus } from '../game/prose';
import { settleFact } from '../game/facts';
import { currentZone } from '../game/zone';
import { WEATHER_TEXT, isWeather } from '../../../shared/weather';

/** What the DM did during one reply, so the check does not repeat it. */
export interface TurnRecord {
  said: PlayerLine[];
  narration: string;
  /** World clock when the reply began. */
  startMinutes: number;
  /** Log position when the reply began. */
  startSeq?: number;
  /** The DM's tool calls in this reply, by name, with their arguments. */
  calls: { name: string; input: Record<string, unknown> }[];
}

/** The model's findings, before the server checks them. Every field may be missing. */
interface Findings {
  place?: unknown;
  new_place?: unknown;
  minutes?: unknown;
  rest?: unknown;
  gold?: unknown;
  gold_for?: unknown;
  gained?: unknown;
  lost?: unknown;
  equipped?: unknown;
  handed?: unknown;
  where?: unknown;
  spot?: unknown;
  present?: unknown;
  events?: unknown;
  revealed?: unknown;
  told?: unknown;
  departed?: unknown;
  hero_acts?: unknown;
  unrolled?: unknown;
  stated?: unknown;
  clock?: unknown;
  daypart?: unknown;
  unmentioned?: unknown;
  promised?: unknown;
  kept?: unknown;
  wait?: unknown;
  weather?: unknown;
}

export const RECONCILE_SYSTEM = 'You keep the game state of a Dungeons & Dragons game in step with what the Dungeon Master narrated. You read carefully, you report only what the narration plainly says has happened, and you answer with exactly the JSON you are asked for.';

const MAX_MINUTES = 720;
const MAX_GOLD = 200;
const MAX_ITEMS = 3;

/** The state the check needs, kept short: where the party is, who carries what, and the scene. */
function stateFor(game: Game, turn: TurnRecord): string {
  const s = game.s, w = game.world;
  const place = game.place();
  const lines: string[] = [];
  const passed = w.minutes - turn.startMinutes;
  lines.push(`Clock: ${formatTime(w.minutes)}. ${passed > 0 ? `${passed} minutes were already added during this reply.` : 'No time was added during this reply.'}`);
  lines.push(place ? `The game has the party at: ${place.name} [${place.id}], a ${place.kind}.` : 'The game has the party in the wilderness, at no particular place.');
  const known = w.locations.filter((l) => l.discovered);
  lines.push('Known places (id, name, kind, how far):');
  for (const l of known) {
    const d = hexDistance(l, w.party);
    const parent = l.parentId ? game.location(l.parentId) : null;
    lines.push(`- [${l.id}] ${l.name} (${l.kind}${parent ? ` in ${parent.name}` : ''}), ${d ? `${d * HEX_MILES} miles ${direction(w.party, l)}` : 'right here'}`);
  }
  lines.push('Heroes, the companions travelling with them, and what each carries:');
  for (const c of game.party().filter((c) => !c.dead)) {
    const worn = SLOT_IDS.flatMap((slot) => (c.equipment[slot] ? [`${slot.replace(/[A-Z]/g, (ch) => ` ${ch.toLowerCase()}`)}: ${game.n(game.def(c.equipment[slot]!.defId).name)}`] : []));
    const bag = c.bag.filter((b) => !!b).map((b) => `${game.n(game.def(b!.defId).name)}${b!.qty > 1 ? ` ×${b!.qty}` : ''}`);
    lines.push(`- ${c.name} [${c.id}]${c.companion ? ' (companion)' : ''}. Wearing or wielding: ${worn.join(', ') || 'nothing'}. Backpack: ${bag.join(', ') || 'empty'}.`);
  }
  lines.push(`Party gold: ${s.gold}.`);
  lines.push(`Weather in the game now: ${game.weather()} (${WEATHER_TEXT[game.weather()]}).`);
  const lying = game.lyingHere();
  if (lying.length) lines.push(`Lying here, which a hero may pick up: ${lying.map((x) => `${x.name}${x.qty > 1 ? ` ×${x.qty}` : ''}`).join(', ')}.`);
  const stage = game.stage();
  lines.push(`Scene header now: ${stage.where}. With the heroes: ${stage.present.join(', ') || 'nobody'}.`);
  const zone = currentZone(game);
  if (zone) lines.push(`Spots on the zone map of this place: ${zone.spots.map((x) => `${x.name}${x.id === zone.at ? ' (party here)' : ''}`).join(', ')}.`);
  const met = s.memory.npcs.filter((n) => n.met).map((n) => n.name);
  if (met.length) lines.push(`People the party knows: ${met.join(', ')}.`);
  const dated = s.memory.timeline.filter((e) => e.by === 'story').slice(-12);
  if (dated.length) lines.push(`Events already on the timeline: ${dated.map((e) => e.what).join(' / ')}`);
  const held = s.memory.secrets.filter((x) => x.revealed === null);
  if (held.length) lines.push('Secrets held back (id, text):', ...held.map((x) => `- [${x.id}] ${x.text}`));
  const open = s.memory.promises ?? [];
  if (open.length) lines.push('Open promises, debts and deadlines (id, who, what):', ...open.map((x) => `- [${x.id}] ${x.who}: ${x.what}`));
  const facts = [...s.memory.facts].sort((a, b) => b.touched - a.touched).slice(0, 20);
  if (facts.length) lines.push(`Questions people have already answered (reuse this wording in about): ${facts.map((f) => f.about).join(' / ')}`);
  return lines.join('\n');
}

function callLine(c: TurnRecord['calls'][number]): string {
  const args = Object.entries(c.input).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ');
  return `- ${c.name}(${args.slice(0, 200)})`;
}

export function reconcilePrompt(game: Game, turn: TurnRecord): string {
  const tools = turn.calls.filter((c) => c.name !== 'scene');
  return `The game state:
${stateFor(game, turn)}

What the players said:
${turn.said.map((l) => `- ${l.player}: ${JSON.stringify(l.text)}`).join('\n')}

The Dungeon Master's reply, which the players have just read:
"""
${turn.narration}
"""

What the Dungeon Master already changed in the game during this reply, through its tools:
${tools.length ? tools.map(callLine).join('\n') : '(nothing)'}

Compare the reply with the game state. List only what the reply plainly says has already happened and the game does not show yet. Leave out anything the tools above already did, anything that is only planned, offered, suggested or thought about, and anything you are not sure of. Most replies need no change at all; then answer with {}.

Answer with one JSON object and nothing else. Every field is optional:
{"place": "<id of the known place the party is at by the end of the reply>", "new_place": {"name": "<a place the reply has the party reach that is not in the known list>", "kind": "landmark" | "camp" | "ruin" | "cave" | "shrine" | "village", "direction": "north" | "north-east" | "east" | "south-east" | "south" | "south-west" | "west" | "north-west", "hours": <hours of walking from where they were>, "what": "<a few words about it>"}, "minutes": <minutes of time the reply lets pass that the clock does not show yet>, "rest": "short" | "long", "gold": <gold the party received, negative when it paid>, "gold_for": "<what for, a few words in the language of the reply>", "gained": [{"hero": "<hero id>", "item": "<name>", "description": "<one sentence, only for something new>", "quantity": 1}], "lost": [{"hero": "<hero id>", "item": "<name exactly as carried>", "quantity": 1, "left": "yes" when the hero only set it down or left it lying here}], "equipped": [{"hero": "<hero id>", "item": "<name exactly as carried>"}], "handed": [{"from": "<hero or companion id>", "to": "<hero or companion id>", "item": "<name exactly as carried>", "quantity": 1}], "where": "<where the scene now plays, a few words>", "spot": "<the spot of the place the party is at now, one or two words>", "present": "<everyone in the scene besides the heroes, comma separated, or none>", "events": [{"what": "<one sentence in the language of the reply>", "when": "<a number and a unit, such as 3 days ago, 2 weeks ago, 4 months ago>", "where": "<a few words>", "known_by": "<who told it or saw it>"}], "revealed": ["<id of a held-back secret>"], "weather": "clear" | "clouds" | "rain" | "storm" | "fog" | "snow" | "wind", "hero_acts": [{"hero": "<hero id>", "what": "<what the reply makes them say, think, feel or do, a few words>"}], "unrolled": [{"hero": "<hero id>", "what": "<the risky action, a few words>"}], "unmentioned": ["<an item or coin the tools above gave or took that the reply never mentions>"], "promised": [{"who": "<named person>", "what": "<the promise, debt, threat or deadline, one sentence in the language of the reply>"}], "kept": ["<id of an open promise the reply shows kept, paid or broken>"], "daypart": "dawn" | "morning" | "midday" | "afternoon" | "dusk" | "evening" | "night" (the part of the day the reply's light, crowds, shops or sky show, or leave out), "clock": "<the clock time the reply says it is now, as HH:MM in 24 hours, or leave out>", "wait": <minutes the reply says are left until a named event, or leave out>, "stated": [{"hero": "<hero id>", "hp": <hit points the reply says they have now, or null>, "mana": <spell points they have now, or null>, "conditions": ["<condition the reply says they have>"]}], "departed": [{"who": "<the person's name>", "how": "died" | "left"}], "told": [{"who": "<the person's name>", "about": "<the question it answers, a few words>", "said": "<what they said, one sentence in the language of the reply>"}]}

- place: only when the party went to one of the known places listed, and the game has it somewhere else. The server adds the travel time itself, so do not count the walk in minutes. A place that is not listed: leave place out and use where.
- new_place: only when the reply has the party travel out of where they were (a march along the road, a ride) and arrive at a named place the known list lacks ("the first waystone", "the old mill"). Not a room or a corner of the place they are in. Leave out when they stay put or the place is already listed.
- minutes: a long talk, a search, a meal, waiting, a rest. 0 or leave out for an ordinary exchange. At most ${MAX_MINUTES}.
- rest: "short" when the party rested for an hour or more, "long" for a night's sleep of about eight hours. Leave out when it only talked about resting.
- gold: coin that actually changed hands in the reply, not trade in a shop window.
- gained: things a hero picked up, was handed or took. lost: things a hero gave away, left behind, used up, threw away or that were taken from them.
- handed: something that went from one hero or companion listed above to another, such as a hero giving a companion a spear. Use this, not lost and gained, when both are listed.
- equipped: a hero drew, wielded, put on or switched to something from the backpack.
- events: only a past event that someone in the reply tells of with a time ("in winter I sent two guards", "three days ago the barge sank") and that is not among the events already on the timeline. Turn a vague time into the closest number and unit ("in winter" in an autumn story: "8 months ago"). Not the scene's own action. At most 2.
- revealed: a held-back secret that the reply plainly states or lets someone say. Not hints.
- hero_acts: only where the reply writes a hero's own words, thoughts, feelings or deeds that the players' lines above do not give ("Elowen smiles", "Gimli feels dread"). Not what the world does to them, not companions.
- unrolled: a hero's action that could clearly fail (picking a lock, persuading, climbing, sneaking, hitting) whose result the reply decides, with no skill_check or attack among the tools above.
- unmentioned: only things the tools above changed (an item given or taken, gold paid or received) that the reply does not show at all. Leave out when the reply mentions them in any words.
- promised: only a clear promise, debt, threat or deadline between a named person and the party ("bring me the herbs by dawn", "I owe you 50 gold", "leave town or else"), at most 2, not already listed above.
- kept: ids from the open promises listed above that the reply shows done, paid, broken or void.
- daypart: what the scene itself shows: long shadows, lanterns, traders packing up and shops closing mean dusk or evening; a busy market and high sun mean morning, midday or afternoon. Only the moment the scene is playing now: a remembered or told "last night", "heute Nacht" or "gestern Abend" shows nothing. Leave out when nothing shows.
- clock: only when the reply names the hour as now ("the bell strikes eleven", "it is half past ten"). A vague "morning" is not a clock time.
- wait: only when the reply says how long is left until an event ("nine hours until the pickup"), counted in minutes.
- stated: only when the reply names a number or condition for a hero (hit points or spell points left, poisoned, prone). Leave out vague wounds.
- departed: a named person of the story (never a hero) who died or left for good in this reply, so that they stop appearing. Not someone who only stepped out.
- told: a person (by the name or description the party knows them by, never the name of a third person they only mention) answered a question about the story (who did something, where someone was, when or why it happened, who sent or paid whom), so that they or someone else could be asked the same again. Give the gist of their answer, true or not. Not greetings, prices, directions or small talk. At most 2.
- weather: only when the reply says the weather IS different now (it rains, a storm breaks, fog has come down, it has cleared) and that differs from the weather in the game. Not a storm that is only gathering, feared or foretold. Leave out when it matches.
- where and present: when the reply moved the scene to another room or spot, or people came or went. Name people as the reply does; use "none" when the heroes are alone. A person the reply has not named stays as the party sees them (the man with the ink-stained fingers); a name somebody only mentions for a third person is not the name of whoever is speaking. Leave both out when nothing changed.
- spot: when the party walked to another spot of this place (a building, the jetty, the reeds). Use the name from the zone map when it is listed, otherwise one or two words from the reply.`;
}

/** Pull the JSON object out of the model's answer. Returns null when there is none. */
export function parseFindings(text: string | null): Findings | null {
  if (!text) return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try {
    const v = JSON.parse(text.slice(a, b + 1));
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Findings : null;
  } catch {
    return null;
  }
}

// Debris of a mangled answer and the word "undefined" are no text (the same clean-up as every DM tool).
const text = (v: unknown) => cleanDmText(v, 0);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
const GERMAN = /\b(der|die|das|und|ist|nicht|mit|ein|eine|zu|den|dem|sich|von|auf|für|wir|ihr|sie|es|im|an|als|wie|aber)\b/gi;
const ENGLISH = /\b(the|and|is|not|with|you|your|of|to|in|that|it|are|was|they|their|on|as|but)\b/gi;
/** Which language a reply reads as, loosely, for catching a Dungeon Master that slips into the other one. */
export function replyLanguage(textIn: string): 'de' | 'en' | 'unclear' {
  const words = Math.max(1, textIn.split(/\s+/).length);
  const de = (textIn.match(GERMAN) ?? []).length / words, en = (textIn.match(ENGLISH) ?? []).length / words;
  if (de > 0.12 && de > en * 1.5) return 'de';
  if (en > 0.12 && en > de * 1.5) return 'en';
  return 'unclear';
}

const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, MAX_ITEMS) : []);
const same = (a: unknown, b: string) => text(a).toLowerCase() === b.toLowerCase();

interface ReconcileResult {
  applied: string[];
  skipped: string[];
}

/**
 * Apply what the check found, each part on its own: a change the engine refuses is skipped and
 * the rest still goes through. Anything the DM's own tools already handled this reply is left alone.
 */
export function applyFindings(game: Game, f: Findings, turn: TurnRecord): ReconcileResult {
  const out: ReconcileResult = { applied: [], skipped: [] };
  const used = (...names: string[]) => turn.calls.some((c) => names.includes(c.name));
  const tryIt = (label: string, fn: () => unknown) => {
    try {
      const r = fn() as Record<string, unknown> | undefined;
      if (r && (r.moved === false || r.changed === false || r.rested === false)) out.skipped.push(`${label}: ${String(r.note ?? 'nothing to change')}`);
      else out.applied.push(label);
    } catch (err) {
      out.skipped.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  // Heroes and companions by id, or by name when the model wrote that instead.
  const hero = (v: unknown) => { const t = text(v); return game.party().find((c) => c.id === t || c.name.toLowerCase() === t.toLowerCase())?.id ?? t; };

  const place = text(f.place);
  if (place && !used('move_to_place', 'travel_to') && place !== game.world.placeId) tryIt(`place ${place}`, () => game.proposeJourney(place));
  // A place the story made up on the way ("the first waystone, two hours south") is put on the map and walked to.
  const made = f.new_place && typeof f.new_place === 'object' ? (f.new_place as Record<string, unknown>) : null;
  const madeName = made ? text(made.name).slice(0, 60) : '';
  if (made && madeName && !used('move_to_place', 'travel_to', 'create_location') && !game.world.locations.some((l) => l.name.toLowerCase() === madeName.toLowerCase())) {
    const dir = text(made.direction).toLowerCase();
    const hours = Math.max(0.5, Math.min(24, num(made.hours) || 1));
    const kind = (LOCATION_KINDS as readonly string[]).includes(text(made.kind)) ? (text(made.kind) as LocationKind) : 'landmark';
    if ((COMPASS as readonly string[]).includes(dir)) {
      tryIt(`new place ${madeName}`, () => {
        game.createLocation({ name: madeName, kind, description: text(made.what).slice(0, 200), direction: dir as Compass, distance: Math.max(1, Math.min(4, Math.round((hours * 3) / HEX_MILES))) });
        const moved = game.arriveByStory(madeName);
        // The rest was called before the march was read: the camp belongs where they ended up.
        if (used('rest')) game.campAfterMove(turn.startSeq ?? 0);
        return moved;
      });
    }
  }

  // Time that already passed during this reply (a walk across town, a journey) is not counted twice.
  const minutes = Math.max(0, Math.min(MAX_MINUTES, num(f.minutes)) - Math.max(0, game.world.minutes - turn.startMinutes));
  if (minutes && !used('advance_time', 'rest')) tryIt(`${minutes} minutes`, () => game.advanceTime(minutes));

  const rest = text(f.rest);
  if ((rest === 'short' || rest === 'long') && !used('rest')) tryIt(`${rest} rest`, () => game.storyRest(rest, game.world.minutes - turn.startMinutes, true));

  const gold = Math.max(-MAX_GOLD, Math.min(MAX_GOLD, num(f.gold)));
  if (gold && !used('change_gold', 'open_shop')) tryIt(`gold ${gold}`, () => game.changeGold(gold, text(f.gold_for).slice(0, 60)));

  const given = turn.calls.filter((c) => c.name === 'give_item' || c.name === 'give_story_item').map((c) => text(c.input.name ?? c.input.item_id));
  for (const g of list(f.gained)) {
    const item = text(g.item);
    if (!item || given.some((x) => same(x, item)) || list(f.handed).some((h) => same(h.item, item))) continue;
    const who = hero(g.hero) || game.s.characters.find((c) => !c.dead)?.id || '';
    tryIt(`gained ${item}`, () => {
      const def = game.findItemDef(item);
      if (def && !def.story) return game.grantItem(who, def.id, num(g.quantity) || 1);
      return game.giveStoryItem({ characterId: who, name: item, description: text(g.description), icon: 'auto', quantity: num(g.quantity) || 1, note: 'Found in the story.' });
    });
  }

  const taken = turn.calls.filter((c) => c.name === 'take_item').map((c) => text(c.input.item));
  for (const l of list(f.lost)) {
    const item = text(l.item);
    if (!item || taken.some((x) => same(x, item)) || list(f.handed).some((h) => same(h.item, item))) continue;
    // Quest items stay: only the DM itself may part the party from one.
    tryIt(`lost ${item}`, () => game.takeItem({ characterId: hero(l.hero), item, quantity: num(l.quantity) || 1, allowQuest: false, left: text(l.left).toLowerCase() === 'yes' }));
  }

  const wanted = text(f.weather).toLowerCase();
  if (wanted && isWeather(wanted) && wanted !== game.weather() && !used('weather')) tryIt(`weather ${wanted}`, () => game.setWeather(wanted));

  const handed = list(f.handed);
  for (const h of handed) {
    const item = text(h.item);
    if (item && !taken.some((x) => same(x, item))) tryIt(`handed ${item}`, () => game.handItem(hero(h.from), hero(h.to), item, num(h.quantity) || 1));
  }

  if (!used('equip_item')) {
    for (const e of list(f.equipped)) {
      const item = text(e.item);
      if (item) tryIt(`equipped ${item}`, () => game.equipItem(hero(e.hero), item));
    }
  }

  const where = text(f.where), present = text(f.present), spot = text(f.spot).slice(0, 40);
  if ((where || present || spot) && !used('set_stage')) tryIt('scene', () => game.setStage({ where, present, spot }));

  if (!used('log_event')) {
    for (const e of list(f.events).slice(0, 2)) {
      const what = text(e.what);
      if (what) tryIt(`event ${what.slice(0, 40)}`, () => logEvent(game, { what, when: text(e.when), where: text(e.where), knownBy: text(e.known_by) }));
    }
  }
  if (!used('secret')) {
    const revealed = Array.isArray(f.revealed) ? f.revealed.map(text).filter(Boolean).slice(0, MAX_ITEMS) : [];
    for (const id of revealed) {
      const held = game.s.memory.secrets.find((x) => x.id === id && x.revealed === null);
      if (!held) continue;
      // The players have read it, whatever its condition said, so the DM must not pretend otherwise.
      if (held.notBefore !== null && game.world.minutes < held.notBefore) console.warn(`[dm] reconcile: ${held.id} came out before its time.`);
      held.notBefore = null;
      tryIt(`revealed ${id}`, () => secret(game, { action: 'reveal', text: id }));
    }
  }

  // Where the story and the sheet part ways: remembered for the playtest and told to the Dungeon Master next turn.
  game.nudges = [];
  const flag = (kind: 'agency' | 'unrolled' | 'numbers' | 'time' | 'unmentioned' | 'language' | 'reward', line: string, nudge: string) => {
    game.guardLog.push({ kind, text: line });
    if (game.guardLog.length > 60) game.guardLog.shift();
    if (game.nudges.length < 3) game.nudges.push(nudge);
    console.warn(`[dm] guardrail ${kind}: ${line}`);
  };
  const heroOf = (v: unknown) => game.s.characters.find((c) => c.id === text(v) || c.name.toLowerCase() === text(v).toLowerCase());
  for (const a of list(f.hero_acts).slice(0, 3)) {
    const c = heroOf(a.hero), what = text(a.what);
    if (c && what) flag('agency', `${c.name}: ${what}`, `Your last reply decided for ${c.name}: ${what.slice(0, 80)}. Never write what a hero says, thinks, feels or does; offer the moment and stop.`);
  }
  if (!used('skill_check', 'attack', 'cast_spell')) {
    for (const u of list(f.unrolled).slice(0, 2)) {
      const c = heroOf(u.hero), what = text(u.what);
      if (c && what) flag('unrolled', `${c.name}: ${what}`, `Your last reply decided the outcome of ${c.name}'s risky action (${what.slice(0, 80)}) without a roll. Ask for skill_check first and narrate from its result.`);
    }
  }
  for (const st of list(f.stated).slice(0, 4)) {
    const c = heroOf(st.hero);
    if (!c) continue;
    const wrong: string[] = [];
    const hp = st.hp === null || st.hp === undefined ? null : num(st.hp), mana = st.mana === null || st.mana === undefined ? null : num(st.mana);
    if (hp !== null && hp !== c.hp) wrong.push(`hit points: you said ${hp}, the sheet says ${c.hp}/${c.maxHp}`);
    if (mana !== null && c.maxMana > 0 && mana !== c.mana) wrong.push(`spell points: you said ${mana}, the sheet says ${c.mana}/${c.maxMana}`);
    const sheet = c.conditions.map((x) => x.toLowerCase());
    const extra = (Array.isArray(st.conditions) ? st.conditions : []).slice(0, 6).map(text).filter((x) => x && !sheet.includes(x.toLowerCase()));
    if (extra.length) wrong.push(`conditions: you said ${extra.join(', ')}, the sheet has ${sheet.join(', ') || 'none'}`);
    if (wrong.length) flag('numbers', `${c.name}: ${wrong.join('; ')}`, `Your last reply did not match ${c.name}'s sheet (${wrong.join('; ')}). The sheet is right; state only what it shows.`);
  }

  // The clock on the map is the only clock: a bell, an hour or a wait in the text must match it.
  {
    const m = /^(\d{1,2}):(\d{2})$/.exec(text(f.clock));
    const now = ((game.world.minutes % 1440) + 1440) % 1440;
    if (m && +m[1] < 24 && +m[2] < 60) {
      const diff = Math.abs(((+m[1] * 60 + +m[2] - now + 2160) % 1440) - 720);
      if (diff > 25) flag('time', `the reply says ${text(f.clock)}, the clock says ${formatTime(game.world.minutes)}`, `Your last reply named the hour as ${text(f.clock)}, but the game clock says ${formatTime(game.world.minutes)}. The clock is the only time: use it, or say only "morning", "dusk" and the like, and let time pass with advance_time.`);
    }
    const part = text(f.daypart).toLowerCase();
    if (part && DAY_BANDS[part] && !inBand(part, game.world.minutes)) flag('time', `the reply paints ${part}, the clock says ${formatTime(game.world.minutes)}`, `Your last reply showed ${part} (light, crowds or shops), but it is ${formatTime(game.world.minutes)}: ${dayCues(game.world.minutes)}. Paint that hour, or let time pass with advance_time first.`);
    const wait = num(f.wait);
    const planned = game.s.memory.timeline.filter((e) => e.planned && e.at > game.world.minutes).map((e) => e.at - game.world.minutes);
    if (wait > 0 && planned.length && !planned.some((p) => Math.abs(p - wait) <= Math.max(30, p * 0.15))) flag('time', `the reply says ${wait} minutes are left, the timeline says ${planned.slice(0, 3).join(' or ')}`, `Your last reply said how long is left until an event (${Math.round(wait / 60)} h), but the timeline puts it ${planned.slice(0, 2).map((p) => `${Math.round(p / 60 * 10) / 10} h`).join(' or ')} away from the clock. Count from the clock.`);
  }

  // Reward inflation, a language slip and silent tool calls: cheap checks on the reply itself.
  {
    const gave = turn.calls.filter((c) => c.name === 'change_gold' || c.name === 'give_item' || c.name === 'give_story_item').length;
    const silent = (Array.isArray(f.unmentioned) ? f.unmentioned : []).slice(0, 3).map(text).filter(Boolean);
    if (gave && silent.length) flag('unmentioned', silent.join('; '), `Your last reply changed what the party has (${silent.join('; ').slice(0, 120)}) but never says so. Say it in the story, so the players see what they got or lost.`);
    const lang = replyLanguage(turn.narration);
    if (lang !== 'unclear' && lang !== game.lang && turn.narration.length > 200) flag('language', `the table plays in ${game.lang}, the reply reads as ${lang}`, `Your last reply was in the wrong language. This table plays in ${game.lang === 'de' ? 'German' : 'English'}: write every word of the story in it.`);
  }
  const mem = game.s.memory;
  mem.promises ??= [];
  for (const id of (Array.isArray(f.kept) ? f.kept : []).slice(0, 4).map(text)) mem.promises = mem.promises.filter((x) => x.id !== id);
  for (const p of list(f.promised).slice(0, 2)) {
    const who = text(p.who).slice(0, 40), what = text(p.what).slice(0, 160);
    if (who && what && !mem.promises.some((x) => x.what.toLowerCase() === what.toLowerCase())) {
      mem.promises.push({ id: `pr${Date.now().toString(36)}${mem.promises.length}`, who, what, day: game.day() });
      if (mem.promises.length > 12) mem.promises.shift();
    }
  }

  if (!used('remember_npc')) {
    for (const d of list(f.departed).slice(0, 3)) {
      const who = text(d.who);
      const npc = game.s.memory.npcs.find((n) => n.name.toLowerCase() === who.toLowerCase());
      if (npc && !game.s.characters.some((c) => c.name.toLowerCase() === who.toLowerCase())) tryIt(`departed ${who}`, () => game.setNpcStatus(npc, departureStatus(text(d.how))));
    }
  }

  if (!used('fact')) {
    for (const t of list(f.told).slice(0, 2)) {
      const who = text(t.who), about = text(t.about), said = text(t.said);
      // Heroes belong to their players; only people of the story are held to what they said.
      if (game.s.characters.some((c) => c.name.toLowerCase() === who.toLowerCase())) continue;
      if (who && about && said) tryIt(`told ${about.slice(0, 40)}`, () => settleFact(game, { about, toldBy: who, told: said, by: 'check' }));
    }
  }

  // The DM already told the arrival and the rest; the narrator should not tell them again.
  game.dropBeats('arrive');
  game.dropBeats('rest');
  if (out.applied.length) game.restageLastScene();
  return out;
}
