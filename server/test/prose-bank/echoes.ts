// Lines the Dungeon Master says again, almost word for word, a few scenes later. PR 186 caught one kind ("just a scout")
// after fights; this is the general reader: any sentence, any moment. Written before the code (docs/DEVELOPMENT.md).

/** An earlier sentence, a later one, and whether the later one repeats it. */
export interface EchoCase { id: string; note: string; earlier: string; later: string; repeat: boolean }
export const ECHO_CASES: EchoCase[] = [
  { id: 'echo-scout-en', note: 'the live bug: the same stalling line after the next fight', earlier: 'Marrit wipes her blade. "That was just a scout, the camp is right ahead."', later: '"That was only a scout," Marrit says, "the camp is right ahead."', repeat: true },
  { id: 'echo-arrival-de', note: 'the same arrival description in German', earlier: 'Die Schenke riecht nach nassen Umhängen, Kerzenwachs und altem Bier.', later: 'Die Schenke riecht nach Kerzenwachs, altem Bier und nassen Umhängen.', repeat: true },
  { id: 'echo-farewell-en', note: 'a farewell line said again', earlier: 'The innkeeper raises a hand: "May the road be kind to you, travellers."', later: '"May the road be kind to you, travellers," the innkeeper calls after you.', repeat: true },
  { id: 'echo-catchphrase-de', note: 'an NPC catchphrase in German quotes', earlier: 'Griet lacht: „Bei meiner Seele, das Bier hier ist das beste im ganzen Tal!“', later: '„Bei meiner Seele, das beste Bier im ganzen Tal!“, ruft Griet.', repeat: true },
  { id: 'echo-third-person', note: 'a third person told of the same way twice', earlier: 'Somewhere beyond the hills, the Grey Widow is gathering her riders again.', later: 'Beyond the hills, the Grey Widow is gathering her riders again.', repeat: true },
  { id: 'echo-nameless', note: 'a nameless man described the same way twice', earlier: 'A gaunt man in a soot-stained coat watches you from the corner table.', later: 'From the corner table, a gaunt man in a soot-stained coat watches you.', repeat: true },
  { id: 'echo-possessive', note: 'possessive forms count as the same words', earlier: "Brann's axe still drips with the wolf's dark blood.", later: "The wolf's dark blood still drips from Brann's axe.", repeat: true },
  { id: 'echo-half-quote', note: 'a half-open quote does not hide the repeat', earlier: '„Die Wölfe kommen jede Nacht näher an das Dorf heran', later: 'Die Wölfe kommen jede Nacht näher an das Dorf heran.', repeat: true },
  { id: 'echo-rest-opener', note: 'the same rest opening', earlier: 'The fire crackles low as the night settles over your camp.', later: 'As the night settles over your camp, the fire crackles low.', repeat: true },
  { id: 'new-same-topic', note: 'the same topic in new words is fine', earlier: 'The tavern smells of wet cloaks and candle wax.', later: 'Smoke from the hearth hangs under the beams, and someone is singing badly.', repeat: false },
  { id: 'new-same-place-de', note: 'the same place, a new picture', earlier: 'Der Markt ist voller Händler, die Fisch und Wolle anpreisen.', later: 'Am Markt packen die letzten Händler ihre Körbe zusammen.', repeat: false },
  { id: 'new-short', note: 'short lines repeat naturally and do not count', earlier: 'Marrit nods.', later: 'Marrit nods.', repeat: false },
  { id: 'new-roll', note: 'a roll line with other numbers is not an echo', earlier: 'Brann rolls a 14 and climbs the slippery wall without trouble.', later: 'Lexe rolls a 7 and slips back down the wet stones of the well.', repeat: false },
  { id: 'new-question', note: 'the same question shape about something else', earlier: 'What do you do with the letter from the reeve?', later: 'What do you do with the stranger in the cellar?', repeat: false },
];
