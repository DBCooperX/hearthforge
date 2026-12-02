// Quest summaries and notes as the Dungeon Master's tool arguments can arrive, mangled or not.
export interface QuestTextCase { id: string; note: string; text: string; min: number; clean: string }
export const QUEST_TEXT_CASES: QuestTextCase[] = [
  { id: 'qt-live-bug', note: 'the journal showed just ")', text: '")', min: 8, clean: '' },
  { id: 'qt-empty', note: 'nothing', text: '', min: 8, clean: '' },
  { id: 'qt-punct', note: 'only punctuation', text: ' ... — ', min: 8, clean: '' },
  { id: 'qt-brace', note: 'closing brace and quote left over', text: '"}', min: 8, clean: '' },
  { id: 'qt-short-de', note: 'too short to say anything', text: 'Dieb.', min: 8, clean: '' },
  { id: 'qt-plain-en', note: 'a plain summary stays', text: 'Find the thief who took the innkeeper\'s strongbox.', min: 8, clean: 'Find the thief who took the innkeeper\'s strongbox.' },
  { id: 'qt-plain-de', note: 'a plain German summary stays', text: 'Finde den Dieb, der die Truhe der Wirtin gestohlen hat.', min: 8, clean: 'Finde den Dieb, der die Truhe der Wirtin gestohlen hat.' },
  { id: 'qt-trailing-quote', note: 'a stray closing quote is cut', text: 'Finde den Dieb in der Schankstube."', min: 8, clean: 'Finde den Dieb in der Schankstube.' },
  { id: 'qt-trailing-brace', note: 'a stray closing brace and quote is cut', text: 'Find the thief."}', min: 8, clean: 'Find the thief.' },
  { id: 'qt-balanced-quote', note: 'a quote that closes is kept', text: 'Ask the woman who says "the cellar is cursed"', min: 8, clean: 'Ask the woman who says "the cellar is cursed"' },
  { id: 'qt-balanced-paren', note: 'a bracket that closes is kept', text: 'Find Mara (the cook)', min: 8, clean: 'Find Mara (the cook)' },
  { id: 'qt-leading-quote', note: 'a stray opening quote is cut', text: '"Find the thief', min: 8, clean: 'Find the thief' },
  { id: 'qt-possessive', note: 'an apostrophe inside a word stays', text: "Bring Pell's ledger back", min: 8, clean: "Bring Pell's ledger back" },
  { id: 'qt-note-short', note: 'a short lead is fine as a note', text: 'Ask Bo', min: 3, clean: 'Ask Bo' },
  { id: 'qt-note-junk', note: 'a note of symbols is dropped', text: '")', min: 3, clean: '' },
  { id: 'qt-not-string', note: 'a number is not text', text: 42 as unknown as string, min: 3, clean: '' },
];
