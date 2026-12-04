// What the Innkeeper (the owner's admin panel) and the server say to each other.
// The settings registry lives here so the browser can label each setting and the
// translation test can demand German for every label.
import type { Lang } from './i18n';
import type { Money } from './credits';

type SettingKind = 'secret' | 'model' | 'choice' | 'number' | 'text';
type SettingGroup = 'dm' | 'play' | 'voice' | 'art' | 'server';

/** The time zones the Innkeeper can pick for the server, by their IANA names. */
const TIME_ZONES = [
  'UTC', 'Europe/Zurich', 'Europe/Berlin', 'Europe/Vienna', 'Europe/Paris', 'Europe/London', 'Europe/Lisbon', 'Europe/Helsinki',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo',
  'Asia/Tokyo', 'Asia/Singapore', 'Asia/Kolkata', 'Australia/Sydney', 'Pacific/Auckland',
] as const;

export interface SettingDef {
  key: string;
  group: SettingGroup;
  kind: SettingKind;
  label: string;
  help: string;
  /** What the server uses when nothing is set anywhere. */
  fallback: string;
  choices?: string[];
  min?: number;
  max?: number;
  /** Used the moment it is saved, without a restart. */
  live?: boolean;
}

export const MODEL_SUGGESTIONS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'];

/** Every setting the Innkeeper can change. The key is the environment variable of the same name. */
export const SETTINGS: SettingDef[] = [
  { key: 'ANTHROPIC_API_KEY', group: 'dm', kind: 'secret', fallback: '', label: 'Anthropic API key', help: 'The key the AI Dungeon Master uses. Without one the game runs with the scripted Dungeon Master.' },
  { key: 'HEARTHFORGE_DM_MODEL_BACKGROUND', group: 'dm', kind: 'model', fallback: 'claude-haiku-5-5', label: 'Model for background work', help: 'Memory summaries and routine beats such as short journeys and rests.' },
  { key: 'HEARTHFORGE_DM_MODEL_STANDARD', group: 'dm', kind: 'model', fallback: 'claude-sonnet-5-5', label: 'Model for normal turns', help: 'Everyday narration, conversation and monster turns.' },
  { key: 'HEARTHFORGE_DM_MODEL_KEY', group: 'dm', kind: 'model', fallback: 'claude-opus-5-5', label: 'Model for key moments', help: 'The opening scene, boss fights, level-ups, defeats and turning points.' },
  { key: 'HEARTHFORGE_DM_FORCE_MODEL', group: 'dm', kind: 'model', fallback: '', label: 'One model for everything', help: 'Leave empty to let the server pick a model per moment.' },
  { key: 'HEARTHFORGE_DM_STORY_ON_KEY', group: 'dm', kind: 'choice', fallback: 'off', choices: ['off', 'on'], label: 'Every story turn on the key-moment model', help: 'For a comparison session: all narration and replies outside fights use the model for key moments (Opus 5.5 unless you changed it), not only turning points. Background work and monster turns stay as they are. Costs noticeably more.' },
  { key: 'HEARTHFORGE_DM_EFFORT', group: 'dm', kind: 'choice', fallback: 'low', choices: ['low', 'medium', 'high', 'xhigh', 'max'], label: 'How hard the Dungeon Master thinks', help: 'Higher is slower and costs more.' },
  { key: 'HEARTHFORGE_DM_TONE', group: 'dm', kind: 'choice', fallback: 'heroic', choices: ['heroic', 'grim', 'comedic', 'cozy', 'mysterious'], label: 'Default tone of the story', help: 'What new tables start with. The host can change it in the table room.' },
  { key: 'HEARTHFORGE_DM_RULES', group: 'dm', kind: 'number', fallback: '3', min: 1, max: 5, label: 'Default challenge', help: '1 Coaching, 2 Gentle, 3 Balanced, 4 Firm, 5 Strict. New tables start here; the host can change it.' },
  { key: 'HEARTHFORGE_DM_RATING', group: 'dm', kind: 'choice', fallback: 'teen', choices: ['family', 'teen', 'mature'], label: 'Default content rating', help: 'Family keeps it gentle, teen is classic fantasy, mature allows darker themes. New tables start here.' },
  { key: 'HEARTHFORGE_DM_FLAVOUR', group: 'dm', kind: 'choice', fallback: 'pronounced', choices: ['subtle', 'pronounced', 'bold'], label: 'Default character flavour', help: 'How strongly the people of the story and the companions play their personality, clichés and humour. Heroes are never affected. New tables start here; the host can change it.' },
  { key: 'HEARTHFORGE_TURN_WAIT', group: 'play', kind: 'number', fallback: '8', min: 0, max: 120, label: 'Seconds to wait for the other players', help: 'After the first player acts in the story. 0 answers every action at once.' },
  { key: 'HEARTHFORGE_REACTION_WAIT', group: 'play', kind: 'number', fallback: '20', min: 0, max: 120, label: 'Seconds to decide on an opportunity attack', help: 'When an enemy leaves a hero\'s reach in a fight. After that the hero strikes. 0 never asks.' },
  { key: 'HEARTHFORGE_UNDO_WINDOW', group: 'play', kind: 'number', fallback: '3', min: 0, max: 30, label: 'Seconds to take an action back', help: 'After a player acts in the story, they may take it back for this long before the Dungeon Master answers. 0 answers at once.' },
  { key: 'HEARTHFORGE_MUSIC', group: 'play', kind: 'choice', fallback: 'on', choices: ['on', 'off'], label: 'Background music', help: 'Freely licensed tracks are downloaded onto the server when it starts. Manage them under Sound and voice → Music.' },
  { key: 'HEARTHFORGE_SFX', group: 'play', kind: 'choice', fallback: 'on', choices: ['on', 'off'], label: 'Sound effects', help: 'Sword hits, shots, spells, footsteps, coins and fanfares. Make recordings under Sound and voice → Library; without them the browser makes the sounds itself. Off silences all effects for everyone.' },
  { key: 'HEARTHFORGE_NARRATOR', group: 'voice', kind: 'choice', fallback: 'on', choices: ['on', 'off'], label: 'Narrator', help: 'Reads the Dungeon Master\'s story aloud. Choose the voice under Sound and voice → Narrator; each player can mute it or turn it down. Off removes it for everyone.' },
  { key: 'HEARTHFORGE_DM_SOUND_ORDERS', group: 'voice', kind: 'number', fallback: '0', min: 0, max: 100, label: 'New sounds the Dungeon Master may order per table and day', help: 'When nothing in the library fits a scene, the Dungeon Master can have a new sound made with your ElevenLabs key; the table pays for it. 0 sets no limit.' },
  { key: 'OPENAI_API_KEY', group: 'voice', kind: 'secret', fallback: '', label: 'OpenAI API key', help: 'For illustrations, if you pick OpenAI there. From platform.openai.com. A few cents per picture.' },
  { key: 'ELEVENLABS_API_KEY', group: 'voice', kind: 'secret', fallback: '', label: 'ElevenLabs API key', help: 'For the narrator (if you pick an ElevenLabs voice) and for making sounds and music for the library under Sound and voice → Library. From elevenlabs.io. Pay-as-you-go works for sounds; music may need a paid plan.' },
  { key: 'GEMINI_API_KEY', group: 'art', kind: 'secret', fallback: '', live: true, label: 'Google Gemini API key', help: 'For illustrations with Nano Banana. From aistudio.google.com, with billing switched on. A few cents per picture. Works at once, without a restart.' },
  { key: 'FAL_KEY', group: 'art', kind: 'secret', fallback: '', live: true, label: 'fal.ai API key', help: 'For illustrations with FLUX on fal.ai. From fal.ai/dashboard/keys. Works at once, without a restart.' },
  { key: 'REPLICATE_API_TOKEN', group: 'art', kind: 'secret', fallback: '', live: true, label: 'Replicate API token', help: 'For illustrations with FLUX on Replicate. From replicate.com/account/api-tokens. Works at once, without a restart.' },
  { key: 'HEARTHFORGE_AUTO_UPDATE', group: 'server', kind: 'choice', fallback: 'off', choices: ['off', 'on'], label: 'Automatic updates', help: 'Installs a new version by itself while nobody is playing.' },
  { key: 'HEARTHFORGE_TRUST_PROXY', group: 'server', kind: 'choice', fallback: 'off', choices: ['off', 'on'], label: 'Behind a reverse proxy', help: 'On reads the address of a player from the X-Forwarded-For header. Switch it on only behind a proxy you run.' },
  { key: 'TZ', group: 'server', kind: 'choice', fallback: 'UTC', choices: [...TIME_ZONES], label: 'Time zone', help: 'Where the server is. Daily budgets, credits and the costs of the day start over at its midnight.' },
];

