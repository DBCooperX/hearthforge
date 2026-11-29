// What a description says about a person (voice choice), what a name looks like (nameless or named), how a person left.
export interface TraitCase { id: string; note: string; role?: string; description: string; gender?: 'm' | 'f'; age?: 'old' | 'young'; tags?: string[]; known?: string }

export const TRAIT_CASES: TraitCase[] = [
  { id: 'trait-old-woman-en', note: 'plain', role: 'herbalist', description: 'An old woman with a crooked back. She sells herbs.', gender: 'f', age: 'old' },
  { id: 'trait-old-man-de', note: 'German masculine', role: 'Wirt', description: 'Ein alter Mann mit grauem Bart, er putzt Krüge.', gender: 'm', age: 'old' },
  { id: 'trait-wirtin', note: 'feminine role noun', role: 'Wirtin', description: 'Sie schenkt Bier aus und mustert euch.', gender: 'f' },
  { id: 'trait-her-brother', note: 'mixed words: "her brother" is not a second woman', role: 'guard', description: 'He guards the gate and loves his sister. Her brother is a smith.', gender: 'm' },
  { id: 'trait-his-mother', note: '"his mother" is a mention, the person is male', role: 'smith', description: 'A broad man who still lives with his mother.', gender: 'm' },
  { id: 'trait-sister-of', note: 'a sister is mentioned, the person is a captain', role: 'captain', description: 'Captain Tolland, a tall man, brother of the abbess.', gender: 'm' },
  { id: 'trait-neutral', note: 'nothing to go on', role: 'traveller', description: 'A traveller in a grey cloak.' },
  { id: 'trait-young-de', note: 'German "jung"', role: 'Lehrling', description: 'Ein junger Bursche mit Tintenfingern.', gender: 'm', age: 'young' },
  { id: 'trait-alt-is-not-old', note: '"alt" in a compound is not the person\'s age', role: 'Händler', description: 'Er verkauft Altmetall und Lumpen.', gender: 'm' },
  { id: 'trait-old-inn', note: 'an old thing is not an old person', role: 'innkeeper', description: 'He runs the old mill inn and pours generously.', gender: 'm' },
  { id: 'trait-dwarf-tags', note: 'a dwarf sounds deep and gruff', role: 'smith', description: 'A dwarf with a booming laugh.', tags: ['deep', 'gruff', 'scottish'] },
  { id: 'trait-zwergin', note: 'German feminine dwarf', role: 'Schmiedin', description: 'Die Zwergin hämmert, ihre Stimme ist rau.', gender: 'f', tags: ['gruff'] },
  { id: 'trait-whisper', note: 'a whisperer', role: 'fence', description: 'He whispers and never lifts his hood.', gender: 'm', tags: ['whisper'] },
];

/** A name the party only knows as a description, versus a real name. */
export interface NamelessCase { id: string; name: string; nameless: boolean; known?: string }
export const NAMELESS_CASES: NamelessCase[] = [
  { id: 'nm-the-gaunt', name: 'the gaunt figure', nameless: true },
  { id: 'nm-a-woman', name: 'a woman in a green cloak', nameless: true },
  { id: 'nm-der-mann', name: 'der Mann mit den Tintenfingern', nameless: true },
  { id: 'nm-die-wirtin', name: 'die Wirtin', nameless: true },
  { id: 'nm-eine-frau', name: 'eine Frau am Tor', nameless: true },
  { id: 'nm-lower-start', name: 'gaunt stranger', nameless: true },
  { id: 'nm-real', name: 'Hartwin', nameless: false },
  { id: 'nm-real-two', name: 'Mara Voss', nameless: false },
  { id: 'nm-title', name: 'Hauptmann Tolland', nameless: false },
  { id: 'nm-the-in-name', name: 'The Pale Lady', nameless: true },
  { id: 'nm-theodor', name: 'Theodor', nameless: false },
  { id: 'nm-andreas', name: 'Andreas', nameless: false },
  { id: 'nm-dasha', name: 'Dasha', nameless: false },
  { id: 'nm-ein-prefix-name', name: 'Einar', nameless: false },
  { id: 'nm-von', name: 'von Hagen', nameless: false },
  { id: 'nm-van', name: 'van der Berg', nameless: false },
  { id: 'nm-den', name: 'den Fremden', nameless: true },
  { id: 'nm-einen', name: 'einen Fremden', nameless: true },
];

/** How a person left, from the word the check gives for it. */
export interface DepartCase { id: string; how: string; status: 'dead' | 'gone'; known?: string }
export const DEPART_CASES: DepartCase[] = [
  { id: 'dep-died', how: 'died', status: 'dead' },
  { id: 'dep-dead', how: 'dead', status: 'dead' },
  { id: 'dep-killed', how: 'killed in the fight', status: 'dead' },
  { id: 'dep-starb', how: 'starb', status: 'dead' },
  { id: 'dep-gestorben', how: 'gestorben', status: 'dead' },
  { id: 'dep-tot', how: 'tot', status: 'dead' },
  { id: 'dep-ist-tot', how: 'ist tot', status: 'dead' },
  { id: 'dep-getoetet', how: 'getötet', status: 'dead' },
  { id: 'dep-left', how: 'left', status: 'gone' },
  { id: 'dep-left-town', how: 'left the town', status: 'gone' },
  { id: 'dep-verliess', how: 'verliess den Raum', status: 'gone' },
  { id: 'dep-ging-weg', how: 'ging weg', status: 'gone' },
  { id: 'dep-total', how: 'left in total silence', status: 'gone' },
  { id: 'dep-diese', how: 'ging diese Nacht fort', status: 'gone' },
  { id: 'dep-die-article', how: 'verliess die Stadt', status: 'gone' },
  { id: 'dep-studied', how: 'studied the map and left', status: 'gone' },
  { id: 'dep-fled-total-war', how: 'fled the total chaos', status: 'gone' },
  { id: 'dep-kept-notified', how: 'went to the Totenwald', status: 'gone' },
  { id: 'dep-empty', how: '', status: 'gone' },
];
