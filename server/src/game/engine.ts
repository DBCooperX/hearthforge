// Authoritative game engine. All rules, dice and state changes live here.
// The engine is synchronous and deterministic for a given RNG; the AI Dungeon
// Master only chooses monster intents and narrates what the engine resolved.

import { type TargetHabit } from '../../../shared/style';
import { SKILLS } from '../../../shared/content';
import { heroLook } from '../../../shared/heroLook';
import { EFFECT_LINES, loc, type L } from '../../../shared/rules';
import { type Hex } from '../../../shared/hex';
import { MAX_SEATS, type PendingCheck, type AbilityKey, type Character, type ChatMessage, type CharacterSpec, type CombatState, type FightOutcome, type SurpriseInfo, type ItemDef, type ItemInstance, OPPORTUNITY_MODES, type AreaFx, type LogEntry, type LogKind, type Phase, type PlayerInfo, type RollInfo, type Soundtrack, type TableInfo } from '../../../shared/types';
import { CLASSES, defaultGender } from '../data/classes';
import { type MonsterDef } from '../data/monsters';

/** Story spells that lay a cloud or darkness on the battle map, and its radius in feet. */
export const HAZE: Record<string, number> = { fog_cloud: 20, darkness: 15 };
import { isLang, tagged, tr, type Lang } from '../../../shared/i18n';
import { type Rng, type RollMode } from './dice';

export type OddsWhy = NonNullable<RollInfo['why']>;
import { COVER_BONUS, cheb, hasCover, tileBlocksSight, tileCost, tileWalkable, type Biome } from '../../../shared/battlemap';
import { distToFootprint, inFootprint, nearestFootprintTile, type MonsterLook } from '../../../shared/monsterLook';
import { campaignShelf, viewer } from '../campaign/registry';
import { type MemoryState, type SettingState, type WorldState } from './world';
import { type Mood as HaggleMood, type ShopKind, type ShopStock } from '../../../shared/trade';
import { emptyStats, type Stats } from '../../../shared/achievements';
import { type SoundHooks } from './sounds';
import { type PictureAsk, type PictureHooks } from './pictures';
import { makeFactions, relabel, type FactionState } from './reputation';
import { DEFAULT_STYLE, cleanStyle, type DmStyle } from '../../../shared/style';
import { type LightKindId, type LightLevel, type LightSource } from '../../../shared/light';
import { type Weather } from '../../../shared/weather';
import { CLASSIC_START, CUSTOM_MAX, REGIONS, isPremise, newSeed, normalizeSeed, type RegionChoice, type StartOptions } from '../../../shared/start';
import { SetupPart } from './parts/setup';
import { WorldPart } from './parts/world';
import { CombatPart } from './parts/combat';
import { SurroundingsPart } from './parts/surroundings';
import { ProgressionPart } from './parts/progression';
import { AttacksPart } from './parts/attacks';
import { SpellsPart } from './parts/spells';
import { CompanionsPart } from './parts/companions';
import { MonstersPart } from './parts/monsters';
import { ConditionsPart } from './parts/conditions';
import { FeaturesPart } from './parts/features';
import { InventoryPart } from './parts/inventory';
import { TradingPart } from './parts/trading';
import { DmToolsPart } from './parts/dmTools';
import { ViewsPart } from './parts/views';
import { OddsPart } from './parts/odds';
import { cleanDmText, cleanQuestText } from './prose';

export class GameError extends Error {}
/** A refused seat. The message is one of JOIN_ERRORS, in English; the browser translates it. */
export class JoinError extends GameError {}

export const cleanName = (raw: unknown) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
/** A named skill is always rolled with its own ability, so the roll matches the bonus shown on the sheet and on suggested actions. A raw check (no skill) keeps the ability asked for. */
export const skillAbility = (skill: string, asked: AbilityKey): AbilityKey => SKILLS[String(skill ?? '').trim().toLowerCase()] ?? asked;
/**
 * The skill the DM named, as a known skill of the rules, or '' for a plain ability check. The DM writes free text:
 * "Sleight of Hand", "sleight_of_hand", "Fingerfertigkeit" and a stray quote mark all arrive. Junk never reaches a card.
 */
