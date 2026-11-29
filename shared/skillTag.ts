// A suggested action may carry the skill it would likely test, as "[Persuasion] Convince Hendrick".
// The tag is split off: the chip shows the skill's icon and the hero's bonus, never a DC, and the
// player still decides what to do. The Dungeon Master still decides whether a roll is needed.
import { abilityMod, type Character } from './types';
import { hasFeature } from './classes';
import { SKILLS as SKILL_ABILITY } from './content';
import { germanReady, hasTranslation, tr } from './i18n';

/** Skill names in English and German, to the skill. Built on first use, again once German has arrived. */
let BY_NAME: Map<string, string> | null = null;
let withGerman = false;
function byName(): Map<string, string> {
  if (BY_NAME && withGerman === germanReady()) return BY_NAME;
  withGerman = germanReady();
  BY_NAME = new Map();
  for (const skill of Object.keys(SKILL_ABILITY)) {
    BY_NAME.set(skill, skill);
    if (hasTranslation('de', skill)) BY_NAME.set(tr('de', skill).toLowerCase(), skill);
  }
  return BY_NAME;
}

/** The text of a suggested action without its tag, and the skill the tag names (null when none or unknown). */
export function parseActionTag(raw: string): { text: string; skill: string | null } {
  const m = /^\s*([[(])([^\])]{2,30})[\])]\s*[:\-–]?\s*(.+)$/.exec(raw);
  if (!m) return { text: raw.trim(), skill: null };
  const skill = byName().get(m[2].trim().toLowerCase()) ?? null;
  // "(quietly) slip past" is part of the action; only a skill in round brackets is a tag.
  if (!skill && m[1] === '(') return { text: raw.trim(), skill: null };
  return { text: m[3].trim(), skill };
}

/** A hero's bonus for a skill check, as the server rolls it: the skill's own ability modifier, plus proficiency (doubled with expertise). */
export function skillBonus(c: Pick<Character, 'abilities' | 'skills' | 'expertise' | 'profBonus'> & Partial<Pick<Character, 'classId' | 'level'>>, skill: string): number {
  const ability = SKILL_ABILITY[skill];
  if (!ability) return 0;
  // Jack of All Trades: half proficiency where there is none, as in the roll the server makes.
  const jack = c.classId && c.level && hasFeature({ classId: c.classId, level: c.level }, 'jack_of_all_trades') ? Math.floor(c.profBonus / 2) : 0;
  const prof = c.skills.includes(skill) ? c.profBonus * (c.expertise.includes(skill) ? 2 : 1) : jack;
  return abilityMod(c.abilities[ability]) + prof;
}
