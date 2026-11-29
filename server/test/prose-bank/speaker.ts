// Who speaks in a paragraph of narration. Used by the narrator voices (shared/npcVoices.ts) and the story portraits (client Story.tsx).
export interface SpeakerCase {
  id: string;
  /** What is tricky about it. */
  note: string;
  text: string;
  /** The person whose face and voice it is, or null when nobody speaks (narration, or only somebody else is quoted). */
  speaker: string | null;
  /** A bug that is already known and is fixed elsewhere: the case still runs, a failure is only reported. */
  known?: string;
}

/** The people of the story in these cases: voiced people and one hero (heroes are never voiced). */
export const SPEAKER_CAST = [
  { name: 'Hauptmann Tolland', kind: 'npc' as const },
  { name: 'Hartwin', kind: 'npc' as const },
  { name: 'Griet', kind: 'npc' as const },
  { name: 'Mara Voss', kind: 'npc' as const },
  { name: 'Old Pell', kind: 'npc' as const },
  { name: 'Brann', kind: 'hero' as const },
];

export const SPEAKER_CASES: SpeakerCase[] = [
  { id: 'spk-plain-de', note: 'ordinary German speech', text: 'Griet sagt leise: „Wartet hier.“', speaker: 'Griet' },
  { id: 'spk-plain-en', note: 'ordinary English speech', text: 'Griet says quietly: "Wait here."', speaker: 'Griet' },
  { id: 'spk-quote-first', note: 'the quote opens the paragraph and the speaker follows', text: '"Wait here," says Griet.', speaker: 'Griet' },
  { id: 'spk-quote-first-de', note: 'German quote first, then the verb and the name', text: '„Bleibt hier“, sagt Griet und schliesst die Tür.', speaker: 'Griet' },
  { id: 'spk-quote-first-inverted', note: 'German inverted order: "…", sagte Hartwin', text: '„Das Tor bleibt zu“, knurrt Hartwin.', speaker: 'Hartwin' },
  { id: 'spk-name-in-quote', note: 'a name only comes up inside the words', text: 'The crowd murmurs: "Ask Griet."', speaker: null },
  { id: 'spk-name-in-quote-de', note: 'the same in German, nobody named outside the quote', text: 'Die Menge raunt: „Fragt Hartwin.“', speaker: null },
  { id: 'spk-narration-only', note: 'no quote at all', text: 'Rain falls on the harbour and Griet shuts the door.', speaker: null },
  { id: 'spk-two-names-before', note: 'two people named before the quote; the one who talks is first', text: 'Griet turns to Hartwin and says: "Wait here."', speaker: 'Griet' },
  { id: 'spk-addressee-first', note: 'the addressee is named first ("zu Hartwin gewandt")', text: 'Zu Hartwin gewandt sagt Hauptmann Tolland: „Das Tor bleibt zu.“', speaker: 'Hauptmann Tolland', known: 'speaker fix thread' },
  { id: 'spk-addressee-first-en', note: 'the addressee is named first ("turning to Hartwin")', text: 'Turning to Hartwin, Hauptmann Tolland says: "The gate stays shut."', speaker: 'Hauptmann Tolland', known: 'speaker fix thread' },
  { id: 'spk-to-name-de', note: 'object of "an" comes first', text: 'An Hartwin gerichtet, brummt Griet: „Du bist spät.“', speaker: 'Griet', known: 'speaker fix thread' },
  { id: 'spk-title-only', note: 'the speaker is called by the title only, the quoted name is another person', text: 'Der Hauptmann mustert euch. „Hartwin hat das Tor offen gelassen“, sagt er.', speaker: 'Hauptmann Tolland', known: 'speaker fix thread' },
  { id: 'spk-name-in-quote-title-speaker', note: 'a name inside the quote while the speaker is only "he"', text: 'Er lehnt sich vor. „Hartwin war es“, flüstert er.', speaker: null },
  { id: 'spk-possessive-de', note: 'a possessive form of a name is not the name', text: 'Hartwins Bruder lacht: „Ihr kommt zu spät.“', speaker: null },
  { id: 'spk-possessive-en', note: 'English possessive is somebody else', text: "Griet's brother laughs: \"You are late.\"", speaker: null, known: 'name followed by \'s is read as the name' },
  { id: 'spk-substring', note: 'a name inside a longer word', text: 'Die Gritertruppe lacht: „Weiter!“', speaker: null },
  { id: 'spk-hero-quote', note: 'a hero is named; heroes are never voiced, but the paragraph is still theirs', text: 'Brann sagt: "Ich gehe zuerst."', speaker: 'Brann' },
  { id: 'spk-full-name', note: 'the full name with a title', text: 'Hauptmann Tolland räuspert sich. "Wer seid ihr?"', speaker: 'Hauptmann Tolland' },
  { id: 'spk-first-name-only', note: 'a person named by first name while the cast has the full name', text: 'Mara hebt den Kopf. „Setzt euch.“', speaker: 'Mara Voss', known: 'portraits match full names only, the narrator also first names' },
  { id: 'spk-surname-only', note: 'a person named by surname only', text: 'Voss hebt den Kopf. „Setzt euch.“', speaker: null },
  { id: 'spk-swiss-quotes', note: 'Swiss guillemets', text: 'Griet flüstert: «Hört ihr das?»', speaker: 'Griet' },
  { id: 'spk-curly-quotes', note: 'curly English quotes', text: 'Griet whispers, “Do you hear that?”', speaker: 'Griet' },
  { id: 'spk-apostrophe', note: 'an apostrophe is not a quote mark', text: "Griet's door is shut and the lamp is out.", speaker: null },
  { id: 'spk-two-speakers-two-paragraphs', note: 'each paragraph is read on its own', text: 'Hartwin nickt. „Gut.“', speaker: 'Hartwin' },
  { id: 'spk-speaker-after-long-lead', note: 'a quote after a long narrated lead keeps the first name', text: 'Als der Regen nachlässt und die Lampen im Hafen wieder angehen, tritt Hartwin vor und sagt: „Ihr habt Mut.“', speaker: 'Hartwin' },
  { id: 'spk-old-pell', note: 'a name that is also an ordinary word', text: 'Old Pell spits into the fire. "Never liked boats."', speaker: 'Old Pell' },
  { id: 'spk-pell-first-name', note: '"Old" must not make "old man" a speaker', text: 'The old man spits into the fire. "Never liked boats."', speaker: null },
  { id: 'spk-empty-quotes', note: 'empty quote marks are not speech', text: 'Griet nods and says "".', speaker: null, known: 'portraits read empty quote marks as speech' },
  { id: 'spk-scare-quotes', note: 'a quoted word in narration is not a line of speech, but the first name before it still counts', text: 'Hartwin is what the locals call a "fixer".', speaker: null, known: 'scare quotes read as speech' },
];

