// The rules index behind every rule tooltip: glossary words, conditions, a few more rules
// keywords and the spells. Each card knows how it is written in English and in German, so a
// word in the story log, on the sheet or on the hotbar can explain itself in the player's
// language. The text follows the System Reference Document 5.2.1 (CC BY 4.0) and the
// German names follow docs/GERMAN.md.

import { CONDITION_HELP, HERO_CONDITIONS } from './conditions';
import { tr, type Lang } from './i18n';
import { GLOSSARY, loc, type L } from './rules';
import { SPELLS, SPELLS_DE } from './spells';

const L = (en: string, de: string): L => ({ en, de });

export type LoreKind = 'rule' | 'condition' | 'spell';

export interface LoreCard {
  id: string;
  kind: LoreKind;
  name: L;
  /** The small line under the name: the kind of thing, and for a spell its level and cost. */
  subtitle: L;
  text: L;
  /** Regular expression sources for the word as written in each language. */
  match: { en: string; de: string };
}

/** German adjectives take an ending: "vergiftet", "vergiftete", "vergifteten". */
const ADJ = '(?:e|en|er|es|em)?';

const KIND_LABEL: Record<LoreKind, L> = {
  rule: L('Rule', 'Regel'),
  condition: L('Condition', 'Zustand'),
  spell: L('Spell', 'Zauber'),
};

const condition = (id: string, en: string, de: string, matchEn: string, matchDe: string, text: L): LoreCard => ({
  id: `condition:${id}`, kind: 'condition', name: L(en, de), subtitle: KIND_LABEL.condition, text, match: { en: matchEn, de: matchDe },
});

/** Conditions the engine tracks, taken from the table the hotbar and the party cards already use. */
const ENGINE_CONDITIONS: LoreCard[] = HERO_CONDITIONS.filter((c) => c !== 'asleep').map((c) => {
  const en = c[0].toUpperCase() + c.slice(1);
  const de = tr('de', c);
  const stem: Record<string, [string, string]> = {
    blinded: ['blinded|blindness', `blind${ADJ}`],
    charmed: ['charmed', `bezaubert${ADJ}`],
    deafened: ['deafened', `taub${ADJ}`],
    frightened: ['frightened', `verängstigt${ADJ}`],
    grappled: ['grappled', `gepackt${ADJ}`],
    incapacitated: ['incapacitated', `kampfunfähig${ADJ}`],
    paralyzed: ['paralyzed|paralysed', `gelähmt${ADJ}`],
    petrified: ['petrified', `versteinert${ADJ}`],
    poisoned: ['poisoned', `vergiftet${ADJ}`],
    prone: ['prone', `liegend${ADJ}`],
    restrained: ['restrained', `festgesetzt${ADJ}`],
    stunned: ['stunned', `betäubt${ADJ}`],
  };
  const [m, d] = stem[c] ?? [c, de];
  return condition(c, en, de[0].toUpperCase() + de.slice(1), m, d, L(CONDITION_HELP[c], tr('de', CONDITION_HELP[c])));
});

const CONDITIONS: LoreCard[] = [
  ...ENGINE_CONDITIONS,
  condition('unconscious', 'Unconscious', 'Bewusstlos', 'unconscious', `bewusstlos${ADJ}`,
    L('Cannot act, move or notice anything, and drops what is held. Attacks against you have advantage, and a hit from next to you is critical.', 'Kann nicht handeln, sich nicht bewegen und nichts wahrnehmen und lässt fallen, was er hält. Angriffe gegen dich sind im Vorteil, und ein Treffer aus nächster Nähe ist kritisch.')),
  condition('invisible', 'Invisible', 'Unsichtbar', 'invisible|invisibility', `unsichtbar${ADJ}`,
    L('Cannot be seen without magic or special senses. Your attacks have advantage and attacks against you have disadvantage.', 'Ohne Magie oder besondere Sinne nicht zu sehen. Deine Angriffe sind im Vorteil, und Angriffe gegen dich sind im Nachteil.')),
  condition('exhaustion', 'Exhaustion', 'Erschöpfung', 'exhaustion|exhausted', `Erschöpfung|erschöpft${ADJ}`,
    L('Every level of exhaustion takes 2 off your d20 rolls and 5 ft off your speed. At six levels you die. A long rest removes one level.', 'Jede Stufe Erschöpfung zieht 2 von deinen W20-Würfen und 1,5 m von deiner Bewegungsrate ab. Bei sechs Stufen stirbst du. Eine lange Rast entfernt eine Stufe.')),
];

