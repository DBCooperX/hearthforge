// The AI Dungeon Master, backed by the Claude API.
// The server stays authoritative: Claude proposes through tools, the engine
// validates and resolves with real dice, and Claude narrates the result.
import { repeatNote } from '../game/aftermath';
import { monsterTacticsText } from '../../../shared/style';
import Anthropic from '@anthropic-ai/sdk';
import { BIOMES } from '../../../shared/battlemap';
import { LOOK_HELP, applyLookTokens } from '../../../shared/monsterLook';
import { ITEM_ICON_IDS } from '../../../shared/items';
import { COMPASS, formatTime, timeOfDay, type Compass } from '../../../shared/hex';
import { ABILITY_KEYS } from '../../../shared/rules';
import { DISPOSITIONS, ITEM_CATEGORIES, LOCATION_KINDS, MAX_COMPANIONS, MOODS, RARITIES, type Disposition, type LocationKind, type Mood, type QuestStatus } from '../../../shared/types';
import { MONSTERS } from '../data/monsters';
import { COMPANION_TEMPLATE_IDS } from '../../../shared/companions';
import { difficulty, findMonsters, monsterLine, resolveMonster } from '../data/monsterSearch';
import { abilityKey, cleanSkill, type Beat, type Game, type Monster, type MonsterIntent, type Opening } from '../game/engine';
import { cleanToolInput, dropMetaTalk } from '../game/prose';
import { DM_SYSTEM_PROMPT, describeBeats, describeCombat, describeTable, describeWorld, fightBudget, genderRoster, namesNote, transcriptLines } from './context';
import { resolveModels, storyTier, tierForBeats, tierForMonsters, tierForReply, type ModelConfig, type Tier } from './models';
import { defaultActions, scriptedScene } from './scripted';
import type { DungeonMaster, MonsterActor, PlayerLine, Scene } from './types';
import { RECONCILE_SYSTEM, applyFindings, parseFindings, reconcilePrompt, type TurnRecord } from './reconcile';
import type { UsageSample } from '../admin/usage';
import { logEvent, secret } from '../game/timeline';
import { settleFact } from '../game/facts';
import { STORY_WALK_MINUTES } from '../game/parts/world';
import { CAMPAIGN_TOOL_DESCRIPTION, campaignTool } from '../campaign/prompt';
import { readCampaign } from '../campaign/digest';
import type { Book } from '../campaign/read';
import type { CampaignDigest } from '../campaign/library';
import { askPicture, pictureState, placePictureHint } from '../game/pictures';
import { giveHandout } from '../game/handouts';
import { recapDigest } from '../game/recap';
import { campSpot, type CampScene, type CampTalk } from '../../../shared/camp';
import { isIndoorRest } from '../../../shared/restScenes';
import { WEATHER_TEXT } from '../../../shared/weather';
import { findSound, moodSound, orderSound, playSound, soundState } from '../game/sounds';

type Msg = Anthropic.Beta.BetaMessageParam;
type Tool = Anthropic.Beta.BetaTool;
type Block = Anthropic.Beta.BetaTextBlockParam;

/** What a call was for, as the Innkeeper's cost list names it. */
export function taskOf(purpose: string): string {
  if (purpose === 'reply' || purpose === 'question') return 'Player replies';
  if (purpose === 'monsters') return 'Monster turns';
  if (purpose === 'reconcile') return 'After-reply check';
  if (purpose === 'recap' || purpose === 'camp talk') return 'Recaps and camp talk';
  if (purpose === 'world' || purpose === 'campaign') return 'World and campaign';
  if (purpose === 'memory summary') return 'Journal summary';
  if (purpose.startsWith('narrate')) return 'Story narration';
  return 'Other';
}
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Models that accept the server-side refusal fallback parameter. */
const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5'];
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/** Journal entries kept verbatim; older ones are condensed into the chronicle. */
const JOURNAL_KEEP = 20;
const JOURNAL_LIMIT = 45;

/** Loose tools may send a boolean as text. */
const truthy = (v: unknown) => v === true || v === 'true';
const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });
function tool(name: string, description: string, properties: Record<string, unknown>): Tool {
  return { name, description, strict: true, input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } };
}
/**
 * A tool without strict schema checking. The API compiles every strict tool into one
 * grammar and rejects the request when that grows too large, so only the tools that
 * were sized against that limit are strict. Tools defined here are validated by the
 * engine instead, which treats every argument as untrusted.
 */
function looseTool(name: string, description: string, properties: Record<string, unknown>): Tool {
  const { strict: _strict, ...rest } = tool(name, description, properties);
  return rest;
}

const MONSTER_TOOL = tool(
  'monster_action',
  "Take one monster's whole turn: it moves according to the tactic, then uses its action if a target is in reach: one attack, its Multiattack, or a special action such as a breath weapon. The server rolls the dice, applies damage and conditions, and returns what happened. Call this exactly once for each monster whose turn it is; you can call it for several monsters in the same response.",
  {
    monster_id: str('Id of the acting monster, for example "m3".'),
    target_id: str('Id of the hero or companion to attack, for example "pc1" or "ally7". Unconscious ones cannot be targeted.'),
    attack: str("Name of one of the monster's actions as listed in the state, for example \"Scimitar\", \"Fire Breath\" or \"Multiattack\". An empty string lets the server choose."),
    tactic: {
      type: 'string',
      enum: ['engage', 'hold_position', 'retreat', 'disengage'],
      description: 'engage: move as needed to make the attack. The server picks the square: archers and casters find one they can shoot from, out of reach and behind cover if there is any; melee creatures close in, past their allies. hold_position: stay put (at most a step or two into cover) and attack only if in range; for guards and sentries, not for archers. retreat: back away toward distance and cover, then use a ranged attack if it has one; leaving a hero\'s reach lets that hero make an opportunity attack. disengage: back away without provoking, but it gives up its attack (creatures with Nimble Escape still attack).',
    },
  },
);

const SCENE_TOOL = tool(
  'scene',
  'Deliver your narration to the players as a scene card. Call this once, last, on every turn; your turn ends when you call it.',
  {
    title: str('Short heading for the card: the place or the moment, for example "The Gilded Anvil" or "Ambush on the hill road".'),
    mood: { type: 'string', enum: [...MOODS], description: 'Sets the colour of the card.' },
    narration: str('What the players read. Two to five sentences of plain text, at most two short paragraphs.'),
    suggested_actions: { type: 'array', items: { type: 'string' }, description: 'Two to four short things the players might do next, each a few words. Start one with "[Skill] " when it would likely call for that skill check. Empty during combat.' },
    journal_entry: str('One line to remember from this exchange, or an empty string if nothing lasting happened.'),
    important: { type: 'boolean', description: 'True when the story has reached a turning point and the next exchange deserves extra care.' },
  },
);

/**
 * Every table gets the tool to read a campaign book, also tables without one (where it says so), so that all
 * tables share one cached copy of the tools and system prompt per model instead of two.
 */
const CAMPAIGN_TOOL = looseTool('campaign', CAMPAIGN_TOOL_DESCRIPTION, {
  section: str('Id of the section to read, for example "s4", or an empty string.'),
  search: str('Words to look for in the book, or an empty string.'),
});