/** Whole entries as the narrator reads them: who says each quoted part. [text, speaker of that part or undefined for the narrator]. */
export interface PlanCase { id: string; note: string; text: string; parts: [string, string | undefined][] }
export const PLAN_CASES: PlanCase[] = [
  { id: 'plan-quote-in-middle', note: 'narration, a quoted line, narration', text: 'Griet sieht auf. „Wartet hier“, sagt sie und nimmt die Lampe.', parts: [['Griet sieht auf.', undefined], ['Wartet hier', 'Griet'], [', sagt sie und nimmt die Lampe.', undefined]] },
  { id: 'plan-name-in-quote-stays-narrator', note: 'a name inside a quote must not give the line to that person', text: 'The crowd murmurs: "Ask Griet."', parts: [['The crowd murmurs: "Ask Griet."', undefined]] },
  { id: 'plan-hero-never-voiced', note: 'a hero is read by the narrator', text: 'Brann sagt: "Ich gehe zuerst."', parts: [['Brann sagt: "Ich gehe zuerst."', undefined]] },
  { id: 'plan-two-paragraphs', note: 'two paragraphs, two speakers', text: 'Griet sagt: „Eins.“\n\nHartwin sagt: „Zwei.“', parts: [['Griet sagt:', undefined], ['Eins.', 'Griet'], ['Hartwin sagt:', undefined], ['Zwei.', 'Hartwin']] },
  { id: 'plan-swiss-ihr', note: 'Swiss German with "ihr": a name inside the quote stays with the speaker', text: 'Hauptmann Tolland mustert euch. „Ihr kommt spät. Hartwin hat das Tor schon zweimal geöffnet, und ihr wisst, was das heisst.“ Er wendet sich ab.', parts: [['Hauptmann Tolland mustert euch.', undefined], ['Ihr kommt spät. Hartwin hat das Tor schon zweimal geöffnet, und ihr wisst, was das heisst.', 'Hauptmann Tolland'], ['Er wendet sich ab.', undefined]] },
  { id: 'plan-no-quotes', note: 'pure narration is read as is', text: 'Der Regen fällt auf den Hafen.', parts: [['Der Regen fällt auf den Hafen.', undefined]] },
  { id: 'plan-name-before-quote-only-third', note: 'a third person is named before the quote: the voice must be the one who talks', text: 'Der Hauptmann erzählt von Hartwin und sagt: „Er war nie hier.“', parts: [['Der Hauptmann erzählt von Hartwin und sagt:', undefined], ['Er war nie hier.', 'Hauptmann Tolland']] },
];
