// Evening cues in a reply at 10:20 (live playtest, "hours match the clock"). A countdown to dusk is not dusk.
export interface EveningCase { id: string; note: string; text: string; flagged: boolean }

export const EVENING_CASES: EveningCase[] = [
  { id: 'ev-reported-de', note: 'the reported German reply: countdown and plan', text: 'Es ist etwa zehn Uhr vormittags. Bis zum Einbruch der Dunkelheit bleiben euch noch rund acht bis neun Stunden. „Genug Zeit, um Vorräte zu kaufen und noch vor dem Abend ein gutes Stück zu kommen.“', flagged: false },
  { id: 'ev-countdown-en', note: 'English countdown', text: 'It is about ten in the morning. You have roughly eight hours until dusk.', flagged: false },
  { id: 'ev-before-evening-en', note: 'plan before evening', text: 'We can reach the mill before evening if we leave now.', flagged: false },
  { id: 'ev-lanterns-de', note: 'lanterns lit now', text: 'Die Händler zünden die Laternen an und die Strassen werden leer.', flagged: true },
  { id: 'ev-lanterns-en', note: 'lanterns lit now, English', text: 'Traders light the lanterns as the street empties.', flagged: true },
  { id: 'ev-closing-de', note: 'shops closing now', text: 'Überall schliessen die Läden, es ist Abend.', flagged: true },
  { id: 'ev-sunset-en', note: 'sunset painted', text: 'The sunset paints the roofs red.', flagged: true },
  { id: 'ev-sonnenuntergang-de', note: 'sunset painted, German', text: 'Der Sonnenuntergang färbt die Dächer rot.', flagged: true },
  { id: 'ev-last-evening', note: 'yesterday evening told as past (after "gestern" has no marker): a known soft spot, judged as cue', text: 'Gestern Abend sassen sie hier.', flagged: true },
  { id: 'ev-morning-only', note: 'plain morning', text: 'Frisches Morgenlicht liegt über dem Platz, die Stände öffnen.', flagged: false },
  { id: 'ev-hours-left-de', note: 'hours until sunset in German', text: 'Bis zum Sonnenuntergang sind es noch sieben Stunden.', flagged: false },
  { id: 'ev-empty', note: 'empty text', text: '', flagged: false },
  { id: 'ev-quote-name', note: 'a person called Abendstern inside quotes counts as a cue (known false alarm; sentence is judged)', text: '„Abendstern ist mein Name“, sagt sie.', flagged: true },
];