export function cleanSkill(raw: unknown, german?: (key: string) => string): string {
  const name = String(raw ?? '').toLowerCase().replace(/[_-]+/g, ' ').replace(/[^\p{L} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  if (SKILLS[name]) return name;
  const known = Object.keys(SKILLS);
  if (german) { const hit = known.find((k) => german(k).toLowerCase() === name); if (hit) return hit; }
  return known.find((k) => k.replace(/ /g, '') === name.replace(/ /g, '')) ?? '';
}
/** Every way the Dungeon Master names an ability: the key, the English and German names and abbreviations. */
const ABILITY_WORDS: Record<string, AbilityKey> = {
  str: 'str', strength: 'str', st: 'str', stä: 'str', stärke: 'str', staerke: 'str',
  dex: 'dex', dexterity: 'dex', ge: 'dex', ges: 'dex', geschicklichkeit: 'dex', geschick: 'dex',
  con: 'con', constitution: 'con', ko: 'con', kon: 'con', konstitution: 'con',
  int: 'int', intelligence: 'int', in: 'int', intelligenz: 'int',
  wis: 'wis', wisdom: 'wis', we: 'wis', wei: 'wis', weisheit: 'wis',
  cha: 'cha', charisma: 'cha', ch: 'cha',
};

/**
 * The ability the Dungeon Master means, from a key, a name or an abbreviation in English or German ("Strength", "STR",
 * "Stärke", "Weisheit (Wahrnehmung)"); null when it names none. Skills got the same treatment in PR 169.
 */
export function abilityKey(raw: unknown, german?: (key: string) => string): AbilityKey | null {
  const name = String(raw ?? '').toLowerCase().replace(/\(.*$/, '').replace(/[^\p{L} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return null;
  if (ABILITY_WORDS[name]) return ABILITY_WORDS[name];
  if (german) for (const [key, label] of Object.entries(ABILITY_LABEL)) if (german(label).toLowerCase() === name) return key as AbilityKey;
  return null;
}
const ABILITY_LABEL: Record<AbilityKey, string> = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };

/**
 * One of a list by its id, or by the name the Dungeon Master wrote instead: "Brann", "brann eisenbart", "Brann [pc1]",
 * "the goblin 2". Only a name that fits exactly one entry counts, so nobody is mixed up. Skills and abilities got the
 * same treatment; this is the rest of what tools look up (heroes, companions, monsters, places).
 */
export function findByRef<T extends { id: string; name: string }>(list: readonly T[], ref: unknown): T | undefined {
  const r = String(ref ?? '').trim();
  if (!r) return undefined;
  const exact = list.find((x) => x.id === r);
  if (exact) return exact;
  const bracket = /\[([^\]]+)\]/.exec(r)?.[1]?.trim();
  if (bracket) { const hit = list.find((x) => x.id === bracket); if (hit) return hit; }
  const low = r.replace(/\[[^\]]*\]/g, '').toLocaleLowerCase().replace(/^(?:the|der|die|das)\s+/, '').replace(/\s+/g, ' ').trim();
  if (!low) return undefined;
  const one = (hits: T[]) => (hits.length === 1 ? hits[0] : undefined);
  return one(list.filter((x) => x.id.toLowerCase() === low))
    ?? one(list.filter((x) => x.name.toLocaleLowerCase() === low))
    ?? one(list.filter((x) => x.name.toLocaleLowerCase().split(/\s+/)[0] === low));
}
export const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
export const MAX_CHAT = 200;

export interface Monster {
  id: string;
  defId: string;
  name: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  conditions: string[];
  /** Squares along one side of the space it occupies; (x, y) is the top-left one. Missing in old saves: 1. */
  tiles?: number;
  /** How it is drawn. Missing in old saves: the catalogue look. */
  look?: MonsterLook;
  /** What the hover card says, in the table's language. */
  description?: string;
  /** Share of the catalogue entry's experience it is worth, for scaled monsters. */
  xpScale?: number;
  /** The light it carries. Missing in old saves: none. */
  light?: LightKindId | null;
  /** Specials waiting to recharge. */
  spent?: string[];
  /** Uses of limited actions spent in this fight, by name. */
  used?: Record<string, number>;
  /** Legendary actions left until its next turn, and those it may not repeat before then. */
  legLeft?: number;
  legCooldown?: string[];
  /** Legendary Resistances left. Missing: the stat block's number. */
  legRes?: number;
  /** It took damage that stops its regeneration on its next turn. */
  noRegen?: boolean;
  /** Feet moved on its current turn, for charges. */
  movedFt?: number;
  /** Heroes who shook off one of its auras for good, as "<aura>:<hero id>". */
  shrugged?: string[];
  /** Conditions heroes have put on it. */
  effects?: MonsterEffect[];
  /** Heroes whose next attack against it has advantage (Studied Attacks, a resisted Stunning Strike). */
  studiedBy?: string[];
}

/** One condition on a monster and how it ends. */
export interface MonsterEffect {
  condition: string;
  /** Its own turns it still lasts. */
  turns?: number;
  /** The save it repeats at the end of each of its turns. */
  save?: { ability: AbilityKey; dc: number };
  /** Ends when this hero's next turn begins. */
  untilHero?: string;
  /** Ends when it takes damage. */
  onHurt?: boolean;
  /** The hero whose spell caused it, and the spell: it ends with their concentration. */
  by?: string;
  spell?: string;
}

/** Conditions the engine puts on monsters. "rattled" is the sting of Vicious Mockery; "turned" is Turn Undead. */
export const MONSTER_CONDITIONS = ['stunned', 'incapacitated', 'turned', 'prone', 'frightened', 'poisoned', 'rattled', 'paralyzed',
  // What spells do to monsters.
  'restrained', 'blinded', 'asleep', 'charmed', 'banished', 'slowed', 'outlined', 'baned', 'confused', 'cursed', 'weakened'];
/** It loses its turns. */
export const MONSTER_SKIPS = ['stunned', 'incapacitated', 'turned', 'paralyzed', 'asleep', 'charmed', 'banished'];
/** Attack rolls against it have advantage. */
export const MONSTER_EXPOSED = ['stunned', 'incapacitated', 'turned', 'paralyzed', 'asleep', 'restrained', 'blinded', 'outlined'];
/** Its own attack rolls have disadvantage. */
export const MONSTER_HAMPERED = ['frightened', 'poisoned', 'rattled', 'restrained', 'blinded', 'cursed', 'weakened'];

/** The fight in progress: where it came from and what winning it is worth. */
export interface EncounterState {
  source: 'wild' | 'dungeon' | 'story';
  locationId: string | null;
  boss: boolean;
  /** Why the Dungeon Master started the fight. Only for fights it began itself. */
  reason?: string;
}

/** A merchant's shop as the server keeps it. */
export interface ShopState {
  id: string;
  name: string;
  kind: ShopKind;
  /** The place it stands in. Null for a peddler met on the road. */
  locationId: string | null;
  /** Where a peddler without a place was met. */
  at: Hex | null;
  /** The merchant, once the story has named one. */
  npcId: string | null;
  /** Price level: 1 is the listed value. */
  markup: number;
  /** `keep` marks wares the Dungeon Master put there, which survive a restock until sold. */
  stock: (ShopStock & { keep?: boolean })[];
  /** Gold the merchant has left to buy with. */
  gold: number;
  /** The restock cycle the shelves were last filled in; -1 before the first. */
  cycle: number;
  mood: HaggleMood;
  /** The day the mood was set. It lasts until the day is over. */
  moodDay: number;
  /** The day the party last haggled here. */
  haggledDay: number;
  origin: 'seed' | 'dm';
}

export interface InternalState {
  room: string;
  phase: Phase;
  /** Battle map rows; empty outside combat. */
  rows: string[];
  /** What kind of place the battle map shows. Missing in saves from before biomes. */
  biome?: Biome;
  /** Light that fills the battle map, and the lights that belong to the place. Missing in saves from before light: bright, none. */
  ambient?: LightLevel;
  lights?: LightSource[];
  /** The weather over the battle map, fixed when the fight began: clear indoors and underground. Missing in older saves: clear. */
  fieldWeather?: Weather;
  characters: Character[];
  /** People of the story travelling with the party. Missing in saves from before companions. */
  companions: Character[];
  monsters: Monster[];
  combat: CombatState | null;
  encounter: EncounterState | null;
  gold: number;
  /** Items the DM created during play, by id. */
  items: Record<string, ItemDef>;
  /** Every merchant this table has met, by id. Missing in saves from before trading. */
  shops: Record<string, ShopState>;
  /** The shop the Dungeon Master last showed the players, and a counter that opens their trade window. */
  tradeOffer: { shopId: string; seq: number } | null;
  shortRestsLeft: number;
  log: LogEntry[];
  logSeq: number;
  uidSeq: number;
  players: PlayerInfo[];
  /** When each player last left the table, in epoch milliseconds, until they sit down again. Drives the recap. Missing in older saves. */
  away?: Record<string, number>;
  world: WorldState | null;
  memory: MemoryState;
  /** Destination of a journey in progress. */
  travel: { to: Hex; hexes: number; minutes: number; terrain: string[] } | null;
  /** A trip to another place the Dungeon Master proposed. Nothing moves until the table confirms it. */
  trip?: { locationId: string; yes: string[] } | null;
  /** The DM flagged the last scene as a turning point, so the next reply gets the strongest model. */
  escalate: boolean;
  /**
   * Where the current scene plays and who is in it, as the Dungeon Master last set it. It holds only
   * while the party stays where it was set; anywhere else the scene header falls back to the place.
   */
  stage?: { at: string; where: string; present: string[] };
  /** World clock (minutes) when the party last finished a long rest. */
  lastLongRest: number;
  /** Language of the game log, world text and narration. The host picks it. */
  language: Lang;
  /** Ability scores rolled in the character creator, by player id. */
  rolled: Record<string, number[]>;
  /** The creator's choices behind each hero (by hero id), so a hero can be kept as a template. Missing for heroes from before. */
  origins?: Record<string, CharacterSpec>;
  /** Where and how the story is set. Missing before the adventure starts and in saves from before start options. */
  setting?: SettingState;
  /** Missing in saves from before the lobby. */
  table: TableInfo;
  hostId: string | null;
  /** Hash of each player's secret token, by player id. Whoever presents the token owns the seat. */
  seats: Record<string, string>;
  ready: string[];
  /** What the factions of the region think of the party. Missing in saves from before reputation. */
  factions: FactionState[];
  /** Trophies earned, with the day. */
  achievements: { id: string; day: number }[];
  /** Counters for the trophies. */
  stats: Stats;
  /** Table talk between the players, whispers included. Never part of the public state. */
  chat: ChatMessage[];
  chatSeq: number;
  /**
   * Successful Stealth checks by hero id, with the total and the world clock. A fight opens
   * with the enemies caught unawares only on one of these. Missing in older saves.
   */
  sneaks?: Record<string, { total: number; at: number }>;
  /**
   * Set while the owner has the table in test mode. `snapshot` is the table as it was when the mode began (the
   * JSON of this state without chat and without this field), so the campaign can go back to it.
   */
  /** The Dungeon Master's choice from the sound library. Missing in saves from before it. */
  soundtrack?: Soundtrack;
  testMode?: { since: number; snapshot: string };
  /** How the last fight ended, for the closing screen. Missing in older saves. */
  lastFight?: FightOutcome | null;
  /** Things a hero set down on purpose, where they lie until somebody picks them up. Missing in older saves. */
  lying?: { defId: string; qty: number; at: string; by: string; day: number }[];
}

/** How long a successful Stealth check lets the party open a fight by surprise, in world minutes. */
export const SNEAK_MINUTES = 60;

/** What the start of a fight by surprise did, for the Dungeon Master to narrate. */
export interface Opening {
  side: SurpriseInfo['side'];
  /** Who was caught unawares and rolled initiative with Disadvantage. */
  caught: string[];
  /** Who noticed in time. */
  noticed: string[];
  /** The ambushers' Stealth total that the defenders' Passive Perception was measured against. */
  stealth: number;
  strike?: { hero: string; target: string; hit: boolean; damage: number; sneakAttack: boolean; targetDown: boolean } | null;
  /** Why a declared opening strike did not happen. */
  noStrike?: string;
}

export type Beat =
  | { kind: 'start' }
  | { kind: 'arrive'; location: string; firstVisit: boolean; major: boolean; journey?: string }
  | { kind: 'travel_end'; journey: string; reason: 'arrived' | 'blocked' }
  | { kind: 'discover'; locations: string[]; journey: string }
  | { kind: 'combat_start'; monsters: string[]; boss: boolean; context: string }
  | { kind: 'combat_end'; boss: boolean; rewards: string }
  | { kind: 'level_up'; heroes: string[] }
  | { kind: 'rest'; long: boolean; /** World clock when the rest began and when the party woke. */ from?: number; to?: number }
  | { kind: 'rescued' }
  | { kind: 'defeat' }
  | { kind: 'spell'; hero: string; spell: string; spellId: string; level: number; target?: string };

export interface MonsterIntent {
  targetId?: string;
  attack?: string;
  tactic?: 'engage' | 'hold_position' | 'retreat' | 'disengage';
}

export interface MonsterActResult {
  monster: string;
  moved: number;
  attack?: {
    name: string;
    target: string;
    hit: boolean;
    crit: boolean;
    damage: number;
    targetHp: number;
    targetDown: boolean;
    /** A condition the hit put on the target. */
    condition?: string;
  };
  /** Every attack of a multiattack, in order. Missing when it made at most one. */
  attacks?: NonNullable<MonsterActResult['attack']>[];
  /** Breath weapons, gazes and other saving-throw actions it used, with what happened to each hero. */
  specials?: string[];
  /** Heroes who made an opportunity attack as it left their reach. */
  struckBy?: string[];
  /** It took the Disengage action. */
  disengaged?: boolean;
  /** Movement stopped because a hero's player is deciding on an opportunity attack. Call resumeMonster. */
  waiting?: boolean;
  note?: string;
}

/** A monster's turn, planned in full, that may stop halfway along its path for a hero's reaction. */
export interface MonsterPlan {
  monsterId: string;
  targetId: string;
  attack: string;
  tactic: NonNullable<MonsterIntent['tactic']>;
  path: Pt[];
  /** Steps of the path already walked. */
  done: number;
  disengage: boolean;
  /** Its movement never provokes (Flyby). */
  noProvoke?: boolean;
  /** Disengage took its action, so it makes no attack. */
  noAttack: boolean;
  /** Heroes already asked, or who already struck, during this move. */
  asked: string[];
  struckBy: string[];
}

export type Pt = { x: number; y: number };
export const key = (x: number, y: number) => `${x},${y}`;
const DIRS: Pt[] = [
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
  { x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 },
];
const MAX_LOG = 400;
/** How far the Dungeon Master may move the party by story alone; longer journeys go over the map. */
export const STORY_TRAVEL_HEXES = 4;
const emptyMemory = (): MemoryState => ({ npcs: [], quests: [], deeds: [], journal: [], chronicle: '', rumours: [], mysteries: [], timeline: [], secrets: [], facts: [], handouts: [] });
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32);

export class Game {
  s: InternalState;
  rng: Rng;
  beats: Beat[] = [];
  /** The story-log id of a camp scene that has companions at the fire, until the room has asked the Dungeon Master for their talk. */
  campAsk: number | null = null;
  moves: { id: string; path: Pt[] }[] = [];
  /** Set by the room when the server can paint story illustrations. */
  pictures: PictureHooks | null = null;
  /** A picture the Dungeon Master asked for in the reply being written, for its scene. */
  pictureAsk: PictureAsk | null = null;
  /** Set by the room when the server has a sound library. */
  sounds: SoundHooks | null = null;
  /** The place the party has just come to for the first time, until its picture is asked for or the party moves on (not saved). */
  newPlace: { id: string; name: string } | null = null;

  constructor(room: string, rng: Rng = Math.random, saved?: InternalState) {
    this.rng = rng;
    // Saves from before the open world have no map or memory; those tables start over.
    const usable = saved && saved.memory && typeof saved.lastLongRest === 'number' && (saved.phase === 'lobby' || saved.world);
    this.s = usable ? saved : Game.freshState(room, saved?.players ?? [], isLang(saved?.language) ? saved.language : 'en');
    this.s.rolled ??= {};
    // Tables saved before the lobby: open to anyone, run by whoever sat down first.
    this.s.table ??= { title: room, maxPlayers: MAX_SEATS, code: null, start: { ...CLASSIC_START }, style: { ...DEFAULT_STYLE } };
    // Tables saved before start options keep the classic region.
    this.s.table.start ??= { ...CLASSIC_START };
    // Tables saved before DM style settings play with the default style.
    this.s.table.style = cleanStyle(this.s.table.style);
    this.s.hostId ??= this.s.players[0]?.id ?? null;
    this.s.seats ??= {};
    this.s.ready ??= [];
    this.s.chat ??= [];
    this.s.chatSeq ??= 0;
    this.s.items ??= {}; // saves from before story items
    this.s.shops ??= {}; // saves from before trading
    this.s.tradeOffer ??= null;
    this.s.trip ??= null;
    // Saves from before reputation, rumours and trophies.
    this.s.memory.rumours ??= [];
    this.s.memory.mysteries ??= []; // saves from before clue tracking
    this.s.memory.timeline ??= []; // saves from before the timeline
    this.s.memory.secrets ??= [];
    this.s.memory.facts ??= []; // saves from before settled facts
    this.s.memory.promises ??= [];
    this.s.memory.fights ??= []; // saves from before the aftermath notes
    this.s.memory.handouts ??= []; // saves from before handouts
    this.s.achievements ??= [];
    // Quests whose summary or notes were saved as debris of a mangled tool call (just `")`).
    for (const q of this.s.memory.quests) {
      q.notes = (q.notes ?? []).map((n) => cleanQuestText(n, 3)).filter(Boolean);
      if (q.summary?.trim()) q.summary = cleanQuestText(q.summary, 8) || q.notes[0] || '';
    }
    // The same debris in everything else the Dungeon Master wrote: people, places, deeds, clues, facts, promises.
    {
      const mem = this.s.memory;
      const fix = (v: string | undefined, min: number) => (v?.trim() ? cleanDmText(v, min) : v ?? '');
      for (const n of mem.npcs) {
        n.role = fix(n.role, 3); n.description = fix(n.description, 8);
        n.notes = (n.notes ?? []).map((x) => cleanDmText(x, 3)).filter(Boolean);
      }
      for (const l of this.s.world?.locations ?? []) if (l.origin === 'dm') l.description = fix(l.description, 8);
      mem.deeds = (mem.deeds ?? []).filter((d) => (d.text = cleanDmText(d.text, 4)));
      for (const m of mem.mysteries) m.clues = (m.clues ?? []).filter((c) => (c.text = cleanDmText(c.text, 4)));
      for (const f of mem.facts) { f.truth = fix(f.truth, 2); f.told = f.told.filter((t) => (t.text = cleanDmText(t.text, 2))); }
      mem.promises = (mem.promises ?? []).filter((x) => (x.what = cleanDmText(x.what, 3)));
      for (const def of Object.values(this.s.items)) if (def.story) def.story.notes = def.story.notes.filter((x) => (x.text = cleanDmText(x.text, 3)));
    }
    this.s.stats = { ...emptyStats(), ...this.s.stats };
    this.s.factions ??= this.s.world ? makeFactions(this.s.setting?.seed ?? 'HEARTH', this.lang, !this.s.setting || this.s.setting.region === 'classic') : [];
    relabel(this); // built-in labels in the table's language, also for saves made before a language switch
    // Heroes saved before the character creator existed get the fields it added.
    for (const c of this.s.characters) {
      c.speciesId ??= 'human';
      c.backgroundId ??= 'soldier';
      c.gender ??= defaultGender(c.name); // premade names get theirs, anything else stays neutral
      c.subclass ??= c.level >= 3 ? CLASSES[c.classId].subclass.name : null;
      c.feats ??= [];
      c.expertise ??= [];
      c.resist ??= [];
      c.look = heroLook(c);
      c.appearance ??= '';
      c.backstory ??= '';
      c.pending ??= [];
      c.premadeId ??= null;
      c.light ??= null; // saves from before light
      if (!OPPORTUNITY_MODES.includes(c.opportunity)) c.opportunity = 'ask';
      // Saves from before the twelve classes: resources, options and the new class tables.
      this.refresh(c);
      this.reconcile(c);
    }
    this.s.companions ??= []; // saves from before companions
    // A restart drops an unanswered reaction prompt; the monsters' turn runs again from its start.
    if (this.s.combat?.reaction) this.s.combat.reaction = null;
  }

  static freshState(room: string, players: PlayerInfo[] = [], language: Lang = 'en'): InternalState {
    return {
      room,
      phase: 'lobby',
      rows: [],
      characters: [],
      companions: [],
      monsters: [],
      combat: null,
      encounter: null,
      gold: 0,
      items: {},
      shops: {},
      tradeOffer: null,
      trip: null,
      shortRestsLeft: 2,
      log: [],
      logSeq: 0,
      uidSeq: 0,
      players,
      world: null,
      memory: emptyMemory(),
      travel: null,
      escalate: false,
      lastLongRest: -100000,
      language,
      rolled: {},
      table: { title: room, maxPlayers: MAX_SEATS, code: null, start: { ...CLASSIC_START }, style: { ...DEFAULT_STYLE } },
      hostId: players[0]?.id ?? null,
      seats: {},
      ready: [],
      factions: [],
      achievements: [],
      stats: emptyStats(),
      chat: [],
      chatSeq: 0,
    };
  }

  // ---------------------------------------------------------------- language

  get lang(): Lang { return isLang(this.s.language) ? this.s.language : 'en'; }
  /** Translate a whole sentence into the session language: this.t`${who} rests.` */
  get t() { return tagged(this.lang); }
  /** Translate a game term such as an item, spell, monster or skill name. */
  n = (term: string) => tr(this.lang, term);
  /** A feature line in the session language. Species traits carry their own German text. */
  feature = (line: string) => {
    const e = EFFECT_LINES[line];
    return e && this.lang === 'de' ? `${this.n(e.name)}: ${e.de}` : this.n(line);
  };
  fail(text: L): never { throw new GameError(loc(text, this.lang)); }

  /** The host (whoever opened the table) picks the language everyone's story is told in. */
  setLanguage(playerId: string, lang: unknown) {
    if (!isLang(lang)) throw new GameError(this.t`Unknown language`);
    if (this.s.hostId !== playerId) throw new GameError(this.t`Only the host can change the language`);
    this.s.language = lang;
    relabel(this);
  }

  /** The host chooses where and how the adventure begins. An empty seed asks for a fresh one. */
  setStart(playerId: string, raw: unknown) {
    this.requireHost(playerId);
    if (this.s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    const patch = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof StartOptions, unknown>>;
    const start = this.s.table.start;
    if (patch.region !== undefined) {
      if (!REGIONS.includes(patch.region as RegionChoice)) throw new GameError(this.t`Unknown region`);
      start.region = patch.region as RegionChoice;
    }
    if (patch.premise !== undefined) {
      if (!isPremise(patch.premise)) throw new GameError(this.t`Unknown premise`);
      start.premise = patch.premise;
    }
    if (patch.custom !== undefined) start.custom = String(patch.custom ?? '').replace(/\s+/g, ' ').trim().slice(0, CUSTOM_MAX);
    if (patch.seed !== undefined) start.seed = normalizeSeed(patch.seed) || newSeed();
    if (patch.campaign !== undefined) {
      const id = patch.campaign && typeof patch.campaign === 'object' ? String((patch.campaign as { id?: unknown }).id ?? '') : String(patch.campaign ?? '');
      if (!id) start.campaign = null;
      else {
        const shelf = campaignShelf();
        const info = shelf?.info(id);
        if (!shelf || !info || !shelf.mayUse(id, viewer(playerId)) || !shelf.book(id)?.digest) throw new GameError(this.t`That campaign book is not on this server`);
        start.campaign = { id, title: info.title };
      }
    }
  }

  /** The host sets how the Dungeon Master runs the table. Allowed at any time, also during play: the next turn follows it. */
  setStyle(playerId: string, raw: unknown) {
    this.requireHost(playerId);
    const patch = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof DmStyle, unknown>>;
    const cur = this.s.table.style;
    const next = cleanStyle({ ...cur, ...patch }, cur);
    // A value that is present but unknown is an error, not a silent fallback.
    if (patch.tone !== undefined && next.tone !== patch.tone) throw new GameError(this.t`Unknown tone`);
    if (patch.rating !== undefined && next.rating !== patch.rating) throw new GameError(this.t`Unknown content rating`);
    if (patch.flavour !== undefined && next.flavour !== patch.flavour) throw new GameError(this.t`Unknown character flavour`);
    this.s.table.style = next;
  }

  d20Text(r: { value: number; rolls: number[] }, mode: RollMode) {
    return mode === 'normal' ? `${r.value}` : `${r.value} (${this.n(mode)}: ${r.rolls.join(', ')})`;
  }

  // ---------------------------------------------------------------- helpers

  get width() { return this.s.rows[0]?.length ?? 0; }
  get height() { return this.s.rows.length; }

  /** The ground a spell covers, waiting for the first roll line of its casting to carry it to the map. */
  nextArea: AreaFx | null = null;

  log(kind: LogKind, text: string, extra: Partial<Pick<LogEntry, 'speaker' | 'scene' | 'roll' | 'levelUp' | 'battle' | 'event' | 'area' | 'forPlayer'>> = {}) {
    if (this.nextArea && kind === 'roll') { extra = { ...extra, area: this.nextArea }; this.nextArea = null; }
    this.s.log.push({ id: ++this.s.logSeq, kind, text, ...extra });
    if (this.s.log.length > MAX_LOG) this.s.log.splice(0, this.s.log.length - MAX_LOG);
  }

  uid(prefix: string) { return `${prefix}${++this.s.uidSeq}`; }

  tile(x: number, y: number): string {
    if (y < 0 || y >= this.height || x < 0 || x >= this.width) return '#';
    return this.s.rows[y][x];
  }

  blocksSight(x: number, y: number) { return tileBlocksSight(this.tile(x, y)); }

  /** Can anything ever stand here? */
  walkable(x: number, y: number) { return tileWalkable(this.tile(x, y)); }

  /** The part of a path that a movement budget pays for. Difficult terrain costs double. */
  afford(path: Pt[], budget: number): { walked: Pt[]; cost: number } {
    const walked: Pt[] = [];
    let cost = 0;
    for (const p of path) {
      const c = tileCost(this.tile(p.x, p.y));
      if (cost + c > budget) break;
      cost += c;
      walked.push(p);
    }
    return { walked, cost };
  }

  pathCost(path: Pt[]) { return path.reduce((n, p) => n + tileCost(this.tile(p.x, p.y)), 0); }

  /** Half cover for the target of a shot: +2 AC behind a tree, boulder or furniture. */
  /** Squares along one side of a monster's space. */
  tilesOf(m: Monster) { return m.tiles ?? 1; }
  /** Distance in squares between a monster's space and a point. */
  mdist(m: Monster, p: Pt) { return distToFootprint(m, this.tilesOf(m), p); }
  /** The square of a monster's space nearest to a point: where sight and shots are measured from. */
  mpoint(m: Monster, p: Pt): Pt { return nearestFootprintTile(m, this.tilesOf(m), p); }

  coverBonus(from: Pt, to: Pt) { return cheb(from, to) > 1 && hasCover(this.s.rows, from, to) ? COVER_BONUS : 0; }

  char(id: string): Character {
    const c = this.s.characters.find((c) => c.id === id) ?? this.s.companions.find((c) => c.id === id) ?? findByRef([...this.s.characters, ...this.s.companions], id);
    if (!c) throw new GameError(this.t`Unknown character`);
    return c;
  }

  monster(id: string): Monster {
    const m = this.s.monsters.find((m) => m.id === id) ?? findByRef(this.s.monsters.filter((x) => x.alive), id);
    if (!m) throw new GameError(this.t`Unknown monster`);
    return m;
  }

  monsterAt(x: number, y: number) {
    return this.s.monsters.find((m) => m.alive && inFootprint(m, this.tilesOf(m), x, y));
  }

  /** A conscious hero standing here. The fallen do not block movement. */
  charAt(x: number, y: number, except?: string) {
    return this.party().find((c) => !c.dead && c.hp > 0 && c.x === x && c.y === y && c.id !== except);
  }

  conscious(c: Character) { return !c.dead && c.hp > 0; }
  /** Everyone on the party's side who can still fight: the heroes and their companions. Monsters pick targets from these. */
  consciousChars() { return this.party().filter((c) => this.conscious(c)); }
  /** The heroes still on their feet. A fight is lost when none are left, whoever else still stands. */
  consciousHeroes() { return this.s.characters.filter((c) => this.conscious(c)); }
  /** The heroes and their companions. */
  party(): Character[] { return [...this.s.characters, ...this.s.companions]; }

  /** Line of sight between two tiles (Bresenham). End tiles do not block. */
  los(a: Pt, b: Pt): boolean {
    let x = a.x, y = a.y;
    const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
    let err = dx - dy;
    while (x !== b.x || y !== b.y) {
      if ((x !== a.x || y !== a.y) && this.blocksSight(x, y)) return false;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
    return true;
  }

  /**
   * Cheapest path by movement cost (difficult terrain costs double). `canEnter`
   * decides which tiles may be walked through; `isGoal` decides where to stop.
   * Returns the path excluding the start tile.
   */
  bfs(start: Pt, isGoal: (p: Pt) => boolean, canEnter: (p: Pt) => boolean, maxNodes = 4000): Pt[] | null {
    if (isGoal(start)) return [];
    const startKey = key(start.x, start.y);
    const best = new Map<string, { cost: number; prev: string | null }>([[startKey, { cost: 0, prev: null }]]);
    // Steps cost 1 or 2, so one bucket per total cost is a complete priority queue.
    const buckets: Pt[][] = [[start]];
    let found: Pt | null = null;
    for (let cost = 0; cost < buckets.length && !found && best.size < maxNodes; cost++) {
      for (const cur of buckets[cost] ?? []) {
        if (best.get(key(cur.x, cur.y))!.cost !== cost) continue;
        if (isGoal(cur)) { found = cur; break; }
        for (const d of DIRS) {
          const n = { x: cur.x + d.x, y: cur.y + d.y };
          if (!this.walkable(n.x, n.y) || !canEnter(n)) continue;
          // No cutting corners around obstacles.
          if (d.x !== 0 && d.y !== 0 && (!this.walkable(cur.x + d.x, cur.y) || !this.walkable(cur.x, cur.y + d.y))) continue;
          const c = cost + tileCost(this.tile(n.x, n.y));
          const k = key(n.x, n.y);
          const seen = best.get(k);
          if (seen && seen.cost <= c) continue;
          best.set(k, { cost: c, prev: key(cur.x, cur.y) });
          (buckets[c] ??= []).push(n);
        }
      }
    }
    if (!found) return null;
    const path: Pt[] = [];
    let k: string | null = key(found.x, found.y);
    while (k && k !== startKey) {
      const [x, y] = k.split(',').map(Number);
      path.unshift({ x, y });
      k = best.get(k)?.prev ?? null;
    }
    return path;
  }

  get world(): WorldState {
    if (!this.s.world) throw new GameError(this.t`The adventure has not started`);
    return this.s.world;
  }
  lightCache: { key: string; grid: LightLevel[] } | null = null;
  /** The item a spell is cast from right now, if any. */
  viaItem: ItemInstance | null = null;
  /** Ask players about opportunity attacks. Off for scripted play and tests: every hero then follows its setting, with "ask" striking. */
  interactiveReactions = false;
  /** Told when a hero lands a killing blow, scores a critical hit or dies, for the players' account stats. */
  tally?: (heroId: string, what: 'kills' | 'crits' | 'deaths') => void;
  /** How long a reaction prompt waits for its player. */
  reactionWaitMs = 20000;
  /** The monster turn that stopped for a reaction prompt. */
  plan: MonsterPlan | null = null;
  /** The monster whose turn is being played, for effects that last "until the end of its next turn". */
  acting: string | null = null;
  /** Monsters slain since the last check, whose death still has consequences to settle. */
  fallen: string[] = [];
  /** What the check found wrong in the last reply, for the Dungeon Master's next turn. Not saved. */
  nudges: string[] = [];
  /** Gold given to the party on the current day, for the check on reward inflation. Not saved. */
  goldToday?: { day: number; total: number };
  /** Everything the guardrail check flagged since the game was loaded, for the playtest. Not saved. */
  guardLog: { kind: 'agency' | 'unrolled' | 'numbers' | 'time' | 'unmentioned' | 'language' | 'reward' | 'meta'; text: string }[] = [];
  /** Set when a reply talked about tools and had a sentence cut; told to the Dungeon Master on its next call. */
  metaNote: string | null = null;
  // Everything below is called by the DM. The DM proposes; these methods
  // validate, clamp and apply, so the server stays the owner of the state.

  /** Ability check requested by the Dungeon Master. */
  /** A check that waits for its player to press Roll: set by the room, and the one waiting now. */
  checkWaiter: ((check: PendingCheck) => Promise<void>) | null = null;
  pendingCheck: PendingCheck | null = null;
  checkWaitMs = 45000;
  /** How long a new fight waits for its players to get ready before the first monster moves. 0 starts at once. */
  readyWaitMs = 0;
  checkSeq = 0;
  /** Set when a fight is won, until the next scene: what is found meanwhile joins the victory screen's spoils. */
  spoilsOpen = false;
}

// The Game class is long, so its methods live in parts, one file per area of the rules (server/src/game/parts).
// Each part's methods are copied onto Game.prototype here; the interface below tells TypeScript they are there.
export interface Game extends SetupPart, WorldPart, CombatPart, SurroundingsPart, ProgressionPart, AttacksPart, SpellsPart, CompanionsPart, MonstersPart, ConditionsPart, FeaturesPart, InventoryPart, TradingPart, DmToolsPart, ViewsPart, OddsPart {}
for (const part of [SetupPart, WorldPart, CombatPart, SurroundingsPart, ProgressionPart, AttacksPart, SpellsPart, CompanionsPart, MonstersPart, ConditionsPart, FeaturesPart, InventoryPart, TradingPart, DmToolsPart, ViewsPart, OddsPart]) {
  for (const key of Object.getOwnPropertyNames(part.prototype)) if (key !== 'constructor') Object.defineProperty(Game.prototype, key, Object.getOwnPropertyDescriptor(part.prototype, key)!);
}

export type { MonsterDef };

/**
 * Whom a monster goes for when the Dungeon Master names nobody. `list` is every hero it could
 * attack, nearest first, with the movement (in squares) it takes to get next to them.
 * Low challenge spreads the blows over the healthiest heroes, high challenge piles onto the most
 * wounded, and the middle simply takes the nearest.
 */
export function pickByHabit<T extends { hp: number; maxHp: number; ac?: number }>(habit: TargetHabit, list: { t: T; d: number }[], speed: number): T {
  const near = list.filter((x) => x.d <= speed);
  const pool = near.length ? near : list.slice(0, 1);
  if (habit === 'sensible' || pool.length === 1) return pool[0].t;
  const share = (c: T) => c.hp / Math.max(1, c.maxHp);
  const sorted = [...pool].sort((a, b) => habit === 'focus'
    ? a.t.hp - b.t.hp || (a.t.ac ?? 0) - (b.t.ac ?? 0) || a.d - b.d
    : share(b.t) - share(a.t) || a.d - b.d);
  return sorted[0].t;
}