const rule = (id: string, en: string, de: string, matchEn: string, matchDe: string, text: L): LoreCard => ({
  id: `rule:${id}`, kind: 'rule', name: L(en, de), subtitle: KIND_LABEL.rule, text, match: { en: matchEn, de: matchDe },
});

/** Rules words that come up in play and in the Dungeon Master's story, beyond the creator glossary. */
const RULES: LoreCard[] = [
  rule('opportunity', 'Opportunity attack', 'Gelegenheitsangriff', 'opportunity attacks?', 'Gelegenheitsangriff(?:e|en|s)?',
    L('When an enemy you can see leaves your reach, you may use your reaction to make one melee attack against it. Disengaging stops this for the turn.', 'Wenn ein Gegner, den du sehen kannst, deine Reichweite verlässt, kannst du mit deiner Reaktion einen Nahkampfangriff gegen ihn ausführen. Wer sich löst, entgeht dem für diesen Zug.')),
  rule('concentration', 'Concentration', 'Konzentration', 'concentration|concentrating', 'Konzentration',
    L('Some spells last only while you keep your mind on them. You can hold one at a time, and taking damage forces a Constitution saving throw (DC 10 or half the damage, whichever is higher) or the spell ends.', 'Manche Zauber halten nur, solange du dich auf sie konzentrierst. Du kannst nur einen zugleich halten, und Schaden zwingt dich zu einem Konstitutions-Rettungswurf (SG 10 oder der halbe Schaden, je nachdem was höher ist), sonst endet der Zauber.')),
  rule('deathsave', 'Death saving throw', 'Todesrettungswurf', 'death sav(?:e|es|ing throws?)', 'Todesrettungswürfe?',
    L('At 0 hit points you roll a d20 each turn: 10 or more is a success, less a failure, and a natural 20 brings you back with 1 hit point. Three successes stabilise you, three failures mean death.', 'Bei 0 Trefferpunkten würfelst du jede Runde einen W20: 10 oder mehr ist ein Erfolg, weniger ein Fehlschlag, und eine natürliche 20 holt dich mit 1 Trefferpunkt zurück. Drei Erfolge stabilisieren dich, drei Fehlschläge bedeuten den Tod.')),
  rule('temphp', 'Temporary hit points', 'Temporäre Trefferpunkte', 'temporary hit points?|temp(?:orary)? HP', 'temporäre[nr]? Trefferpunkt(?:e|en)?|Temporäre Trefferpunkte',
    L('A buffer that takes damage before your real hit points do. It cannot be healed, does not stack (take the larger) and ends with a long rest.', 'Ein Puffer, der Schaden vor deinen echten Trefferpunkten aufnimmt. Er lässt sich nicht heilen, summiert sich nicht (nimm den grösseren) und endet mit einer langen Rast.')),
  rule('darkvision', 'Darkvision', 'Dunkelsicht', 'darkvision', 'Dunkelsicht',
    L('You see in the dark as if it were dim light, in shades of grey, out to a set distance.', 'Du siehst im Dunkeln bis zu einer bestimmten Entfernung wie bei Dämmerlicht, in Grautönen.')),
  rule('cover', 'Cover', 'Deckung', 'half cover|three-quarters cover', 'halbe[rn]? Deckung|Dreiviertel-?[Dd]eckung',
    L('Something solid between you and an attacker: half cover adds 2 to your Armor Class and Dexterity saves, three-quarters cover adds 5. Total cover cannot be targeted at all.', 'Etwas Festes zwischen dir und einem Angreifer: Halbe Deckung gibt +2 auf Rüstungsklasse und Geschicklichkeits-Rettungswürfe, Dreiviertel-Deckung +5. Volle Deckung kann gar nicht anvisiert werden.')),
  rule('difficult', 'Difficult terrain', 'Schwieriges Gelände', 'difficult terrain', 'schwierige[sn]? Gelände',
    L('Rubble, deep mud, thick undergrowth: every foot you move costs one extra foot of movement.', 'Geröll, tiefer Schlamm, dichtes Unterholz: Jeder Fuss Bewegung kostet einen zusätzlichen Fuss.')),
  rule('slots', 'Spell slots', 'Zauberplätze', 'spell slots?', 'Zauberplätze?|Zauberplatz',
    L('In the books, casting spends spell slots. Hearthforge turns them into mana, so a spell simply costs mana by level and a long rest fills it again.', 'In den Regelbüchern verbraucht das Zaubern Zauberplätze. Hearthforge macht daraus Mana: Ein Zauber kostet je nach Grad Mana, und eine lange Rast füllt es wieder auf.')),
];

