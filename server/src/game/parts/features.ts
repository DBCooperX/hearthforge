// Class features the server plays itself.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import type { Game } from '../engine';
import { SKILLS } from '../../../../shared/content';
import { maxManaOf } from '../../../../shared/build';
import { BEAST_FORMS, CLASS_FEATURES, CLASS_IDS, GROUPS, OPTIONS, RESOURCES, SUBCLASS_LEVEL, chosenIn, classAbilities, grantedChoices, hasFeature, martialDie, optionLine, optionsFor, resourceLeft, resourceMax, speedBonus } from '../../../../shared/classes';
import { SPECIES, STYLES, classFeatureLines } from '../../../../shared/rules';
import { SLOT_IDS, abilityMod, type AbilityKey, type Character, type ItemDef } from '../../../../shared/types';
import { CLASSES, profBonusFor } from '../../data/classes';
import { roll, rollMode } from '../dice';
import { cheb } from '../../../../shared/battlemap';


export class FeaturesPart {
  // ---------------------------------------------------------- class features
  // What the twelve classes can do beyond attacking and casting. The tables are in
  // shared/classes.ts; this is where the engine applies them.

  feat(this: Game, c: Character, id: string) { return hasFeature(c, id); }
  opted(this: Game, c: Character, id: string) { return !!c.options?.includes(id); }
  left(this: Game, c: Character, res: string) { return resourceLeft(c, res); }
  spendUse(this: Game, c: Character, res: string, n = 1) { (c.uses ??= {})[res] = (c.uses[res] ?? 0) + n; }
  regain(this: Game, c: Character, res: string, n: number) { if (c.uses?.[res]) c.uses[res] = Math.max(0, c.uses[res] - n); }
  mod(this: Game, c: Character, k: AbilityKey) { return abilityMod(c.abilities[k]); }
  /** The DC of a class feature: 8 + proficiency + the ability behind it. */
  dcOf(this: Game, c: Character, k: AbilityKey) { return 8 + c.profBonus + this.mod(c, k); }

  /** True the first time it is asked on a turn; the feature is then used up until the next turn begins. */
  once(this: Game, key: string): boolean {
    const combat = this.s.combat;
    if (!combat) return true;
    if ((combat.once ??= []).includes(key)) return false;
    combat.once.push(key);
    return true;
  }
  primed(this: Game, key: string) { return !!this.s.combat?.primed?.includes(key); }
  prime(this: Game, key: string) { const combat = this.s.combat; if (combat && !this.primed(key)) (combat.primed ??= []).push(key); }
  unprime(this: Game, key: string) { const combat = this.s.combat; if (combat?.primed) combat.primed = combat.primed.filter((x) => x !== key); }
  canReact(this: Game, id: string) { return !this.s.combat?.reacted?.includes(id); }
  useReaction(this: Game, id: string) { const combat = this.s.combat; if (combat) (combat.reacted ??= []).push(id); }

  /** Temporary hit points never add up: the larger amount stays. */
  giveTemp(this: Game, c: Character, n: number) { c.tempHp = Math.max(c.tempHp ?? 0, n); }

  /** The items a hero wears or holds. */
  worn(this: Game, c: Character): ItemDef[] {
    return SLOT_IDS.flatMap((slot) => (c.equipment[slot] ? [this.def(c.equipment[slot]!.defId)] : []));
  }

  /**
   * Belts, gauntlets and amulets that set an ability score: undo what they gave before, then give
   * what is worn now. A higher Constitution raises the hit point maximum with it.
   */
  applyBoosts(this: Game, c: Character) {
    const conBefore = abilityMod(c.abilities.con);
    for (const [k, v] of Object.entries(c.boost ?? {}) as [AbilityKey, number][]) c.abilities[k] -= v;
    const boost: Partial<Record<AbilityKey, number>> = {};
    for (const d of this.worn(c)) {
      for (const [k, v] of Object.entries(d.scores ?? {}) as [AbilityKey, number][]) {
        const gain = v - c.abilities[k];
        if (gain > (boost[k] ?? 0)) boost[k] = gain;
      }
    }
    for (const [k, v] of Object.entries(boost) as [AbilityKey, number][]) c.abilities[k] += v;
    c.boost = boost;
    const hp = (abilityMod(c.abilities.con) - conBefore) * c.level;
    if (hp) {
      const up = c.hp > 0;
      c.maxHp = Math.max(1, c.maxHp + hp);
      c.hp = Math.min(c.maxHp, c.hp + Math.max(0, hp));
      if (up) c.hp = Math.max(1, c.hp);
    }
  }