const STORY_TOOLS: Tool[] = [
  tool('skill_check', 'Ask the server to roll an ability check for a hero attempting something with an uncertain outcome. The players see the roll. Returns the result to narrate from.', {
    character_id: str('Id of the hero making the check, for example "pc1".'),
    ability: { type: 'string', enum: ABILITY_KEYS },
    skill: str('Skill name in lower case, for example "perception" or "persuasion", or an empty string for a raw ability check.'),
    dc: int('Difficulty class. 10 easy, 13 moderate, 16 hard, 19 very hard.'),
  }),
  tool('remember_npc', 'Save or update a named character in your memory when you introduce someone or the party learns something lasting. Matching is by name. To name someone saved without one, set formerly.', {
    name: str("The character's full name."),
    role: str('Who they are in a few words, for example "blacksmith\'s apprentice". Empty string to leave unchanged.'),
    description: str('One or two sentences on their manner (how they talk, a quirk, a want or flaw) and situation. Keep to it every time you play them. Empty string to leave unchanged.'),
    appearance: str('One sentence describing how they look: age, build, hair, clothing, distinguishing marks. Only used the first time; it is then fixed so pictures of them stay consistent. Empty string if already given.'),
    disposition: { type: 'string', enum: [...DISPOSITIONS], description: 'How they currently feel about the party.' },
    location_id: str('Id of the location where they are. Empty string for the place the party is in now.'),
    note: str('A new fact worth remembering about them, or an empty string.'),
    status: str('"dead" or "gone"; "alive" only with a reason in note. Else empty.'),
    formerly: str('Only when the party just learned the name of someone you already saved without one (for example "the gaunt figure") because they gave it as their own: the name they were saved under. Never for a name mentioned about another person. Else empty.'),
  }),
  tool('create_location', 'Add a new place to the world so the party can find it again. It is marked on their map. Use direction "here" for a place inside or beside where the party is now (a shop in town, a cave mouth in this hex).', {
    name: str('Name of the place.'),
    kind: { type: 'string', enum: [...LOCATION_KINDS] },
    description: str('One or two sentences on what it is and what goes on there.'),
    appearance: str('One sentence describing how it looks, kept fixed so later pictures of it stay consistent.'),
    direction: { type: 'string', enum: ['here', ...COMPASS], description: 'Direction from the party.' },
    distance: int('Distance from the party in hexes (one hex is 6 miles). 0 for "here"; otherwise 1 to 8.'),
  }),
  tool('update_quest', 'Create a quest, add progress to it, or mark it completed or failed. Matching is by title.', {
    title: str('Quest title. Reuse the exact title to update an existing quest.'),
    status: { type: 'string', enum: ['active', 'completed', 'failed'] },
    summary: str('What the quest is and who gave it. Empty string to leave unchanged.'),
    note: str('A line of progress to add, or an empty string.'),
  }),
  tool('record_deed', 'Record something the party did that the world would remember them for.', {
    text: str('One sentence, in the past tense.'),
  }),
  looseTool('inspiration', "Award Heroic Inspiration to a hero whose player just played their character's personality, flaw, bond or backstory in a way that cost them something or made the table smile. The hero keeps it until it rerolls their next failed ability check. A hero holds one at a time.", {
    hero_id: str('Id of the hero, for example "pc1".'),
    reason: str('What the player did, in a few words in the table language, for example "stood by their oath to the old priest".'),
  }),
  tool('award_xp', 'Give the party experience for an achievement outside combat. The server splits it between the heroes and caps large awards.', {
    amount: int('Total experience for the party. 25 to 100 is typical.'),
    reason: str('What it is for, in a few words.'),
  }),
  tool('change_gold', "Add to or take from the party's shared gold: purchases, sales, payments, bribes, found coin. Fails if the party cannot afford it.", {
    amount: int('Gold pieces; negative when the party pays.'),
    reason: str('What it is for, in a few words.'),
  }),
  tool('give_item', 'Put an item from the catalogue into a hero\'s backpack.', {
    character_id: str('Id of the hero who receives it.'),
    item_id: str('Id of the item, exactly as listed in the item catalogue, for example "potion_healing".'),
    quantity: int('How many. Usually 1.'),
  }),
  looseTool('give_story_item', "Put something that is not in the catalogue into a hero's backpack: a clue, a keepsake, a letter, a key, a trophy, odd loot. Call it whenever a hero pockets, is handed or buys such a thing, so it shows up in their inventory. Reusing the name of an existing item hands out more of it.", {
    character_id: str('Id of the hero who receives it.'),
    name: str('Short name as the players will see it, for example "Notched bone splinter". Use this exact name whenever you mention the item afterwards.'),
    description: str('One or two sentences on what it is and looks like, as the hero would see it. No hidden truths.'),
    category: { type: 'string', enum: [...ITEM_CATEGORIES], description: 'quest: needed for a quest. clue: evidence or a lead. key: opens something. document: letters, maps, books. trinket: keepsakes and curios. material: ingredients, pelts, ore. consumable, weapon, armor, tool: as named.' },
    icon: { type: 'string', enum: ITEM_ICON_IDS, description: 'The picture that fits best, or "auto" to let the server choose from the name.' },
    rarity: { type: 'string', enum: [...RARITIES], description: 'common for nearly everything. uncommon or rare only for things that are truly special.' },
    value: int('What a merchant would pay in gold pieces. 0 for things with no market value. Capped by the server.'),
    quantity: int('How many. Usually 1.'),
    quest_item: { type: 'boolean', description: 'True if losing it would break a quest or a lead. Such items cannot leave the party by accident.' },
    base_item: str('For gear that should work in play, the id of the catalogue item whose rules it uses: an orcish cleaver might use "handaxe", a bitter draught "potion_healing". "none" for everything else. Story items never have rules of their own.'),
    note: str('Where it came from or what is known about it so far, in one line, or an empty string.'),
  }),
  looseTool('update_story_item', 'Change a story item as the party learns more: add what they found out, rewrite its description, or rename it once its true nature is known.', {
    item: str('Current name or id of the story item.'),
    name: str('New name, or an empty string to keep the name.'),
    description: str('New description, or an empty string to keep it.'),
    note: str('A new fact the party learned about it, or an empty string.'),
    quest_item: { type: 'string', enum: ['unchanged', 'yes', 'no'], description: 'Change whether it is protected as a quest item.' },
  }),
  looseTool('take_item', "Remove an item from a hero because the story used it up, or the party sold it, gave it away, or lost it. Works for catalogue and story items. Pair a sale with change_gold.", {
    character_id: str('Id of the hero who has it, or an empty string to look through the whole party.'),
    item: str('Name or id of the item.'),
    quantity: int('How many to take. Usually 1.'),
    allow_quest_item: { type: 'boolean', description: 'Quest items are refused unless this is true. Set it only when the story truly consumes the item or the party knowingly hands it over.' },
    left_here: str('"yes" when the hero only sets the item down or leaves it lying at this place: it stays here and can be picked up again. Empty for an item used up, sold, given away or lost.'),
  }),
  // Loose on purpose, like every tool added since the grammar limit: all plain strings, checked by the engine.
  looseTool('open_shop', "Show the players a merchant's wares: their trade window opens with the shop's stock and prices, and they buy, sell and haggle there themselves while the server moves the gold and the goods. Call it whenever the party wants to trade with someone, browse a shop or meets a peddler. It reuses a shop listed under \"Shops here\" and otherwise sets up a new one with stock that fits its kind. Returns what is for sale and at what price.", {
    merchant: str("The merchant's full name. They are saved to your memory like with remember_npc. Empty string for a nameless keeper."),
    shop: str('Name of the shop or stall as the players will see it, for example "Marta\'s Forge", or the id or name of a shop listed under "Shops here" to reopen it. Empty string to use the plain name of its kind.'),
    kind: str('What they deal in: "general", "smith", "alchemist", "curio" (rare and magic things) or "peddler" (a small travelling stock).'),
    prices: str('"fair" normally. "cheap" or "steep" when the story gives a reason. Empty string to leave them as they are.'),
    stock: str('Up to eight extra things this merchant has on offer, as catalogue item ids or story item names separated by commas, for example "longsword_plus1, potion_greater_healing". Empty string for the usual stock.'),
    discount: int('Percent off for today that the party earned in the story (a favour, a rescued daughter): 0 normally, 10 or 20. Use -10 for a merchant they have angered. Ordinary haggling is a button in the trade window, so leave it at 0 for that.'),
  }),
  // Loose on purpose, like open_shop: plain strings that the engine checks.
  looseTool('change_standing', "Change how a faction of the region feels about the party, because of something they did. The factions and their current standing are listed in the state. The server clamps the size of the change and how much a faction moves in a day.", {
    faction: str('The faction, by its id (for example "guild") or its name, exactly as listed under Standing.'),
    change: int('Between -12 and 12, never 0. Positive when they gained its favour. 1 to 4 for a favour, 5 to 8 for something that matters, up to 12 for a deed that people will talk about for years.'),
    reason: str('What the party did, in a few words, in the table language. The players read it in their journal.'),
  }),
  looseTool('rumour', 'Gossip. Use action "start" to let a new rumour loose where the party is: it is repeated here at once and reaches other places over the following days. Use action "heard" when the party hears one of the rumours listed for this place, so it is written in their journal.', {
    action: { type: 'string', enum: ['start', 'heard'] },
    text: str('For "start": the rumour as people tell it, one sentence in the table language. Empty string for "heard".'),
    id: str('For "heard": the id of the rumour as listed, for example "r12". Empty string for "start".'),
    about: { type: 'string', enum: ['party', 'world'], description: 'For "start": whether it is about the party\'s own doings or about the world.' },
    party_hears_it: { type: 'string', enum: ['yes', 'no'], description: 'For "start": "yes" when someone tells it to the party in this very scene, "no" when it just starts spreading unheard.' },
  }),
  // Loose, like every tool added since: the catalogue is searched by the server, never listed in a schema.
  looseTool('find_monsters', 'Search the monster catalogue. Returns up to 20 creatures with id, type, challenge rating, armour class, hit points, XP and what makes them dangerous, plus the party\'s fight budget. Use it before start_combat when you are not sure which creature fits the scene or how strong it is. All filters are optional.', {
    query: str('Words from the creature\'s name in English or German, for example "dragon", "Riesenspinne" or "skeleton". Leave empty to browse by type or challenge rating.'),
    type: str('SRD creature type: aberration, beast, celestial, construct, dragon, elemental, fey, fiend, giant, humanoid, monstrosity, ooze, plant or undead.'),
    cr_min: { type: 'number', description: 'Lowest challenge rating, for example 0.25.' },
    cr_max: { type: 'number', description: 'Highest challenge rating, for example 3.' },
  }),
  // Loose on purpose: creature ids and look changes are plain strings that the engine checks,
  // because enums of that size push the compiled grammar of the strict tools over the API's limit.
  looseTool('start_combat', 'Begin a fight. The server builds a battle map, places the party and the monsters, and rolls initiative. Counts are for a party of four and are scaled down for smaller parties.', {
    monsters: {
      type: 'array',
      description: 'The enemies, grouped by type.',
      items: {
        type: 'object',
        properties: {
          type: str('Id of the catalogue creature whose statistics these monsters use, as listed in the monster catalogue or returned by find_monsters, for example "ogre" or "young_red_dragon". Its English or German name works too. For a creature that is not in the catalogue, pick the entry closest in kind and challenge and restyle it with the fields below.'),
          count: int('How many of this type.'),
          name: str('Leave empty for the catalogue creature as it is. For a restyled creature, its name in the table language, for example "Three-headed Ogre".'),
          description: str('Leave empty for the catalogue creature. For a restyled creature, one sentence on what it looks like, in the table language. Players see it when they point at the monster.'),
          look: { type: 'array', items: { type: 'string' }, description: `Changes to how the token is drawn, on top of the catalogue look. Empty for the catalogue creature. Allowed values: ${LOOK_HELP}. Examples: ["heads:3"] for a three-headed ogre, ["color:red", "aura:fire", "eyes:orange"] for a hell hound built on a wolf, ["mutation:spectral"] for a ghostly knight, ["size:large", "horns"] for a bigger, horned version. A larger size takes more squares on the map but does not change the statistics.` },
          power: str('Hit points and experience relative to the catalogue entry: "weaker" is three quarters, "standard" is as written, "stronger" is one and a half times. Attacks and armour class never change.'),
        },
        required: ['type', 'count'],
      },
    },
    reason: str('One sentence on how the fight started, for the record.'),
    why: str('One short line the players read on the "get ready" card before the battle map opens, in the table language: why the fight starts right now, for example "Your sneaking failed: the guards draw their swords." Empty string to let the server say it.'),
    setting: str(`What the battle map shows. Use "here" to match where the party is standing (its swamp, forest, tavern and so on), which is right nearly always. Name a setting only when the story put the fight somewhere particular, such as "bridge" for an ambush on a bridge, "camp" for a raid on a camp, or "road" for a roadside holdup. One of: here, ${BIOMES.join(', ')}.`),
    light: str('How lit the battlefield is: "auto" follows the time of day and the place (dungeons and caves are dark), which is right nearly always. "bright", "dim" or "dark" when the story says otherwise, such as "dark" for a cellar whose lamps were smashed. Heroes with torches light them by themselves.'),
    surprise: str('Who is caught unawares. "none" for an ordinary start. "enemies" when the heroes crept up on them: it needs a Stealth skill_check that succeeded just before, and the server measures it against each enemy\'s Passive Perception. "party" when the enemies ambush the heroes: the server rolls their Stealth against each hero\'s Passive Perception. Whoever is caught rolls initiative with Disadvantage.'),
    opener: str('Id of the hero who sneaked up to strike first, for example "pc2", when the players said so; empty otherwise. Needs that hero\'s own successful Stealth check. The server sets the hero beside the first enemy listed, gives them the first turn and makes the weapon attack from hiding at once, with Advantage and Sneak Attack where it applies. Narrate the strike as the result says.'),
  }),
  // Loose, like every tool added since the grammar limit: plain strings that the engine checks.
  looseTool('set_stage', 'Say where exactly the scene plays and who is in it besides the heroes. The players see it as a header above your scene ("Zollhaus, upper floor · morning · Hendrick") and on the zone map of the place, which marks the spot the party stands at and the spots it knows of. Call it whenever the heroes step into another room or out of the door, go to another spot of the place, or people join or leave them, in the same response as scene. Going to another place with move_to_place or by travel resets it by itself.', {
    where: str('Where the heroes are now, a few words in the table language, for example "Zollhaus, upper floor" or "outside the mill, by the wheel". Empty string to keep the place.'),
    present: str('Everyone in the scene besides the heroes, by name or as the heroes would call them ("the toll keeper"), separated by commas. "none" when the heroes are alone. Empty string to leave it unchanged.'),
    spot: str('The spot of the place the heroes are at, one or two words in the table language, as it should stand on the zone map: "Zollhaus", "Steg", "the reeds". Reuse a name from the zone map. Empty string when they stay where they are.'),
    nearby: str('Other spots of this place the heroes now know of or can see, separated by commas, for example "Steg, Schilf". They go on the map as not yet visited. Usually empty.'),
  }),
  looseTool('note_clue', "Write a clue into the party's journal: something the heroes found out, saw or were told that helps answer an open question of the story. The journal groups the clues by question, so the players can always look up what they know. Call it in the same response as scene, once for each new clue.", {
    question: str('The open question this clue belongs to, as the heroes would ask it, in the table language, for example "Who wants the guild silver back?". Reuse the exact wording of a question listed under "Open questions" to add to it.'),
    clue: str('What the heroes now know, as one plain sentence of fact in the table language, for example "Griet says the guild shipped crates down the river past the mill when the mine flooded." Empty string when you only mark the question solved.'),
    source: str('Who or what it came from, for example "Griet Möllner" or "the wet coin".'),
    solved: str('"yes" only once the whole question is answered, never in the reply that opens it; otherwise "no".'),
  }),
  tool('delve', 'The party pushes into the next uncleared section of the dungeon it is standing in. The server sets up that fight.', {}),
  tool('move_to_place', "Move the party to another known place in its current hex, such as into a tavern in the town it is in.", {
    location_id: str('Id of the place.'),
  }),
  tool('advance_time', 'Let time pass for activities that take a while, such as a long conversation, a search or a meal.', {
    minutes: int('Minutes to advance, 1 to 720.'),
  }),
  // Loose, like every tool added since the grammar limit: plain strings that the engine checks.
  looseTool('travel_to', "Take the party to a known place when the story walks them there: back to town, on to the mill, into the tavern of the town they reach. A place in the party's own hex is reached at once. Anywhere else only PROPOSES the trip: the players see a confirm card and the party stays put, no time passes, until they confirm. Scouting ahead or a short look around is not a trip: narrate it, and never narrate the party arriving. For longer journeys, tell the players to travel on the map.", {
    place: str('Id or exact name of the place, as listed in the state.'),
  }),
  // Loose, like every tool added since the grammar limit: a plain word that the engine checks.
  looseTool('weather', 'Call for other weather when the story needs it: a storm on the night of the raid, fog rolling in over the moor. The weather now is listed in the state and otherwise changes by itself every few hours, so use this only for a reason the story gives. It holds for the hours given and then the natural weather comes back. On a battle map fog hides everything farther than 30 feet, and strong wind or a storm gives ranged weapon attacks Disadvantage and puts out torches.', {
    kind: str('One of: clear, clouds, rain, storm, fog, snow, wind. "natural" to end weather you called for earlier.'),
    hours: int('How long it holds, 1 to 24. 0 for the usual six hours.'),
  }),
  looseTool('rest', 'The party rests in the story. An hour or more is a short rest (hit dice, some mana, short-rest features), a night of about eight hours a long rest (everything back). The server restores it by the rules and tells the players what came back. Call it whenever you narrate a rest; time already added this reply counts toward it.', {
    kind: str('"short" or "long".'),
  }),
  looseTool('equip_item', 'A hero draws, wields, puts on or switches to something they carry. It moves into its slot, as if the player had dragged it there, so the battle map uses it.', {
    character_id: str('Id of the hero.'),
    item: str('Name or id of the item, as carried.'),
  }),
  // Loose, like every tool added since the grammar limit: plain strings that the engine checks.
  looseTool('companion', `Someone of the story travels with the party for a while, such as a freed prisoner who guides them or a hired guard. Use action "join" when they agree to come along: they appear in the party panel, carry what they are handed and fight on the party's side, the server playing their turns from their stance. "leave" when they part ways (or to lay a fallen one to rest), "update" when their role or stance changes. At most ${MAX_COMPANIONS} at a time. Companions earn no experience.`, {
    action: str('"join", "leave" or "update".'),
    name: str('Their full name, as in your memory. Saved there like with remember_npc if they are new.'),
    role: str('What they do for the party, a few words in the table language, for example "Guide, no fighter" or "Hired guard". Empty string to keep it.'),
    stats: str(`The SRD stat block they use, chosen by what they can do: ${COMPANION_TEMPLATE_IDS.join(', ')}. "commoner" for ordinary folk. Empty string to keep it.`),
    stance: str('How they act in a fight: "fight" (go for the enemy), "guard" (stay by the heroes and strike what comes close) or "back" (keep out of harm\'s way and only dodge). Empty string for what suits their stat block.'),
    gear: str('For "join": what they bring. "kit" for the weapons of their stat block, catalogue item ids separated by commas, or an empty string for nothing (a freed prisoner). Things the heroes hand them later go through give_item and take_item with their id.'),
  }),
  looseTool('log_event', "Pin something to the timeline the moment the story mentions it: an event before the adventure that someone tells of (when the trouble began, who went missing when), something that just happened in the scene, or something planned ahead. The date is fixed from then on, and an event already listed keeps the date it was given. Returns the fixed date.", {
    what: str('What happened, as one plain sentence in the table language, for example "Mayor Garn sent two toll guards to watch the mill at night; one came back and would not speak, the other never returned."'),
    when: str('"now", or a number and a unit before or after now: "3 days ago", "2 weeks ago", "4 months ago", "in 2 days". Also "yesterday", "this morning", "last night", "tonight", "tomorrow" or "day 3 14:00". Never vague words like "in winter" or "long ago": pick the number that fits what the party has seen.'),
    where: str('Where it happened, a few words, or an empty string.'),
    known_by: str('Who knows about it: the people who saw it or were told, comma separated, or "common talk" when the whole place knows. Empty string if only the party knows.'),
  }),
  looseTool('secret', 'Hold back a truth the players should only learn later, or mark that it has come out. While it is held it is listed for you each turn with its condition. A reveal before its earliest time is refused.', {
    action: str('"hold" to hold a truth back (or change its condition), "reveal" when your narration lets it out.'),
    text: str('The truth itself, one sentence in the table language, for example "Bram Riedel pays the goblins in guild silver." For reveal, its id from the list or its exact text.'),
    after: str('For hold: what must happen first, in plain words, for example "the party has found the ledger in the mill cellar". Empty string otherwise.'),
    not_before: str('For hold, when timing matters: the earliest moment, as "in 2 days", "tomorrow", "tonight" or "day 4". Empty string for no limit.'),
  }),
  looseTool('fact', 'Keep the story straight when people are questioned. Before someone answers a question about the story that the state does not answer yet (who brought the letter, where someone was last night, who paid whom), settle what is really so; and note what a person told the party about it, true or not. A settled truth never changes: asking again with the same about gives it back. Settled facts are listed for you each turn with what everyone said.', {
    about: str('The question it answers, a few words in the table language, for example "who brought the letter". Reuse the wording or id from the list to add to one.'),
    truth: str('What is really so, one sentence in the table language. Required the first time; empty string to only note what someone said.'),
    told_by: str('Who just told the party something about it, by name as in your memory. Empty string if nobody did.'),
    told: str('What they said, one sentence, true or not: a lie or a mistake they hold to. Empty string if nobody said anything.'),
  }),
  looseTool('illustrate', 'Ask for a hand-drawn picture of this moment, shown above the scene of this reply. Only for a moment the state lists as available for illustrations; the server refuses the rest. Call it at most once per reply, before scene.', {
    moment: str('What kind of moment it is: "boss" (a boss or mighty foe steps out), "victory" (a hard fight is won), "reveal" (a big secret comes out), "opening" (the first scene of an adventure), "place" (the party has just arrived at a new place for the first time; the server only allows it then) or "farewell" (a death, a parting, the end of a quest).'),
    picture: str('The picture in one to three sentences of English: who does what, where, in what light. One clear moment, as a painter would frame it. No text or letters in the picture.'),
    who: str('The heroes and people in the picture by name, comma separated, so the server draws them as they look. Empty string for the whole party.'),
  }),
  // Loose, like every tool added since the grammar limit: plain strings that the server checks.
  looseTool('handout', 'Give the party a paper to read: a letter, hand-drawn map, wanted poster or scrap. The players get a card that opens it as a prop, and it stays in their journal. Rarely, for a paper that matters, at most once per reply. text is exactly what they read, so put in nothing secret; do not repeat it in your scene, just narrate that they get it.', {
    kind: str('"letter", "map", "poster" or "note".'),
    title: str('Short heading, for example "Letter from the reeve" or "Wanted: Old Garn".'),
    text: str('What it says, in the table language, at most 120 words, as written (a letter in the writer\'s voice). A map: one or two sentences on what it shows.'),
    from: str('Who wrote or signed it, or put the poster up. Empty if nobody.'),
    extra: str('Map: places drawn on it, comma separated. Poster: the reward line. Letter: who it is for. Else empty.'),
  }),
  looseTool('sound', 'The sound library. do "find": look for sounds by words; returns up to five with id, title and what they sound like. do "play": put one on for everyone at the table (music and ambient hold until the party moves on to another kind of scene; an effect plays once). do "order": have a new one made when nothing fits a moment that deserves its own; it costs real money, so only for a scene that will last or come back. Music takes about a minute and takes over by itself; the closest match named in id plays meanwhile. A new effect is only kept for next time. do "mood": the music follows the story. words is "tension" (danger is near), "mystery" (something strange or wondrous), "grief" (loss, a farewell), "reveal" (one short sting for a big reveal) or "clear" (the mood has passed). Night and camp fires are handled by the server. Use it sparingly, for moments that matter; it holds for a few hours or until the party moves on.', {
    do: str('"find", "play", "order" or "mood".'),
    kind: str('"music", "ambient" (a loop under the music: a crowd, rain, a cave) or "effect" (a short sound, played once). Not needed for play.'),
    words: str('mood: the mood word. find: a few English words, for example "misty harbour night" or "heavy door creak". order: what it should sound like, in English, for example "slow fiddle and low strings, misty harbour at night, a little eerie".'),
    id: str('play: the id from find. order: the id of the closest sound to play meanwhile, or an empty string.'),
  }),
  CAMPAIGN_TOOL,
  SCENE_TOOL,
];