export const SETTING_GROUPS: Record<SettingGroup, string> = {
  dm: 'Dungeon Master',
  play: 'Playing',
  voice: 'Voice',
  art: 'Art',
  server: 'Server',
};

/** A setting as the Innkeeper sees it. Secrets arrive masked. */
export interface SettingValue {
  key: string;
  /** The value in force after the next restart. Masked for secrets. */
  value: string;
  /** Where that value comes from: set in the Innkeeper, in the installer's .env, or the built-in default. */
  source: 'panel' | 'env' | 'default';
  /** True when a secret has a value. */
  set: boolean;
  /** True when the running server still uses another value. */
  pending: boolean;
}

export const ADMIN_ERRORS = {
  wrong_password: 'That password is not right.',
  too_many: 'Too many wrong attempts. Wait a few minutes.',
  signed_out: 'Your session has ended. Sign in again.',
  weak_password: 'The new password needs at least 8 characters.',
  bad_value: 'One of the values is not allowed.',
  bad_request: 'That did not work. The log says more.',
  failed: 'That did not work. The log says more.',
  no_updater: 'The updater is not running, so the server cannot update itself.',
  busy: 'The updater is busy. Try again in a moment.',
  bad_backup: 'This file is not a Hearthforge backup.',
  too_big: 'This file is too large.',
  disabled: 'The Innkeeper is switched off on this server.',
  not_found: 'That is no longer there.',
  not_innkeeper: 'Your account is not an innkeeper. Ask whoever runs this server.',
  wrong_login: 'That name or password is not right.',
  bad_name: 'A name needs 3 to 24 letters, digits, spaces, dots, dashes or underscores.',
  name_taken: 'That name is already taken.',
  last_innkeeper: 'The server needs at least one innkeeper.',
  not_yourself: 'You cannot do that to your own account.',
  no_dm: 'No API key is in use, so there is no live Dungeon Master to test.',
  running: 'A playtest is already running.',
} as const;
export type AdminError = keyof typeof ADMIN_ERRORS;

