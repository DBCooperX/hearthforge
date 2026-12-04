// Interface labels that are looked up by a key at run time rather than written where they are used.
// They live in one place so the translation test can check every one of them.
import type { InvFilter, InvSort } from '../../../shared/inventory';
import type { QuestStatus } from '../../../shared/types';
import { type SfxEvent } from '../../../shared/sfx';
import { LIBRARY_ERRORS, type LibraryKind } from '../../../shared/library';
import { PIPER_VOICES, PROVIDER_LABELS, VOICE_ERRORS } from '../../../shared/voice';
import { ADMIN_ERRORS, PLAYTEST_STEPS, SETTINGS, SETTING_GROUPS, type PlaytestResult, type PlaytestRunView } from '../../../shared/admin';
import { PICTURE_ERRORS, PICTURE_MODELS, PICTURE_MOMENT_LABELS, PICTURE_OUTCOME_LABELS, PICTURE_PROVIDER_LABELS, PICTURE_STYLE_LABELS } from '../../../shared/illustrations';
import { ACCOUNT_ERRORS } from '../../../shared/accounts';
import { SHOP_BLURBS, SHOP_NAMES } from '../../../shared/trade';
import { TROPHIES } from '../../../shared/achievements';
import { FACTIONS, TIER_TEXT } from '../../../shared/reputation';

export const FILTER_LABELS: Record<InvFilter, string> = { all: 'All', weapon: 'Weapons', armor: 'Armor', consumable: 'Potions', quest: 'Quest', other: 'Other' };
export const SORT_LABELS: Record<InvSort, string> = { manual: 'As packed', type: 'Type', rarity: 'Rarity', value: 'Value', weight: 'Weight', name: 'Name' };
export const STAT_LABELS = { ac: 'Armor Class', toHit: 'To hit', damage: 'Average damage' } as const;
export const ITEM_KIND_LABELS = {
  martial: 'Martial weapon', simple: 'Simple weapon', light: 'Light armor', medium: 'Medium armor', heavy: 'Heavy armor',
  shield: 'Shield', consumable: 'Consumable', wondrous: 'Wondrous item', item: 'Item',
} as const;

export const NAV_LABELS = { sheet: 'Character', inventory: 'Inventory', party: 'Party', journal: 'Journal', map: 'Map' } as const;

export const JOURNAL_TABS = { quests: 'Quests', clues: 'Clues', people: 'People', places: 'Places', standing: 'Standing', lore: 'Lore' } as const;
/** How a faction rates the party, in the order from worst to best. */
const TIER_LABELS = { hated: 'hated', distrusted: 'distrusted', neutral: 'neutral', liked: 'liked', honoured: 'honoured' } as const;
export const QUEST_HEADS: Record<QuestStatus, string> = { active: 'Open quests', completed: 'Completed', failed: 'Failed' };
export const JOURNAL_EMPTY: Record<keyof typeof JOURNAL_TABS, string> = {
  quests: 'No quests yet. The Vale is wide; go and find trouble.',
  clues: 'No clues yet. What you find out about the mysteries of this region is written here.',
  people: 'You have met nobody yet.',
  places: 'No places on the map yet.',
  standing: 'Nobody here knows you yet.',
  lore: 'Nothing written down yet.',
};

/** The tabs of the Settings window. */
export const SETTINGS_TABS = { game: 'Game', sound: 'Audio', keys: 'Keyboard' } as const;