interface SceneInput {
  title: string;
  mood: Mood;
  narration: string;
  suggested_actions: string[];
  journal_entry: string;
  important: boolean;
}

/** The DM's tools, exported so tests can keep the strict set within the API's grammar limit. */
export const DM_TOOLS: Tool[] = [MONSTER_TOOL, ...STORY_TOOLS];


export class ClaudeDM implements DungeonMaster {
  readonly mode = 'claude' as const;
  readonly model: string;
  readonly models: ModelConfig;
  private client: Anthropic;
  private effort: Effort;
  private maintaining = false;
  /** The latest reply at each table, waiting for its reconcile pass. */
  private turns = new WeakMap<Game, TurnRecord>();
  /** Set once the API has refused the strict tool schemas as too large; tools are then sent without strict. */
  private strictOff = false;

  private onUsage?: (sample: UsageSample) => void;
  /** Told the name of every tool the model calls, for the Innkeeper's playtest report. */
  private onTool?: (table: string, name: string, input: Record<string, unknown>) => void;
  /** How long the system prompt and tools stay cached. */
  private cacheTtl: '5m' | '1h';

  constructor(opts: { models?: ModelConfig; model?: string; effort: Effort; apiKey?: string; onUsage?: (sample: UsageSample) => void; onTool?: (table: string, name: string, input: Record<string, unknown>) => void; cacheTtl?: '5m' | '1h' }) {
    this.onUsage = opts.onUsage;
    this.onTool = opts.onTool;
    this.cacheTtl = opts.cacheTtl ?? '1h';
    this.models = opts.models ?? { background: opts.model!, standard: opts.model!, key: opts.model!, forced: opts.model! };
    this.model = this.models.standard;
    this.effort = opts.effort;
    this.client = new Anthropic({ apiKey: opts.apiKey, timeout: 90_000, maxRetries: 1 });
  }

