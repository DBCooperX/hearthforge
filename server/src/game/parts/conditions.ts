// Conditions on heroes and monsters, saving throws and the heroes' defences.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { BEAST_FORMS, RESOURCES, inspirationDie, martialDie, saveProfs } from '../../../../shared/classes';
import { SPELL_BUFFS } from '../../../../shared/spells';
import { abilityMod, type AbilityDef, type AbilityKey, type Character, type RollInfo } from '../../../../shared/types';
import { MONSTERS, type MonsterAttack, type Rider } from '../../data/monsters';
import { EXPOSED, HAMPERED, HELD, HELPLESS, HERO_CONDITIONS, INCAPACITATING, type EffectEnd, type HeroEffect } from '../../../../shared/conditions';
import { d20, roll, rollDie, rollMode, signed, type RollMode } from '../dice';
import { cheb } from '../../../../shared/battlemap';
import { SIZES } from '../../../../shared/monsterLook';

import { GameError, Monster, MonsterEffect, MONSTER_CONDITIONS, MONSTER_SKIPS, MONSTER_EXPOSED, MONSTER_HAMPERED, MonsterActResult, Pt, type Game } from '../engine';

export class ConditionsPart {
  // ---------------------------------------------------- conditions on heroes

  incapacitated(this: Game, c: Character) { return INCAPACITATING.some((x) => c.conditions.includes(x)); }

  /** Living monsters this hero is frightened of. */
  frighteners(this: Game, c: Character): Monster[] {
    return (c.effects ?? []).filter((e) => e.condition === 'frightened').map((e) => this.s.monsters.find((m) => m.id === e.sourceId && m.alive)).filter((m): m is Monster => !!m);
  }

  /** Does a condition give this hero disadvantage on attack rolls? */
  hampered(this: Game, c: Character) {
    return HAMPERED.some((x) => c.conditions.includes(x)) || this.frighteners(c).length > 0;
  }

  /** Rebuild the condition chips from the effects in force. */
  syncConditions(this: Game, c: Character) {
    const own = c.conditions.filter((x) => !(HERO_CONDITIONS as readonly string[]).includes(x));
    const now = new Set<string>();
    for (const e of c.effects ?? []) { now.add(e.condition); if (e.also) now.add(e.also); }
    c.conditions = [...own, ...now];
  }

  /** Lift the effects that match, and say so. */
  endEffects(this: Game, c: Character, which: (e: HeroEffect) => boolean, quiet = false) {
    const gone = (c.effects ?? []).filter(which);
    if (!gone.length) return;
    c.effects = (c.effects ?? []).filter((e) => !gone.includes(e));
    this.syncConditions(c);
    if (quiet || c.dead) return;
    const names = [...new Set(gone.flatMap((e) => [e.condition, ...(e.also ? [e.also] : [])]))].filter((x) => !c.conditions.includes(x));
    if (names.length) this.log('roll', this.t`${c.name} is no longer ${names.map((x) => this.n(x)).join(', ')}.`);
  }

  /** When a fight is over, what the monsters did to the heroes wears off. */
  clearEffects(this: Game) {
    for (const c of this.party()) {
      if (!c.effects?.length) continue;
      c.effects = [];
      this.syncConditions(c);
    }
  }

  /** A hero's saving throw bonus: the ability, proficiency for the saves of the class, and a paladin's Aura of Protection. */
  heroSaveMod(this: Game, c: Character, ability: AbilityKey) {
    const aura = Math.max(0, ...this.auras(c, 'aura_of_protection').map((p) => Math.max(1, this.mod(p, 'cha'))));
    const items = this.worn(c).reduce((n, d) => n + (d.saveBonus ?? 0), 0);
    return abilityMod(c.abilities[ability]) + (saveProfs(c).includes(ability) ? c.profBonus : 0) + aura + items;
  }

  /** A hero's saving throw, rolled and logged. `vs` is the condition at stake, for species and features that resist it. */
  heroSave(this: Game, c: Character, ability: AbilityKey, dc: number, against: string, vs?: string): boolean {
    const save = this.n(ability.toUpperCase());
    const ward = this.wards(c, vs);
    if (ward) {
      this.log('roll', this.t`${c.name} cannot be ${this.n(vs!)} (${this.n(ward)}).`);
      return true;
    }
    if ((ability === 'str' || ability === 'dex') && HELPLESS.some((x) => c.conditions.includes(x))) {
      this.log('roll', this.t`${c.name} cannot resist ${against}: the ${save} save fails automatically.`);
      return false;
    }
    const adv = (vs === 'charmed' && c.speciesId === 'elf') || (vs === 'frightened' && c.speciesId === 'halfling') || (vs === 'poisoned' && c.speciesId === 'dwarf')
      || (c.speciesId === 'gnome' && (ability === 'int' || ability === 'wis' || ability === 'cha'))
      || (ability === 'dex' && this.feat(c, 'danger_sense') && !this.incapacitated(c)) || (ability === 'str' && c.conditions.includes('raging'))
      || this.buffsOf(c).some((b) => b.saveAdv === 'all' || b.saveAdv?.includes(ability));
    const mode = rollMode(adv, ability === 'dex' && c.conditions.includes('restrained'));
    const mod = this.heroSaveMod(c, ability) + this.blessDie(c);
    const r = this.heroD20(c, mode);
    let total = r.value + mod;
    // Indomitable Might: a Strength save is never lower than the Strength score.
    if (ability === 'str' && this.feat(c, 'indomitable_might')) total = Math.max(total, c.abilities.str);
    const ok = total >= dc;
    const info: RollInfo = { actor: c.name, label: this.t`${save} save against ${against}`, die: r.value, rolls: r.rolls, mode, modifier: mod, total, target: { kind: 'DC', value: dc }, outcome: ok ? 'success' : 'failure' };
    this.log('roll', this.t`${c.name}: ${save} save against ${against}, ${this.d20Text(r, mode)}${signed(mod)} = ${total} vs DC ${dc}. ${ok ? this.t`Success.` : this.t`Failure.`}`, { roll: info });
    if (ok) return true;
    // Second chances, cheapest first.
    const verdict = (good: boolean) => (good ? this.t`Success.` : this.t`Failure.`);
    const add = (what: string, n: number) => {
      total += n;
      this.log('roll', this.t`${c.name}: ${this.n(what)} adds ${n}, ${total} vs DC ${dc}. ${verdict(total >= dc)}`);
      return total >= dc;
    };
    const again = (what: string, bonus: number, how: RollMode = 'normal') => {
      const r2 = this.heroD20(c, how);
      const t2 = r2.value + mod + bonus;
      this.log('roll', this.t`${c.name}: ${what} rolls the save again, ${this.d20Text(r2, how)}${signed(mod + bonus)} = ${t2} vs DC ${dc}. ${verdict(t2 >= dc)}`);
      return t2 >= dc;
    };
    if (c.inspired) {
      const die = rollDie(c.inspired, this.rng);
      c.inspired = undefined;
      if (add('Bardic Inspiration', die)) return true;
    }
    if (this.feat(c, 'dark_ones_own_luck') && this.left(c, 'dark_luck') > 0) {
      this.spendUse(c, 'dark_luck');
      if (add("Dark One's Own Luck", rollDie(10, this.rng))) return true;
    }
    if (c.feats.includes('boon_fate') && this.s.phase === 'combat' && !c.uses?.fate) {
      (c.uses ??= {}).fate = 1;
      if (add('Boon of Fate', roll('2d4', this.rng).total)) return true;
    }
    if (this.feat(c, 'indomitable') && this.left(c, 'indomitable') > 0) {
      this.spendUse(c, 'indomitable');
      if (again(this.n('Indomitable'), c.level)) return true;
    }
    if (this.feat(c, 'disciplined_survivor') && this.left(c, 'focus') > 0) {
      this.spendUse(c, 'focus');
      if (again(this.n('Disciplined Survivor'), 0)) return true;
    }
    if (vs === 'charmed' || vs === 'frightened') {
      const bard = this.s.characters.find((b) => this.feat(b, 'countercharm') && this.conscious(b) && !this.incapacitated(b) && this.canReact(b.id) && (b.id === c.id || cheb(b, c) <= 6));
      if (bard) {
        this.useReaction(bard.id);
        if (again(this.t`${bard.name}'s Countercharm`, 0, 'advantage')) return true;
      }
    }
    return false;
  }

