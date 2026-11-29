// Experience, levels and what each level brings.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ABILITIES, ABILITY_NAMES } from '../../../../shared/content';
import { applyFeat, classSpellList, maxManaOf, spellOptions } from '../../../../shared/build';
import { GROUPS, SUBCLASS_LEVEL, extraAttacks } from '../../../../shared/classes';
import { FEATS, SPECIES, loc } from '../../../../shared/rules';
import { MAX_LEVEL, XP_THRESHOLDS, abilityMod, type AbilityKey, type Character, type ChoicePick, type FeatPick, type LevelUpInfo } from '../../../../shared/types';
import { CLASSES, profBonusFor } from '../../data/classes';

import { GameError, type Game } from '../engine';

export class ProgressionPart {
  // ------------------------------------------------------------ progression

  /** Share experience among the living heroes and apply any level-ups. */
  grantXp(this: Game, total: number, reason: string) {
    const heroes = this.s.characters.filter((c) => !c.dead);
    if (!heroes.length || total <= 0) return;
    const each = Math.max(1, Math.floor(total / heroes.length));
    this.log('system', this.t`The party gains ${each * heroes.length} XP (${each} each) for ${reason}.`, { event: { type: 'xp' } });
    const leveled: string[] = [];
    for (const c of heroes) {
      c.xp += each;
      while (c.level < MAX_LEVEL && c.xp >= XP_THRESHOLDS[c.level]) { this.levelUp(c); if (!leveled.includes(c.name)) leveled.push(c.name); }
    }
    if (leveled.length) this.beats.push({ kind: 'level_up', heroes: leveled });
  }

  levelUp(this: Game, c: Character) {
    const cls = CLASSES[c.classId];
    const maxBefore = c.maxHp;
    c.level++;
    const gains: string[] = [];
    let hp = Math.max(1, cls.hitDie / 2 + 1 + abilityMod(c.abilities.con) + (SPECIES[c.speciesId]?.hpPerLevel ?? 0));
    // Draconic Resilience: one more hit point for every level, counted from the first.
    if (this.feat(c, 'draconic_resilience')) hp += c.level === SUBCLASS_LEVEL ? c.level : 1;
    c.maxHp += hp;
    if (!c.dead && c.hp > 0) c.hp += hp;
    c.hitDice++;
    gains.push(this.t`+${hp} maximum HP (now ${c.maxHp})`);
    const pb = profBonusFor(c.level);
    if (pb !== c.profBonus) { c.profBonus = pb; gains.push(this.t`Proficiency bonus rises to +${pb}`); }
    const mana = maxManaOf(c) - c.maxMana;
    if (mana > 0) { c.maxMana += mana; c.mana += mana; gains.push(this.t`+${mana} maximum mana (now ${c.maxMana})`); }
    const gain = cls.levels[c.level];
    if (c.level === SUBCLASS_LEVEL) {
      c.subclass = cls.subclass.name;
      gains.push(this.t`Subclass: ${this.n(cls.subclass.name)}. ${loc(cls.subclass.text, this.lang)}`);
    }
    const learned: string[] = [];
    for (const id of gain?.abilities ?? []) {
      if (!c.abilityIds.includes(id)) { c.abilityIds.unshift(id); learned.push(id); }
      gains.push(this.t`New ability: ${this.n(ABILITIES[id].name)}. ${this.n(ABILITIES[id].description)}`);
    }
    for (const f of gain?.features ?? []) gains.push(this.feature(f));
    for (const name of gain?.improves ?? []) gains.push(this.t`${this.n(name)} improves`);
    // Primal Champion and Body and Mind lift two abilities beyond the usual limit.
    const peak: AbilityKey[] = c.level === 20 ? (c.classId === 'barbarian' ? ['str', 'con'] : c.classId === 'monk' ? ['dex', 'wis'] : []) : [];
    if (peak.length) {
      const con = abilityMod(c.abilities.con);
      for (const k of peak) c.abilities[k] = Math.max(c.abilities[k], Math.min(25, c.abilities[k] + 4));
      const more = (abilityMod(c.abilities.con) - con) * c.level;
      c.maxHp += more;
      if (!c.dead && c.hp > 0) c.hp += more;
    }
    for (const kind of gain?.choose ?? []) {
      if (kind === 'feat') {
        c.pending.push({ id: this.uid('ch'), kind: 'feat', level: c.level });
        gains.push(c.level >= 19 ? this.t`Choose an epic boon, a feat or raise your ability scores` : this.t`Choose a feat or raise your ability scores`);
        continue;
      }
      const list = classSpellList(c.classId);
      const options = list ? spellOptions(c, list, kind) : [];
      // With a single spell left to learn there is nothing to decide.
      // Choices still waiting from earlier levels have a claim on what is left.
      const waiting = c.pending.filter((p) => p.kind === 'spell' && p.pool === kind).length;
      if (options.length === 1 && !waiting) {
        c.abilityIds.unshift(options[0]);
        learned.push(options[0]);
        gains.push(this.t`New ability: ${this.n(ABILITIES[options[0]].name)}. ${this.n(ABILITIES[options[0]].description)}`);
      } else if (options.length > Math.max(1, waiting)) {
        c.pending.push({ id: this.uid('ch'), kind: 'spell', level: c.level, pool: kind });
        gains.push(kind === 'cantrip' ? this.t`Choose a new cantrip` : this.t`Choose a new spell`);
      }
    }
    this.refresh(c);
    gains.push(...this.reconcile(c));
    // The level-up guide walks the player through this level; Primal Champion's extra hit points count too.
    (c.levelNews ??= []).push({ level: c.level, hp: c.maxHp - maxBefore, learned });
    const info: LevelUpInfo = { characterId: c.id, name: c.name, className: c.className, level: c.level, gains };
    this.log('levelup', this.t`${c.name} reaches level ${c.level}!`, { levelUp: info });
  }