  /**
   * Run a tool loop to completion. `handle` executes one tool call and returns the
   * JSON-serialisable result. The loop ends when Claude answers in plain text or
   * calls the scene tool, which is its way of handing over the finished narration.
   */
  private async converse(
    game: Game,
    purpose: string,
    tier: Tier,
    user: string | Block[],
    tools: Tool[],
    handle: (name: string, input: unknown) => Promise<unknown>,
    system = DM_SYSTEM_PROMPT,
  ): Promise<{ text: string | null; scene: SceneInput | null }> {
    const model = this.models[tier];
    console.log(`[dm] ${purpose}: tier=${tier} model=${model}`);
    const messages: Msg[] = [{ role: 'user', content: user }];
    const useFallbacks = FALLBACK_MODELS.includes(model);
    // Only the Dungeon Master's own turns are cached: they share the long system prompt and tools, and run a tool
    // loop that sends the same turn again after every tool call. One-off background calls would only pay for writes.
    const cached = system === DM_SYSTEM_PROMPT;
    for (let turn = 0; turn < 8; turn++) {
      const request = () => this.client.beta.messages.create({
        model,
        max_tokens: 8000,
        // Tools and the system prompt are the same all evening: they keep for an hour, so a quiet spell or a rare
        // key-moment model does not pay to write them again. The rest of the turn keeps for the usual five minutes.
        system: cached ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: this.cacheTtl } }] : system,
        ...(cached ? { cache_control: { type: 'ephemeral' as const } } : {}),
        output_config: { effort: this.effort },
        ...(tools.length ? { tools: this.strictOff ? tools.map(({ strict: _strict, ...t }) => t) : tools } : {}),
        ...(useFallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
        messages,
      });
      let response: Awaited<ReturnType<typeof request>>;
      try {
        response = await request();
      } catch (err) {
        // The strict schemas compile into one grammar with an unpublished size limit.
        // Rather than lose the DM, carry on without strict: the engine validates every argument anyway.
        if (this.strictOff || !/grammar is too large/i.test(err instanceof Error ? err.message : '')) throw err;
        console.warn('[dm] The API refused the strict tool schemas as too large; continuing without strict checking.');
        this.strictOff = true;
        response = await request();
      }
      // Every call is counted, whatever comes of it: it was paid for.
      const u = response.usage;
      this.onUsage?.({ table: game.s.room, model: response.model || model, input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0, cacheWrite1h: u?.cache_creation?.ephemeral_1h_input_tokens ?? 0, task: taskOf(purpose) });
      if (response.stop_reason === 'refusal') {
        console.warn('[dm] request declined:', response.stop_details?.category ?? 'unknown');
        return { text: null, scene: null };
      }
      if (response.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: response.content });
        continue;
      }
      const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (response.stop_reason !== 'tool_use' || !calls.length) {
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();
        return { text: text || null, scene: null };
      }
      messages.push({ role: 'assistant', content: response.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      let scene: SceneInput | null = null;
      for (const call of calls) {
        this.onTool?.(game.s.room, call.name, (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>);
        if (call.name === 'scene') { scene = call.input as SceneInput; continue; }
        try {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(await handle(call.name, call.input)) });
        } catch (err) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: err instanceof Error ? err.message : 'Tool failed', is_error: true });
        }
      }
      if (scene) return { text: null, scene };
      messages.push({ role: 'user', content: results });
    }
    return { text: null, scene: null };
  }

  private report(err: unknown) {
    if (err instanceof Anthropic.AuthenticationError) console.error('[dm] The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.');
    else if (err instanceof Anthropic.RateLimitError) console.error('[dm] Rate limited by the Claude API; using scripted behaviour for this beat.');
    else if (err instanceof Anthropic.APIError) console.error(`[dm] Claude API error ${err.status}: ${err.message}`);
    else console.error('[dm] Unexpected error:', err);
  }

  /** Executes the DM's world-changing tools against the engine. */
  private storyHandler(game: Game, onUpdate: () => Promise<void>, record?: TurnRecord) {
    return async (name: string, raw: unknown): Promise<unknown> => {
      // Debris of a mangled argument (`")`, a stray brace) and the word "undefined" never reach a tool (PR 185 for quests, now all).
      const i = cleanToolInput((raw && typeof raw === 'object' ? raw : {}) as Record<string, any>);
      record?.calls.push({ name, input: i });
      // A check may wait for the player to press Roll, so the result can be a promise.
      const result = await Promise.resolve(((): unknown => {
        switch (name) {
          case 'skill_check':
            {
            // Names as well as keys ("Strength", "STR", "Stärke"); a known skill brings its own ability.
            const ability = abilityKey(i.ability, (k) => game.n(k)) ?? (cleanSkill(i.skill, (k) => game.n(k)) ? 'str' : null);
            if (!ability) throw new Error(`Unknown ability "${i.ability}". Use one of: ${ABILITY_KEYS.join(', ')}.`);
            return game.requestCheck(String(i.character_id), ability, String(i.skill ?? ''), Math.max(1, Math.min(30, Math.round(i.dc))));
            }
          case 'remember_npc':
            return game.rememberNpc({ name: String(i.name), role: i.role, description: i.description, appearance: i.appearance, disposition: i.disposition as Disposition, locationId: i.location_id, note: i.note, formerly: i.formerly, status: i.status });
          case 'create_location':
            return game.createLocation({ name: String(i.name), kind: i.kind as LocationKind, description: String(i.description ?? ''), appearance: i.appearance, direction: i.direction as Compass | 'here', distance: Number(i.distance) });
          case 'update_quest':
            return game.setQuest({ title: String(i.title), status: i.status as QuestStatus, summary: i.summary, note: i.note });
          case 'record_deed':
            return game.recordDeed(String(i.text));
          case 'inspiration':
            return game.inspire(String(i.hero_id ?? ''), String(i.reason ?? ''));
          case 'award_xp':
            return game.awardXp(Number(i.amount), String(i.reason ?? ''));
          case 'change_gold':
            return game.changeGold(Number(i.amount), String(i.reason ?? ''));
          case 'give_item':
            {
            // The id is free text now, so accept an item's name as well and keep story items out of this path.
            const found = game.findItemDef(String(i.item_id ?? ''));
            return game.grantItem(String(i.character_id), found && !found.story ? found.id : String(i.item_id), Number(i.quantity));
          }
          case 'give_story_item':
            return game.giveStoryItem({
              characterId: String(i.character_id), name: String(i.name ?? ''), description: String(i.description ?? ''), category: i.category, icon: String(i.icon ?? 'auto'),
              rarity: String(i.rarity ?? 'common'), value: Number(i.value), quantity: Number(i.quantity), quest: truthy(i.quest_item), baseItemId: String(i.base_item ?? 'none'), note: String(i.note ?? ''),
            });
          case 'update_story_item':
            return game.updateStoryItem({ item: String(i.item ?? ''), name: String(i.name ?? ''), description: String(i.description ?? ''), note: String(i.note ?? ''), ...(i.quest_item === 'yes' || i.quest_item === 'no' ? { quest: i.quest_item === 'yes' } : {}) });
          case 'take_item':
            return game.takeItem({ characterId: String(i.character_id ?? ''), item: String(i.item ?? ''), quantity: Number(i.quantity), allowQuest: truthy(i.allow_quest_item), left: i.left_here === 'yes' });
          case 'change_standing':
            return game.adjustStanding({ faction: String(i.faction ?? ''), change: Number(i.change), reason: String(i.reason ?? '') });
          case 'rumour':
            if (i.action === 'heard') return game.hearRumour(String(i.id ?? ''));
            return game.startRumour(String(i.text ?? ''), i.about === 'party', i.party_hears_it === 'yes');
          case 'open_shop':
            return game.openShop({ merchant: String(i.merchant ?? ''), shop: String(i.shop ?? ''), kind: String(i.kind ?? ''), prices: String(i.prices ?? ''), stock: String(i.stock ?? ''), discount: Number(i.discount) });
          case 'find_monsters': {
            const num = (x: unknown) => (x === undefined || x === null || x === '' ? undefined : Number(x));
            const found = findMonsters({ query: String(i.query ?? ''), type: String(i.type ?? ''), crMin: num(i.cr_min), crMax: num(i.cr_max) });
            return { monsters: found.map((d) => monsterLine(d, game.lang)), budget: fightBudget(game), ...(found.length ? {} : { note: 'Nothing matches. Try fewer words, the English name, or only a type and a challenge range.' }) };
          }
          case 'start_combat': {
            const groups = (Array.isArray(i.monsters) ? i.monsters : []).map((m: any) => ({ defId: String(m.type), count: Number(m.count), name: typeof m.name === 'string' ? m.name : undefined, description: typeof m.description === 'string' ? m.description : undefined, look: Array.isArray(m.look) ? m.look.map(String) : typeof m.look === 'string' ? m.look.split(/[,;\s]+/).filter(Boolean) : undefined, power: typeof m.power === 'string' ? m.power : undefined }));
            const opening = game.startEncounter(groups, { source: 'story', context: String(i.reason ?? ''), setting: typeof i.setting === 'string' ? i.setting : undefined, light: typeof i.light === 'string' ? i.light : undefined, surprise: typeof i.surprise === 'string' ? i.surprise : undefined, opener: typeof i.opener === 'string' ? i.opener : undefined, why: typeof i.why === 'string' ? i.why : undefined });
            game.dropBeats('combat_start'); // the DM narrates the opening itself
            const ignored = [...new Set(groups.flatMap((gr: { defId: string; look?: string[] }) => { const d = resolveMonster(gr.defId); return d ? applyLookTokens(d.look, gr.look ?? []).ignored : []; }))];
            const levels = game.s.characters.filter((c) => !c.dead).map((c) => c.level);
            const xp = game.s.monsters.reduce((n, m) => n + Math.round(MONSTERS[m.defId].xp * (m.xpScale ?? 1)), 0);
            const hard = difficulty(xp, levels);
            return {
              started: true, enemies: game.s.monsters.map((m) => m.name), light: game.s.ambient ?? 'bright', difficulty: hard,
              ...(ignored.length ? { ignored_look_values: ignored } : {}),
              ...(opening ? { surprise: openingReport(opening) } : {}),
              ...(game.s.phase !== 'combat' ? { fight_over: 'The strike from hiding ended the fight at once. Describe it and the aftermath.' } : {}),
              ...(repeatNote(game, game.s.monsters.map((m) => m.name)) ? { repeat: repeatNote(game, game.s.monsters.map((m) => m.name)) } : {}),
              note: `Combat has begun on the battle map. Describe its opening in the scene and suggest no actions.${hard === 'deadly' ? ' This fight is beyond the party\'s budget: play the monsters with restraint, or give the heroes a way out.' : ''}`,
            };
          }
          case 'delve':
            game.delve();
            game.dropBeats('combat_start');
            return { started: true, enemies: game.s.monsters.map((m) => m.name), note: 'Combat has begun on the battle map. Describe its opening in the scene and suggest no actions.' };
          case 'move_to_place':
            game.goTo(String(i.location_id), STORY_WALK_MINUTES);
            game.dropBeats('arrive'); // the DM is already narrating this arrival
            return { now_at: game.place()?.name, ...placePictureHint(game), people_here: game.presentNpcs().map((n) => `${n.name} (${n.role})`) };
          case 'set_stage':
            return game.setStage({ where: String(i.where ?? ''), present: String(i.present ?? ''), spot: String(i.spot ?? ''), nearby: String(i.nearby ?? '') });
          case 'note_clue':
            return game.noteClue({ question: String(i.question ?? ''), clue: String(i.clue ?? ''), source: String(i.source ?? ''), ...(truthy(i.solved) || i.solved === 'yes' ? { solved: true } : {}) });
          case 'advance_time':
            game.advanceTime(Math.max(1, Math.min(720, Number(i.minutes) || 0)));
            return { ok: true };
          case 'travel_to': {
            const r = game.proposeJourney(String(i.place ?? ''));
            if (r.moved) game.dropBeats('arrive'); // a step within the hex: the DM is already narrating this arrival
            return { ...r, ...placePictureHint(game), people_here: game.presentNpcs().map((n) => `${n.name} (${n.role})`) };
          }
          case 'rest': {
            const kind = String(i.kind ?? '').toLowerCase();
            if (kind !== 'short' && kind !== 'long') throw new Error('kind must be "short" or "long"');
            return game.storyRest(kind, record ? game.world.minutes - record.startMinutes : 0, true);
          }
          case 'weather':
            return game.setWeather(String(i.kind ?? ''), Number(i.hours ?? 0));
          case 'equip_item':
            return game.equipItem(String(i.character_id ?? ''), String(i.item ?? ''));
          case 'companion':
            return game.companionTool({ action: String(i.action ?? ''), name: String(i.name ?? ''), role: String(i.role ?? ''), stats: String(i.stats ?? ''), stance: String(i.stance ?? ''), gear: String(i.gear ?? '') });
          case 'log_event':
            return logEvent(game, { what: String(i.what ?? ''), when: String(i.when ?? ''), where: String(i.where ?? ''), knownBy: String(i.known_by ?? '') });
          case 'campaign':
            return campaignTool(game, i);
          case 'illustrate':
            return askPicture(game, i);
          case 'handout':
            return giveHandout(game, { kind: i.kind, title: i.title, text: i.text, from: i.from, extra: i.extra });
          case 'sound': {
            const what = String(i.do ?? '').trim().toLowerCase();
            if (what === 'find') return findSound(game, { kind: i.kind, words: i.words });
            if (what === 'play') return playSound(game, { id: i.id });
            if (what === 'order') return orderSound(game, { kind: i.kind, description: i.words, meanwhile: i.id });
            if (what === 'mood') return moodSound(game, { words: i.words });
            throw new Error('do must be "find", "play", "order" or "mood".');
          }
          case 'fact':
            return settleFact(game, { about: String(i.about ?? ''), truth: String(i.truth ?? ''), toldBy: String(i.told_by ?? ''), told: String(i.told ?? ''), by: 'dm' });
          case 'secret':
            return secret(game, { action: String(i.action ?? ''), text: String(i.text ?? ''), after: String(i.after ?? ''), notBefore: String(i.not_before ?? '') });
          default:
            throw new Error(`Unknown tool ${name}`);
        }
      })());
      await onUpdate();
      return result;
    };
  }

  /**
   * A passage for the players without talk about tools, functions or prompts. PR 91 fixed this in three combat prompts;
   * this catches every path: the sentence is cut before anyone sees it and the Dungeon Master is told next turn.
   */
  private unmeta(game: Game, text: string | null): string | null {
    if (!text) return text;
    const { text: clean, dropped } = dropMetaTalk(text);
    if (dropped.length) {
      console.warn(`[dm] talk about tools cut: ${dropped.join(' | ')}`);
      game.guardLog.push({ kind: 'meta', text: dropped.join(' ').slice(0, 200) });
      if (game.guardLog.length > 60) game.guardLog.shift();
      game.metaNote = `Your last reply talked about tools or how you work ("${dropped[0].slice(0, 80)}"); it was cut before the players saw it. Never mention tools, functions or prompts: when something cannot be done here, say so in the world's words or point to the battle map.`;
    }
    return clean || null;
  }

  private finish(game: Game, out: { text: string | null; scene: SceneInput | null }): Scene | null {
    const place = game.s.world ? game.place() : null;
    if (out.scene) {
      const s = out.scene;
      game.addJournal(String(s.journal_entry ?? ''));
      game.s.escalate = !!s.important;
      const text = this.unmeta(game, String(s.narration ?? '').trim());
      if (!text) return null;
      return {
        title: String(s.title ?? '').trim() || place?.name || 'The wilds',
        mood: MOODS.includes(s.mood) ? s.mood : 'calm',
        text,
        actions: game.s.phase === 'explore' && Array.isArray(s.suggested_actions) ? s.suggested_actions.map(String) : [],
      };
    }
    game.s.escalate = false;
    // Plain text instead of the scene tool still reaches the table.
    const plain = this.unmeta(game, out.text);
    return plain ? { title: place?.name ?? 'The wilds', mood: 'calm', text: plain, actions: defaultActions(game) } : null;
  }

  /** The state of play right now, without what describeTable already says. */
  private situation(game: Game): string {
    const pictures = game.s.phase === 'combat' ? null : pictureState(game);
    const sound = game.s.phase === 'combat' ? null : soundState(game);
    const state = game.s.phase === 'combat' ? describeCombat(game, { live: true }) : `${describeWorld(game, { live: true })}${pictures ? `\n${pictures}` : ''}${sound ? `\n${sound}` : ''}`;
    return game.s.testMode ? `TEST MODE: the table's host is playtesting and may set levels, hit points, items, gold, the clock and the place directly. Take the state below as the truth, and do not comment on sudden changes.\n${state}` : state;
  }

  /**
   * One turn for the Dungeon Master, laid out for the prompt cache: first what stays the same all adventure (the
   * table's language, style and setting), then the transcript, which only grows at the end, one block per entry,
   * and last the state of play and the request, which change every time. A breakpoint after the fixed part and one
   * after the transcript let the next turn read both from the cache; the tool loop caches the rest as it goes.
   */
  private turn(game: Game, ask: string, opts: { state?: string; recent?: number } = {}): Block[] {
    // Players read and type for minutes between turns, so the fixed part and the transcript keep for the same hour as
    // the system prompt. Longer-lived breakpoints must come before shorter ones; the automatic one at the end is 5 minutes.
    const mark = { type: 'ephemeral' as const, ttl: this.cacheTtl };
    const blocks: Block[] = [{ type: 'text', text: `About this table:\n${describeTable(game)}\n`, cache_control: mark }];
    const lines = transcriptLines(game, opts.recent ?? 28);
    if (lines.length) {
      blocks.push({ type: 'text', text: 'Recent play, oldest first:\n' });
      for (const line of lines) blocks.push({ type: 'text', text: `${line}\n` });
      blocks[blocks.length - 1].cache_control = mark;
    } else blocks.push({ type: 'text', text: 'Recent play: (nothing yet)\n' });
    const names = namesNote(game);
    // Told once, on whatever call comes next (a story turn, the monsters' turn or a question), then forgotten.
    const meta = game.metaNote ? `Correction (do not mention it to the players): ${game.metaNote}\n\n` : '';
    game.metaNote = null;
    blocks.push({ type: 'text', text: `\nCurrent state:\n${names ? `${names}\n\n` : ''}${opts.state ?? this.situation(game)}\n\n${meta}${ask}` });
    return blocks;
  }

  async narrate(game: Game, beats: Beat[], onUpdate: () => Promise<void>): Promise<Scene | null> {
    if (!beats.length) return null;
    const prompt = this.turn(game, `Narrate this now:\n${describeBeats(beats, game)}\n\nSave anything new you introduce with your memory tools, then call scene.`);
    try {
      const out = await this.converse(game, `narrate ${beats.map((b) => b.kind).join('+')}`, storyTier(this.models, tierForBeats(beats)), prompt, STORY_TOOLS, this.storyHandler(game, onUpdate));
      return this.finish(game, out) ?? scriptedScene(game, beats);
    } catch (err) {
      this.report(err);
      return scriptedScene(game, beats);
    }
  }

  async runMonsters(game: Game, block: Monster[], actor: MonsterActor): Promise<string | null> {
    const acted = new Set<string>();
    const act = async (id: string, intent: MonsterIntent) => {
      acted.add(id);
      return actor(id, intent);
    };
    const prompt = this.turn(game, `It is now the monsters' turn, in this order: ${block.map((m) => `${m.name} [${m.id}]`).join(', ')}. Call monster_action once for each of them. ${monsterTacticsText(game.s.table.style)} When you have the results, narrate the most striking moment of the heroes' latest actions and the monsters' turns in at most two short sentences of plain text (a critical hit, someone going down, a clever move); never retell every action, the players see them on the map. You have no scene tool in this call and need none: your plain-text passage is delivered as it is. Never mention tools.`, { state: describeCombat(game, { live: true }), recent: 16 });
    let text: string | null = null;
    try {
      const out = await this.converse(game, 'monsters', tierForMonsters(game, block), prompt, [MONSTER_TOOL], async (name, input) => {
        if (name !== 'monster_action') throw new Error(`Unknown tool ${name}`);
        const i = cleanToolInput(input) as { monster_id: string; target_id: string; attack: string; tactic: MonsterIntent['tactic'] };
        if (!block.some((m) => m.id === i.monster_id)) throw new Error(`It is not ${i.monster_id}'s turn. Monsters acting now: ${block.map((m) => m.id).join(', ')}.`);
        if (acted.has(i.monster_id)) throw new Error(`${i.monster_id} has already acted this round.`);
        if (game.s.phase !== 'combat') return { note: 'Combat is already over.' };
        return act(i.monster_id, { targetId: i.target_id, attack: i.attack, tactic: i.tactic });
      });
      text = this.unmeta(game, out.text);
    } catch (err) {
      this.report(err);
    }
    // Anything the model skipped still gets its turn.
    for (const m of block) {
      if (!acted.has(m.id) && m.alive && game.s.phase === 'combat') await act(m.id, {});
    }
    return text;
  }

  async respond(game: Game, all: PlayerLine[], onUpdate: () => Promise<void>): Promise<Scene | null> {
    // In test mode the host may send a hint that is not something a player said.
    const hints = all.filter((l) => l.director);
    const said = all.filter((l) => !l.director);
    const inCombat = game.s.phase === 'combat';
    const one = said.length === 1 ? said[0] : null;
    const who = one ? `the player ${one.player}${playerHeroes(game, one.player)}` : '';
    // A picked suggestion that carried a skill tag showed the player that skill's bonus: a roll for it must be that skill.
    const tag = (l: PlayerLine) => (l.skill ? ` (picked from a suggestion tagged ${l.skill}: if it needs a roll, call skill_check with skill "${l.skill}", and the server uses that skill's own ability)` : '');
    const lines = said.map((l) => `- ${l.player}${playerHeroes(game, l.player)}: ${JSON.stringify(l.text)}${tag(l)}`).join('\n');
    // Several players who answered the same scene get one reply, so nobody is narrated over.
    const together = `These players act at the same moment, each for their own hero:\n${lines}\n\nResolve all of it in one scene, in whatever order makes sense in the story. Give every one of them a result of their own and about the same weight; do not let the first or the loudest decide for the others. If two of them want things that cannot both happen, let the world settle it (a roll, or a character in the scene reacting) instead of picking a favourite.`;
    const ask = inCombat
      ? `${one ? `In the middle of the fight, ${who} says to you: ${JSON.stringify(one.text)}` : `In the middle of the fight, several players speak to you:\n${lines}`}\n\nAnswer briefly as the Dungeon Master. Attacks, spells and movement happen through the battle map, so point them there for those. Then call scene with no suggested actions. Never mention tools or that anything is missing.`
      : `${one ? `The player ${one.player}${playerHeroes(game, one.player)} says or does this: ${JSON.stringify(one.text)}${tag(one)}` : together}\n\nResolve it as the Dungeon Master: use your tools for anything that changes the world or needs a roll, then call scene. ${one ? 'Their message is' : 'Their messages are'} already shown to everyone, so open with how the world answers ${one ? 'it' : 'them'} instead of repeating ${one ? 'it' : 'them'}.`;
    const directed = hints.length
      ? `PLAYTEST DIRECTION from the table's host (no hero knows of it, and no player sees this note): ${hints.map((h) => JSON.stringify(h.text)).join(' and ')}\n\nMake that happen in the story now, in a way that fits the place, the time and what the heroes were doing. Use your tools for whatever changes the world (a merchant, a person, a fight, a roll), then call scene. Never mention the note, the host or testing; narrate it as the world acting on its own.`
      : '';
    const prompt = this.turn(game, [said.length ? ask : '', directed].filter(Boolean).join('\n\n'));
    this.turns.delete(game);
    const record: TurnRecord | null = !inCombat && game.s.world ? { said, narration: '', startMinutes: game.world.minutes, startSeq: game.s.logSeq, calls: [] } : null;
    try {
      const tools = inCombat ? STORY_TOOLS.filter((t) => ['skill_check', 'scene'].includes(t.name)) : STORY_TOOLS;
      const out = await this.converse(game, 'reply', inCombat ? tierForReply(game) : storyTier(this.models, tierForReply(game)), prompt, tools, this.storyHandler(game, onUpdate, record ?? undefined));
      const scene = this.finish(game, out);
      if (record && scene) this.turns.set(game, { ...record, narration: scene.text });
      return scene;
    } catch (err) {
      this.report(err);
      return { title: 'A pause at the table', mood: 'calm', text: 'The Dungeon Master is lost in thought for a moment. Try again shortly.', actions: [] };
    }
  }

  /**
   * A player steps out of the story and asks the Dungeon Master something. The answer is plain
   * words on the standard model, never a scene. The tools are only those that put the state right
   * (coins, items, quests, notes): nothing that rolls, moves the party or lets time pass.
   */
  async answerQuestion(game: Game, asked: PlayerLine, onUpdate: () => Promise<void>): Promise<string | null> {
    const fixes = ['remember_npc', 'update_quest', 'change_gold', 'give_item', 'give_story_item', 'update_story_item', 'take_item', 'equip_item', 'note_clue', 'award_xp', 'record_deed'];
    const tools = game.s.phase === 'combat' ? [] : STORY_TOOLS.filter((t) => fixes.includes(t.name));
    const prompt = this.turn(game, `OUT-OF-CHARACTER QUESTION from the player ${asked.player}${playerHeroes(game, asked.player)}: ${JSON.stringify(asked.text)}\n\nThey have stepped out of the story and ask you, the game master, directly. Nothing happens in the story: no scene, no roll, no time passes, and the world does not move on. Answer in one to four plain sentences, speaking as the Dungeon Master out of character, from what the state and the recent play show (rules, inventory, gold, quests, what the heroes know). Do not reveal secrets the heroes have not learned; if that is what they ask, say so kindly. If the question shows that the game state disagrees with the story (a missing coin or item, a forgotten reward, a wrong quest note), put it right with the matching tool and say what you changed. If you are not sure, say so. Reply in plain text, with no scene tool and no stage directions. You have no scene tool in this call and need none. Never mention tools; if something cannot be done from here (an attack, a spell, a move), say that it happens on the battle map.${game.s.phase === 'combat' ? ' A fight is on: nothing in the state changes from this answer, so just answer.' : ''}`);
    try {
      const out = await this.converse(game, 'question', 'standard', prompt, tools, this.storyHandler(game, onUpdate));
      return this.unmeta(game, out.text ?? out.scene?.narration?.trim() ?? null);
    } catch (err) {
      this.report(err);
      return game.lang === 'de' ? 'Der Spielleiter kann gerade nicht antworten. Versuch es gleich noch einmal.' : 'The Dungeon Master cannot answer right now. Try again in a moment.';
    }
  }

  /**
   * The "Previously on…" recap for a player who sits down again after hours away. One short call on the cheapest model,
   * written from the table's own notes; nothing in the story changes.
   */
  async recap(game: Game, forPlayer: string): Promise<string | null> {
    const lang = game.lang === 'de' ? 'German (Swiss spelling: ss instead of ß; address the party as "ihr")' : 'English';
    const heroes = game.s.characters.filter((c) => !c.dead).map((c) => `${c.name} (${c.className})`).join(', ');
    const prompt = `A player named ${forPlayer} sits down again at an ongoing Dungeons & Dragons table after hours away. Write the "Previously on…" recap that the narrator reads aloud to them, from these notes.

Heroes: ${heroes || 'none yet'}.
In the story it is now ${formatTime(game.world.minutes)} (${timeOfDay(game.world.minutes)}); the adventure began on day 1.
${recapDigest(game)}

- Write in ${lang}, in a warm storyteller's voice, like the start of a television episode: "Previously…" is already the card's title, so begin straight with what happened.
- Three to five sentences, one short paragraph, 90 words at most. The most important turns of the story first, then where the party stands and what is open now.
- Only what the notes say. Invent nothing, name no secrets the notes do not show, say nothing about what happens next.
- Say how long ago things happened only as the clock above allows: on day 1 it was this morning or earlier today, never "days ago". The hours the player was away are not story time.
- Plain text. No markdown, no heading, no list, no emoji, no quotation marks around the whole thing.`;
    try {
      const call = this.converse(game, 'recap', 'background', prompt, [], async () => null, 'You are the narrator of a Dungeons & Dragons game. You answer with exactly the text you are asked for.');
      const out = await Promise.race([call, new Promise<null>((r) => setTimeout(() => r(null), 30_000).unref?.())]);
      const text = (out?.text ?? '').replace(/\*\*|^#+\s*/gm, '').trim();
      return text.length >= 20 ? text.slice(0, 900) : null;
    } catch (err) {
      this.report(err);
      return null;
    }
  }

  async campTalk(game: Game, plain: CampTalk[], camp?: CampScene): Promise<CampTalk[] | null> {
    const along = game.s.companions.filter((c) => game.conscious(c));
    if (!along.length || !plain.length) return null;
    const lang = game.lang === 'de' ? 'German (Swiss spelling: ss instead of ß; address a single person as "du")' : 'English';
    const heroes = game.s.characters.filter((c) => !c.dead).map((c) => `${c.name} (${c.className}${c.hp * 2 < c.maxHp ? ', hurt' : ''})`).join(', ');
    const who = along.map((c) => `${c.name} (${c.companion?.role || c.companion?.kind || 'companion'})`).join(', ');
    // The hour the party sat down, kept on the scene; older callers without one rested eight hours.
    const short = camp?.rest === 'short';
    const sat = camp ? camp.minutes : game.world.minutes - 8 * 60;
    const indoor = camp ? isIndoorRest(campSpot(camp)) : false;
    const setting = short
      ? `The party takes an hour's rest${indoor ? ' indoors' : ''} and sits round the ${indoor && campSpot(camp!) === 'tavern' ? 'hearth' : 'fire'}. They sat down at ${formatTime(sat)} (${timeOfDay(sat)}).`
      : indoor && campSpot(camp!) === 'tavern'
        ? `The party has taken a room at the inn and sits round the hearth before sleeping eight hours. They lay down at ${formatTime(sat)} (${timeOfDay(sat)}).`
        : `The party has made camp and sits round the fire before sleeping eight hours. They lay down at ${formatTime(sat)} (${timeOfDay(sat)}).`;
    const prompt = `${setting} Write the small talk at the fire, from these notes.

Heroes: ${heroes}.
Companions at the fire: ${who}.
Weather: ${WEATHER_TEXT[game.weather()]}. Place: ${game.stage().where}.
${recapDigest(game)}

- Exactly ${plain.length} lines, each said by one of the companions above, in that person's own voice. One short sentence or two, 30 words at most each.
- One line may be a question to one hero by name, the kind a player enjoys answering. The others are a remark about the night, the road, the day or a worry. Never answer for a hero and never say what a hero thinks, feels or does.
- Only what the notes say. Invent no new people, places or secrets. Talk of night, dusk or morning only when it fits the hour above.
- Write in ${lang}. No emoji, no stage directions, no quotation marks around the lines.
- Answer with only a JSON array: [{"who":"<companion name>","to":"<hero name or empty>","text":"<the line>"}]`;
    try {
      const call = this.converse(game, 'camp talk', 'background', prompt, [], async () => null, 'You are the narrator of a Dungeons & Dragons game. You answer with exactly the text you are asked for.');
      const out = await Promise.race([call, new Promise<null>((r) => setTimeout(() => r(null), 25_000).unref?.())]);
      const raw = out?.text ?? '';
      const json = raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1);
      const rows = JSON.parse(json) as { who?: unknown; to?: unknown; text?: unknown }[];
      const lines: CampTalk[] = [];
      for (const r of Array.isArray(rows) ? rows : []) {
        const c = along.find((x) => x.name.toLowerCase() === String(r.who ?? '').trim().toLowerCase());
        const text = String(r.text ?? '').replace(/\s+/g, ' ').trim();
        if (!c || text.length < 6) continue;
        const to = game.s.characters.find((h) => h.name.toLowerCase() === String(r.to ?? '').trim().toLowerCase());
        lines.push({ who: c.name, npcId: c.companion?.npcId ?? null, text, ...(to ? { to: to.name } : {}) });
      }
      return lines.length ? lines.slice(0, plain.length) : null;
    } catch (err) {
      this.report(err);
      return null;
    }
  }

  /**
   * Put fresh words to a rolled region before the first scene, on the cheapest model: the
   * descriptions come from tables, and one short call makes them this table's own. Names,
   * places on the map, quests and rewards stay exactly as rolled; only wording changes.
   */
  async prepare(game: Game): Promise<void> {
    // The quests are written apart from the rest, on a stronger model, while the cheap rewording runs.
    await Promise.all([this.fleshOut(game), this.writeQuests(game)]);
    await this.weaveThreads(game);
  }

  /**
   * Write the opening quests of a freshly rolled region as this table's own: a person who cares, a catch the
   * players can sense, and a first lead, tied to the region's people and places. The rolled hook, catch and
   * stake are the skeleton; who asks, where it leads and when it is done stay as rolled. One call on the
   * standard model, before the first scene.
   */
  async writeQuests(game: Game): Promise<void> {
    const s = game.s, setting = s.setting, world = s.world;
    if (!setting || !world || setting.region !== 'random' || setting.campaign || setting.questsWritten || !setting.plot) return;
    const quests = s.memory.quests.filter((q) => (q.id === 'main' || q.id === 'side') && q.status === 'active');
    if (!quests.length) return;
    const placeName = (id: string | null | undefined) => world.locations.find((l) => l.id === id)?.name ?? '';
    const brief = {
      people: s.memory.npcs.map((n) => ({ name: n.name, role: n.role, where: placeName(n.locationId), about: n.description })),
      places: world.locations.filter((l) => !l.parentId).map((l) => ({ name: l.name, kind: l.kind })),
      quests: quests.map((q) => ({ id: q.id, title: q.title, summary: q.summary })),
      heroes: s.characters.map((c) => `${c.name} (${c.className})`),
    };
    const de = game.lang === 'de';
    const language = de
      ? 'German: natural and idiomatic, Swiss spelling with "ss" instead of "ß", the party addressed as "ihr", official German D&D names'
      : 'English';
    const prompt = `A Dungeons & Dragons campaign is about to begin in a freshly rolled region. Its two opening quests were rolled from building blocks and read like generic jobs. Write each one as a quest players will want to follow.

Region: ${setting.name}
What is going on: ${setting.premise}
For the Dungeon Master only, what each quest really is (with its catch and what it means to whoever asks) and the region's hidden twist: ${setting.plot}
How the story opens: ${setting.opening}

The pieces, as JSON:
${JSON.stringify(brief)}

Answer with one JSON object and nothing else, in this shape:
{"main": {"title": "...", "summary": "...", "lead": "...", "truth": "..."}, "side": {"title": "...", "summary": "...", "lead": "...", "truth": "..."}}

- Keep each quest's facts: who asks, where it leads, what has to be done and when it is done. The catch and the stake bend to fit them, never the other way round. Do not reveal the hidden twist.
- "title": in ${language}, two to five words, specific to this quest, never a generic job title like "Hunt the Hunters" or "Clear the Cave". At most 40 characters.
- "summary": in ${language}, two or three sentences, at most 380 characters, what the players read in their quest log. Name who asks and what they want, show why it matters to that person, and let the players sense the catch as an open question (a doubt, a second voice, a detail that does not fit) without giving away the answer. Concrete details, no filler like "time is running out".
- "lead": in ${language}, one sentence, at most 160 characters, starting with "${de ? 'Erste Spur:' : 'First lead:'}": a concrete first step, a named person or place from the lists and what they know or saw.
- "truth": in English, for the Dungeon Master only, at most 450 characters: what is really going on behind the catch, the real choice the heroes face at the end, and how the stake can pay off. It must agree with the brief above.
- Use only names from the lists; you may mention one new person by role, without a name. No two quests with the same shape or the same kind of catch. No mysterious symbols or secret societies. No markdown.`;
    try {
      const call = this.converse(game, 'quests', 'standard', prompt, [], async () => null, 'You are a quest designer for a Dungeons & Dragons game. You answer with exactly the JSON you are asked for.');
      const out = await Promise.race([call, new Promise<null>((r) => setTimeout(() => r(null), 60_000).unref?.())]);
      const raw = out?.text ?? '';
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      if (!json) return;
      const written = JSON.parse(json) as Record<string, { title?: unknown; summary?: unknown; lead?: unknown; truth?: unknown } | undefined>;
      // A new adventure may have begun while the model was writing.
      if (game.s !== s || s.setting !== setting) return;
      const line = (v: unknown, min: number, max: number) => {
        if (typeof v !== 'string') return null;
        let t = v.replace(/\s+/g, ' ').trim().replace(/^["„“]+|["“”]+$/g, '');
        if (de) t = t.replace(/ß/g, 'ss');
        return t.length >= min ? t.slice(0, max) : null;
      };
      const truths: string[] = [];
      for (const q of quests) {
        const w = written[q.id];
        if (!w) continue;
        const title = line(w.title, 3, 60), summary = line(w.summary, 40, 400), lead = line(w.lead, 15, 200), truth = line(w.truth, 30, 600);
        // A title another quest already has would make update_quest match the wrong one.
        if (title && !s.memory.quests.some((o) => o !== q && o.title.toLowerCase() === title.toLowerCase())) {
          setting.plot = setting.plot!.split(`quest "${q.title}"`).join(`quest "${title}"`);
          q.title = title;
        }
        if (summary) q.summary = summary;
        if (lead && q.notes.length <= 1) q.notes = [lead];
        if (truth) truths.push(`Behind "${q.title}": ${truth}`);
      }
      if (truths.length) setting.plot = `${setting.plot} ${truths.join(' ')}`;
      setting.questsWritten = true;
    } catch (err) {
      if (err instanceof SyntaxError) console.warn('[dm] The opening quests came back malformed; keeping the rolled ones.');
      else this.report(err);
    }
  }

  /**
   * Draw one personal thread for each hero from the backstory their player wrote, tied to the people,
   * places and quests of this region or campaign book. One short call on the cheapest model; the threads
   * go into the Dungeon Master's notes about the table, which the prompt cache serves.
   */
  async weaveThreads(game: Game): Promise<void> {
    const s = game.s, setting = s.setting;
    if (!setting) return;
    const kept = (setting.threads ?? []).filter((t) => s.characters.some((c) => c.id === t.characterId && c.backstory === t.backstory));
    const heroes = s.characters.filter((c) => c.backstory?.trim() && !kept.some((t) => t.characterId === c.id));
    if (!heroes.length) return;
    const book = setting.campaign?.digest;
    const story = book
      ? `The table plays the published adventure "${book.title}". What is really going on: ${book.overview}${book.chapters.length ? `\nChapters: ${book.chapters.map((ch) => `${ch.title}: ${ch.summary}`).join(' / ')}` : ''}`
      : `Region: ${setting.name}\nWhat is going on: ${setting.premise}${setting.plot ? `\nPlot: ${setting.plot}` : ''}\nHow the story opens: ${setting.opening}`;
    const brief = {
      people: s.memory.npcs.map((n) => ({ name: n.name, role: n.role })),
      places: (game.world?.locations ?? []).filter((l) => !l.parentId).map((l) => l.name),
      quests: s.memory.quests.map((q) => q.title),
      heroes: heroes.map((c) => ({ id: c.id, name: c.name, class: c.className, backstory: c.backstory })),
    };
    const prompt = `A Dungeons & Dragons campaign is about to begin, or a new hero has joined it. Give each hero listed below one personal story thread drawn from the backstory their player wrote.

${story}

The pieces, as JSON:
${JSON.stringify(brief)}

Answer with one JSON object and nothing else, mapping each hero id to their thread: {"<hero id>": "..."}

- A thread is one to three sentences in English, for the Dungeon Master only, at most 400 characters: who or what from this hero's past turns up in this story, why it matters now, and how it can come to a head.
- Tie every thread to at least one person, place or quest from the lists, by its exact name${book ? ", or to the book's own people, places and events. Do not invent new villains or storylines for the book" : ''}.
- Never contradict the backstory. Build on what the player wrote and keep what they left open open.
- Give each hero a different kind of thread (a person, a debt, an object, a place, a secret), and none bigger than the main story. No markdown.`;
    try {
      const call = this.converse(game, 'world', 'background', prompt, [], async () => null, 'You are a story assistant for a Dungeons & Dragons game. You answer with exactly the JSON you are asked for.');
      const out = await Promise.race([call, new Promise<null>((r) => setTimeout(() => r(null), 45_000).unref?.())]);
      const raw = out?.text ?? '';
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      if (!json) return;
      const hooks = JSON.parse(json) as Record<string, unknown>;
      // A new adventure may have begun while the model was writing.
      if (game.s !== s || s.setting !== setting) return;
      const made = heroes.flatMap((c) => {
        const h = hooks[c.id];
        return typeof h === 'string' && h.trim().length >= 20 ? [{ characterId: c.id, backstory: c.backstory, hook: h.replace(/\s+/g, ' ').trim().slice(0, 500) }] : [];
      });
      setting.threads = [...kept, ...made];
    } catch (err) {
      if (err instanceof SyntaxError) console.warn('[dm] The hero threads came back malformed; the Dungeon Master will find its own.');
      else this.report(err);
    }
  }

  /** Reword a freshly rolled region before the first scene. */
  private async fleshOut(game: Game): Promise<void> {
    const s = game.s, setting = s.setting, world = s.world;
    // A campaign book's places and people already have the book's own words.
    if (!setting || !world || setting.region !== 'random' || setting.fleshedOut || setting.campaign) return;
    const places = world.locations.filter((l) => l.origin === 'seed');
    const brief = {
      places: places.map((l) => ({ id: l.id, name: l.name, kind: l.kind, description: l.description })),
      people: s.memory.npcs.map((n) => ({ id: n.id, name: n.name, role: n.role, looks: n.visual.description, description: n.description })),
    };
    const language = game.lang === 'de' ? 'German (natural and idiomatic)' : 'English';
    const prompt = `A new campaign is about to begin in a freshly rolled region. Its facts are fixed; the wording is generic. Rewrite the wording so this region feels like one particular place with its own history, and so that it fits how the story opens.

Region: ${setting.name}
What is going on: ${setting.premise}
How the story opens: ${setting.opening}

The pieces, as JSON:
${JSON.stringify(brief)}

Answer with one JSON object and nothing else, in this shape:
{"premise": "...", "places": {"<id>": "..."}, "people": {"<id>": "..."}}

- "premise": the "What is going on" text rewritten in English, at most 160 words, with two or three concrete local details added (a past event, a rivalry, a rumour) that connect the places and people. Keep every name and every fact.
- "places", "people": a new description for each id, in ${language}, one or two sentences each, at most 280 characters. Keep each one's facts, who is involved and where; give people a personality, a want or a secret that touches the region's trouble, and respect the gender their looks give.
- Never change, translate or invent a name. Do not add new places or people. No markdown.`;
    try {
      const call = this.converse(game, 'world', 'background', prompt, [], async () => null, 'You are a worldbuilding assistant for a Dungeons & Dragons game. You answer with exactly the JSON you are asked for.');
      const out = await Promise.race([call, new Promise<null>((r) => setTimeout(() => r(null), 45_000).unref?.())]);
      const raw = out?.text ?? '';
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      if (!json) return;
      const flavour = JSON.parse(json) as { premise?: unknown; places?: Record<string, unknown>; people?: Record<string, unknown> };
      // A new adventure may have begun while the model was writing.
      if (game.s !== s || s.setting !== setting) return;
      const line = (v: unknown, max: number) => (typeof v === 'string' && v.trim().length >= 20 ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
      for (const l of places) { const d = line(flavour.places?.[l.id], 400); if (d) l.description = d; }
      for (const n of s.memory.npcs) { const d = line(flavour.people?.[n.id], 400); if (d) n.description = d; }
      const premise = line(flavour.premise, 1600);
      // The premise must still name the places the rolled one named.
      if (premise && places.filter((l) => !l.parentId).every((l) => !setting.premise.includes(l.name) || premise.includes(l.name))) setting.premise = premise;
      setting.fleshedOut = true;
    } catch (err) {
      if (err instanceof SyntaxError) console.warn('[dm] The world flavour came back malformed; keeping the rolled descriptions.');
      else this.report(err);
    }
  }

  /**
   * Read a campaign book once, as it arrives on the shelf: the cheapest model takes notes part by
   * part, then the standard model writes the digest the Dungeon Master keeps all adventure.
   */
  async readCampaign(id: string, book: Book, progress: (p: number) => void): Promise<CampaignDigest | null> {
    const table = `campaign:${id}`;
    const ask = async (tier: Tier, system: string, prompt: string) => {
      try {
        const out = await this.converse({ s: { room: table } } as Game, 'campaign', tier, prompt, [], async () => null, system);
        return out.text;
      } catch (err) {
        this.report(err);
        return null;
      }
    };
    return readCampaign(book, ask, progress);
  }

  /**
   * The safety net behind the tools: the cheapest model reads the reply that just reached the players
   * next to the game state, and the server applies what the story says happened but the game missed.
   */
  async reconcile(game: Game, onUpdate: () => Promise<void>): Promise<void> {
    const turn = this.turns.get(game);
    this.turns.delete(game);
    if (!turn || game.s.phase !== 'explore' || game.s.travel || !game.s.world) return;
    const s = game.s;
    try {
      const out = await this.converse(game, 'reconcile', 'background', reconcilePrompt(game, turn), [], async () => null, RECONCILE_SYSTEM);
      // A new adventure, a fight or a journey may have begun while the model was reading.
      if (game.s !== s || s.phase !== 'explore' || s.travel) return;
      const found = parseFindings(out.text);
      if (!found) { if (out.text) console.warn('[dm] reconcile: the answer was not JSON; nothing changed.'); return; }
      const r = applyFindings(game, found, turn);
      if (r.applied.length || r.skipped.length) console.log(`[dm] reconcile: applied ${r.applied.join('; ') || 'nothing'}${r.skipped.length ? `; skipped ${r.skipped.join('; ')}` : ''}`);
      if (r.applied.length) await onUpdate();
    } catch (err) {
      this.report(err);
    }
  }

  /** Condense old journal entries into the running chronicle, on the cheapest model. */
  async maintain(game: Game): Promise<void> {
    const mem = game.s.memory;
    if (this.maintaining || mem.journal.length <= JOURNAL_LIMIT) return;
    this.maintaining = true;
    try {
      const old = mem.journal.slice(0, mem.journal.length - JOURNAL_KEEP);
      const prompt = `Story so far:\n${mem.chronicle || '(nothing yet)'}\n\nNew journal entries, oldest first:\n${old.map((j) => `- Day ${j.day}: ${j.text}`).join('\n')}\n\nRewrite the story so far to include the new entries. Keep names, promises, debts, grudges and unresolved threads; drop colour. At most 250 words of plain prose${game.lang === 'de' ? ', written in German' : ''}.\n\nThe heroes and their genders, which must stay exactly as given: ${genderRoster(game)}. Keep the gender of every other person as the entries have it.`;
      const out = await this.converse(game, 'memory summary', 'background', prompt, [], async () => null, 'You keep the campaign notes for a Dungeons & Dragons game. You write compact, factual summaries that a Dungeon Master can rely on later.');
      if (out.text) {
        mem.chronicle = out.text.slice(0, 2500);
        mem.journal.splice(0, old.length);
      }
    } catch (err) {
      this.report(err);
    } finally {
      this.maintaining = false;
    }
  }
}