  wornKinds(this: Game, c: Character) {
    const armor = c.equipment.armor ? this.def(c.equipment.armor.defId).armor?.category : undefined;
    const shield = !!c.equipment.offHand && this.def(c.equipment.offHand.defId).kind === 'shield';
    return { armor, shield };
  }

  /** Paladins whose aura reaches this hero and who have the given aura feature. */
  auras(this: Game, c: Character, feature: string): Character[] {
    return this.s.characters.filter((p) => p.classId === 'paladin' && this.feat(p, feature) && this.conscious(p)
      && (p.id === c.id || this.s.phase !== 'combat' || cheb(p, c) <= (this.feat(p, 'aura_expansion') ? 6 : 2)));
  }

  /** Everything about a hero that follows from class, level, options and gear. Run after any of them changes, and when a save is loaded. */
  refresh(this: Game, c: Character) {
    if (c.companion) return this.refreshCompanion(c);
    this.applyBoosts(c);
    c.uses ??= {};
    c.options ??= [];
    c.tempHp ??= 0;
    c.form ??= null;
    c.mark ??= null;
    c.profBonus = profBonusFor(c.level);
    c.subclass = c.level >= SUBCLASS_LEVEL ? CLASSES[c.classId].subclass.name : null;
    const max = maxManaOf(c);
    if (max !== c.maxMana) { c.mana = Math.max(0, Math.min(max, c.mana + Math.max(0, max - c.maxMana))); c.maxMana = max; }
    for (const id of [...classAbilities(c.classId, c.level), ...c.options.flatMap((o) => OPTIONS[o]?.grants ?? [])]) if (!c.abilityIds.includes(id)) c.abilityIds.unshift(id);
    // Class feature lines are rebuilt from the tables, so old saves read like new heroes.
    const names = new Set([...CLASS_IDS.flatMap((id) => CLASS_FEATURES[id].map((f) => f.name)), ...Object.values(OPTIONS).map((o) => o.name), 'Empowered Cantrips']);
    const others = c.features.filter((line) => !names.has(line.split(':')[0]));
    c.features = [...classFeatureLines(c.classId, c.level), ...c.options.filter((o) => OPTIONS[o]).map((o) => optionLine(OPTIONS[o])), ...others];
    const land: Record<string, string> = { land_arid: 'fire', land_polar: 'cold', land_temperate: 'lightning', land_tropical: 'poison' };
    c.resist = [...new Set([
      ...(SPECIES[c.speciesId]?.resist ?? []),
      ...c.options.filter((o) => o.startsWith('aff_') || o.startsWith('res_')).map((o) => o.slice(4)),
      ...(this.feat(c, 'natures_ward') ? c.options.filter((o) => land[o]).map((o) => land[o]) : []),
      ...this.worn(c).flatMap((d) => d.resist ?? []),
    ])];
    const worn = this.wornKinds(c);
    const form = c.form ? BEAST_FORMS[c.form] : undefined;
    c.speed = form ? form.speed : (SPECIES[c.speciesId]?.speed ?? 30) + speedBonus(c, worn) + this.worn(c).reduce((n, d) => n + (d.speed ?? 0), 0);
    c.buffs ??= [];
    for (const b of this.buffsOf(c)) c.speed = (c.speed + (b.speed ?? 0)) * (b.speedMul ?? 1);
    c.ac = this.computeAc(c);
  }

  /** Skills, styles and options a hero could still pick for a group. */
  pickable(this: Game, c: Character, group: string, from?: string[]): string[] {
    if (group === 'style') return Object.keys(STYLES).filter((id) => !c.feats.includes(`style_${id}`));
    if (group === 'expertise') return c.skills.filter((s) => !c.expertise.includes(s) && (!from || from.includes(s)));
    if (group === 'lore') return Object.keys(SKILLS).filter((s) => !c.skills.includes(s));
    return optionsFor(c, group).map((o) => o.id);
  }