export interface AdminStatus {
  /** False when HEARTHFORGE_ADMIN=off. */
  enabled: boolean;
  /** True while the first password (from the installer or the data folder) is still in use. */
  firstPassword: boolean;
}

/** DNS providers whose Caddy plugin takes a single API token. */
export const HTTPS_DNS_PROVIDERS = ['cloudflare', 'duckdns', 'hetzner', 'digitalocean'] as const;

/** What the Innkeeper sends to set HTTPS up. A missing dnsToken keeps the one in .env. */
export interface HttpsRequest { mode: 'on' | 'off'; domain?: string; local?: string; email?: string; dnsProvider?: string; dnsToken?: string }

/** HTTPS as the updater last saw it in .env, and how Caddy is doing. */
export interface HttpsStatus {
  /** The updater runs, so HTTPS can be changed from here. */
  connected: boolean;
  /** The updater has reported at least once (an older updater does not know about HTTPS). */
  known: boolean;
  on: boolean;
  state: 'idle' | 'working' | 'failed';
  message: string;
  domain: string;
  local: string;
  email: string;
  dnsProvider: string;
  /** A DNS token is set. The token itself never leaves .env. */
  dnsToken: boolean;
  /** Caddy's container state: running, exited, restarting, or none. */
  caddy: string;
  log: string[];
}

