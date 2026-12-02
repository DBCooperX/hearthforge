// Text the Dungeon Master writes through its tools: names, notes, descriptions, facts. Written before the code
// (see "Code that reads prose" in docs/DEVELOPMENT.md). The quest cases in quests.ts are the first of these.

/** Any text field of a tool, after the debris of a mangled argument is cut and too-short leftovers are dropped. */
export interface DmTextCase { id: string; note: string; text: unknown; min: number; clean: string }
export const DM_TEXT_CASES: DmTextCase[] = [
  { id: 'dt-undefined', note: 'a missing field turned into the word undefined', text: 'undefined', min: 3, clean: '' },
  { id: 'dt-null', note: 'a missing field turned into the word null', text: 'null', min: 3, clean: '' },
  { id: 'dt-object', note: 'an object turned into text', text: '[object Object]', min: 3, clean: '' },
  { id: 'dt-npc-note-junk', note: 'NPC note that is only debris', text: '"}', min: 3, clean: '' },
  { id: 'dt-de-low-quote', note: 'German quote that closes is kept', text: '„Eisenfaust“ nennen sie ihn', min: 3, clean: '„Eisenfaust“ nennen sie ihn' },
  { id: 'dt-de-stray-close', note: 'a stray German closing quote is cut', text: 'Hat den Brief der Vögtin gesehen“', min: 3, clean: 'Hat den Brief der Vögtin gesehen' },
  { id: 'dt-de-stray-open', note: 'a stray German opening quote is cut', text: '„Der Müller lügt', min: 3, clean: 'Der Müller lügt' },
  { id: 'dt-guillemets', note: 'guillemets that close are kept', text: 'Sie sagt »nie wieder« und geht', min: 3, clean: 'Sie sagt »nie wieder« und geht' },
  { id: 'dt-curly-en', note: 'English curly quotes that close are kept', text: 'He says “the cellar is cursed”', min: 3, clean: 'He says “the cellar is cursed”' },
  { id: 'dt-curly-stray', note: 'a stray curly closing quote and brace is cut', text: 'Owes Mara 20 gold.”}', min: 3, clean: 'Owes Mara 20 gold.' },
  { id: 'dt-possessive-de', note: 'an apostrophe in a German name stays', text: "Griet's Mühle brennt", min: 3, clean: "Griet's Mühle brennt" },
  { id: 'dt-bracket', note: 'an unbalanced closing bracket is cut', text: 'Item: silver key]', min: 3, clean: 'Item: silver key' },
  { id: 'dt-name-short', note: 'a short real name passes with a low minimum', text: 'Bo', min: 2, clean: 'Bo' },
  { id: 'dt-name-symbol', note: 'a name of symbols is dropped', text: '?!', min: 2, clean: '' },
  { id: 'dt-spaces', note: 'line breaks and runs of spaces become one space', text: '  Kennt   den\nWeg  ', min: 3, clean: 'Kennt den Weg' },
];

