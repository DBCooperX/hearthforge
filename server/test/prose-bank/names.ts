// Names of the people of a story: which names a person is known by, and which names are everyday words.
export interface CastCase { id: string; note: string; people: string[]; names: Record<string, string[]> }
export const CAST_CASES: CastCase[] = [
  { id: 'cast-first-unique', note: 'a unique first name is a short name too', people: ['Mara Voss', 'Griet'], names: { 'Mara Voss': ['Mara Voss', 'Mara'], Griet: ['Griet'] } },
  { id: 'cast-first-shared', note: 'two people share a first name: only the full names work', people: ['Mara Voss', 'Mara Keller'], names: { 'Mara Voss': ['Mara Voss'], 'Mara Keller': ['Mara Keller'] } },
  { id: 'cast-title', note: 'a title is not a first name', people: ['Hauptmann Tolland', 'Frau Keller'], names: { 'Hauptmann Tolland': ['Hauptmann Tolland', 'Hauptmann'], 'Frau Keller': ['Frau Keller'] }, },
  { id: 'cast-the', note: '"The" or "Old" in front is not a first name', people: ['The Pale Lady', 'Old Pell'], names: { 'The Pale Lady': ['The Pale Lady'], 'Old Pell': ['Old Pell'] }, },
  { id: 'cast-short-first', note: 'a very short first name is not used alone', people: ['Al Brandt'], names: { 'Al Brandt': ['Al Brandt'] } },
  { id: 'cast-sir', note: 'honorifics', people: ['Sir Aldric', 'Herr Weber'], names: { 'Sir Aldric': ['Sir Aldric'], 'Herr Weber': ['Herr Weber'] } },
];

/** Names that say nothing about a story ("Tavern", "Old Mill") must not reach an avoid list. */
export interface CommonCase { id: string; name: string; common: boolean }
export const COMMON_CASES: CommonCase[] = [
  { id: 'com-tavern', name: 'Tavern', common: true },
  { id: 'com-old-mill', name: 'The Old Mill', common: true },
  { id: 'com-goblins', name: 'Goblins', common: true },
  { id: 'com-pell', name: 'Old Pell', common: false },
  { id: 'com-sunken-bell', name: 'The Sunken Bell', common: false },
  { id: 'com-silver-inn', name: 'Silver Inn', common: true },
  { id: 'com-emberfall', name: 'Emberfall', common: false },
  { id: 'com-mixed', name: 'Black Hartwin', common: false },
  { id: 'com-german', name: 'Zur Goldenen Gans', common: false },
];

/** The name of the game must not become a name in the story. */
export interface GameNameCase { id: string; name: string; uses: boolean }
export const GAME_NAME_CASES: GameNameCase[] = [
  { id: 'game-person', name: 'Schmiedemeister Dorn Hearthforge', uses: true },
  { id: 'game-place', name: 'The Old Hearthforge', uses: true },
  { id: 'game-lower', name: 'hearthforge', uses: true },
  { id: 'game-upper', name: 'HEARTHFORGE-Gilde', uses: true },
  { id: 'game-split', name: 'Hearth Forge Inn', uses: true },
  { id: 'game-hyphen', name: 'Hearth-Forge', uses: true },
  { id: 'game-possessive', name: "Hearthforge's Bellows", uses: true },
  { id: 'game-german-compound', name: 'Zur Hearthforge-Schänke', uses: true },
  { id: 'game-german-word', name: 'Die Alte Herdschmiede', uses: false },
  { id: 'game-cinder', name: 'Dorn Cinderhand', uses: false },
  { id: 'game-hearth-only', name: 'Hearthstone Inn', uses: false },
  { id: 'game-forge-only', name: 'The Gilded Forge', uses: false },
  { id: 'game-nameless', name: 'the gaunt smith', uses: false },
  { id: 'game-empty', name: '', uses: false },
];

/** Words of names already in play: a fresh candidate name must not repeat any of them. */
export interface TakenCase { id: string; names: string[]; words: string[] }
export const TAKEN_CASES: TakenCase[] = [
  { id: 'taken-full', names: ['Mara Voss'], words: ['mara', 'voss'] },
  { id: 'taken-possessive', names: ["Mara's Inn"], words: ['mara', 'inn'] },
  { id: 'taken-curly-possessive', names: ['Griet’s Mühle'], words: ['griet', 'mühle'] },
  { id: 'taken-quoted', names: ['„Eisenfaust“ Dorn'], words: ['eisenfaust', 'dorn'] },
  { id: 'taken-hyphen', names: ['al-Rashid'], words: ['al-rashid'] },
  { id: 'taken-title', names: ['Hauptmann Tolland'], words: ['hauptmann', 'tolland'] },
  { id: 'taken-umlaut-case', names: ['ÄRGER Ülrich'], words: ['ärger', 'ülrich'] },
  { id: 'taken-nameless', names: ['the gaunt figure'], words: ['the', 'gaunt', 'figure'] },
  { id: 'taken-single-letter', names: ['A. Brandt'], words: ['brandt'] },
  { id: 'taken-empty', names: ['', '  '], words: [] },
  { id: 'taken-apostrophe-name', names: ["D'Arcy O'Neill"], words: ['d', 'arcy', 'o', 'neill'].filter((w) => w.length >= 2) },
];