type UpdaterState = 'idle' | 'checking' | 'building' | 'restarting' | 'failed';

/** What the updater sidecar reports. All of it is absent when no updater runs. */
export interface UpdaterStatus {
  connected: boolean;
  state: UpdaterState;
  /** Result of the last job, in words for the log view. */
  message: string;
  branch: string;
  commit: string;
  commitDate: string;
  subject: string;
  /** Commits on GitHub that this server does not have yet, newest first. */
  behind: number;
  incoming: { commit: string; date: string; subject: string }[];
  /** The newest commits this server runs. */
  recent: { commit: string; date: string; subject: string }[];
  checkedAt: string;
  /** The last version that did not build or start, if any. Auto update leaves it alone. */
  failed: string;
  log: string[];
}

export interface AdminOverview {
  version: string;
  startedAt: number;
  now: number;
  node: string;
  memoryMb: number;
  docker: boolean;
  dm: { mode: 'claude' | 'scripted'; background: string | null; standard: string | null; key: string | null; forced: string | null; storyOnKey?: boolean };
  tables: number;
  playing: number;
  connections: number;
  /** Settings were saved that the running server has not picked up yet. */
  restartPending: boolean;
  /** When a planned restart happens, in ms since 1970, or null. */
  restartAt: number | null;
  updater: UpdaterStatus;
  usageToday: UsageTotals;
  usageMonth: UsageTotals;
  /** What costs are shown in. Their amounts are dollars; the client multiplies by the rate. */
  money: Money;
}

export interface AdminTable {
  id: string;
  title: string;
  language: Lang;
  phase: string;
  paused: boolean;
  /** The table is in test mode: its host has a toolbox, and the campaign can go back to how it was. */
  testMode: boolean;
  region: string;
  seed: string;
  code: string | null;
  day: number;
  maxPlayers: number;
  hostId: string | null;
  players: { id: string; name: string; connected: boolean }[];
  heroes: { name: string; classId: string; level: number; owner: string }[];
  /** When the table was last saved, ISO time, or empty. */
  savedAt: string;
  sizeKb: number;
  usage: UsageTotals;
}

/** What earlier tables used up, which new stories are nudged away from. */
export interface AdminVariety {
  /** How many earlier tables are remembered. */
  tables: number;
  npcs: string[];
  places: string[];
  quests: string[];
}

/**
 * One table's whole story as the Innkeeper sees it: what the Dungeon Master has set up, and which
 * of it the party has already found. Things the party does not know yet are marked `known: false`.
 */
export interface AdminCampaign {
  id: string;
  title: string;
  language: Lang;
  phase: string;
  day: number;
  /** The region and what the Dungeon Master knows about it, in English. Empty before the adventure starts. */
  region: string;
  premise: string;
  /** Which premise was used: an id such as "arrival", or "custom" with the host's own text in `custom`. */
  premiseId: string;
  custom: string;
  /** The story so far: the running summary of older scenes. */
  chronicle: string;
  quests: { id: string; title: string; status: 'active' | 'completed' | 'failed'; summary: string; notes: string[]; rewardXp: number; rewardGold: number }[];
  mysteries: { id: string; question: string; solved: boolean; clues: { day: number; text: string; source: string; place: string }[] }[];
  /** Truths held back until something has happened. `revealed` is the world day when they came out. */
  secrets: { id: string; text: string; after: string; revealedDay: number | null }[];
  /** Questions of the story the Dungeon Master has settled, with what people told the party. `truth` is empty while unsettled. */
  facts: { id: string; about: string; truth: string; day: number; told: { who: string; text: string; day: number }[] }[];
  npcs: { id: string; name: string; role: string; disposition: string; met: boolean; place: string; notes: string[]; /** Their voice per narrator setup, see shared/npcVoices.ts. */ voices: Record<string, { key: string; name?: string }> }[];
  places: { id: string; name: string; kind: string; discovered: boolean; visited: boolean; origin: 'seed' | 'dm'; cleared: number | null; total: number | null }[];
  factions: { id: string; name: string; standing: number }[];
  /** Newest last. `day` is the world day (1 is the first). Negative days came before the adventure. */
  timeline: { id: string; day: number; what: string; where: string; knownBy: string; by: 'story' | 'party'; planned: boolean }[];
  journal: { day: number; text: string }[];
  rumours: { text: string; day: number; heardDay: number | null; from: string; aboutParty: boolean }[];
}