export const TEXT_SIZES = ['normal', 'large', 'larger'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const SIZE_LABELS: Record<TextSize, string> = { normal: 'Normal', large: 'Large', larger: 'Larger' };

export const SHORTCUTS: { keys: string[]; text: string; combo?: boolean }[] = [
  { keys: ['Ctrl', 'M'], text: 'Hold to speak instead of typing', combo: true },
  { keys: ['C'], text: 'Character sheet' },
  { keys: ['I'], text: 'Inventory' },
  { keys: ['P'], text: 'Party overview' },
  { keys: ['J'], text: 'Journal' },
  { keys: ['M'], text: 'Map' },
  { keys: ['T'], text: 'Trade, where there is a merchant' },
  { keys: ['Esc'], text: 'Close a window or cancel; with nothing open, the game menu' },
  { keys: ['1', '4'], text: 'Switch hero or bookmark in an open window' },
  { keys: ['W', 'A', 'S', 'D'], text: 'Move in a fight' },
  { keys: ['Shift', '←↑→↓'], text: 'Look around the battle map (or drag it, or point at its edge)' },
  { keys: ['1', '9'], text: 'Use an action in a fight' },
  { keys: ['Space'], text: 'End your turn' },
];

/** What the server answers when it cannot take an art pack, in words. */
export const SCENE_LABELS = { tavern: 'Tavern', town: 'Town', overworld: 'Overworld', dungeon: 'Dungeon', combat: 'Combat', boss: 'Boss fight' } as const;
/** The game moments a sound effect can play for. */
export const SFX_EVENT_LABELS: Record<SfxEvent, string> = {
  hit_slash: 'Hit: blade', hit_pierce: 'Hit: point', hit_blunt: 'Hit: blunt', hit_crit: 'Critical hit', miss: 'Miss', shot: 'Shot', shot_hit: 'Shot hits',
  spell_fire: 'Spell: fire', spell_frost: 'Spell: frost', spell_shock: 'Spell: lightning', spell_shadow: 'Spell: shadow', spell_holy: 'Spell: holy', spell_arcane: 'Spell: arcane', spell_nature: 'Spell: nature',
  hurt: 'Hero hurt', heal: 'Healing', monster_death: 'Monster dies', hero_down: 'Hero falls', footstep: 'Footstep', combat_start: 'Battle starts', victory: 'Victory', defeat: 'Defeat',
  level_up: 'Level up', coins: 'Coins', click: 'Click', turn: 'Your turn', scratch: 'Pen scratch', pencil_tap: 'Pencil tap',
};
export const LIBRARY_KIND_LABELS: Record<LibraryKind, string> = { music: 'Music', ambient: 'Ambient loops', sfx: 'Sound effects' };

/** The Innkeeper's sections. */
export const INN_TABS = {
  overview: 'Overview', tables: 'Tables', players: 'Players', costs: 'Costs and credits', dm: 'Dungeon Master',
  sound: 'Sound and voice', art: 'Art', server: 'Server',
} as const;
export const SOUND_TABS = { library: 'Library', narrator: 'Narrator', settings: 'Switches and keys' } as const;
export const ART_TABS = { icons: 'Icons', boards: 'Battle boards', rests: 'Rest scenes', pictures: 'Illustrations', settings: 'Switches and keys' } as const;
export const ICON_ERRORS: Record<string, string> = {
  no_key: 'Set up a picture service with a key under Illustrations first. Icons are painted with the same one.',
  busy: 'That icon is being painted already.',
  failed: 'That did not work. Try again in a moment.',
  too_big: 'This file is too large (600 MB at most).',
  bad_request: 'That is not a zip you downloaded from this page.',
};
export const BOARD_PLACES: Record<string, string> = {
  dungeon: 'Dungeon', cave: 'Cave', ruin: 'Ruins', tavern: 'Tavern', town: 'Town streets', road: 'Road', bridge: 'Bridge',
  camp: 'Camp', plains: 'Plains', forest: 'Forest', hills: 'Hills', mountains: 'Mountains', swamp: 'Swamp',
};
export const BOARD_PARTS: Record<'ground' | 'things', string> = { ground: 'Ground', things: 'Trees, rocks and furniture' };
export const REST_LIGHTS = { day: 'In daylight', night: 'At night', indoor: 'Indoors' } as const;
export const SERVER_TABS = { server: 'Updates and restart', backups: 'Backups', logs: 'Log', playtest: 'Playtest' } as const;
export const PLAYTEST_RESULTS: Record<PlaytestResult, string> = { wait: 'Waiting', running: 'Running', pass: 'Passed', review: 'Read it', warn: 'Warning', fail: 'Failed', skipped: 'Skipped' };
export const PLAYTEST_STATES: Record<PlaytestRunView['state'], string> = { running: 'In progress', done: 'Finished', stopped: 'Stopped', capped: 'Stopped at the spending limit', failed: 'Broke down' };
export const INN_SECTIONS = {
  ai: 'AI and models', newTables: 'New tables start with', timing: 'Timing at the table', switches: 'On and off for everyone',
  soundKeys: 'Keys for sound services', pictureKeys: 'Keys for picture services', server: 'Server settings',
} as const;
export const SOURCE_LABELS = { panel: 'Set here', env: 'From the installer', default: 'Default' } as const;
export const PHASE_LABELS: Record<string, string> = { lobby: 'Gathering', explore: 'Exploring', combat: 'In a fight', defeat: 'Defeated' };
export const UPDATER_STATES = { idle: 'Ready', checking: 'Looking for a new version…', building: 'Building the new version…', restarting: 'Starting the new version…', failed: 'The last update failed' } as const;
export const KEY_RESULTS = {
  ok: 'The key works.',
  none: 'No key is set.',
  invalid: 'The Claude API refused this key.',
  unreachable: 'The server could not reach the Claude API.',
  error: 'The check did not work.',
} as const;

export const LOG_FILTERS = { all: 'Everything', warn: 'Warnings and errors', error: 'Errors only' } as const;
/** Why the server closed this browser's connection for good. */
export const CLOSED_REASONS = { banned: 'This server does not let you in.', removed: 'The innkeeper has closed your connection. Reload the page to come back.' } as const;
export const INN_MISC = { empty: 'Empty' } as const;

/** Every label above, for the translation test. */
/** What the trade window says about today's prices after haggling. */
const TRADE_MOODS = ['Prices are 10% worse today', 'Prices are 10% better today', 'Prices are 20% better today'] as const;

export const ALL_LABELS: string[] = [
  ...Object.values(SETTINGS_TABS),
  ...Object.values(PICTURE_ERRORS), ...Object.values(PICTURE_PROVIDER_LABELS), ...Object.values(PICTURE_MOMENT_LABELS), ...Object.values(PICTURE_OUTCOME_LABELS), ...Object.values(PICTURE_STYLE_LABELS), ...Object.values(PICTURE_MODELS).flat().map((m) => m.label),
  ...Object.values(SHOP_NAMES), ...Object.values(SHOP_BLURBS), ...TRADE_MOODS,
  ...Object.values(LOG_FILTERS), ...Object.values(CLOSED_REASONS), ...Object.values(INN_MISC), ...Object.values(INN_TABS), ...Object.values(SOUND_TABS), ...Object.values(ART_TABS), ...Object.values(SERVER_TABS), ...Object.values(PLAYTEST_RESULTS), ...Object.values(PLAYTEST_STATES), ...PLAYTEST_STEPS.flatMap((x) => [x.title, x.blurb]), ...Object.values(INN_SECTIONS), ...Object.values(SOURCE_LABELS), ...Object.values(PHASE_LABELS), ...Object.values(UPDATER_STATES), ...Object.values(KEY_RESULTS),
  ...Object.values(ADMIN_ERRORS), ...Object.values(ACCOUNT_ERRORS), ...Object.values(SETTING_GROUPS), ...SETTINGS.flatMap((d) => [d.label, d.help]),
  ...Object.values(VOICE_ERRORS), ...Object.values(PROVIDER_LABELS), ...PIPER_VOICES.map((v) => v.label), ...Object.values(SCENE_LABELS), ...Object.values(SFX_EVENT_LABELS), ...Object.values(LIBRARY_KIND_LABELS), ...Object.values(LIBRARY_ERRORS), ...Object.values(ICON_ERRORS), ...Object.values(BOARD_PLACES), ...Object.values(BOARD_PARTS), ...Object.values(REST_LIGHTS),
  ...Object.values(FILTER_LABELS), ...Object.values(SORT_LABELS), ...Object.values(STAT_LABELS), ...Object.values(ITEM_KIND_LABELS), ...Object.values(NAV_LABELS),
  ...Object.values(TIER_LABELS), ...Object.values(TIER_TEXT), ...FACTIONS.map((f) => f.blurb), ...TROPHIES.flatMap((x) => [x.name, x.text]),
  ...Object.values(JOURNAL_TABS), ...Object.values(QUEST_HEADS), ...Object.values(JOURNAL_EMPTY), ...Object.values(SIZE_LABELS), ...SHORTCUTS.map((s) => s.text),
];