  /** "13 slashing damage + 5 fire damage" */
  dmgText(this: Game, parts: { amount: number; type: string }[]) {
    return parts.map((p) => `${p.amount} ${this.n(`${p.type} damage`)}`).join(' + ');
  }

  /**
   * Damage of one or more types against a hero: resistances halve their share, reactions
   * blunt an attack, temporary hit points go first, and a sleeper wakes.
   */
  hurtHero(this: Game, c: Character, parts: { amount: number; type: string }[], opts: { attack?: boolean } = {}): { total: number; down: boolean; resisted: boolean; parts: { amount: number; type: string }[] } {
    let resisted = false;
    const stone = c.conditions.includes('petrified');
    let dealt = parts.map((p) => {
      if (stone || this.resists(c, p.type)) { resisted = true; return { type: p.type, amount: Math.floor(p.amount / 2) }; }
      return { ...p };
    });
    const sum = () => dealt.reduce((n, p) => n + p.amount, 0);
    if (opts.attack && sum() > 0 && this.s.combat && !this.incapacitated(c) && this.canReact(c.id)) {
      const physical = (t: string) => ['bludgeoning', 'piercing', 'slashing'].includes(t);
      if (this.feat(c, 'uncanny_dodge') || this.feat(c, 'superior_hunters_defense')) {
        this.useReaction(c.id);
        dealt = dealt.map((p) => ({ type: p.type, amount: Math.floor(p.amount / 2) }));
        this.log('roll', this.t`${c.name} twists away and halves the blow.`);
      } else if (this.feat(c, 'deflect_attacks') && (this.feat(c, 'deflect_energy') || dealt.some((p) => physical(p.type)))) {
        this.useReaction(c.id);
        let cut = roll('1d10', this.rng).total + this.mod(c, 'dex') + c.level;
        const before = sum();
        for (const p of dealt) {
          if (!this.feat(c, 'deflect_energy') && !physical(p.type)) continue;
          const off = Math.min(cut, p.amount);
          p.amount -= off; cut -= off;
        }
        this.log('roll', this.t`${c.name} deflects the attack, reducing the damage by ${before - sum()}.`);
      }
    }
    // Resistance (the cantrip): the first damage of a round is a die smaller.
    if (sum() > 0 && this.buffOn(c, 'soak') && this.once(`${c.id}:soak`)) {
      let cut = this.buffsOf(c).reduce((n, b) => n + (b.soak ? roll(b.soak, this.rng).total : 0), 0);
      for (const p of dealt) { const off = Math.min(cut, p.amount); p.amount -= off; cut -= off; }
    }
    const total = sum();
    const soaked = Math.min(c.tempHp ?? 0, total);
    if (soaked) c.tempHp = (c.tempHp ?? 0) - soaked;
    const down = total - soaked > 0 ? this.damageChar(c, total - soaked) : false;
    if (total > 0) this.endEffects(c, (e) => e.condition === 'asleep');
    if (down) this.endEffects(c, () => true, true);
    if (total > 0) this.concentrationCheck(c, total);
    return { total, down, resisted, parts: dealt };
  }

  /** Shove a hero straight away from a monster, as far as the ground allows. */
  pushHero(this: Game, c: Character, m: Monster, feet: number) {
    const from = this.mcentre(m);
    const sx = Math.sign(Math.round(c.x - from.x)), sy = Math.sign(Math.round(c.y - from.y));
    if (!sx && !sy) return;
    const path: Pt[] = [];
    for (let i = 0; i < Math.floor(feet / 5); i++) {
      const next = { x: c.x + sx, y: c.y + sy };
      if (!this.walkable(next.x, next.y) || this.monsterAt(next.x, next.y) || this.charAt(next.x, next.y, c.id)) break;
      c.x = next.x; c.y = next.y; path.push(next);
    }
    if (path.length) {
      this.moves.push({ id: c.id, path });
      this.log('roll', this.t`${c.name} is hurled ${path.length * 5} ft back.`);
    }
  }

  /**
   * What a hit or a failed save does besides damage: a condition, a shove. Returns the
   * condition applied, if any. `repeat` is the save that may end it at the end of each turn.
   */
  applyRider(this: Game, c: Character, r: Rider, m: Monster, source: string, repeat?: { ability: AbilityKey; dc: number }): string | null {
    // Heroes are Medium (or Small, which every size limit in the SRD includes).
    if (r.maxSize && SIZES.indexOf(r.maxSize) < SIZES.indexOf('small')) return null;
    if (r.ifMoved && (m.movedFt ?? 0) < r.ifMoved) return null;
    if (r.save && this.heroSave(c, r.save.ability, r.save.dc, this.n(source), r.condition)) return null;
    if (r.extra) {
      const res = this.hurtHero(c, [{ amount: this.rollDmg(r.extra.dice), type: r.extra.type }]);
      this.log('roll', this.t`The charge hits ${c.name} for another ${this.dmgText(res.parts)}.` + (res.down ? ` ${this.t`${c.name} falls unconscious!`}` : ''));
      if (!this.conscious(c)) return null;
    }
    if (r.push) this.pushHero(c, m, r.push);
    if (!r.condition) return null;
    const rename = (x: string) => (x === 'unconscious' ? 'asleep' : x);
    const condition = rename(r.condition);
    const ward = this.wards(c, condition);
    if (ward) {
      this.log('roll', this.t`${c.name} cannot be ${this.n(condition)} (${this.n(ward)}).`);
      return null;
    }
    const save = repeat ?? r.save;
    let ends: EffectEnd = r.ends ?? 'minute';
    if (ends === 'save_end' && !save) ends = 'minute';
    const e: HeroEffect = {
      condition, sourceId: m.id, source, ends,
      ...(r.also ? { also: rename(r.also) } : {}),
      ...(ends === 'save_end' || ends === 'minute' ? { rounds: 10 } : {}),
      ...(ends === 'save_end' && save ? { save } : {}),
      ...(r.escapeDc ? { escapeDc: r.escapeDc } : {}),
      ...(r.escalate ? { escalate: rename(r.escalate) } : {}),
      ...(r.noHealing ? { noHealing: true } : {}),
      ...(ends === 'source_end' && this.acting === m.id ? { skip: true } : {}),
    };
    const already = (c.effects ?? []).some((x) => x.condition === condition);
    c.effects = (c.effects ?? []).filter((x) => !(x.condition === condition && x.sourceId === m.id));
    c.effects.push(e);
    if (INCAPACITATING.includes(condition)) c.conditions = c.conditions.filter((x) => x !== 'dodging');
    this.syncConditions(c);
    if (!already) {
      const what = [condition, ...(e.also ? [e.also] : [])].map((x) => this.n(x)).join(', ');
      this.log('roll', this.t`${c.name} is now ${what}.` + (e.escapeDc ? ` ${this.t`Breaking free takes an action and a check against DC ${e.escapeDc}.`}` : ''));
    }
    return condition;
  }

