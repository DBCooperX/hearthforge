// Candidate names for the people a table's Dungeon Master invents. A model left alone keeps reaching for the same
// handful of names (Elara, Mara, Griet, Thorne ...), so every table gets its own fresh draw from a wide pool. The draw
// is fixed when the table begins (with the other "fresh" notes), so it never touches the cached part of the prompt.
import type { Rng } from '../game/dice';
import type { Lang } from '../../../shared/i18n';

interface Culture { id: string; female: string[]; male: string[]; family: string[] }

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Regions of the fantasy world, each with its own sound. Names are invented or lightly bent from real-world roots. */
const CULTURES: Culture[] = [
  { id: 'highland', female: words('Ailsa Brigid Catriona Eilidh Mhairi Sorcha Una Fenella Isbel Morag Nessa Teagan Orla Rhona Senga'), male: words('Alasdair Cormac Duncan Fergus Lachlan Murdo Niall Ruaridh Tavish Angus Bran Calum Donal Ewan Gregor'), family: words('MacRae Dunbar Galloway Kincaid Lennox Rowan Strachan Cairn Baird Glenn Ferris Murray') },
  { id: 'marches', female: words('Agnes Beatrix Cecily Dorcas Edith Faith Gwendolyn Hester Joan Maud Philippa Rosamund Tilda Winifred Alys'), male: words('Alban Barnaby Cuthbert Dunstan Edmund Godric Hugh Jasper Lambert Osmund Piers Roland Stephen Walter Wystan'), family: words('Ashby Brewer Fletcher Hollis Marlow Pickering Sutton Thatcher Wainwright Yarrow Carter Netherby') },
  { id: 'northmen', female: words('Astrid Bergljot Dagny Eira Freyja Gunnhild Helga Ingrid Sigrun Solveig Thyra Vigdis Yrsa Ragna Hallveig'), male: words('Arnbjorn Bjarki Eirik Geir Hakon Ivar Leif Orm Ragnvald Sten Torvald Ulf Vidar Gudrod Hrolf'), family: words('Ironhand Stormvik Eriksen Skarsgard Fjellheim Haldorsen Bjornsen Rimeborn Vestlund Ashfjord') },
  { id: 'eastern', female: words('Anika Dragana Irina Jelena Katya Milena Natasha Oksana Raisa Tatiana Vesna Zorica Yaroslava Bozena Lada'), male: words('Bogdan Dmitri Goran Ivo Kazimir Lukasz Mirko Radomir Stanislav Tomas Vlad Yaromir Zoran Boris Casimir'), family: words('Volkov Kovac Novak Petrenko Orlov Zelenko Sokolov Marek Dragan Kuznet Belov Morozov') },
  { id: 'southern', female: words('Alessia Bianca Carmela Delfina Elvira Fiora Graziella Isabeau Lucia Marisol Paola Renata Serafina Valentina Xiomara'), male: words('Alonzo Bartolo Cassio Dario Esteban Fabrizio Gaspar Ignacio Lorenzo Matteo Nico Orsino Pascal Rinaldo Teodoro'), family: words('Castellan Dellamar Ferrante Montoya Navarro Orsini Quintero Salvatore Vidal Zamora Barrosa Colombo') },
  { id: 'desert', female: words('Amira Dalia Farida Hadiya Inaya Jamila Layla Nadira Samira Soraya Tahira Yasmin Zahra Basma Rania'), male: words('Amir Bashir Darius Faisal Hamza Idris Jalal Karim Malik Nasir Rashid Tariq Yusuf Zayd Omar'), family: words('al-Rashid ibn-Karim bin-Tariq Haddad Mansour Qadir Sabbagh Tahan Zahir Farouk Khalil Nassar') },
  { id: 'river', female: words('Adaeze Chidi Efua Folasade Imani Kamara Nia Sanaa Tamika Zawadi Abeni Makena Thandi Ayana Zuri'), male: words('Amadi Bakari Chike Dayo Emeka Jabari Kofi Kwame Mosi Oluwa Sekou Tendai Uzoma Zuberi Ayo'), family: words('Okoro Adebayo Mbeki Nkosi Diallo Keita Okafor Abara Danso Sesay Toure Mwangi') },
  { id: 'far-east', female: words('Akemi Chun-hua Hana Jia Kaede Lian Mei Noriko Seo-yeon Suyin Tomoe Xiulan Yuki Dae Linh'), male: words('Daichi Hiro Jun Kaito Li-wei Minh Ren Shin Takeo Wen Xian Yong Haruto Bao Tadashi'), family: words('Akagawa Chen Hayashi Kuroda Lin Mizuno Nakamura Pham Shirai Takeda Wen Yamane') },
  { id: 'wild', female: words('Ash Briar Cinder Dove Fern Hazel Juniper Lark Moss Nettle Sorrel Thistle Wren Willow Yarrowe'), male: words('Alder Bracken Crow Flint Heath Ivor Kestrel Rook Sedge Tarn Thorn Wolfe Birch Elm Burr'), family: words('Greenhollow Longstride Mossback Redwater Stonebrook Tallow Underhill Whitlock Fenwick Gloam Hearn Pellam') },
];

