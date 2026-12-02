// How a fight is ended in the story. The Dungeon Master tends to close a small fight with "that was just a scout, the camp
// is right ahead", and does it again after the next fight. The server spots these stalling lines and tells the Dungeon
// Master not to use them again. `cue` is whether any sentence of the text is such a line.
export interface StallCase { id: string; note: string; text: string; cue: boolean; known?: string }

export const STALL_CASES: StallCase[] = [
  { id: 'stall-reported-en', note: 'the reported line, a name before the quote', text: 'Marrit wipes her blade. "That was just a scout. The camp lies right ahead."', cue: true },
  { id: 'stall-reported-de', note: 'German, name after the quote', text: '„Das war nur ein Späher“, sagt Marrit. „Das Lager liegt gleich vor uns.“', cue: true },
  { id: 'stall-lone-scout-en', note: 'narrator voice, pack beyond', text: 'The wolf was a lone scout for the pack camped beyond the ridge.', cue: true },
  { id: 'stall-swiss-ss', note: 'Swiss ss spelling, bloss', text: 'Der Wolf war bloss ein Kundschafter; das Rudel wartet weiter nördlich.', cue: true },
  { id: 'stall-third-person', note: 'someone else says the scouts are close', text: 'Brann says the scouts of the Ash Clan will not be far.', cue: true },
  { id: 'stall-nameless', note: 'a voice with no name', text: 'A voice from the dark: "Only the vanguard. The rest are close behind."', cue: true },
  { id: 'stall-possessive', note: 'possessive in front of the cue', text: "Marrit's guess: a lone runner sent ahead of the main force.", cue: true },
  { id: 'stall-ihr-de', note: 'ihr form, a messenger killed and the camp near', text: 'Ihr habt nur einen Vorboten erledigt, das Lager ist nicht weit.', cue: true },
  { id: 'stall-half-open-quote', note: 'a quote that never closes', text: '„Das war nur ein Späher, sagt Marrit und', cue: true },
  { id: 'stall-plain-no-cue', note: 'a plain aftermath with a new fact in it', text: 'The wolf lies still. Blood darkens the snow, and a torn banner of the Ash Clan hangs from its collar.', cue: false },
  { id: 'stall-guild-no-cue', note: 'scouts in a different sense, nothing about a fight', text: 'Die Späher der Gilde tagen am Mittag in der Halle.', cue: false },
  { id: 'stall-verb-no-cue', note: 'to scout as a verb, not a noun', text: 'Marrit scouts ahead along the ridge and signals that the path is clear.', cue: false },
  { id: 'stall-empty', note: 'empty text', text: '', cue: false },
  { id: 'stall-name-scout', note: 'a person whose name is Späher-like is not a cue without the pattern', text: '„Ich heisse Scout“, sagt der Junge und lächelt.', cue: false },
];

/** Names of the foes of fights, in order, and whether the newest fights repeat each other. */
export interface RepeatCase { id: string; note: string; fights: string[][]; repeat: string | null }

export const REPEAT_CASES: RepeatCase[] = [
  { id: 'repeat-three-wolves', note: 'the reported case: one wolf three times', fights: [['Wolf'], ['Wolf'], ['Wolf']], repeat: 'Wolf' },
  { id: 'repeat-two-wolves', note: 'two in a row is already worth a nudge', fights: [['Wolf'], ['Wolf']], repeat: 'Wolf' },
  { id: 'repeat-different', note: 'a different foe in between', fights: [['Wolf'], ['Goblin'], ['Wolf']], repeat: null },
  { id: 'repeat-single', note: 'one fight only', fights: [['Wolf']], repeat: null },
  { id: 'repeat-none', note: 'no fights', fights: [], repeat: null },
  { id: 'repeat-mixed-same', note: 'the same mixed group twice, in another order', fights: [['Goblin', 'Wolf'], ['Wolf', 'Goblin']], repeat: 'Goblin, Wolf' },
  { id: 'repeat-grew', note: 'the party met a pack after a lone wolf: counts do not matter, the kinds do', fights: [['Wolf'], ['Wolf', 'Wolf', 'Wolf']], repeat: 'Wolf' },
];