  /** Is the monster that grapples this hero still there and close enough to hold on? */
  holds(this: Game, e: HeroEffect, c: Character) {
    const m = this.s.monsters.find((x) => x.id === e.sourceId);
    return !!m && m.alive && this.mdist(m, c) <= Math.max(1, this.monsterReach(m));
  }

  /**
   * The start of a hero's turn in a fight. Auras of nearby monsters take their toll, short
   * effects run out, a hero knocked down gets up. Returns false when the hero cannot act:
   * the turn is then spent, including the saving throws that come at its end.
   */
  heroTurnStart(this: Game, c: Character): boolean {
    const combat = this.s.combat!;
    c.conditions = c.conditions.filter((x) => x !== 'reckless');
    this.expireBuffs(c, 'turn');
    for (const b of c.buffs ?? []) if (SPELL_BUFFS[b.id]?.tempTurn && b.n) this.giveTemp(c, b.n);
    this.zoneTick(c);
    if (this.s.phase !== 'combat') return false;
    for (const m of this.s.monsters) this.liftMonster(m, (e) => e.untilHero === c.id);
    // Survivor: a badly hurt champion rallies at the start of every turn.
    if (this.feat(c, 'survivor') && c.hp > 0 && c.hp * 2 <= c.maxHp) {
      const healed = this.healChar(c, 5 + this.mod(c, 'con'));
      if (healed) this.log('roll', this.t`${c.name} rallies and regains ${healed} HP (Survivor).`);
    }
    this.endEffects(c, (e) => e.ends === 'target_start');
    this.endEffects(c, (e) => e.ends === 'escape' && !this.holds(e, c));
    for (const m of this.s.monsters) {
      if (!m.alive) continue;
      for (const sp of (MONSTERS[m.defId].specials ?? []).filter((s) => s.slot === 'aura')) {
        if (!this.conscious(c)) break;
        if (m.shrugged?.includes(`${sp.name}:${c.id}`) || this.mdist(m, c) * 5 > (sp.area?.size ?? 5)) continue;
        if ((c.effects ?? []).some((e) => e.sourceId === m.id && e.source === sp.name)) continue;
        this.resolveSpecial(m, sp, [c]);
      }
    }
    if (!this.conscious(c)) return false;
    if (this.incapacitated(c)) {
      const why = INCAPACITATING.filter((x) => c.conditions.includes(x)).map((x) => this.n(x)).join(', ');
      this.log('system', this.t`${c.name} is ${why} and loses the turn.`);
      this.heroTurnEnd(c);
      return false;
    }
    if (HELD.some((x) => c.conditions.includes(x))) combat.movementLeft = 0;
    else if (c.conditions.includes('prone')) {
      this.endEffects(c, (e) => e.condition === 'prone', true);
      combat.movementLeft = Math.ceil(combat.movementLeft / 2);
      this.log('roll', this.t`${c.name} gets back up, which costs half the movement.`);
    }
    return true;
  }

  /** The end of a hero's turn: effects that last until now run out, and saves against lasting ones are repeated. */
  heroTurnEnd(this: Game, c: Character) {
    if (this.feat(c, 'self_restoration')) this.endEffects(c, (e) => ['charmed', 'frightened', 'poisoned'].includes(e.condition));
    if (c.uses?._veil && --c.uses._veil <= 0) {
      delete c.uses._veil;
      c.conditions = c.conditions.filter((x) => x !== 'invisible');
      this.log('roll', this.t`${c.name} is visible again.`);
    }
    for (const e of [...(c.effects ?? [])]) {
      if (!c.effects?.includes(e)) continue;
      if (e.ends === 'target_end') { this.endEffects(c, (x) => x === e); continue; }
      if (e.ends === 'save_end' && e.save) {
        if (this.heroSave(c, e.save.ability, e.save.dc, this.n(e.source ?? e.condition), e.condition)) { this.endEffects(c, (x) => x === e); continue; }
        if (e.escalate) {
          e.condition = e.escalate;
          delete e.escalate;
          if (e.condition === 'petrified') { e.ends = 'combat'; delete e.rounds; delete e.save; }
          else if (e.condition === 'asleep') { e.ends = 'minute'; e.rounds = 10; }
          this.syncConditions(c);
          this.log('roll', this.t`It gets worse: ${c.name} is now ${this.n(e.condition)}.`);
          continue;
        }
      }
      if (e.rounds !== undefined && --e.rounds <= 0) this.endEffects(c, (x) => x === e);
    }
  }

  /** Break free: an action, and a Strength (Athletics) or Dexterity (Acrobatics) check against the escape DC. */
  escape(this: Game, playerId: string, characterId: string) {
    const c = this.actor(playerId, characterId);
    const e = (c.effects ?? []).find((x) => x.escapeDc);
    if (!e || this.s.phase !== 'combat' || !this.s.combat) throw new GameError(this.t`${c.name} is not held by anything`);
    this.spendAction();
    const skill = (ability: AbilityKey, name: string) => abilityMod(c.abilities[ability]) + (c.skills.includes(name) ? c.profBonus * (c.expertise.includes(name) ? 2 : 1) : 0);
    const mod = Math.max(skill('str', 'athletics'), skill('dex', 'acrobatics'));
    const mode: RollMode = c.conditions.includes('poisoned') ? 'disadvantage' : 'normal';
    const r = this.heroD20(c, mode);
    const total = r.value + mod;
    const ok = total >= e.escapeDc!;
    const info: RollInfo = { actor: c.name, label: this.t`Break free`, die: r.value, rolls: r.rolls, mode, modifier: mod, total, target: { kind: 'DC', value: e.escapeDc! }, outcome: ok ? 'success' : 'failure' };
    this.log('roll', this.t`${c.name} strains to break free: ${this.d20Text(r, mode)}${signed(mod)} = ${total} vs DC ${e.escapeDc}. ${ok ? this.t`Free!` : this.t`The grip holds.`}`, { roll: info });
    if (!ok) return;
    this.endEffects(c, (x) => x === e, true);
    if (!HELD.some((x) => c.conditions.includes(x))) this.s.combat.movementLeft = Math.floor(c.speed / 5);
  }