/** Spell names that are also everyday words. Narration says "the light fades", so these stay plain. */
const DISTINCT_SINGLE = new Set([
  'Fireball', 'Counterspell', 'Barkskin', 'Moonbeam', 'Polymorph', 'Thunderwave', 'Revivify', 'Cloudkill', 'Disintegrate', 'Earthquake',
  'Tsunami', 'Eyebite', 'Stoneskin', 'Clairvoyance', 'Shillelagh', 'Prestidigitation', 'Druidcraft', 'Thaumaturgy', 'Elementalism',
  'Sunbeam', 'Sunburst', 'Shatter', 'Darkvision', 'Misty', 'Blindness/Deafness',
]);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function spellCards(): LoreCard[] {
  const out: LoreCard[] = [];
  for (const ab of SPELLS) {
    if (ab.spellLevel === undefined) continue;
    if (!ab.name.includes(' ') && !DISTINCT_SINGLE.has(ab.name)) continue;
    const de = SPELLS_DE[ab.name] ?? ab.name;
    if (!de.includes(' ') && !DISTINCT_SINGLE.has(ab.name)) continue;
    const level = ab.spellLevel === 0
      ? L('Cantrip', 'Zaubertrick')
      : L(`Level ${ab.spellLevel} spell`, `Zauber des ${ab.spellLevel}. Grades`);
    out.push({
      id: `spell:${ab.id}`, kind: 'spell', name: L(ab.name, de), subtitle: level,
      text: L(ab.description, SPELLS_DE[ab.description] ?? ab.description),
      match: { en: esc(ab.name), de: esc(de) },
    });
  }
  return out;
}

let cards: LoreCard[] | null = null;

/** Every rule card: glossary words first, then conditions, rules keywords and spells. */
export function loreCards(): LoreCard[] {
  return (cards ??= [
    ...GLOSSARY.map((g): LoreCard => ({ id: `rule:${g.id}`, kind: 'rule', name: g.name, subtitle: KIND_LABEL.rule, text: g.text, match: g.match })),
    ...CONDITIONS,
    ...RULES,
    ...spellCards(),
  ]);
}

export interface LoreIndex {
  /** Finds every word of every card in a text, longest alternatives first. */
  all: RegExp;
  find: (word: string) => LoreCard | undefined;
}

const indexes: Partial<Record<Lang, LoreIndex>> = {};

/** The matcher for text written in `lang`. */
export function loreIndex(lang: Lang): LoreIndex {
  return (indexes[lang] ??= (() => {
    const all = loreCards().map((c) => ({ card: c, re: new RegExp(`^(?:${c.match[lang]})$`, 'iu') }));
    // Longer alternatives first, so "proficiency bonus" wins over "proficiency" and "Hold Person" over a shorter rule.
    const parts = loreCards().map((c) => c.match[lang]).sort((a, b) => b.length - a.length);
    return {
      all: new RegExp(`(?<![\\p{L}\\d])(?:${parts.join('|')})(?![\\p{L}\\d])`, 'giu'),
      find: (word: string) => all.find((x) => x.re.test(word))?.card,
    };
  })());
}

/** A card's text and name in the player's language. */
export const loreName = (c: LoreCard, lang: Lang) => loc(c.name, lang);
export const loreText = (c: LoreCard, lang: Lang) => loc(c.text, lang);
export const loreSubtitle = (c: LoreCard, lang: Lang) => loc(c.subtitle, lang);
