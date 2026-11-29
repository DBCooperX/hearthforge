// Story devices that become predictable when every table uses them, found by word in what a table wrote down (English and German).
export interface MotifCase { id: string; note: string; text: string; motifs: string[]; known?: string }

export const MOTIF_CASES: MotifCase[] = [
  { id: 'mot-symbol-en', note: 'a carved symbol', text: 'A mysterious carved symbol on the door, a tower with wave lines.', motifs: ['symbol'] },
  { id: 'mot-symbol-de', note: 'a German "Zeichen"', text: 'Ein geheimnisvolles Zeichen ist in den Türbalken eingeritzt.', motifs: ['symbol'] },
  { id: 'mot-wappen', note: 'a coat of arms is heraldry, but the word is on the list', text: 'Das Wappen der Stadt hängt über dem Tor.', motifs: [], known: 'every Wappen counts as a mysterious symbol' },
  { id: 'mot-cult', note: 'a cult', text: 'The cultists meet below the chapel for a ritual.', motifs: ['cult'] },
  { id: 'mot-ritual-mundane', note: 'a harvest ritual', text: 'The village keeps the old harvest ritual with bread and ale.', motifs: [], known: 'any ritual counts as a cult' },
  { id: 'mot-kultur', note: '"Kultur" is not "Kult"', text: 'Die Kultur der Zwerge ist alt und stolz.', motifs: [] },
  { id: 'mot-society-de', note: 'a secret society in German', text: 'Hinter allem steckt ein Geheimbund aus Kaufleuten.', motifs: ['society'] },
  { id: 'mot-letter', note: 'an anonymous letter', text: 'An anonymous letter told her to come to the mill.', motifs: ['letter'] },
  { id: 'mot-letter-plain', note: 'an ordinary letter', text: 'A letter from her mother, with the news of the harvest.', motifs: [] },
  { id: 'mot-hooded', note: 'a hooded stranger', text: 'A hooded stranger watched them from the corner.', motifs: ['hooded'] },
  { id: 'mot-hooded-de', note: 'a hooded figure in German', text: 'Ein Vermummter beobachtete sie.', motifs: ['hooded'], known: '"Vermummter" is a noun form not in the list' },
  { id: 'mot-relic', note: 'an artefact', text: 'The ancient relic is said to be under the temple.', motifs: ['relic'] },
  { id: 'mot-two', note: 'two devices at once', text: 'A cult wants an ancient artefact.', motifs: ['cult', 'relic'] },
  { id: 'mot-none', note: 'nothing', text: 'The mill grinds, the baker sells bread, the river is high.', motifs: [] },
];
