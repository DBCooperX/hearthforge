// Casting spells and the buffs they leave behind.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ABILITIES } from '../../../../shared/content';
import { cantripScale } from '../../../../shared/classes';
import { BEST_TYPES, SPELL_BUFFS, diceAtLevel, type SpellBuff } from '../../../../shared/spells';
import { abilityMod, type AbilityDef, type Character, type RollInfo } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { d20, roll, rollDie, rollMode, signed } from '../dice';
import { cheb } from '../../../../shared/battlemap';

import { OddsWhy, GameError, Monster, type Game } from '../engine';

export class SpellsPart {
  // ------------------------------------------------------------------ spells

  /** The dice a spell rolls at a slot level, with cantrips growing with the caster. */
  spellDice(this: Game, c: Character, ab: AbilityDef, lvl: number): string | undefined {
    const base = ab.spellLevel ? diceAtLevel(ab, lvl) : ab.dice;
    const scale = ab.spellLevel === 0 || ab.id === 'breath_weapon' ? cantripScale(c.level) : 1;
    return base && scale > 1 && ab.id !== 'eldritch_blast' ? base.replace(/^(\d+)/, (n) => String(Number(n) * scale)) : base;
  }

  /** The save DC of the hero's spells. */
  spellDc(this: Game, c: Character) {
    const dc = 8 + c.profBonus + this.castingMod(c) + (c.conditions.includes('innate sorcery') ? 1 : 0);
    return this.viaItem ? Math.max(15, dc) : dc;
  }

  /** The damage type against this monster: for "best", the element it resists least. */
  typeFor(this: Game, ab: AbilityDef, m: Monster): string {
    if (ab.damageType !== 'best') return ab.damageType ?? 'force';
    const d = MONSTERS[m.defId];
    return BEST_TYPES.find((t) => !d.immune?.includes(t) && !d.resist?.includes(t)) ?? BEST_TYPES.find((t) => !d.immune?.includes(t)) ?? 'force';
  }

  /** Who a spell catches: everyone in its area, up to its number of targets, or just the one. */
  spellTargets(this: Game, c: Character, ab: AbilityDef, lvl: number, first: Monster): Monster[] {
    const ok = (m: Monster) => m.alive && !this.mHas(m, 'banished') && (!ab.only || ab.only.includes(MONSTERS[m.defId].type));
    if (ab.zone?.follow) return this.s.monsters.filter((m) => ok(m) && this.mdist(m, c) * 5 <= ab.zone!.radius);
    const radius = ab.zone?.radius ?? ab.radius ?? (ab.area ? 5 : 0);
    if (radius) return [first, ...this.s.monsters.filter((m) => m !== first && ok(m) && cheb(this.mpoint(m, first), this.mpoint(first, m)) * 5 <= radius)];
    const n = (ab.count ?? 1) + (ab.countUp ?? 0) * Math.max(0, lvl - (ab.spellLevel ?? 0));
    if (n > 1) {
      const near = this.s.monsters.filter((m) => m !== first && ok(m) && cheb(this.mpoint(m, first), this.mpoint(first, m)) <= 6 && this.mdist(m, c) * 5 <= Math.max(ab.range, 30))
        .sort((a, b) => cheb(a, first) - cheb(b, first));
      return [first, ...near].slice(0, n);
    }
    return [first];
  }

  /** Put a spell's condition on a monster, tied to the caster's concentration when the spell needs it. */
  spellInflict(this: Game, c: Character, ab: AbilityDef, m: Monster) {
    const i = ab.inflict!;
    const ability = ab.saveAbility ?? (ab.id === 'power_word_stun' ? 'con' : undefined);
    this.afflict(m, i.condition, {
      ...(i.turns ? { turns: i.turns } : {}),
      ...(i.repeat && ability ? { save: { ability, dc: this.spellDc(c) } } : {}),
      ...(i.onHurt ? { onHurt: true } : {}),
      by: c.id, spell: ab.id,
    });
  }