  /** Queue the choices the class has granted and the hero has not made yet. Returns what to announce. */
  reconcile(this: Game, c: Character): string[] {
    const out: string[] = [];
    for (const [group, g] of Object.entries(grantedChoices(c.classId, c.level))) {
      const waiting = c.pending.filter((p) => p.kind === 'option' && p.group === group).reduce((n, p) => n + (p.kind === 'option' ? p.count : 0), 0);
      const count = Math.min(g.count - chosenIn(c, group) - waiting, this.pickable(c, group, g.from).length);
      if (count <= 0) continue;
      c.pending.push({ id: this.uid('ch'), kind: 'option', level: c.level, group, count, ...(g.from ? { from: g.from } : {}) });
      out.push(this.t`Choose: ${this.n(GROUPS[group]?.name ?? group)}`);
    }
    return out;
  }

  takeOption(this: Game, c: Character, group: string, id: string) {
    if (group === 'style') {
      c.feats.push(`style_${id}`);
      c.features.push(STYLES[id].feature);
      this.log('system', this.t`${c.name} takes ${this.n(STYLES[id].name)}.`);
    } else if (group === 'expertise') {
      c.expertise.push(id);
      this.log('system', this.t`${c.name} gains Expertise in ${this.n(id)}.`);
    } else if (group === 'lore') {
      c.skills.push(id);
      (c.options ??= []).push('lore');
      this.log('system', this.t`${c.name} becomes proficient in ${this.n(id)}.`);
    } else {
      (c.options ??= []).push(id);
      this.log('system', this.t`${c.name} takes ${this.n(OPTIONS[id].name)}.`);
    }
  }

  /** Initiative, with the features that sharpen it. */
  heroInitiative(this: Game, c: Character, surprised = false) {
    const adv = this.feat(c, 'remarkable_athlete') || this.feat(c, 'feral_instinct');
    return this.heroD20(c, rollMode(adv, surprised)).value + this.mod(c, 'dex') + (c.feats.includes('alert') ? c.profBonus : 0);
  }

  /** What rolling initiative sets off: resources that come back, and powers that start with a fight. */
  enterFight(this: Game, c: Character) {
    const back = (feature: string, res: string, when: boolean, to?: number) => {
      if (!this.feat(c, feature) || !when) return;
      c.uses![res] = to === undefined ? 0 : Math.max(0, resourceMax(c, res) - to);
      this.log('roll', this.t`${c.name}: ${this.n(CLASS_FEATURES[c.classId].find((f) => f.id === feature)!.name)} restores ${this.n(RESOURCES[res].name)}.`);
    };
    c.uses ??= {};
    delete c.uses.fate;
    if (this.left(c, 'persistent_rage') > 0 && this.left(c, 'rage') === 0 && this.feat(c, 'persistent_rage')) { back('persistent_rage', 'rage', true); this.spendUse(c, 'persistent_rage'); }
    back('superior_inspiration', 'inspiration', this.left(c, 'inspiration') < 2, 2);
    back('archdruid', 'wild_shape', this.left(c, 'wild_shape') === 0, 1);
    back('perfect_focus', 'focus', this.left(c, 'focus') <= 3, 4);
    if (this.feat(c, 'uncanny_metabolism') && this.left(c, 'uncanny_metabolism') > 0 && this.left(c, 'focus') * 2 < resourceMax(c, 'focus')) {
      this.spendUse(c, 'uncanny_metabolism');
      c.uses.focus = 0;
      const healed = this.healChar(c, roll(`1d${martialDie(c)}`, this.rng).total + c.level);
      this.log('roll', this.t`${c.name}'s Uncanny Metabolism restores all focus and ${healed} HP.`);
    }
    if (this.opted(c, 'inv_vigor')) this.giveTemp(c, 12);
  }

  /** When the fight is over, what lasted "until the fight ends" is gone. */
  leaveFight(this: Game, c: Character) {
    const gone = ['raging', 'reckless', 'sacred weapon', 'innate sorcery', 'superior defense', 'holy nimbus', 'invisible'];
    c.conditions = c.conditions.filter((x) => !gone.includes(x));
    c.mark = null;
    this.dropConcentration(c);
    c.zone = null;
    c.haze = null;
    c.sustain = null;
    this.expireBuffs(c, 'fight');
    if (c.uses) { delete c.uses._veil; delete c.uses.fate; }
    if (c.form) { c.form = null; this.refresh(c); }
  }
}