  /** The player has read the level-up guide up to this level: its news is done with. */
  levelSeen(this: Game, playerId: string, characterId: string, level: number) {
    const c = this.char(characterId);
    if (c.ownerId !== playerId) throw new GameError(this.t`That hero belongs to another player`);
    if (!c.levelNews?.length) return;
    const upTo = Number.isFinite(level) ? level : c.level;
    c.levelNews = c.levelNews.filter((n) => n.level > upTo);
    if (!c.levelNews.length) delete c.levelNews;
  }

  /** Resolve a level-up choice: a feat with its sub-choices, or a new spell. */
  choose(this: Game, playerId: string, characterId: string, choiceId: string, pick: ChoicePick) {
    const c = this.char(characterId);
    if (c.ownerId !== playerId) throw new GameError(this.t`That hero belongs to another player`);
    const choice = c.pending.find((p) => p.id === choiceId);
    if (!choice) throw new GameError(this.t`That choice has already been made`);
    if (choice.kind === 'feat') {
      const feat = (pick as { feat?: FeatPick })?.feat;
      if (!feat) throw new GameError(this.t`Choose a feat or raise your ability scores`);
      const error = applyFeat(c, feat, false);
      if (error) this.fail(error);
      const def = FEATS[feat.id];
      const detail = feat.id === 'asi' ? ` (${(feat.abilities ?? []).map((k) => `${this.n(ABILITY_NAMES[k])} +1`).join(', ')})` : '';
      this.log('system', this.t`${c.name} takes ${this.n(def.name)}${detail}.`);
    } else if (choice.kind === 'option') {
      const picks = [...new Set(((pick as { options?: string[] })?.options ?? []).map(String))];
      if (picks.length !== choice.count) throw new GameError(this.t`Choose ${choice.count}: ${this.n(GROUPS[choice.group]?.name ?? choice.group)}`);
      const before = { feats: [...c.feats], features: [...c.features], expertise: [...c.expertise], skills: [...c.skills], options: [...(c.options ?? [])], logLength: this.s.log.length };
      for (const id of picks) {
        if (this.pickable(c, choice.group, choice.from).includes(id)) { this.takeOption(c, choice.group, id); continue; }
        Object.assign(c, { feats: before.feats, features: before.features, expertise: before.expertise, skills: before.skills, options: before.options });
        this.s.log.length = before.logLength;
        throw new GameError(this.t`${c.name} cannot choose that`);
      }
    } else {
      const spell = String((pick as { spell?: string })?.spell ?? '');
      const list = classSpellList(c.classId);
      if (!list || !spellOptions(c, list, choice.pool).includes(spell)) throw new GameError(this.t`${c.name} cannot learn that`);
      c.abilityIds.unshift(spell);
      this.log('system', this.t`${c.name} learns ${this.n(ABILITIES[spell].name)}.`);
    }
    c.pending = c.pending.filter((p) => p.id !== choiceId);
    this.refresh(c);
  }

  /** Validates that this player may act with this character right now. */
  actor(this: Game, playerId: string, characterId: string, needsTurn = true): Character {
    const c = this.char(characterId);
    if (c.companion) {
      // Any player may sort out a companion's gear between fights. In a fight they act on their own.
      if (this.s.phase === 'combat') throw new GameError(this.t`${c.name} acts on their own in a fight`);
      if (!this.player(playerId)) throw new GameError(this.t`Sit down at the table first`);
    } else if (!this.mayControl(playerId, c)) throw new GameError(this.t`That hero belongs to another player`);
    if (this.s.phase === 'lobby') throw new GameError(this.t`The adventure has not started`);
    if (this.s.phase === 'defeat') throw new GameError(this.t`The party has fallen. Start a new adventure.`);
    if (!this.conscious(c)) throw new GameError(c.dead ? this.t`${c.name} is dead` : this.t`${c.name} is unconscious`);
    if (needsTurn && this.s.phase === 'combat' && this.current()?.id !== c.id) throw new GameError(this.t`It is not ${c.name}'s turn`);
    return c;
  }

  spendAction(this: Game, bonus = false) {
    const combat = this.s.combat;
    if (!combat || this.s.phase !== 'combat') return;
    if (bonus) {
      if (combat.bonusUsed) throw new GameError(this.t`Bonus action already used this turn`);
      combat.bonusUsed = true;
    } else {
      if (combat.actionUsed) throw new GameError(this.t`Action already used this turn`);
      combat.actionUsed = true;
    }
  }

  canAttack(this: Game) {
    const combat = this.s.combat;
    if (combat && this.s.phase === 'combat' && combat.actionUsed && combat.attacksLeft <= 0) throw new GameError(this.t`Action already used this turn`);
  }

  /** Weapon attacks share one Attack action; Extra Attack allows a second swing. */
  spendAttack(this: Game, c: Character) {
    const combat = this.s.combat;
    if (!combat || this.s.phase !== 'combat') return;
    combat.attacked = true;
    if (!combat.actionUsed) {
      combat.actionUsed = true;
      combat.attacksLeft = extraAttacks(c) + (this.buffOn(c, 'extraAttack') ? 1 : 0);
    } else combat.attacksLeft--;
  }

  canAct(this: Game, bonus = false) {
    const combat = this.s.combat;
    if (!combat || this.s.phase !== 'combat') return;
    if (bonus ? combat.bonusUsed : combat.actionUsed) throw new GameError(bonus ? this.t`Bonus action already used this turn` : this.t`Action already used this turn`);
  }
}