  /**
   * The saving throws against a spell, one for each monster it catches, and what a failure
   * or a success costs each. `first` is the one aimed at; null for a lasting area striking again.
   */
  spellSave(this: Game, c: Character, ab: AbilityDef, dice: string | undefined, targets: Monster[], first: Monster | null, grazes: boolean, onKill: () => void) {
    const isSpell = ab.spellLevel !== undefined;
    const sorcery = isSpell && c.conditions.includes('innate sorcery');
    const own = 8 + c.profBonus + (ab.dcAbility ? abilityMod(c.abilities[ab.dcAbility]) : this.castingMod(c)) + (sorcery ? 1 : 0);
    const dc = this.viaItem ? Math.max(15, own) : own;
    const full = dice ? this.spellDmg(c, ab, dice) : 0;
    const heightened = isSpell && this.primed(`${c.id}:heightened`);
    const verb = !first ? '' : ab.spellLevel === undefined ? this.t`${c.name} uses ${this.n(ab.name)} on ${first.name}` : this.t`${c.name} casts ${this.n(ab.name)} at ${first.name}`;
    for (const m of targets) {
      if (!m.alive) continue;
      const mdef = MONSTERS[m.defId];
      const type = this.typeFor(ab, m);
      const dmgName = this.n(`${type} damage`);
      // Words of power ask no save: they work on a creature that is weak enough.
      if (!ab.saveAbility) {
        if (ab.id === 'power_word_kill' && m.hp <= 100) {
          this.damageMonster(m, m.hp, type);
          this.log('roll', this.t`${c.name} speaks a word of death. ${m.name} falls dead.`);
        } else if (ab.id === 'power_word_stun' && m.hp > 150) {
          this.log('roll', this.t`${m.name} is too strong for ${this.n(ab.name)} and is only slowed.`);
          this.afflict(m, 'slowed', { turns: 1, by: c.id, spell: ab.id });
        } else {
          if (full) {
            const res = this.damageMonster(m, full, type);
            this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} at ${m.name} for ${res.dealt} ${dmgName}.${res.note}`);
          } else this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} at ${m.name}.`);
          if (m.alive && ab.inflict) this.spellInflict(c, ab, m);
        }
        if (!m.alive) onKill();
        continue;
      }
      const save = this.n(ab.saveAbility.toUpperCase());
      let saveMod = mdef.saves[ab.saveAbility] ?? 0;
      const why: OddsWhy = [];
      if (this.mHas(m, 'baned')) { saveMod -= rollDie(4, this.rng); why.push({ code: 'bane' }); }
      if (mdef.flags?.magicResistance && isSpell) why.push({ code: 'magic_resistance' });
      if (heightened) why.push({ code: 'heightened' });
      // Magic Resistance: advantage on saves against spells.
      const r = d20(this.rng, rollMode(!!mdef.flags?.magicResistance && isSpell, heightened)).value;
      const helpless = (ab.saveAbility === 'str' || ab.saveAbility === 'dex') && (this.mHas(m, 'stunned') || this.mHas(m, 'paralyzed'));
      if (helpless) why.push({ code: 'helpless' });
      let resisted = false;
      const failed = helpless || r + saveMod < dc;
      if (failed && (m.legRes ?? mdef.flags?.legendaryResistance ?? 0) > 0) {
        m.legRes = (m.legRes ?? mdef.flags!.legendaryResistance!) - 1;
        resisted = true;
      }
      const head = m === first
        ? this.t`${verb}: ${save} save ${r}${signed(saveMod)} = ${r + saveMod} vs DC ${dc}.`
        : this.t`${m.name} is caught in ${this.n(ab.name)}: ${save} save ${r}${signed(saveMod)} = ${r + saveMod} vs DC ${dc}.`;
      const info = (outcome: RollInfo['outcome'], damage?: RollInfo['damage']): RollInfo =>
        ({ actor: m.name, label: this.t`${save} save against ${this.n(ab.name)}`, die: r, rolls: [r], mode: 'normal', modifier: saveMod, total: r + saveMod, target: { kind: 'DC', value: dc }, outcome, damage, ...(why.length ? { why } : {}) });
      if (resisted) this.log('roll', this.t`${m.name} fails the save but shrugs it off with Legendary Resistance (${m.legRes} left).`);
      if (resisted || !failed) {
        if (full && (ab.half || grazes)) {
          const res = this.damageMonster(m, Math.floor(full / 2), type);
          this.log('roll', this.t`${head} Saved, half damage: ${res.dealt} ${dmgName}.${res.note}`, { roll: info('success', { amount: res.dealt, type }) });
        } else this.log('roll', this.t`${head} ${m.name} avoids it.`, { roll: info('success') });
      } else if (full) {
        const res = this.damageMonster(m, full, type);
        this.log('roll', this.t`${head} Failed, ${res.dealt} ${dmgName}.${res.note}`, { roll: info('failure', { amount: res.dealt, type }) });
        if (m.alive && ab.inflict) this.spellInflict(c, ab, m);
      } else {
        this.log('roll', this.t`${head} Failed.`, { roll: info('failure') });
        if (ab.inflict) this.spellInflict(c, ab, m);
      }
      if (!m.alive) onKill();
    }
  }

  /** Remember the ground a spell covers, for the map to flash. */
  areaOfSpell(this: Game, c: Character, ab: AbilityDef, first: Monster) {
    const radius = ab.zone?.radius ?? ab.radius ?? (ab.area ? 5 : 0);
    if (!radius) return;
    const at = ab.zone?.follow ? { x: c.x, y: c.y } : this.mcentre(first);
    const type = ab.damageType && ab.damageType !== 'best' ? ab.damageType : undefined;
    this.nextArea = { shape: 'sphere', x: at.x, y: at.y, ax: at.x, ay: at.y, size: radius, ...(type ? { type } : {}) };
  }

  /** A lasting area strikes the enemies inside it again, at the start of the caster's turn. */
  zoneTick(this: Game, c: Character) {
    const z = c.zone;
    if (!z || this.s.phase !== 'combat') return;
    const ab = ABILITIES[z.spell];
    if (!ab) { c.zone = null; return; }
    if (z.follow) { z.x = c.x; z.y = c.y; }
    const inside = this.s.monsters.filter((m) => m.alive && !this.mHas(m, 'banished') && (!ab.only || ab.only.includes(MONSTERS[m.defId].type))
      && (z.follow ? this.mdist(m, c) : cheb(this.mpoint(m, z), z)) * 5 <= z.radius);
    if (!inside.length) return;
    this.log('roll', this.t`${this.n(ab.name)} of ${c.name} strikes again.`);
    const dice = this.spellDice(c, ab, z.level);
    if (ab.kind === 'auto') {
      for (const m of inside) {
        const type = this.typeFor(ab, m);
        const res = this.damageMonster(m, this.spellDmg(c, ab, dice!), type);
        this.log('roll', this.t`${m.name} takes ${res.dealt} ${this.n(`${type} damage`)}.${res.note}`);
      }
    } else this.spellSave(c, ab, dice, inside, null, false, () => {});
    this.checkCombatOver();
  }

  /** End the spell this hero concentrates on, and everything that hangs on it. */
  dropConcentration(this: Game, c: Character, why?: string) {
    const conc = c.conc;
    if (!conc) return;
    c.conc = null;
    if (c.zone?.spell === conc.spell) c.zone = null;
    if (c.haze?.spell === conc.spell) c.haze = null;
    if (c.sustain?.spell === conc.spell) c.sustain = null;
    for (const t of this.party()) this.removeBuffs(t, (b) => b.by === c.id && b.spell === conc.spell);
    for (const m of this.s.monsters) this.liftMonster(m, (e) => e.by === c.id && e.spell === conc.spell);
    if (why) this.log('roll', this.t`${c.name} loses concentration on ${this.n(ABILITIES[conc.spell]?.name ?? conc.spell)} (${why}).`);
  }

  /** Damage shakes concentration: a Constitution save against half the damage, at least 10. */
  concentrationCheck(this: Game, c: Character, damage: number) {
    if (!c.conc || damage <= 0) return;
    if (!this.conscious(c)) { this.dropConcentration(c, this.t`knocked out`); return; }
    const dc = Math.min(30, Math.max(10, Math.floor(damage / 2)));
    if (!this.heroSave(c, 'con', dc, this.t`concentration on ${this.n(ABILITIES[c.conc.spell]?.name ?? '')}`)) this.dropConcentration(c, this.t`the save failed`);
  }

  // ------------------------------------------------------------ spell buffs

  buffsOf(this: Game, c: Character): SpellBuff[] { return (c.buffs ?? []).map((b) => SPELL_BUFFS[b.id]).filter(Boolean); }
  /** Does a spell effect on the hero have this property? */
  buffOn(this: Game, c: Character, key: keyof SpellBuff) { return this.buffsOf(c).some((b) => !!b[key]); }
  /** Bless and its like: a die for an attack roll or a saving throw. */
  blessDie(this: Game, c: Character) { return this.buffsOf(c).reduce((n, b) => n + (b.roll ? roll(b.roll, this.rng).total : 0), 0); }

  /** Lay a spell's effect on its targets: one ally, a few, the caster, or the whole party. */
  castBuff(this: Game, c: Character, ab: AbilityDef, lvl: number, targetId: string | undefined, range: number, spend: () => void) {
    const def = SPELL_BUFFS[ab.buff!];
    const inCombat = this.s.phase === 'combat';
    const reach = Math.max(5, range);
    const near = (t: Character) => !inCombat || cheb(c, t) * 5 <= reach;
    let targets: Character[];
    if (ab.count === 99) targets = this.party().filter((t) => !t.dead);
    else if (ab.target === 'self') targets = [c];
    else {
      const first = this.char(targetId ?? c.id);
      if (first.dead) throw new GameError(this.t`${first.name} is dead`);
      if (!near(first)) throw new GameError(this.t`${first.name} is too far away`);
      const n = (ab.count ?? 1) + (ab.countUp ?? 0) * Math.max(0, lvl - (ab.spellLevel ?? 0));
      const others = this.party().filter((t) => t !== first && !t.dead && near(t) && !(t.buffs ?? []).some((b) => b.id === ab.buff))
        .sort((a, b) => Number(b.id === c.id) - Number(a.id === c.id) || cheb(a, c) - cheb(b, c));
      targets = [first, ...others].slice(0, n);
    }
    if (!def.instant && targets.every((t) => (t.buffs ?? []).some((b) => b.id === ab.buff && b.level >= lvl))) throw new GameError(this.t`${this.n(ab.name)} is already active`);
    spend();
    for (const t of targets) this.addBuff(t, c, ab, lvl);
    const names = targets.map((t) => (t.id === c.id ? this.t`themself` : t.name)).join(', ');
    this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} on ${names}.`);
  }

  addBuff(this: Game, t: Character, c: Character, ab: AbilityDef, lvl: number) {
    const def = SPELL_BUFFS[ab.buff!];
    const up = Math.max(0, lvl - (ab.spellLevel ?? 0));
    if (def.temp) this.giveTemp(t, roll(def.temp, this.rng).total + (def.tempUp ?? 0) * up);
    if (def.instant) return;
    this.removeBuffs(t, (b) => b.id === ab.buff, true);
    const entry: NonNullable<Character['buffs']>[number] = { id: ab.buff!, spell: ab.id, by: c.id, level: lvl };
    if (def.tempTurn) entry.n = Math.max(1, this.castingMod(c));
    if (def.images) entry.images = def.images;
    (t.buffs ??= []).push(entry);
    if (def.maxHp) {
      const n = typeof def.maxHp === 'number' ? def.maxHp * Math.max(1, lvl - 1) : roll(def.maxHp, this.rng).total;
      entry.n = n;
      t.maxHp += n;
      this.healChar(t, n);
    }
    if (def.light && !t.light) t.light = 'light_spell';
    if (!t.conditions.includes(def.chip)) t.conditions.push(def.chip);
    this.refresh(t);
  }

  /** Lift spell effects from a hero, and undo what they changed. */
  removeBuffs(this: Game, t: Character, which: (b: NonNullable<Character['buffs']>[number]) => boolean, quiet = false) {
    const gone = (t.buffs ?? []).filter(which);
    if (!gone.length) return;
    t.buffs = (t.buffs ?? []).filter((b) => !gone.includes(b));
    const left = this.buffsOf(t);
    for (const g of gone) {
      const def = SPELL_BUFFS[g.id];
      if (!def) continue;
      if (def.maxHp && g.n) { t.maxHp = Math.max(1, t.maxHp - g.n); t.hp = Math.min(t.hp, t.maxHp); }
      if (def.light && t.light === 'light_spell' && !left.some((b) => b.light)) t.light = null;
      if (!left.some((b) => b.chip === def.chip)) t.conditions = t.conditions.filter((x) => x !== def.chip);
    }
    this.refresh(t);
    if (!quiet && !t.dead) this.log('roll', this.t`${t.name} is no longer ${[...new Set(gone.map((g) => this.n(SPELL_BUFFS[g.id]?.chip ?? g.id)))].join(', ')}.`);
  }

  /** Invisibility ends when its bearer attacks or casts a spell. */
  breakInvisible(this: Game, c: Character) {
    this.removeBuffs(c, (b) => SPELL_BUFFS[b.id]?.invisible === 'fragile');
  }

  /** Spell effects that run out: at the bearer's turn, when the fight ends, on a rest. */
  expireBuffs(this: Game, c: Character, when: 'turn' | 'fight' | 'short' | 'long') {
    const ends: Record<typeof when, SpellBuff['lasts'][]> = { turn: ['turn'], fight: ['turn', 'fight'], short: ['turn', 'fight', 'rest'], long: ['turn', 'fight', 'rest', 'long'] };
    this.removeBuffs(c, (b) => ends[when].includes(SPELL_BUFFS[b.id]?.lasts ?? 'fight'), when !== 'turn');
  }

  /** Shield: an attack that would hit, but not past +5 armor class, is turned aside. */
  shieldReaction(this: Game, c: Character, total: number, ac: number, crit: boolean): boolean {
    if (crit || total >= ac + 5 || !c.abilityIds.includes('shield') || c.mana < 2 || !this.canReact(c.id) || this.incapacitated(c) || c.conditions.includes('raging')) return false;
    this.useReaction(c.id);
    c.mana -= 2;
    this.addBuff(c, c, ABILITIES.shield.buff ? ABILITIES.shield : { ...ABILITIES.shield, buff: 'shield' }, 1);
    this.log('roll', this.t`${c.name} raises a Shield spell: armor class ${c.ac}.`);
    return true;
  }

  /** Hellish Rebuke: whoever hurt the warlock is wreathed in flame. */
  rebuke(this: Game, c: Character, m: Monster) {
    const ab = ABILITIES.hellish_rebuke;
    if (!ab || !m.alive || !c.abilityIds.includes(ab.id) || c.mana < ab.cost || !this.canReact(c.id) || !this.conscious(c) || this.incapacitated(c) || this.mdist(m, c) * 5 > ab.range) return;
    this.useReaction(c.id);
    c.mana -= ab.cost;
    this.log('roll', this.t`${c.name} answers with ${this.n(ab.name)}!`);
    this.spellSave(c, ab, this.spellDice(c, ab, ab.spellLevel ?? 1), [m], m, false, () => {});
  }

  /** Counterspell: a hero nearby tries to snuff out a monster's spell. Returns true when it fizzles. */
  counter(this: Game, m: Monster, spell: string): boolean {
    const ab = ABILITIES.counterspell;
    const c = ab && this.s.characters.find((h) => h.abilityIds.includes(ab.id) && h.mana >= ab.cost && this.conscious(h) && !this.incapacitated(h) && this.canReact(h.id)
      && !h.conditions.includes('raging') && this.mdist(m, h) * 5 <= ab.range && this.heroSees(h, m));
    if (!c) return false;
    this.useReaction(c.id);
    c.mana -= ab.cost;
    this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} against ${spell}!`);
    if (this.monsterSave(m, 'con', this.spellDc(c), this.n(ab.name), { spell: true })) { this.log('roll', this.t`${m.name} pushes the spell through.`); return false; }
    this.log('roll', this.t`The spell of ${m.name} fizzles.`);
    return true;
  }

  endTurn(this: Game, playerId: string, characterId: string) {
    const c = this.actor(playerId, characterId);
    if (this.s.phase !== 'combat') throw new GameError(this.t`Not in combat`);
    this.heroTurnEnd(c);
    this.legendaryActions();
    this.nextTurn();
  }
}