/** The German-speaking world: the regions a German table's names draw from, plus the same wild and far-off peoples. */
const CULTURES_DE: Culture[] = [
  { id: 'alpen', female: words('Anneliese Berta Franziska Gisela Hanni Kathrin Luzia Monika Nadine Regula Sepp-Lina Vreni Resli Trudi Ursina'), male: words('Balz Beat Dominik Fridolin Gallus Hans-Ruedi Jodok Kaspar Lukas Marcel Nikolaus Placi Remo Urs Valentin'), family: words('Aebischer Bachmann Gisler Hunziker Kaelin Moser Odermatt Rüegg Zurbriggen Imhof Steiner Wyss') },
  { id: 'nord', female: words('Antje Birte Dörte Frauke Gesa Hilke Imke Jorid Meike Neele Rieke Tjarda Wiebke Ute Swantje'), male: words('Bernd Carsten Detlef Eike Fiete Hinrich Jens Klaas Lübbe Nils Onno Rolf Sönke Thies Uwe'), family: words('Albers Boysen Detlefsen Harms Jessen Knudsen Lorenzen Petersen Rickmers Thiessen Wiards Ohlsen') },
  { id: 'mitte', female: words('Adelheid Brunhilde Christa Dagmar Ernestine Gerlinde Hannelore Irmtraud Jutta Kunigunde Lieselotte Mechthild Walburga Ottilie Roswitha'), male: words('Arnulf Berthold Dietrich Eckhard Friedhelm Gottfried Hartmut Ingo Konrad Leopold Manfred Norbert Reinhold Siegfried Wolfram'), family: words('Brenner Dörfler Fuchs Gruber Hartmann Kluge Lindner Pfeiffer Rothe Schindler Vogt Zimmermann') },
  { id: 'ost', female: words('Barbora Dorota Hedvika Jolanta Ludmila Marketa Radka Svetla Teresia Vlasta Zdenka Agáta Bohumila Eliska Gertruda'), male: words('Adalbert Bohumil Czeslaw Dušan Jaromir Krystof Ladislaus Matej Pavel Radim Svatopluk Vaclav Wenzel Zdenek Tobias'), family: words('Dvorak Havel Kratochvil Nowak Pospisil Svoboda Wojcik Zeman Kolar Blaha Hruby Tomaschek') },
  { id: 'west', female: words('Aurelie Colette Dominique Eloise Genevieve Josephine Manon Odette Pauline Solange Therese Yvonne Margaux Clothilde Elodie'), male: words('Achille Baptiste Clement Didier Etienne Gaspard Hilaire Julien Lucien Mathieu Octave Pierre Raoul Sylvain Vincent'), family: words('Beaumont Dubois Fournier Gaillard Lacroix Marchand Navarre Perrin Roussel Tessier Vasseur Bellamy') },
  ...CULTURES.filter((c) => ['desert', 'river', 'far-east', 'wild', 'southern', 'eastern'].includes(c.id)),
];

/** Words of names that are already in this server's story, a hero's or a person's: a seed never repeats them. */
export function nameWords(names: string[]): Set<string> {
  const out = new Set<string>();
  for (const n of names) {
    for (const w of n.replace(/[’']s\b/gi, '').split(/[^\p{L}-]+/u)) {
      const lw = w.replace(/^-+|-+$/g, '').toLowerCase();
      if (lw.length >= 2) out.add(lw);
    }
  }
  return out;
}

function shuffled<T>(xs: readonly T[], rng: Rng): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const free = (xs: string[], taken: Set<string>) => xs.filter((x) => !taken.has(x.toLowerCase()));

/**
 * A fresh draw of candidate names for a table: a few peoples of the world, a woman's, a man's and a family name from
 * each, as ready names. `taken` holds the words of names already in use (see nameWords).
 */
export function nameSeeds(lang: Lang, rng: Rng, taken: Set<string> = new Set(), peoples = 4): string[] {
  const cultures = shuffled(lang === 'de' ? CULTURES_DE : CULTURES, rng).slice(0, peoples);
  const out: string[] = [];
  for (const c of cultures) {
    const f = shuffled(free(c.female, taken), rng), m = shuffled(free(c.male, taken), rng), s = shuffled(free(c.family, taken), rng);
    if (f[0] && s[0]) out.push(`${f[0]} ${s[0]}`);
    if (m[0] && s[1]) out.push(`${m[0]} ${s[1]}`);
    if (m[1]) out.push(m[1]);
    if (f[1]) out.push(f[1]);
  }
  return shuffled(out, rng);
}

/** The note for a new table's Dungeon Master. Fixed at the start of the table, so the cache keeps serving the rest. */
export function nameSeedNote(lang: Lang, rng: Rng, takenNames: string[]): string {
  const names = nameSeeds(lang, rng, nameWords(takenNames));
  if (!names.length) return '';
  return `Names to draw from for new people, a nudge and not a rule: ${names.join(', ')}. Take them in any order, mix first and family names freely, and when these run out invent names of the same range, from many different peoples and sounds. Do not fall back on the usual fantasy-name favourites (Elara, Elowen, Mara, Lyra, Kael, Thorne, Aldric, Seraphina), and do not give people of one place all the same sound.`;
}