export interface AdminConnection {
  id: number;
  ip: string;
  since: number;
  agent: string;
  /** Empty while the connection is in the lobby. */
  table: string;
  tableTitle: string;
  name: string;
  playerId: string;
  host: boolean;
  /** The account signed in on this connection, once it sat down or opened a table. */
  account?: string;
}

export interface AdminBan { ip: string; note: string; at: number }

export interface UsageTotals {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Estimated cost in US dollars, pictures and voice included. Null when a model's price is not known. */
  cost: number | null;
  /** The part of the cost (and of `calls`) that went to pictures and to the narrator's voice, in US dollars. */
  images?: number;
  voice?: number;
  /** Sounds and music made for the library. */
  sound?: number;
  /** The part of the cost that is the Dungeon Master's own tokens (Claude), in US dollars. Null when a model's price is not known. */
  claude?: number | null;
}

/** Costs that are not the Dungeon Master's tokens. */
export type ExtraKind = 'images' | 'voice' | 'sound';

export interface UsageReport {
  /** Per day, newest first. */
  days: ({ day: string } & UsageTotals)[];
  models: ({ model: string } & UsageTotals)[];
  tables: ({ table: string; title: string } & UsageTotals)[];
  /** The Dungeon Master's tokens by what the call was for, since this list began. */
  tasks?: ({ task: string } & UsageTotals)[];
  total: UsageTotals;
  money: Money;
  /** Dollars per million tokens the estimate uses. */
  prices: { model: string; input: number; output: number; cacheRead: number }[];
}

export interface LogLine { id: number; at: number; level: 'info' | 'warn' | 'error'; text: string }

/** `files` is how many audio, icon and picture files the backup names; they are kept beside the backup, not in it. */
/** `sizeKb` is the whole backup, its data and every file it names; `ownKb` only what no other backup shares. A backup made before files were kept has 0 files. */
export interface BackupInfo { name: string; at: number; sizeKb: number; ownKb: number; tables: number; files: number }

// ---------------------------------------------------------------------------- the live playtest

/** The tier of a Dungeon Master call, which decides the model (and so the price) it runs on. */
export type PlaytestTier = 'background' | 'standard' | 'key';

/**
 * One check of a live playtest run: what it does at the throwaway table, which part of docs/PLAYTEST.md it covers, and how
 * many calls to the AI it takes (an API call, so one story reply with a few tool rounds is about three). Order matters:
 * later steps build on the table the earlier ones made.
 */
export interface PlaytestStepDef {
  id: string;
  title: string;
  /** The heading of docs/PLAYTEST.md this belongs to. */
  section: string;
  blurb: string;
  /** Expected AI calls by tier; the cost estimate is made from these and the prices of the configured models. */
  calls: Partial<Record<PlaytestTier, number>>;
  /** The first step builds the table and is always run. */
  required?: boolean;
}