/** A name the story gives a new person or place, and whether it is no name of the story world. */
export interface StoryNameCase { id: string; note: string; name: string; heroes: string[]; problem: 'game' | 'hero' | 'placeholder' | null }
const PARTY = ['Brann Eisenbart', 'Zarek', 'Lexe Morgentau'];
export const STORY_NAME_CASES: StoryNameCase[] = [
  { id: 'sn-plain', note: 'an ordinary new name', name: 'Mara Voss', heroes: PARTY, problem: null },
  { id: 'sn-game', note: 'the game name stays refused', name: 'Dorn Hearthforge', heroes: PARTY, problem: 'game' },
  { id: 'sn-hero-full', note: 'a hero\'s full name for an NPC', name: 'Brann Eisenbart', heroes: PARTY, problem: 'hero' },
  { id: 'sn-hero-first', note: 'a hero\'s first name for an NPC', name: 'Brann', heroes: PARTY, problem: 'hero' },
  { id: 'sn-hero-title', note: 'a title before a hero\'s first name', name: 'Hauptmann Zarek', heroes: PARTY, problem: 'hero' },
  { id: 'sn-hero-case', note: 'another case of a hero\'s name', name: 'lexe', heroes: PARTY, problem: 'hero' },
  { id: 'sn-hero-possessive', note: 'a place after a hero, possessive, is the story honouring them', name: "Brann's Rest", heroes: PARTY, problem: null },
  { id: 'sn-hero-inside-word', note: 'a hero name inside another word is fine', name: 'Brannigan', heroes: PARTY, problem: null },
  { id: 'sn-placeholder-en', note: 'a placeholder in English', name: 'Unknown', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-placeholder-de', note: 'a placeholder in German', name: 'Unbekannt', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-placeholder-npc', note: 'the word NPC', name: 'NPC', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-placeholder-nsc', note: 'the German word NSC with a number', name: 'NSC 2', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-placeholder-marks', note: 'question marks', name: '???', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-placeholder-unnamed', note: 'unnamed with a role is still a placeholder', name: 'Unnamed guard', heroes: PARTY, problem: 'placeholder' },
  { id: 'sn-nameless-description', note: 'a description is allowed (looksNameless handles it)', name: 'der hagere Fremde', heroes: PARTY, problem: null },
  { id: 'sn-unbekannte-description', note: 'an article in front: a description, not a placeholder', name: 'die Unbekannte', heroes: PARTY, problem: null },
  { id: 'sn-quoted', note: 'a nickname in quotes is a name', name: '„Eisenfaust“ Dorn', heroes: PARTY, problem: null },
  { id: 'sn-no-heroes', note: 'no party yet', name: 'Zarek', heroes: [], problem: null },
];

/** A passage the Dungeon Master sent to the table, and the sentences that talk about the machinery instead of the story. */
export interface MetaCase { id: string; note: string; text: string; dropped: string[]; known?: string }
export const META_CASES: MetaCase[] = [
  { id: 'meta-live-de', note: 'the live bug from PR 91', text: 'Der Goblin taumelt zurück. Ich muss die Szene abschliessen, aber mir fehlt das Werkzeug dafür.', dropped: ['Ich muss die Szene abschliessen, aber mir fehlt das Werkzeug dafür.'] },
  { id: 'meta-en-tool', note: 'English, missing tool', text: 'The orc roars. I don\'t have the scene tool available here, so I will narrate in plain text.', dropped: ['I don\'t have the scene tool available here, so I will narrate in plain text.'] },
  { id: 'meta-tool-name', note: 'a tool name with an underscore', text: 'Mara nods. (Calling skill_check for Brann.) She waits.', dropped: ['(Calling skill_check for Brann.)'] },
  { id: 'meta-function', note: 'function call talk', text: 'The door creaks open. I cannot call that function in this situation.', dropped: ['I cannot call that function in this situation.'] },
  { id: 'meta-ai', note: 'as an AI', text: 'As an AI, I can\'t decide that for you. The road forks ahead.', dropped: ['As an AI, I can\'t decide that for you.'] },
  { id: 'meta-de-funktion', note: 'German, function not available', text: 'Die Wache hebt die Hand. Diese Funktion steht mir hier nicht zur Verfügung.', dropped: ['Diese Funktion steht mir hier nicht zur Verfügung.'] },
  { id: 'meta-system-prompt', note: 'the system prompt', text: 'Laut meinem Systemprompt darf ich das nicht. Der Wind heult.', dropped: ['Laut meinem Systemprompt darf ich das nicht.'] },
  { id: 'world-tools-de', note: 'a smith\'s tools are part of the world', text: 'Dorn legt sein Werkzeug beiseite. „Mir fehlt das Werkzeug für so feine Arbeit“, brummt er.', dropped: [] },
  { id: 'world-thieves-tools', note: 'thieves\' tools are part of the world', text: 'Lexe pulls out her thieves\' tools. Without the right tools, the lock will not open.', dropped: [] },
  { id: 'world-function', note: 'the function of a machine in the world', text: 'Die Funktion des Mühlrads ist klar: es treibt die Pumpe.', dropped: [] },
  { id: 'world-ai-word', note: 'an NPC called Ai', text: 'Ai, the fisher girl, waves from the jetty.', dropped: [] },
  { id: 'meta-ooc-battle-map', note: 'pointing to the battle map is fine', text: 'Angriffe laufen über die Kampfkarte. Wähle dort dein Ziel.', dropped: [] },
  { id: 'meta-plain', note: 'plain story', text: 'Rain drums on the roof of the Gilded Goose.', dropped: [] },
];