  /** How many squares a monster's melee attacks reach. */
  monsterReach(this: Game, m: Monster) {
    const melee = MONSTERS[m.defId].attacks.filter((a) => !a.ranged);
    return melee.length ? Math.max(1, Math.floor(Math.max(...melee.map((a) => a.range)) / 5)) : 0;
  }

  /** Monsters that get an opportunity attack when a hero steps from `from` to `to`. */
  monstersLeftBy(this: Game, c: Character, from: Pt, to: Pt): Monster[] {
    const reacted = this.s.combat?.reacted ?? [];
    return this.s.monsters.filter((m) => {
      if (!m.alive || reacted.includes(m.id) || this.mHelpless(m)) return false;
      const reach = this.monsterReach(m);
      return reach > 0 && this.mdist(m, from) <= reach && this.mdist(m, to) > reach && this.monsterSees(m, c);
    });
  }

  /** Roll one monster attack against a hero and apply it: damage of every type it deals, then what else a hit does. */
  monsterStrike(this: Game, m: Monster, target: Character, chosen: MonsterAttack, opts: { reaction?: boolean } = {}): NonNullable<MonsterActResult['attack']> {
    const def = MONSTERS[m.defId];
    if (!m.alive) return { name: chosen.name, target: target.name, hit: false, crit: false, damage: 0, targetHp: target.hp, targetDown: false };
    const dist = this.mdist(m, target) * 5;
    const eye = this.mpoint(m, target);
    const label = this.n(chosen.name);
    const finish = (crit: boolean, hadAdv: boolean, head: string, info?: (outcome: RollInfo['outcome'], damage?: RollInfo['damage']) => RollInfo): NonNullable<MonsterActResult['attack']> => {
      const parts = [{ amount: this.rollDmg(chosen.damage, crit), type: chosen.damageType }];
      for (const x of chosen.extra ?? []) if (!x.ifAdv || hadAdv) parts.push({ amount: this.rollDmg(x.dice, crit), type: x.type });
      parts[0].amount = Math.max(1, parts[0].amount);
      const res = this.hurtHero(target, parts, { attack: true });
      const dmg = this.dmgText(res.parts) + (res.resisted ? ` ${this.t`(resisted, halved)`}` : '');
      const text = info ? this.t`${head} ${crit ? this.t`Critical hit` : this.t`Hit`} for ${dmg}.` : this.t`${head} ${dmg}.`;
      this.log('roll', text + (res.down ? ` ${this.t`${target.name} falls unconscious!`}` : ''), info ? { roll: info(crit ? 'crit' : 'hit', { amount: res.total, type: chosen.damageType }) } : {});
      const condition = chosen.rider && this.conscious(target) ? this.applyRider(target, chosen.rider, m, chosen.name) : null;
      // Fire Shield burns whoever strikes from close by; Hellish Rebuke answers the hurt.
      const thorns = this.buffsOf(target).find((b) => b.thorns);
      if (thorns?.thorns && m.alive && this.mdist(m, target) <= 1) {
        const back = this.damageMonster(m, roll(thorns.thorns.dice, this.rng).total, thorns.thorns.type);
        this.log('roll', this.t`Flames lash back at ${m.name} for ${back.dealt} ${this.n(`${thorns.thorns.type} damage`)}.${back.note}`);
      }
      if (res.total > 0) this.rebuke(target, m);
      // Retaliation: a berserker hurt from close by strikes back at once.
      if (this.feat(target, 'retaliation') && this.conscious(target) && !this.incapacitated(target) && this.canReact(target.id) && m.alive && this.mdist(m, target) <= 1 && this.s.phase === 'combat') {
        this.useReaction(target.id);
        this.log('roll', this.t`${target.name} retaliates!`);
        this.strike(target, m, { reaction: true });
      }
      return { name: chosen.name, target: target.name, hit: true, crit, damage: res.total, targetHp: target.hp, targetDown: res.down || !this.conscious(target), ...(condition ? { condition } : {}) };
    };
    if (chosen.auto) return finish(false, false, this.t`${label} strikes ${target.name} unerringly:`);
    const adjacentFoe = this.consciousChars().some((c) => this.mdist(m, c) <= 1);
    const pack = !!def.packTactics && this.s.monsters.some((o) => o.alive && o.id !== m.id && this.mdist(o, target) <= 1);
    const seen = this.sight(m.name, target.name, this.monsterSees(m, target), this.heroSees(target, m));
    const prone = target.conditions.includes('prone');
    const held = (target.effects ?? []).some((e) => e.sourceId === m.id && (e.condition === 'grappled' || e.also === 'grappled'));
    const edge = chosen.advIf === 'grappled' ? held : chosen.advIf === 'wounded' ? target.hp < target.maxHp : chosen.advIf === 'first_round' ? this.s.combat?.round === 1 : false;
    // Elusive: nothing gives an attacker advantage against a rogue who can still act.
    const elusive = this.feat(target, 'elusive') && !this.incapacitated(target);
    const adv = !elusive && (pack || seen.adv || edge || target.conditions.includes('reckless') || EXPOSED.some((x) => target.conditions.includes(x)) || (prone && dist <= 5) || (!!def.flags?.bloodiedFury && m.hp * 2 <= m.maxHp));
    const dis = seen.dis || target.conditions.includes('dodging') || target.conditions.includes('invisible') || (prone && dist > 5) || (!!chosen.ranged && (adjacentFoe || dist > chosen.range || this.windy()))
      || MONSTER_HAMPERED.some((x) => this.mHas(m, x)) || this.buffOn(target, 'blur')
      || this.buffsOf(target).some((b) => b.wardTypes?.includes(def.type))
      || (this.feat(target, 'defensive_tactics') && !!this.s.combat?.once?.includes(`${m.id}:hit:${target.id}`));
    const mode = rollMode(adv, dis);
    const r = d20(this.rng, mode);
    const total = r.value + chosen.toHit - (this.mHas(m, 'baned') ? rollDie(4, this.rng) : 0);
    const cover = chosen.ranged ? this.coverBonus(eye, target) : 0;
    const ac = target.ac + cover;
    const head = (opts.reaction ? this.t`Opportunity attack! ` : '') + this.t`${m.name} attacks ${target.name} with ${label}: ${this.d20Text(r, mode)}${signed(chosen.toHit)} = ${total} vs AC ${ac}.` + (cover ? ` ${this.t`${target.name} has half cover.`}` : '') + seen.note;
    const info = (outcome: RollInfo['outcome'], damage?: RollInfo['damage']): RollInfo =>
      ({ actor: m.name, label: (opts.reaction ? `${this.t`Opportunity attack`}: ` : '') + label, die: r.value, rolls: r.rolls, mode, modifier: chosen.toHit, total, target: { kind: 'AC', value: ac, name: target.name }, outcome, damage });
    if (r.value === 1 || (r.value !== 20 && total < ac)) {
      this.log('roll', this.t`${head} Miss.`, { roll: info('miss') });
      return { name: chosen.name, target: target.name, hit: false, crit: false, damage: 0, targetHp: target.hp, targetDown: false };
    }
    if (this.shieldReaction(target, total, ac, r.value === 20)) {
      this.log('roll', this.t`${head} The blow glances off: Miss.`, { roll: info('miss') });
      return { name: chosen.name, target: target.name, hit: false, crit: false, damage: 0, targetHp: target.hp, targetDown: false };
    }
    // Mirror Image: a d6 for each double; on a 3 or more one of them takes the hit instead.
    const images = (target.buffs ?? []).find((b) => (b.images ?? 0) > 0);
    if (images && Array.from({ length: images.images! }, () => rollDie(6, this.rng)).some((x) => x >= 3)) {
      images.images!--;
      this.log('roll', this.t`${head} The blow strikes a mirror image, which bursts (${images.images} left).`, { roll: info('miss') });
      if (!images.images) this.removeBuffs(target, (b) => b === images);
      return { name: chosen.name, target: target.name, hit: false, crit: false, damage: 0, targetHp: target.hp, targetDown: false };
    }
    // Cutting Words: a bard nearby spends inspiration to turn the hit into a miss, when the die could do it.
    const bard = r.value === 20 ? undefined : this.s.characters.find((b) => this.feat(b, 'cutting_words') && this.conscious(b) && !this.incapacitated(b) && this.canReact(b.id) && this.left(b, 'inspiration') > 0
      && this.mdist(m, b) <= 12 && total - inspirationDie(b) < ac);
    if (bard) {
      const die = rollDie(inspirationDie(bard), this.rng);
      this.spendUse(bard, 'inspiration');
      this.useReaction(bard.id);
      if (total - die < ac) {
        this.log('roll', this.t`${head} ${bard.name}'s Cutting Words take ${die} off the roll: Miss.`, { roll: info('miss') });
        return { name: chosen.name, target: target.name, hit: false, crit: false, damage: 0, targetHp: target.hp, targetDown: false };
      }
      this.log('roll', this.t`${bard.name}'s Cutting Words take ${die} off the roll, but the blow still lands.`);
    }
    this.once(`${m.id}:hit:${target.id}`);
    // A hit on a paralysed or sleeping hero from right next to them is a critical hit.
    const crit = r.value === 20 || (dist <= 5 && (target.conditions.includes('paralyzed') || target.conditions.includes('asleep')));
    return finish(crit, mode === 'advantage', head, info);
  }

