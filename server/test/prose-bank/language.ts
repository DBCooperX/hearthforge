// Which language a reply reads as, for catching a Dungeon Master that slips into the other one.
export interface LanguageCase { id: string; note: string; text: string; lang: 'de' | 'en' | 'unclear'; known?: string }

export const LANGUAGE_CASES: LanguageCase[] = [
  { id: 'lang-de-plain', note: 'plain German', text: 'Der Regen fällt auf den Hafen und die Lampen sind aus. Ihr hört nur das Wasser und die Rufe der Männer, die das Boot festmachen.', lang: 'de' },
  { id: 'lang-en-plain', note: 'plain English', text: 'The rain falls on the harbour and the lamps are out. You hear only the water and the calls of the men who are tying up the boat.', lang: 'en' },
  { id: 'lang-de-swiss', note: 'Swiss German spelling', text: 'Die Wirtin stellt euch ein Bier hin und sagt, dass der Weg über die Brücke nicht mehr sicher ist, weil der Fluss gestiegen ist.', lang: 'de' },
  { id: 'lang-de-with-english-names', note: 'German with English-looking proper names', text: 'Hauptmann Tolland schaut von der Karte auf. Ihr seid zu spät, sagt er, und die Männer von Emberfall warten schon an dem Tor.', lang: 'de' },
  { id: 'lang-en-with-german-names', note: 'English with German-looking names', text: 'Hauptmann Tolland looks up from the map. You are late, he says, and the men from Schwarzwald are waiting at the gate.', lang: 'en' },
  { id: 'lang-de-short', note: 'a short German line', text: 'Ihr geht hinein.', lang: 'de' },
  { id: 'lang-mixed', note: 'half and half', text: 'The innkeeper nods and sagt: Ihr seid spät. You are late, und die Tür ist zu.', lang: 'unclear' },
  { id: 'lang-de-quote-heavy', note: 'German, mostly a quote', text: '„Wir sind nicht allein“, flüstert Griet. „Ich habe es gespürt, seit wir im Wald sind, und es ist mit uns gekommen.“', lang: 'de' },
  { id: 'lang-en-quote-heavy', note: 'English, mostly a quote', text: '"We are not alone," Griet whispers. "I have felt it since we came into the woods, and it came with us."', lang: 'en' },
  { id: 'lang-empty', note: 'nothing', text: '', lang: 'unclear' },
  { id: 'lang-numbers', note: 'numbers and symbols only', text: '12 / 14 — 3d6 + 2', lang: 'unclear' },
];