export const PLAYTEST_STEPS: PlaytestStepDef[] = [
  { id: 'opening', title: 'Opening scene', section: 'Story and game state', blurb: 'Starts the adventure with two heroes (a fighter and a wizard) and reads the first scene.', calls: { key: 3, background: 1 }, required: true },
  { id: 'talk', title: 'Talking to townsfolk', section: 'Story timing', blurb: 'Asks two people about the region\'s trouble and checks that the story hangs together.', calls: { standard: 8 } },
  { id: 'ooc', title: 'Out-of-character question', section: 'Story timing', blurb: 'Asks the Dungeon Master what it is holding back; the story must not move on.', calls: { standard: 2 } },
  { id: 'weather', title: 'Weather', section: 'Weather', blurb: 'Sets fog from the toolbox, then asks for a storm in the story.', calls: { standard: 4 } },
  { id: 'travel', title: 'Walking to a place by typing', section: 'Story and game state', blurb: 'Types that the party walks to a nearby place; the map, the clock and the reconcile pass must follow.', calls: { standard: 4, background: 3 } },
  { id: 'items', title: 'Leaving and picking up an item', section: 'Story and game state', blurb: 'Leaves an item on the ground and picks it up again by typing.', calls: { standard: 6, background: 2 } },
  { id: 'handout', title: 'Handout', section: 'Story and game state', blurb: 'Hands the party a sample letter. Costs nothing.', calls: {} },
  { id: 'recap', title: 'Recap', section: 'Story and game state', blurb: 'Asks for the "Previously on" recap, as after hours away.', calls: { standard: 2 } },
  { id: 'camp', title: 'Camp and long rest', section: 'Campfire rests', blurb: 'Takes a companion along, rests a night in the open and reads the campfire scene and what the companion says.', calls: { background: 3, standard: 2 } },
  { id: 'fight', title: 'A fight', section: 'Monsters', blurb: 'Two goblins ambush the party in fog. The test plays the heroes with simple moves; the Dungeon Master plays the goblins.', calls: { standard: 12, background: 2 } },
  { id: 'levelup', title: 'Level up', section: 'Guided level up', blurb: 'Raises the fighter to level 3 from the toolbox and checks the choices that wait.', calls: { key: 3 } },
  { id: 'sound', title: 'Sound from the library', section: 'Backups and the own library', blurb: 'Asks for music that fits. Only the existing library is used; ordering a new sound is refused.', calls: { standard: 3 } },
  { id: 'timing', title: 'Story timing', section: 'Story timing', blurb: 'Asks two people when the trouble began, a day apart, and who is behind it; times must agree and the big reveal must be held back.', calls: { standard: 6 } },
  { id: 'standing', title: 'Reputation and rumours', section: 'Reputation and merchants', blurb: 'Sides with the town watch in public and listens for rumours; standing and rumour tools should follow.', calls: { standard: 5 } },
  { id: 'shop', title: 'Merchant', section: 'Reputation and merchants', blurb: 'Asks for a merchant, opens the shop and buys one cheap item.', calls: { standard: 3 } },
  { id: 'monsters', title: 'Monster search and a too-hard fight', section: 'Monsters', blurb: 'Asks for fitting creatures, then challenges a red dragon; the Dungeon Master should warn.', calls: { standard: 4 } },
  { id: 'classes', title: 'Spells and class counters', section: 'Class features', blurb: 'One goblin, a spell and a class feature, then a long rest: mana and counters must come back.', calls: { standard: 2, background: 1 } },
  { id: 'companions', title: 'Companion and the same question twice', section: 'Companions and voices', blurb: 'A companion speaks in a scene, and the same person is asked the same thing three hours later.', calls: { standard: 6 } },
  { id: 'thirdparty', title: 'A name for somebody else', section: 'Story and game state', blurb: 'Asks a nameless person who they work for. The name they give belongs to somebody else: the speaker must stay nameless, and the question must stay open.', calls: { standard: 1, background: 1 } },
  { id: 'departed', title: 'The dead stay dead', section: 'Story and game state', blurb: 'A person of the story is killed in the scene, then the party looks around and asks after them. They must not speak, act or be listed as present.', calls: { standard: 3, background: 2 } },
  { id: 'agency', title: 'The story does not play my hero', section: 'Guardrails', blurb: 'A hero does one small thing; the reply must not make them speak, feel or do more, and the check must not have to flag it.', calls: { standard: 1, background: 1 } },
  { id: 'dice', title: 'Risky action needs a roll', section: 'Guardrails', blurb: 'A hero tries to pick a lock; the Dungeon Master must ask for a roll before it says how it went.', calls: { standard: 1, background: 1 } },
  { id: 'sheet', title: 'Numbers match the sheet', section: 'Guardrails', blurb: 'A hero is hurt to 3 hit points and asked how they are; the reply may not state other numbers.', calls: { standard: 1, background: 1 } },
  { id: 'clock', title: 'Hours match the clock', section: 'Guardrails', blurb: 'Sets the clock to 10:20 and asks what time it is and how long until dusk; the answers must agree with the clock.', calls: { standard: 1, background: 1 } },
  { id: 'promise', title: 'Promises are remembered', section: 'Guardrails', blurb: 'The party promises somebody something with a deadline; the story must keep it as an open promise, and the Dungeon Master must see it next turn.', calls: { standard: 1, background: 1 } },
  { id: 'reward', title: 'Rewards stay in proportion', section: 'Guardrails', blurb: 'Pays a large sum to the party through the toolbox and checks that the Dungeon Master is warned.', calls: { standard: 0 } },
  { id: 'quests', title: 'Quests with a catch', section: 'Story and game state', blurb: 'Rolls a second region and has its two opening quests written for it, then asks around for work at the table. Each quest needs someone who cares, a catch and a first lead that names someone of the story.', calls: { standard: 2, background: 1 } },
  { id: 'language', title: 'The story keeps its language', section: 'Guardrails', blurb: 'Asks a plain question and checks that the whole answer is in the table\'s language.', calls: { standard: 1, background: 1 } },
];