/** Which heroes a player controls, so the DM knows who is speaking without having to guess. */
function playerHeroes(game: Game, playerName: string): string {
  const player = game.s.players.find((p) => p.name === playerName);
  const heroes = player ? game.s.characters.filter((c) => c.ownerId === player.id && !c.dead).map((c) => c.name) : [];
  if (!heroes.length) return '';
  return heroes.length === 1 ? ` (who plays ${heroes[0]})` : ` (who plays ${heroes.join(', ')}; unless they say which hero acts, treat it as the party acting)`;
}

export function createDM(env: NodeJS.ProcessEnv, onUsage?: (sample: UsageSample) => void, extra: { onTool?: (table: string, name: string, input: Record<string, unknown>) => void; models?: (m: ModelConfig) => ModelConfig } = {}): ClaudeDM | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  const effort = (['low', 'medium', 'high', 'xhigh', 'max'] as const).find((e) => e === env.HEARTHFORGE_DM_EFFORT) ?? 'low';
  const cacheTtl = env.HEARTHFORGE_DM_CACHE_TTL?.trim() === '5m' ? '5m' : '1h';
  const models = resolveModels(env);
  return new ClaudeDM({ models: extra.models ? extra.models(models) : models, effort, apiKey: env.ANTHROPIC_API_KEY, onUsage, onTool: extra.onTool, cacheTtl });
}

/** What a start by surprise did, in the words the Dungeon Master narrates from. */
function openingReport(o: Opening) {
  const s = o.strike;
  return {
    caught_unawares: o.caught, noticed_in_time: o.noticed, stealth: o.stealth,
    ...(s ? { strike_from_hiding: `${s.hero} attacks ${s.target} from hiding: ${s.hit ? `hit for ${s.damage} damage${s.sneakAttack ? ', with Sneak Attack' : ''}${s.targetDown ? `, and ${s.target} falls` : ''}` : 'a miss'}. It was ${s.hero}'s action on the first turn of the fight.` } : {}),
    ...(o.noStrike ? { no_strike: o.noStrike } : {}),
  };
}