  // -------------------------------------------------- conditions on monsters

  syncMonster(this: Game, m: Monster) {
    const own = m.conditions.filter((x) => !MONSTER_CONDITIONS.includes(x));
    m.conditions = [...own, ...new Set((m.effects ?? []).map((e) => e.condition))];
  }

  mHas(this: Game, m: Monster, condition: string) { return (m.effects ?? []).some((e) => e.condition === condition); }
  /** Stunned, dazed or turned: it loses its turn and cannot react. */
  mHelpless(this: Game, m: Monster) { return (m.effects ?? []).some((e) => MONSTER_SKIPS.includes(e.condition)); }
  /** Restrained, blinded, asleep, outlined, stunned...: attacks against it have advantage. */
  mExposed(this: Game, m: Monster) { return (m.effects ?? []).some((e) => MONSTER_EXPOSED.includes(e.condition)); }
  /** Its armor class, two lower while it is slowed. */
  mAc(this: Game, m: Monster) { return MONSTERS[m.defId].ac - (this.mHas(m, 'slowed') ? 2 : 0); }

  /** Put a condition on a monster, unless its kind is immune to it. */
  afflict(this: Game, m: Monster, condition: string, e: Omit<MonsterEffect, 'condition'> = {}): boolean {
    if (!m.alive) return false;
    const def = MONSTERS[m.defId];
    const immune = def.conditionImmune ?? [];
    if (immune.includes(condition) || (condition === 'turned' && immune.includes('frightened')) || (condition === 'incapacitated' && immune.includes('stunned'))) {
      this.log('roll', this.t`${m.name} cannot be ${this.n(condition)}.`);
      return false;
    }
    const had = this.mHas(m, condition);
    m.effects = [...(m.effects ?? []).filter((x) => x.condition !== condition), { condition, ...e }];
    this.syncMonster(m);
    if (!had) this.log('roll', this.t`${m.name} is now ${this.n(condition)}.`);
    return true;
  }

  liftMonster(this: Game, m: Monster, which: (e: MonsterEffect) => boolean) {
    const gone = (m.effects ?? []).filter(which);
    if (!gone.length) return;
    m.effects = (m.effects ?? []).filter((e) => !gone.includes(e));
    this.syncMonster(m);
    if (m.alive) this.log('roll', this.t`${m.name} is no longer ${gone.map((e) => this.n(e.condition)).join(', ')}.`);
  }

  /** A monster's saving throw against a hero's feature, with Magic Resistance and Legendary Resistance. */
  monsterSave(this: Game, m: Monster, ability: AbilityKey, dc: number, against: string, opts: { spell?: boolean; dis?: boolean } = {}): boolean {
    const def = MONSTERS[m.defId];
    const save = this.n(ability.toUpperCase());
    if ((ability === 'str' || ability === 'dex') && (this.mHas(m, 'stunned') || this.mHas(m, 'paralyzed'))) {
      this.log('roll', this.t`${m.name} cannot resist ${against}: the ${save} save fails automatically.`);
      return false;
    }
    const mod = def.saves[ability] ?? 0;
    const mode = rollMode(!!def.flags?.magicResistance && !!opts.spell, !!opts.dis);
    const r = d20(this.rng, mode);
    const total = r.value + mod;
    let ok = total >= dc;
    const info: RollInfo = { actor: m.name, label: this.t`${save} save against ${against}`, die: r.value, rolls: r.rolls, mode, modifier: mod, total, target: { kind: 'DC', value: dc }, outcome: ok ? 'success' : 'failure' };
    this.log('roll', this.t`${m.name}: ${save} save against ${against}, ${this.d20Text(r, mode)}${signed(mod)} = ${total} vs DC ${dc}. ${ok ? this.t`Success.` : this.t`Failure.`}`, { roll: info });
    if (!ok && (m.legRes ?? def.flags?.legendaryResistance ?? 0) > 0) {
      m.legRes = (m.legRes ?? def.flags!.legendaryResistance!) - 1;
      this.log('roll', this.t`${m.name} fails the save but shrugs it off with Legendary Resistance (${m.legRes} left).`);
      ok = true;
    }
    return ok;
  }

  /** Shove a monster straight away from a point, as far as the ground allows. */
  pushMonster(this: Game, m: Monster, from: Pt, feet: number) {
    const centre = this.mcentre(m);
    const sx = Math.sign(Math.round(centre.x - from.x)), sy = Math.sign(Math.round(centre.y - from.y));
    if ((!sx && !sy) || !m.alive) return;
    const path: Pt[] = [];
    for (let i = 0; i < Math.floor(feet / 5); i++) {
      const next = { x: m.x + sx, y: m.y + sy };
      if (this.monsterBlocked(next, m)) break;
      m.x = next.x; m.y = next.y; path.push(next);
    }
    if (path.length) {
      this.moves.push({ id: m.id, path });
      this.log('roll', this.t`${m.name} is hurled ${path.length * 5} ft back.`);
    }
  }