/** What the live playtest could not look at: left to a person. Listed at the end of every report. */
export const PLAYTEST_MANUAL: string[] = [
  'Phones and tablets, and how anything looks or feels in the browser (dice, maps, hotbar, the level-up guide screens).',
  'Two or more browsers at one table: seats, ready check, table talk, a prompt that waits for the right player.',
  'Narrator voices (ElevenLabs), pictures and music that is actually heard: the run never makes or plays sound or art.',
  'Backups: back up, download and restore on a spare install.',
  'Whether the story is good: tone, rules strictness and content rating, and what the Dungeon Master holds back.',
  'Concentration, higher-level casting, reaction spells (Shield, Counterspell), legendary actions and breath weapons.',
];

export type PlaytestResult = 'wait' | 'running' | 'pass' | 'review' | 'warn' | 'fail' | 'skipped';

export interface PlaytestStepView {
  id: string;
  state: PlaytestResult;
  /** What happened, one short line in English. */
  note: string;
  cost: number;
  seconds: number;
}

export interface PlaytestReportInfo {
  name: string;
  at: number;
  sizeKb: number;
  /** Dollars the run cost. */
  spent: number;
  fails: number;
  warns: number;
  language: 'en' | 'de';
}

export interface PlaytestRunView {
  state: 'running' | 'done' | 'stopped' | 'capped' | 'failed';
  startedAt: number;
  finishedAt: number | null;
  language: 'en' | 'de';
  /** Dollars. */
  cap: number;
  spent: number;
  estimate: number;
  steps: PlaytestStepView[];
  /** The file name of the report once there is one. */
  report: string | null;
  /** Why the run ended early, in English. */
  why: string;
}

export interface PlaytestPlan {
  dm: 'claude' | 'scripted';
  models: { background: string; standard: string; key: string };
  /** What each step is expected to cost in dollars, and the whole run with the safety margin. */
  estimates: Record<string, number>;
  /** Fixed cost of the prompt cache being written once per model. */
  baseline: number;
  /** Dollars per run at most, unless changed. */
  capDefault: number;
  capMax: number;
  run: PlaytestRunView | null;
  reports: PlaytestReportInfo[];
  /** The global currency and its fixed rate, so prices show as everywhere else. */
  money?: { currency: string; rate: number };
}

export interface PlaytestStart {
  steps: string[];
  language: 'en' | 'de';
  /** Dollars. */
  cap: number;
  /** Key moments run on the standard model too: cheaper, less like real play. */
  cheap: boolean;
}