  /** Damage of several types against one monster. Returns what got through, as text and in total. */
  hitParts(this: Game, m: Monster, parts: { amount: number; type: string }[], pierce = false) {
    const dealt: { amount: number; type: string }[] = [];
    let note = '';
    for (const p of parts) {
      if (p.amount <= 0) continue;
      const res = this.damageMonster(m, p.amount, p.type, pierce);
      const same = dealt.find((d) => d.type === p.type);
      if (same) same.amount += res.dealt; else dealt.push({ amount: res.dealt, type: p.type });
      if (res.note && !note.includes(res.note)) note += res.note;
    }
    return { total: dealt.reduce((n, p) => n + p.amount, 0), text: this.dmgText(dealt.length ? dealt : [{ amount: 0, type: parts[0]?.type ?? 'bludgeoning' }]), note };
  }

  /** How a class resource is paid for, or why it cannot be. */
  resPlan(this: Game, c: Character, ab: AbilityDef): () => void {
    const res = ab.id === 'innate_sorcery' ? 'innate_sorcery' : ab.resource;
    if (!res) return () => {};
    const n = ab.resourceCost ?? 1;
    if (ab.id.startsWith('meta_') && this.feat(c, 'arcane_apotheosis') && c.conditions.includes('innate sorcery') && !this.s.combat?.once?.includes(`${c.id}:apotheosis`)) return () => { this.once(`${c.id}:apotheosis`); };
    if (this.left(c, res) >= n) return () => this.spendUse(c, res, n);
    if (res === 'wild_shape' && this.feat(c, 'wild_resurgence') && c.mana >= 2) return () => { c.mana -= 2; };
    if (res === 'innate_sorcery' && this.feat(c, 'sorcery_incarnate') && this.left(c, 'sorcery') >= 2) return () => this.spendUse(c, 'sorcery', 2);
    throw new GameError(this.t`${c.name} has no ${this.n(RESOURCES[res].name)} left`);
  }

  /** The highest total a dice expression can show. */
  maxDice(this: Game, expr: string, crit = false) {
    const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(expr.replace(/\s+/g, ''));
    return m ? Number(m[1]) * (crit ? 2 : 1) * Number(m[2]) + Number(m[3] ?? 0) : 0;
  }

  /** Damage of a spell or cantrip with everything a caster's features add to it. */
  spellDmg(this: Game, c: Character, ab: AbilityDef, dice: string, crit = false): number {
    const isSpell = ab.spellLevel !== undefined;
    const one = () => (isSpell && this.primed(`${c.id}:overchannel`) ? this.maxDice(dice, crit) : roll(dice, this.rng, crit).total);
    let n = one();
    if (isSpell && this.primed(`${c.id}:empowered`)) n = Math.max(n, one());
    if (!isSpell) return n;
    if (this.feat(c, 'empowered_evocation')) n += Math.max(0, this.mod(c, 'int'));
    if (ab.spellLevel === 0 && this.opted(c, 'fury_spellcasting') && this.feat(c, 'elemental_fury')) n += Math.max(0, this.mod(c, 'wis'));
    if (ab.damageType && this.opted(c, `aff_${ab.damageType}`)) n += Math.max(0, this.mod(c, 'cha'));
    if (ab.id === 'eldritch_blast' && this.opted(c, 'inv_agonizing')) n += Math.max(0, this.mod(c, 'cha'));
    if (ab.spellLevel === 0 && this.feat(c, 'blessed_strikes') && this.once(`${c.id}:blessed`)) n += roll(this.feat(c, 'improved_blessed_strikes') ? '2d8' : '1d8', this.rng).total;
    return n;
  }

  /** A class feature on the action bar. `spend` takes the action and pays for it once the use is certain. */
  classAbility(this: Game, c: Character, ab: AbilityDef, targetId: string | undefined, spend: () => void, range: number) {
    const combat = this.s.combat;
    const inCombat = this.s.phase === 'combat' && !!combat;
    const needFight = () => { if (!inCombat) throw new GameError(this.t`${this.n(ab.name)} is only useful in combat`); };
    const name = this.n(ab.name);
    const buff = (condition: string, text: string) => {
      needFight();
      if (c.conditions.includes(condition)) throw new GameError(this.t`${name} is already active`);
      spend();
      c.conditions.push(condition);
      this.log('roll', text);
    };
    const ally = (reach: number, self = true) => {
      const t = this.char(targetId ?? c.id);
      if (t.dead) throw new GameError(this.t`${t.name} is beyond healing`);
      if (!self && t.id === c.id) throw new GameError(this.t`Choose an ally`);
      if (inCombat && cheb(c, t) * 5 > Math.max(5, reach)) throw new GameError(this.t`${t.name} is too far away`);
      return t;
    };
    const near = (feet: number) => this.s.monsters.filter((m) => m.alive && this.mdist(m, c) * 5 <= feet);
    const primeIt = (key: string, text: string) => { needFight(); if (this.primed(`${c.id}:${key}`)) throw new GameError(this.t`${name} is already active`); spend(); this.prime(`${c.id}:${key}`); this.log('roll', text); };
    const sparkDice = `${1 + (c.level >= 7 ? 1 : 0) + (c.level >= 13 ? 1 : 0) + (c.level >= 18 ? 1 : 0)}d8`;

    switch (ab.id) {
      case 'rage': {
        if (this.wornKinds(c).armor === 'heavy') throw new GameError(this.t`${c.name} cannot rage in heavy armor`);
        buff('raging', this.t`${c.name} flies into a rage!`);
        if (this.feat(c, 'instinctive_pounce')) combat!.movementLeft += Math.floor(c.speed / 10);
        if (this.feat(c, 'mindless_rage')) this.endEffects(c, (e) => e.condition === 'charmed' || e.condition === 'frightened');
        break;
      }
      case 'reckless': buff('reckless', this.t`${c.name} attacks recklessly.`); break;
      case 'brutal_strike': {
        if (!c.conditions.includes('reckless')) throw new GameError(this.t`${name} needs a Reckless Attack first`);
        primeIt('brutal', this.t`${c.name} winds up a Brutal Strike.`);
        break;
      }
      case 'intimidating_presence': {
        needFight();
        spend();
        this.log('roll', this.t`${c.name} lets out a terrible roar.`);
        const dc = this.dcOf(c, 'str');
        for (const m of near(30)) if (!this.monsterSave(m, 'wis', dc, name)) this.afflict(m, 'frightened', { turns: 10, save: { ability: 'wis', dc } });
        break;
      }
      case 'bardic_inspiration': {
        const t = ally(60, false);
        if (!this.conscious(t)) throw new GameError(this.t`${t.name} cannot hear it`);
        spend();
        t.inspired = inspirationDie(c);
        this.log('roll', this.t`${c.name} inspires ${t.name}: a d${t.inspired} waits for the next attack or save that fails.`);
        break;
      }
      case 'divine_spark_heal': {
        const t = ally(30);
        if (t.hp >= t.maxHp) throw new GameError(this.t`${t.name} is already at full health`);
        spend();
        const healed = this.healChar(t, roll(sparkDice, this.rng).total + this.mod(c, 'wis'));
        this.log('roll', this.t`${c.name}'s Divine Spark restores ${healed} HP to ${t.name}.`);
        break;
      }
      case 'divine_spark_harm': {
        const m = this.targetMonster(c, targetId ?? '', range);
        this.mustSee(c, m);
        spend();
        const ok = this.monsterSave(m, 'con', this.dcOf(c, 'wis'), name);
        const full = roll(sparkDice, this.rng).total + this.mod(c, 'wis');
        const res = this.damageMonster(m, ok ? Math.floor(full / 2) : full, 'radiant');
        this.log('roll', this.t`${c.name}'s Divine Spark sears ${m.name} for ${res.dealt} ${this.n('radiant damage')}.${res.note}`);
        break;
      }
      case 'turn_undead': {
        needFight();
        const undead = near(30).filter((m) => MONSTERS[m.defId].type === 'undead');
        if (!undead.length) throw new GameError(this.t`There are no undead within 30 ft`);
        spend();
        this.log('roll', this.t`${c.name} presents the holy symbol and speaks a prayer against the undead.`);
        const dc = this.dcOf(c, 'wis');
        for (const m of undead) {
          if (this.monsterSave(m, 'wis', dc, name)) continue;
          if (this.feat(c, 'sear_undead')) {
            const res = this.damageMonster(m, roll(`${Math.max(1, this.mod(c, 'wis'))}d8`, this.rng).total, 'radiant');
            this.log('roll', this.t`${m.name} is seared for ${res.dealt} ${this.n('radiant damage')}.${res.note}`);
          }
          this.afflict(m, 'turned', { turns: 10, onHurt: true });
        }
        break;
      }
      case 'preserve_life': {
        const hurt = this.party().filter((t) => !t.dead && t.hp * 2 < t.maxHp && (!inCombat || cheb(c, t) <= 6)).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
        if (!hurt.length) throw new GameError(this.t`Nobody nearby is below half their hit points`);
        spend();
        let pool = 5 * c.level;
        const done: string[] = [];
        for (const t of hurt) {
          if (pool <= 0) break;
          const healed = this.healChar(t, Math.min(pool, Math.floor(t.maxHp / 2) - t.hp));
          pool -= healed;
          if (healed) done.push(`${t.name} +${healed}`);
        }
        this.log('roll', this.t`${c.name} channels life into the wounded: ${done.join(', ')} HP.`);
        break;
      }
      case 'wild_shape_wolf': case 'wild_shape_black_bear': case 'wild_shape_dire_wolf': case 'wild_shape_brown_bear': {
        const id = ab.id.replace('wild_shape_', '');
        if (c.form === id) throw new GameError(this.t`${name} is already active`);
        spend();
        c.form = id;
        this.giveTemp(c, c.level);
        this.refresh(c);
        this.log('roll', this.t`${c.name} takes the shape of a ${this.n(BEAST_FORMS[id].name)} (AC ${c.ac}, ${c.level} temporary HP).`);
        break;
      }
      case 'revert_form': {
        if (!c.form) throw new GameError(this.t`${c.name} is not in beast form`);
        spend();
        c.form = null;
        this.refresh(c);
        this.log('roll', this.t`${c.name} returns to their own shape.`);
        break;
      }
      case 'lands_aid': {
        const first = this.targetMonster(c, targetId ?? '', range);
        spend();
        const dice = c.level >= 14 ? '4d6' : c.level >= 10 ? '3d6' : '2d6';
        const full = roll(dice, this.rng).total;
        this.log('roll', this.t`Thorns and vines burst from the ground around ${first.name}.`);
        for (const m of this.s.monsters.filter((x) => x.alive && cheb(x, first) <= 1)) {
          const ok = this.monsterSave(m, 'con', this.dcOf(c, 'wis'), name);
          const res = this.damageMonster(m, ok ? Math.floor(full / 2) : full, 'necrotic');
          this.log('roll', this.t`${m.name} takes ${res.dealt} ${this.n('necrotic damage')}.${res.note}`);
        }
        const t = this.party().filter((x) => !x.dead && x.hp < x.maxHp && cheb(c, x) <= 12).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        if (t) this.log('roll', this.t`The land restores ${this.healChar(t, roll(dice, this.rng).total)} HP to ${t.name}.`);
        break;
      }
      case 'martial_strike': case 'flurry_of_blows': {
        const m = this.targetMonster(c, targetId ?? '', 5);
        spend();
        const n = ab.id === 'martial_strike' ? 1 : this.feat(c, 'heightened_focus') ? 3 : 2;
        for (let i = 0; i < n; i++) {
          const t = m.alive ? m : this.s.monsters.find((o) => o.alive && this.mdist(o, c) <= 1);
          if (!t || this.s.phase !== 'combat') break;
          this.strike(c, t, { unarmed: true, flurry: n > 1 });
        }
        break;
      }
      case 'patient_defense': {
        needFight();
        spend();
        if (!c.conditions.includes('dodging')) c.conditions.push('dodging');
        combat!.disengaged = true;
        if (this.feat(c, 'heightened_focus')) this.giveTemp(c, roll(`2d${martialDie(c)}`, this.rng).total);
        this.log('roll', this.t`${c.name} settles into Patient Defense.`);
        break;
      }
      case 'step_of_the_wind': {
        needFight();
        spend();
        combat!.movementLeft += Math.floor(c.speed / 5);
        combat!.disengaged = true;
        this.log('roll', this.t`${c.name} moves with the Step of the Wind, gaining ${c.speed} ft of movement.`);
        break;
      }
      case 'stunning_strike': {
        needFight();
        if (combat!.once?.includes(`${c.id}:stunned`)) throw new GameError(this.t`${name} can be used once per turn`);
        primeIt('stun', this.t`${c.name} gathers focus for a Stunning Strike.`);
        this.once(`${c.id}:stunned`);
        break;
      }
      case 'wholeness_of_body': {
        if (c.hp >= c.maxHp) throw new GameError(this.t`${c.name} is already at full health`);
        spend();
        const healed = this.healChar(c, roll(`1d${martialDie(c)}`, this.rng).total + Math.max(1, this.mod(c, 'wis')));
        this.log('roll', this.t`${c.name} uses ${name} and regains ${healed} HP.`);
        break;
      }
      case 'quivering_palm': primeIt('palm', this.t`${c.name} readies the Quivering Palm.`); break;
      case 'superior_defense': buff('superior defense', this.t`${c.name} hardens body and mind against all harm.`); break;
      case 'lay_on_hands': {
        const t = ally(5);
        const pool = this.left(c, 'lay_on_hands');
        const cures = ['poisoned', ...(this.feat(c, 'restoring_touch') ? ['blinded', 'charmed', 'deafened', 'frightened', 'paralyzed', 'stunned'] : [])];
        const sick = (t.effects ?? []).some((e) => cures.includes(e.condition));
        const amount = Math.min(pool, t.maxHp - t.hp);
        if (amount <= 0 && !sick) throw new GameError(pool <= 0 ? this.t`${c.name} has no ${this.n('Lay on Hands')} left` : this.t`${t.name} is already at full health`);
        spend();
        const healed = amount > 0 ? this.healChar(t, amount) : 0;
        this.spendUse(c, 'lay_on_hands', healed);
        this.log('roll', this.t`${c.name} lays hands on ${t.name}, restoring ${healed} HP (${this.left(c, 'lay_on_hands')} left in the pool).`);
        this.endEffects(t, (e) => cures.includes(e.condition));
        break;
      }
      case 'divine_smite': {
        needFight();
        const m = this.s.monsters.find((x) => x.id === combat!.lastHit && x.alive);
        if (!m) throw new GameError(this.t`${name} follows a melee hit of yours this turn`);
        spend();
        combat!.lastHit = null;
        const res = this.damageMonster(m, roll(['undead', 'fiend'].includes(MONSTERS[m.defId].type) ? '3d8' : '2d8', this.rng).total, 'radiant');
        this.log('roll', this.t`${c.name} smites ${m.name} for ${res.dealt} ${this.n('radiant damage')}.${res.note}`);
        break;
      }
      case 'sacred_weapon': buff('sacred weapon', this.t`${c.name}'s weapon blazes with sacred light.`); break;
      case 'abjure_foes': {
        needFight();
        spend();
        this.log('roll', this.t`${c.name} raises the holy symbol against the enemy.`);
        const dc = this.dcOf(c, 'cha');
        for (const m of near(60).sort((a, b) => this.mdist(a, c) - this.mdist(b, c)).slice(0, Math.max(1, this.mod(c, 'cha')))) {
          if (!this.monsterSave(m, 'wis', dc, name)) this.afflict(m, 'frightened', { turns: 10, onHurt: true });
        }
        break;
      }
      case 'holy_nimbus': buff('holy nimbus', this.t`${c.name} is wreathed in a holy nimbus.`); break;
      case 'hunters_mark': case 'hex': {
        const m = this.targetMonster(c, targetId ?? '', range);
        this.mustSee(c, m);
        spend();
        c.mark = { monsterId: m.id, spell: ab.id };
        this.log('roll', ab.id === 'hex' ? this.t`${c.name} lays a hex on ${m.name}.` : this.t`${c.name} marks ${m.name} as prey.`);
        break;
      }
      case 'tireless': {
        spend();
        this.giveTemp(c, roll('1d8', this.rng).total + Math.max(1, this.mod(c, 'wis')));
        this.log('roll', this.t`${c.name} shakes off weariness and has ${c.tempHp} temporary HP.`);
        break;
      }
      case 'natures_veil': {
        buff('invisible', this.t`${c.name} fades from sight.`);
        c.uses!._veil = 2;
        break;
      }
      case 'steady_aim': {
        needFight();
        if (combat!.moved) throw new GameError(this.t`${name} only works before you move`);
        primeIt('aim', this.t`${c.name} takes careful aim.`);
        combat!.movementLeft = 0;
        break;
      }
      case 'cunning_trip': primeIt('trip', this.t`${c.name} looks for a chance to trip the target.`); break;
      case 'cunning_poison': primeIt('poison', this.t`${c.name} readies a poisoned strike.`); break;
      case 'cunning_daze': primeIt('daze', this.t`${c.name} readies a dazing strike.`); break;
      case 'innate_sorcery': buff('innate sorcery', this.t`${c.name}'s innate magic flares up.`); break;
      case 'font_of_magic': {
        if (c.mana >= c.maxMana) throw new GameError(this.t`${c.name}'s mana is already full`);
        spend();
        c.mana = Math.min(c.maxMana, c.mana + 2);
        this.log('roll', this.t`${c.name} turns sorcery points into mana (now ${c.mana}).`);
        break;
      }
      case 'meta_quickened': primeIt('quickened', this.t`${c.name} quickens the next spell.`); break;
      case 'meta_empowered': primeIt('empowered', this.t`${c.name} empowers the next spell.`); break;
      case 'meta_heightened': primeIt('heightened', this.t`${c.name} heightens the next spell.`); break;
      case 'meta_distant': primeIt('distant', this.t`${c.name} stretches the reach of the next spell.`); break;
      case 'magical_cunning': {
        if (inCombat) throw new GameError(this.t`${name} takes a minute of quiet`);
        if (c.mana >= c.maxMana) throw new GameError(this.t`${c.name}'s mana is already full`);
        spend();
        c.mana = this.feat(c, 'eldritch_master') ? c.maxMana : Math.min(c.maxMana, c.mana + Math.ceil(c.maxMana / 2));
        this.log('roll', this.t`${c.name} performs an esoteric rite and has ${c.mana} mana again.`);
        break;
      }
      case 'hurl_through_hell': primeIt('hurl', this.t`${c.name} opens a rift to the lower planes.`); break;
      case 'overchannel': primeIt('overchannel', this.t`${c.name} draws more power than is wise.`); break;
      default: throw new GameError(this.t`${c.name} doesn't know that`);
    }
  }

  // ------------------------------------------------- defences of the heroes

  /** Damage a hero resists by a feature or a state, beyond the species' own resistances. */
  resists(this: Game, c: Character, type: string): boolean {
    if (c.resist.includes(type)) return true;
    if (this.buffsOf(c).some((b) => b.resist?.includes(type))) return true;
    // Protection from Energy guards against the first of its elements that strikes.
    for (const b of c.buffs ?? []) {
      const adapt = SPELL_BUFFS[b.id]?.adapt;
      if (!adapt) continue;
      if (b.adapted === type) return true;
      if (!b.adapted && adapt.includes(type)) { b.adapted = type; return true; }
    }
    if (c.conditions.includes('raging') && ['bludgeoning', 'piercing', 'slashing'].includes(type)) return true;
    if (c.conditions.includes('superior defense') && type !== 'force') return true;
    if (c.feats.includes('boon_night_spirit') && this.s.phase === 'combat' && type !== 'psychic' && type !== 'radiant' && this.lightAt(c) !== 'bright') return true;
    return false;
  }

  /** A hero who cannot be given this condition, and why. */
  wards(this: Game, c: Character, condition?: string): string | null {
    if (!condition) return null;
    const spell = this.buffsOf(c).find((b) => b.immune?.includes(condition));
    if (spell) return spell.chip;
    if ((condition === 'charmed' || condition === 'frightened') && c.conditions.includes('raging') && this.feat(c, 'mindless_rage')) return 'Mindless Rage';
    if (condition === 'charmed' && this.auras(c, 'aura_of_devotion').length) return 'Aura of Devotion';
    if (condition === 'frightened' && this.auras(c, 'aura_of_courage').length) return 'Aura of Courage';
    if (condition === 'poisoned' && this.feat(c, 'natures_ward')) return "Nature's Ward";
    return null;
  }
}
