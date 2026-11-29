// Moving on the battle map and attacking: weapons, reach, opportunity attacks.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ABILITIES } from '../../../../shared/content';
import { castingAbility, isLightWeapon, isMonkWeapon, weaponAttack } from '../../../../shared/build';
import { BEAST_FORMS, cantripScale, critFrom, featureRank, SLOT_COST, maxSpellLevelFor, rageDamage, sneakDice, type BeastForm } from '../../../../shared/classes';
import { SPELL_BUFFS, castLevel } from '../../../../shared/spells';

import { abilityMod, type AbilityDef, type Character, type ItemDef, type ItemInstance, OPPORTUNITY_MODES, type OpportunityMode, type RollInfo } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { HELD } from '../../../../shared/conditions';
import { d20, roll, rollDie, rollMode, signed } from '../dice';
import { cheb, tileCost } from '../../../../shared/battlemap';

import { HAZE, OddsWhy, GameError, Monster, Pt, type Game } from '../engine';

export class AttacksPart {
  // --------------------------------------------------------------- movement

  move(this: Game, playerId: string, characterId: string, tx: number, ty: number) {
    this.moveChar(this.actor(playerId, characterId), tx, ty);
  }

  /** Walk a hero or companion toward a square on their turn, as far as their movement goes. */
  moveChar(this: Game, c: Character, tx: number, ty: number) {
    const s = this.s;
    if (s.phase !== 'combat' || !s.combat) throw new GameError(this.t`There is no battle to move in right now`);
    if (!this.walkable(tx, ty)) throw new GameError(this.t`You can't go there`);
    if (c.x === tx && c.y === ty) return;
    if (HELD.some((x) => c.conditions.includes(x))) throw new GameError(this.t`${c.name} is held fast and cannot move`);
    for (const m of this.frighteners(c)) {
      if (this.mdist(m, { x: tx, y: ty }) < this.mdist(m, c)) throw new GameError(this.t`${c.name} is frightened of ${m.name} and will not go closer`);
    }
    const canEnter = (p: Pt) => !this.monsterAt(p.x, p.y) && !this.charAt(p.x, p.y, c.id);
    const path = this.bfs(c, (p) => p.x === tx && p.y === ty, canEnter);
    if (!path) throw new GameError(this.t`No path there`);
    if (s.combat.movementLeft <= 0) throw new GameError(this.t`No movement left this turn`);
    const steps = this.afford(path, s.combat.movementLeft).walked;
    if (!steps.length) throw new GameError(this.t`Not enough movement left for that ground`);
    // Step by step: leaving an enemy's reach without disengaging invites its opportunity attack.
    const walked: Pt[] = [];
    s.combat.moved = true;
    for (const q of steps) {
      if (!s.combat.disengaged) {
        for (const m of this.monstersLeftBy(c, c, q)) {
          (s.combat.reacted ??= []).push(m.id);
          const melee = MONSTERS[m.defId].attacks.filter((a) => !a.ranged).sort((a, b) => b.range - a.range)[0];
          if (melee) this.monsterStrike(m, c, melee, { reaction: true });
          if (!this.conscious(c)) break;
        }
        if (!this.conscious(c)) break;
      }
      c.x = q.x; c.y = q.y; walked.push(q);
      s.combat.movementLeft -= tileCost(this.tile(q.x, q.y));
    }
    if (walked.length) this.moves.push({ id: c.id, path: walked });
    // Cut down mid-stride: the hero's turn is over.
    if (!this.conscious(c)) { this.log('system', this.t`${c.name} goes down before getting away.`); this.nextTurn(); }
  }

  /** Enemies that would strike at the hero walking this path. The browser shows the same warning. */
  provokers(this: Game, c: Character, path: Pt[]): Monster[] {
    if (this.s.combat?.disengaged) return [];
    const out: Monster[] = [];
    let from: Pt = c;
    for (const q of path) {
      for (const m of this.monstersLeftBy(c, from, q)) if (!out.includes(m)) out.push(m);
      from = q;
    }
    return out;
  }

  /** Disengage: no opportunity attacks for the rest of the turn. A rogue's Cunning Action makes it a bonus action. */
  disengage(this: Game, playerId: string, characterId: string) {
    const c = this.actor(playerId, characterId);
    const combat = this.s.combat;
    if (this.s.phase !== 'combat' || !combat) throw new GameError(this.t`Disengage is only useful in combat`);
    if (combat.disengaged) throw new GameError(this.t`${c.name} has already disengaged this turn`);
    const bonus = this.feat(c, 'cunning_action') && !combat.bonusUsed;
    this.spendAction(bonus);
    combat.disengaged = true;
    this.log('roll', bonus ? this.t`${c.name} disengages with a cunning step (bonus action).` : this.t`${c.name} takes the Disengage action.`);
  }

  /** Light or put out a torch or lantern. Lighting one in a fight takes the bonus action; dropping the flame is free. */
  setLight(this: Game, playerId: string, characterId: string, on: boolean) {
    const c = this.actor(playerId, characterId);
    if (!on) {
      if (!c.light) return;
      c.light = null;
      this.log('roll', this.t`${c.name} puts out the light.`);
      return;
    }
    if (c.light) return;
    const kind = this.lightItemOf(c);
    if (!kind) throw new GameError(this.t`${c.name} carries no torch or lantern`);
    if (this.s.phase === 'combat') this.spendAction(true);
    c.light = kind;
    this.log('roll', kind === 'lantern' ? this.t`${c.name} unhoods a lantern.` : this.t`${c.name} lights a torch.`);
  }

  /** What the hero does when an enemy leaves their reach. Any turn, any time. */
  setOpportunity(this: Game, playerId: string, characterId: string, mode: unknown) {
    const c = this.char(characterId);
    if (!this.mayControl(playerId, c)) throw new GameError(this.t`That hero belongs to another player`);
    if (!OPPORTUNITY_MODES.includes(mode as OpportunityMode)) throw new GameError(this.t`Unknown choice`);
    c.opportunity = mode as OpportunityMode;
  }

  // ---------------------------------------------------------------- attacks

  hostileAdjacentToChar(this: Game, c: Character) {
    return this.s.monsters.some((m) => m.alive && this.mdist(m, c) <= 1);
  }

  damageMonster(this: Game, m: Monster, amount: number, type: string, pierce = false): { dealt: number; note: string } {
    const def = MONSTERS[m.defId];
    let dealt = amount;
    let note = '';
    if (def.immune?.includes(type)) { dealt = 0; note = ` ${this.t`(immune)`}`; }
    else if (def.vulnerable?.includes(type)) { dealt = amount * 2; note = ` ${this.t`(vulnerable, doubled)`}`; }
    else if (def.resist?.includes(type) && !(pierce && ['bludgeoning', 'piercing', 'slashing'].includes(type))) { dealt = Math.floor(amount / 2); note = ` ${this.t`(resistant, halved)`}`; }
    if (dealt > 0 && def.flags?.regeneration?.stop?.includes(type)) m.noRegen = true;
    let hp = Math.max(0, m.hp - dealt);
    // Undead Fortitude: a Constitution save against 5 + the damage keeps it standing at 1, unless the damage was radiant.
    if (hp === 0 && m.hp > 0 && def.flags?.undeadFortitude && type !== 'radiant') {
      const r = d20(this.rng).value;
      if (r + (def.saves.con ?? 0) >= 5 + dealt) { hp = 1; note += ` ${this.t`${m.name} refuses to fall (Undead Fortitude).`}`; }
    }
    m.hp = hp;
    if (dealt > 0 && m.hp > 0) this.liftMonster(m, (e) => !!e.onHurt);
    if (m.hp === 0 && m.alive) {
      m.alive = false; m.conditions = []; m.effects = []; note += ` ${this.t`${m.name} is slain!`}`; this.fallen.push(m.id);
      const person = this.s.memory.npcs.find((n) => n.name.toLowerCase() === m.name.toLowerCase());
      if (person) this.setNpcStatus(person, 'dead');
      // The kill goes to the hero whose turn it is: on their turn the blow is nearly always theirs.
      const turn = this.s.combat?.order[this.s.combat.turnIndex];
      if (turn && this.s.characters.some((c) => c.id === turn.id)) this.tally?.(turn.id, 'kills');
    }
    return { dealt, note };
  }

  damageChar(this: Game, c: Character, amount: number): boolean {
    c.hp = Math.max(0, c.hp - amount);
    if (c.hp === 0 && c.speciesId === 'orc' && !c.spent.includes('relentless_endurance')) {
      c.spent.push('relentless_endurance');
      c.hp = 1;
      this.log('roll', this.t`${c.name} refuses to fall and stays at 1 HP (Relentless Endurance).`);
    }
    if (c.hp === 0 && c.conditions.includes('raging') && this.feat(c, 'relentless_rage')) {
      const tries = c.uses?._relentless ?? 0;
      (c.uses ??= {})._relentless = tries + 1;
      c.hp = 1; // on their feet for the save
      if (this.heroSave(c, 'con', 10 + 5 * tries, this.n('Relentless Rage'))) {
        c.hp = Math.min(c.maxHp, 2 * c.level);
        this.log('roll', this.t`${c.name} rages on with ${c.hp} HP.`);
      } else c.hp = 0;
    }
    const ward = c.hp === 0 ? (c.buffs ?? []).find((b) => SPELL_BUFFS[b.id]?.deathWard) : undefined;
    if (ward) {
      c.hp = 1;
      this.removeBuffs(c, (b) => b === ward, true);
      this.log('roll', this.t`Death Ward holds ${c.name} at 1 HP.`);
    }
    if (c.hp === 0 && !c.conditions.includes('unconscious')) {
      c.conditions = c.conditions.filter((x) => !['dodging', 'raging', 'reckless', 'invisible'].includes(x));
      this.dropConcentration(c, this.t`knocked out`);
      if (c.form) { c.form = null; this.refresh(c); }
      c.conditions.push('unconscious');
      c.deathSaves = { successes: 0, failures: 0 };
      return true;
    }
    return false;
  }

  healChar(this: Game, c: Character, amount: number): number {
    if (c.dead) return 0;
    if ((c.effects ?? []).some((e) => e.noHealing)) return 0;
    const before = c.hp;
    c.hp = Math.min(c.maxHp, c.hp + amount);
    if (c.hp > 0) {
      c.conditions = c.conditions.filter((x) => x !== 'unconscious' && x !== 'stable');
      c.deathSaves = { successes: 0, failures: 0 };
      // Someone may have stepped over the body; get back up on a free tile.
      if (before <= 0 && (this.charAt(c.x, c.y, c.id) || this.monsterAt(c.x, c.y))) {
        const free = this.bfs(c, (p) => !this.charAt(p.x, p.y, c.id) && !this.monsterAt(p.x, p.y), () => true);
        const end = free?.[free.length - 1];
        if (end) { c.x = end.x; c.y = end.y; }
      }
    }
    return c.hp - before;
  }

  weaponOf(this: Game, c: Character): ItemDef | null {
    const it = c.equipment.mainHand;
    const def = it ? this.def(it.defId) : null;
    return def?.weapon ? def : null;
  }

  targetMonster(this: Game, c: Character, targetId: string, rangeFeet: number): Monster {
    const m = this.monster(targetId);
    if (!m.alive) throw new GameError(this.t`No such target`);
    if (this.mHas(m, 'banished')) throw new GameError(this.t`${m.name} is gone from the fight for now`);
    if (this.mdist(m, c) * 5 > Math.max(5, rangeFeet)) throw new GameError(this.t`${m.name} is out of range`);
    if (!this.los(c, this.mpoint(m, c))) throw new GameError(this.t`${c.name} cannot see ${m.name}`);
    if ((c.effects ?? []).some((e) => e.condition === 'charmed' && e.sourceId === m.id)) throw new GameError(this.t`${c.name} is charmed by ${m.name} and cannot bring themself to harm it`);
    return m;
  }

  attack(this: Game, playerId: string, characterId: string, targetId: string) {
    const c = this.actor(playerId, characterId);
    if (this.s.phase !== 'combat') throw new GameError(this.t`There is nothing to fight right now`);
    if (c.form) {
      this.canAct();
      const prey = this.targetMonster(c, targetId, 5);
      this.spendAction();
      this.beastAttack(c, prey);
      this.checkCombatOver();
      return;
    }
    this.canAttack();
    const ranged = this.weaponOf(c)?.weapon?.ranged;
    const m = this.targetMonster(c, targetId, ranged ? ranged.long : 5);
    this.spendAttack(c);
    this.strike(c, m);
    this.checkCombatOver();
  }

  /** The light weapon in the off hand, if there is one. */
  offWeaponOf(this: Game, c: Character): ItemDef | null {
    const it = c.equipment.offHand;
    const def = it ? this.def(it.defId) : null;
    return def?.weapon ? def : null;
  }

  /**
   * Two-weapon fighting: after attacking with a light weapon in the main hand, a bonus action
   * attacks with the light weapon in the other. The off-hand hit adds no ability modifier to damage
   * (unless it is negative).
   */
  offhandAttack(this: Game, playerId: string, characterId: string, targetId: string) {
    const c = this.actor(playerId, characterId);
    if (this.s.phase !== 'combat' || !this.s.combat) throw new GameError(this.t`There is nothing to fight right now`);
    if (c.form) throw new GameError(this.t`${c.name} cannot wield weapons in this shape`);
    if (!isLightWeapon(this.weaponOf(c)) || !isLightWeapon(this.offWeaponOf(c))) throw new GameError(this.t`Fighting with two weapons needs a light melee weapon in each hand`);
    if (!this.s.combat.attacked) throw new GameError(this.t`Attack with your main hand first. The off-hand attack follows it`);
    this.canAct(true);
    const m = this.targetMonster(c, targetId, 5);
    this.spendAction(true);
    this.strike(c, m, { offhand: true });
    this.checkCombatOver();
  }

  /**
   * One weapon attack, rolled and resolved. An opportunity attack is always a melee attack,
   * so a hero holding a bow strikes with a fist instead. Returns whether it hit.
   */
  strike(this: Game, c: Character, m: Monster, opts: { reaction?: boolean; unarmed?: boolean; flurry?: boolean; beast?: BeastForm['attacks'][number]; again?: boolean; cast?: boolean; offhand?: boolean } = {}): boolean {
    const held = opts.unarmed || opts.beast ? null : opts.offhand ? this.offWeaponOf(c) : this.weaponOf(c);
    const w = opts.reaction && held?.weapon?.ranged ? null : held;
    const wp = w?.weapon;
    const ranged = wp?.ranged;
    const beast = opts.beast;
    const dist = this.mdist(m, c) * 5;
    // True Strike swings with the spellcasting ability; Shillelagh lends it to melee weapons.
    const castScore = c.abilities[castingAbility(c)];
    const lend = opts.cast || (!ranged && !beast && this.buffOn(c, 'shillelagh'));
    const atk = weaponAttack({ ...c, form: null, abilities: lend ? { ...c.abilities, str: Math.max(c.abilities.str, castScore), ...(opts.cast ? { dex: Math.max(c.abilities.dex, castScore) } : {}) } : c.abilities }, w);
    const magicWeapon = beast ? 0 : Math.max(0, ...(c.buffs ?? []).map((b) => SPELL_BUFFS[b.id]?.weapon?.[b.level] ?? 0));
    if (!opts.reaction) this.breakInvisible(c);
    const mod = atk.mod;
    const usesStr = !beast && !ranged && mod === this.mod(c, 'str');
    const fist = !wp && !beast;
    const monkish = c.classId === 'monk' && !beast && (fist || (!!w && isMonkWeapon(w)));
    const raging = c.conditions.includes('raging');
    const reckless = c.conditions.includes('reckless') && usesStr;
    const brutal = reckless && this.primed(`${c.id}:brutal`);
    const marked = c.mark?.monsterId === m.id ? c.mark.spell : null;
    const bonus = (beast ? beast.toHit : atk.bonus) + (c.conditions.includes('sacred weapon') && !beast ? Math.max(1, this.mod(c, 'cha')) : 0) + magicWeapon + this.blessDie(c);
    const guided = m.conditions.includes('guided');
    const studied = !!m.studiedBy?.includes(c.id);
    const aimed = this.primed(`${c.id}:aim`);
    const unseen = this.primed(`${c.id}:unseen`);
    const seen = this.sight(c.name, m.name, this.heroSees(c, m), this.monsterSees(m, c));
    const prone = this.mHas(m, 'prone');
    const adv = guided || seen.adv || studied || aimed || unseen || (reckless && !brutal) || this.mExposed(m) || this.buffOn(c, 'attackAdv') || (prone && dist <= 5) || c.conditions.includes('invisible')
      || (marked === 'hunters_mark' && this.feat(c, 'precise_hunter'));
    const gusts = !!ranged && this.windy();
    const dis = seen.dis || this.hampered(c) || (prone && dist > 5) || gusts || (!!ranged && (dist > ranged.normal || this.hostileAdjacentToChar(c)));
    const mode = brutal ? (dis ? 'disadvantage' : 'normal') : rollMode(adv, dis);
    // Why the roll went as it did, for the roll card.
    const why: OddsWhy = [];
    if (guided) why.push({ code: 'guided' });
    if (seen.adv) why.push({ code: 'unseen' });
    if (studied) why.push({ code: 'studied' });
    if (aimed || unseen) why.push({ code: 'aimed' });
    if (reckless && !brutal) why.push({ code: 'reckless' });
    if (this.mExposed(m)) why.push({ code: 'exposed' });
    if (this.buffOn(c, 'attackAdv')) why.push({ code: 'buff_adv' });
    if (prone && dist <= 5) why.push({ code: 'prone_near' });
    if (c.conditions.includes('invisible')) why.push({ code: 'invisible' });
    if (seen.dis) why.push({ code: 'cant_see' });
    if (this.hampered(c)) why.push({ code: 'hampered' });
    if (prone && dist > 5) why.push({ code: 'prone_far' });
    if (ranged && dist > ranged.normal) why.push({ code: 'long_range' });
    if (ranged && this.hostileAdjacentToChar(c)) why.push({ code: 'foe_adjacent' });
    if (gusts) why.push({ code: 'wind' });
    if (this.blessSides(c).length) why.push({ code: 'bless' });
    if (this.mHas(m, 'slowed')) why.push({ code: 'slowed', n: 2 });
    if (guided) m.conditions = m.conditions.filter((x) => x !== 'guided');
    if (studied) m.studiedBy = m.studiedBy!.filter((id) => id !== c.id);
    if (aimed) this.unprime(`${c.id}:aim`);
    const critAt = critFrom(c);
    const cover = ranged ? this.coverBonus(c, this.mpoint(m, c)) : 0;
    const ac = this.mAc(m) + cover;
    if (cover) why.push({ code: 'cover', n: cover });
    let r = this.heroD20(c, mode);
    let total = r.value + bonus;
    let forced = false;
    let luck = '';
    const hits = () => forced || (r.value !== 1 && (r.value >= critAt || total >= ac));
    if (!hits() && !opts.reaction && this.feat(c, 'heroic_warrior') && this.once(`${c.id}:heroic`)) {
      const first = r.value;
      r = this.heroD20(c, mode);
      total = r.value + bonus;
      luck += ` ${this.t`Heroic Warrior: the ${first} is rolled again.`}`;
    }
    if (!hits() && c.inspired) {
      const die = rollDie(c.inspired, this.rng);
      c.inspired = undefined;
      total += die;
      if (total >= ac) forced = true;
      luck += ` ${this.t`Bardic Inspiration adds ${die}.`}`;
    }
    if (!hits() && c.feats.includes('boon_combat_prowess') && this.once(`${c.id}:prowess`)) { forced = true; luck += ` ${this.t`Peerless Aim turns the miss into a hit.`}`; }
    if (!hits() && this.feat(c, 'stroke_of_luck') && this.left(c, 'stroke_of_luck') > 0) { this.spendUse(c, 'stroke_of_luck'); forced = true; luck += ` ${this.t`Stroke of Luck turns the miss into a hit.`}`; }
    // A hit from next to a paralysed or sleeping creature is a critical hit.
    const crit = r.value >= critAt || (dist <= 5 && (this.mHas(m, 'paralyzed') || this.mHas(m, 'asleep')));
    if (crit && hits()) this.tally?.(c.id, 'crits');
    const label = beast ? this.n(beast.name) : w ? this.n(w.name) : this.t`an unarmed strike`;
    const head = (opts.reaction ? this.t`Opportunity attack! ` : '') + this.t`${c.name} attacks ${m.name} with ${label}: ${this.d20Text(r, mode)}${signed(bonus)} = ${total} vs AC ${ac}.` + (cover ? ` ${this.t`${m.name} has half cover.`}` : '') + seen.note + luck;
    const info = (outcome: RollInfo['outcome'], damage?: RollInfo['damage']): RollInfo =>
      ({ actor: c.name, label: (opts.reaction ? `${this.t`Opportunity attack`}: ` : '') + (beast ? this.n(beast.name) : w ? this.n(w.name) : this.t`Unarmed strike`), die: r.value, rolls: r.rolls, mode, modifier: bonus, total, target: { kind: 'AC', value: ac, name: m.name }, outcome, damage, ...(why.length ? { why } : {}) });
    const horde = () => {
      if (opts.reaction || opts.again || beast || !wp || !this.opted(c, 'prey_horde') || this.s.phase !== 'combat') return;
      const reach = ranged ? ranged.long : 5;
      const other = this.s.monsters.find((o) => o.alive && o.id !== m.id && cheb(this.mpoint(o, m), this.mpoint(m, o)) <= 1 && this.mdist(o, c) * 5 <= reach && this.los(c, this.mpoint(o, c)));
      if (!other || !this.once(`${c.id}:horde`)) return;
      this.log('roll', this.t`Horde Breaker: ${c.name} follows through against ${other.name}.`);
      this.strike(c, other, { again: true });
    };
    if (brutal) this.unprime(`${c.id}:brutal`);
    if (!hits()) {
      if (this.feat(c, 'studied_attacks')) (m.studiedBy ??= []).push(c.id);
      this.log('roll', this.t`${head} Miss.`, { roll: info('miss') });
      horde();
      return false;
    }
    // Parry: a reaction that lifts its armour class against one melee hit a round.
    const parry = MONSTERS[m.defId].flags?.parry;
    if (parry && !ranged && !crit && !forced && total < ac + parry && this.canReact(m.id) && !this.mHelpless(m)) {
      this.useReaction(m.id);
      this.log('roll', this.t`${head} ${m.name} parries the blow.`, { roll: info('miss') });
      return false;
    }
    const mdef = MONSTERS[m.defId];
    const dice = (expr: string) => roll(expr, this.rng, crit).total;
    let type = beast ? beast.type : wp?.damageType ?? 'bludgeoning';
    if (fist && this.feat(c, 'empowered_strikes') && (mdef.resist?.includes(type) || mdef.immune?.includes(type))) type = 'force';
    let dmg: number;
    const notes: string[] = [];
    if (beast) dmg = this.rollDmg(beast.damage, crit);
    else if (!atk.dice) dmg = 1 + this.mod(c, 'str');
    else {
      // Great Weapon Fighting lifts low dice; Savage Attacker rolls the weapon's dice twice, once per turn.
      const greatWeapon = c.feats.includes('style_great_weapon') && !!wp?.twoHanded && !ranged;
      const weaponDice = () => {
        const d = roll(atk.dice, this.rng, crit);
        return d.rolls.reduce((sum, x) => sum + (greatWeapon ? Math.max(3, x) : x), 0) + d.modifier;
      };
      let rolled = weaponDice();
      const combat = this.s.combat;
      if (c.feats.includes('savage_attacker') && combat && !combat.savageUsed) {
        combat.savageUsed = true;
        rolled = Math.max(rolled, weaponDice());
      }
      // Fighting with two weapons: the off hand adds no ability modifier, and Dueling needs a free hand.
      const twoWeapons = !!this.offWeaponOf(c);
      dmg = rolled + (opts.offhand ? Math.min(0, mod) : mod) + (wp?.bonus ?? 0) + (twoWeapons ? 0 : atk.flat) + magicWeapon;
    }
    if (raging && usesStr) dmg += rageDamage(c);
    if (raging && reckless && this.feat(c, 'frenzy') && this.once(`${c.id}:frenzy`)) { dmg += dice(`${rageDamage(c)}d6`); notes.push(this.n('Frenzy')); }
    if (brutal) { dmg += dice(featureRank(c, 'improved_brutal_strike') >= 2 ? '2d10' : '1d10'); notes.push(this.n('Brutal Strike')); }
    // Sneak Attack, once per turn, with what a Cunning Strike gives up of it.
    const flanked = this.s.characters.some((a) => a.id !== c.id && this.conscious(a) && this.mdist(m, a) <= 1);
    let cunning: 'trip' | 'poison' | 'daze' | null = null;
    if (this.feat(c, 'sneak_attack') && wp && (wp.finesse || ranged) && (flanked || mode === 'advantage') && this.once(`${c.id}:sneak`)) {
      let n = sneakDice(c);
      for (const [key, cost] of [['daze', 2], ['trip', 1], ['poison', 1]] as const) {
        if (!this.primed(`${c.id}:${key}`)) continue;
        this.unprime(`${c.id}:${key}`);
        if (!cunning && n > cost) { cunning = key; n -= cost; }
      }
      dmg += dice(`${n}d6`);
      notes.push(this.n('Sneak Attack'));
    }
    if (this.opted(c, 'prey_colossus') && wp && m.hp < m.maxHp && this.once(`${c.id}:colossus`)) { dmg += dice('1d8'); notes.push(this.n('Colossus Slayer')); }
    if (crit && r.value === 20 && c.feats.includes('boon_irresistible_offense') && wp) dmg += Math.max(c.abilities.str, c.abilities.dex);
    const parts = [{ amount: Math.max(1, dmg), type }];
    const add = (amount: number, t: string, name: string) => { parts.push({ amount, type: t }); notes.push(this.n(name)); };
    if (this.feat(c, 'blessed_strikes') && !fist && this.once(`${c.id}:blessed`)) add(dice(this.feat(c, 'improved_blessed_strikes') ? '2d8' : '1d8'), 'radiant', 'Blessed Strikes');
    if (this.feat(c, 'radiant_strikes') && !ranged && !beast) add(dice('1d8'), 'radiant', 'Radiant Strikes');
    if (this.opted(c, 'fury_strike') && this.feat(c, 'elemental_fury') && this.once(`${c.id}:primal`)) add(dice(this.feat(c, 'improved_elemental_fury') ? '2d8' : '1d8'), 'cold', 'Primal Strike');
    let markDmg = 0;
    if (marked === 'hunters_mark' && (wp || beast)) { markDmg = dice(this.feat(c, 'foe_slayer') ? '1d10' : '1d6'); add(markDmg, 'force', "Hunter's Mark"); }
    if (marked === 'hex') add(dice('1d6'), 'necrotic', 'Hex');
    // Flame Tongue, Dagger of Venom; Dragon Slayer and Sun Blade against their foes.
    if (wp?.extra && w) add(dice(wp.extra.dice), wp.extra.type, w.name);
    if (wp?.vs && w && (mdef.type === wp.vs.type || (wp.vs.type === 'fiend' && mdef.type === 'undead'))) add(dice(wp.vs.dice), wp.vs.type === 'undead' || wp.vs.type === 'fiend' ? 'radiant' : type, w.name);
    for (const b of c.buffs ?? []) {
      const hit = SPELL_BUFFS[b.id]?.hit;
      if (!hit || beast) continue;
      const extra = hit.up && b.level > (ABILITIES[b.spell]?.spellLevel ?? b.level) ? `${Number(hit.dice.split('d')[0]) + Number(hit.up.split('d')[0]) * (b.level - (ABILITIES[b.spell]?.spellLevel ?? b.level))}d${hit.dice.split('d')[1]}` : hit.dice;
      add(dice(extra), hit.type === 'weapon' ? type : hit.type, ABILITIES[b.spell]?.name ?? b.spell);
    }
    if (opts.cast && c.level >= 5) add(dice(`${cantripScale(c.level) - 1}d6`), 'radiant', 'True Strike');
    let drink = 0;
    if (this.opted(c, 'inv_lifedrinker') && wp && !ranged && this.once(`${c.id}:lifedrinker`)) { drink = dice('1d6'); add(drink, 'necrotic', 'Lifedrinker'); }
    const res = this.hitParts(m, parts, c.feats.includes('boon_irresistible_offense') && !!wp);
    const extra = notes.length ? ` (${notes.join(', ')})` : '';
    this.log('roll', this.t`${head} ${crit ? this.t`Critical hit` : this.t`Hit`} for ${res.text}${extra}.${res.note}`, { roll: info(crit ? 'crit' : 'hit', { amount: res.total, type }) });
    const combat = this.s.combat;
    if (combat && !ranged && !opts.reaction) combat.lastHit = m.id;
    if (drink) this.healChar(c, drink);
    if (!m.alive && this.feat(c, 'dark_ones_blessing')) this.giveTemp(c, Math.max(1, this.mod(c, 'cha') + c.level));
    // What the hit sets off besides damage.
    if (m.alive && brutal) this.pushMonster(m, c, 15);
    if (m.alive && beast?.prone && this.tilesOf(m) <= 2) this.afflict(m, 'prone');
    if (m.alive && cunning === 'trip' && !this.monsterSave(m, 'dex', this.dcOf(c, 'dex'), this.n('Cunning Strike'))) this.afflict(m, 'prone');
    if (m.alive && cunning === 'poison' && !this.monsterSave(m, 'con', this.dcOf(c, 'dex'), this.n('Cunning Strike'))) this.afflict(m, 'poisoned', { turns: 10, save: { ability: 'con', dc: this.dcOf(c, 'dex') } });
    if (m.alive && cunning === 'daze' && !this.monsterSave(m, 'con', this.dcOf(c, 'dex'), this.n('Devious Strikes'))) this.afflict(m, 'incapacitated', { turns: 1 });
    if (m.alive && opts.flurry && this.feat(c, 'open_hand_technique') && !this.monsterSave(m, 'dex', this.dcOf(c, 'wis'), this.n('Open Hand Technique'))) this.afflict(m, 'prone');
    if (monkish && this.primed(`${c.id}:stun`)) {
      this.unprime(`${c.id}:stun`);
      if (m.alive) {
        if (this.monsterSave(m, 'con', this.dcOf(c, 'wis'), this.n('Stunning Strike'))) (m.studiedBy ??= []).push(c.id);
        else this.afflict(m, 'stunned', { untilHero: c.id });
      }
    }
    if (fist && this.primed(`${c.id}:palm`)) {
      this.unprime(`${c.id}:palm`);
      if (m.alive) {
        const ok = this.monsterSave(m, 'con', this.dcOf(c, 'wis'), this.n('Quivering Palm'));
        const full = roll('10d12', this.rng).total;
        const hit = this.damageMonster(m, ok ? Math.floor(full / 2) : full, 'force');
        this.log('roll', this.t`The vibrations tear through ${m.name} for ${hit.dealt} ${this.n('force damage')}.${hit.note}`);
      }
    }
    if (this.primed(`${c.id}:hurl`)) {
      this.unprime(`${c.id}:hurl`);
      if (m.alive && !this.monsterSave(m, 'cha', this.dcOf(c, 'cha'), this.n('Hurl Through Hell'))) {
        const hit = this.damageMonster(m, roll('8d10', this.rng).total, 'psychic');
        this.log('roll', this.t`${m.name} is hurled through the lower planes and returns with ${hit.dealt} ${this.n('psychic damage')}.${hit.note}`);
        this.afflict(m, 'incapacitated', { turns: 1 });
      }
    }
    if (markDmg && this.feat(c, 'superior_hunters_prey') && this.once(`${c.id}:prey2`)) {
      const other = this.s.monsters.filter((o) => o.alive && o.id !== m.id && cheb(this.mpoint(o, m), this.mpoint(m, o)) <= 6).sort((a, b) => this.mdist(a, c) - this.mdist(b, c))[0];
      if (other) {
        const hit = this.damageMonster(other, markDmg, 'force');
        this.log('roll', this.t`The mark's force leaps to ${other.name} for ${hit.dealt} ${this.n('force damage')}.${hit.note}`);
      }
    }
    horde();
    return true;
  }

  /** A druid in beast form makes every attack of the beast with one Attack action. */
  beastAttack(this: Game, c: Character, m: Monster) {
    const form = BEAST_FORMS[c.form!];
    for (const a of form.attacks) {
      const target = m.alive ? m : this.s.monsters.find((o) => o.alive && this.mdist(o, c) <= 1);
      if (!target || this.s.phase !== 'combat') break;
      this.strike(c, target, { beast: a });
    }
  }

  /** Spells with a saving throw, and Magic Missile, need a target the caster can see. */
  mustSee(this: Game, c: Character, m: Monster) {
    if (c.conditions.includes('blinded')) throw new GameError(this.t`${c.name} is blinded and cannot aim that at ${m.name}`);
    if (!this.heroSees(c, m)) throw new GameError(this.t`${c.name} cannot see ${m.name} in the dark. Bring light, or strike at it with an attack.`);
  }

  castingMod(this: Game, c: Character) {
    return abilityMod(c.abilities[castingAbility(c)]);
  }

  /**
   * Use an action, a class feature or a spell. `level` is the spell level to cast at, for
   * spells that grow stronger with a higher slot; it is clamped to what the hero can reach.
   */
  useAbility(this: Game, playerId: string, characterId: string, abilityId: string, targetId?: string, level?: number, via?: ItemInstance) {
    const c = this.actor(playerId, characterId);
    const ab = ABILITIES[abilityId];
    if (!ab || (!via && !c.abilityIds.includes(abilityId))) throw new GameError(this.t`${c.name} doesn't know that`);
    // Spells of wands and staffs: no mana, the item's own level, its save DC at least 15.
    if (via) {
      this.viaItem = via;
      try { this.castAbility(c, ab, targetId, level); } finally { this.viaItem = null; }
      return;
    }
    this.castAbility(c, ab, targetId, level);
  }

  castAbility(this: Game, c: Character, ab: AbilityDef, targetId?: string, level?: number) {
    const via = this.viaItem;
    const inCombat = this.s.phase === 'combat';
    const isSpell = ab.spellLevel !== undefined;
    if (isSpell && c.conditions.includes('raging')) throw new GameError(this.t`${c.name} cannot cast spells while raging`);
    if (isSpell && c.form && !this.feat(c, 'beast_spells')) throw new GameError(this.t`${c.name} cannot cast spells in beast form`);
    if (ab.target === 'enemy' && !inCombat) throw new GameError(this.t`There is nothing to fight right now`);
    if (ab.kind === 'ward' && c.conditions.includes('mage armor')) throw new GameError(this.t`${this.n(ab.name)} is already active`);
    if (['dodge', 'surge', 'dash', 'smite', 'weapon', 'step'].includes(ab.kind) && !inCombat) throw new GameError(this.t`${this.n(ab.name)} is only useful in combat`);
    if (ab.kind === 'react') throw new GameError(this.t`${this.n(ab.name)} casts itself when its moment comes`);
    if (ab.slow && inCombat) throw new GameError(this.t`${this.n(ab.name)} takes minutes to cast, too long in a fight`);
    // A spell kept up from an earlier turn (Spiritual Weapon, Call Lightning) is used again for free.
    const sustained = !!ab.sustain && inCombat && c.sustain?.spell === ab.id;
    const base = ab.spellLevel ?? 0;
    const lvl = sustained ? c.sustain!.level : via ? Math.max(base, level ?? base) : isSpell ? castLevel(ab, level, Math.max(base, maxSpellLevelFor(c.classId, c.level))) : 0;
    const up = Math.max(0, lvl - base);
    // Quickened Spell: the next spell takes the bonus action instead of the action.
    const quick = isSpell && !ab.bonusAction && !sustained && this.primed(`${c.id}:quickened`);
    const asBonus = sustained ? ab.sustain === 'bonus' : !!ab.bonusAction || quick;
    if (ab.kind !== 'surge' && !ab.free) this.canAct(asBonus);
    if (ab.oncePerRest && c.spent.includes(ab.id)) throw new GameError(this.t`${this.n(ab.name)} is spent until you rest`);
    let pay = this.resPlan(c, ab);
    let cost = up > 0 ? SLOT_COST[lvl - 1] : ab.cost;
    // Hunter's Mark and Divine Smite have free castings; after those they cost mana like any 1st-level spell.
    if (ab.id === 'hunters_mark') { if (this.left(c, 'favored_enemy') > 0) pay = () => this.spendUse(c, 'favored_enemy'); else cost = 2; }
    if (ab.id === 'divine_smite') { if (this.left(c, 'free_smite') > 0) pay = () => this.spendUse(c, 'free_smite'); else cost = 2; }
    if (cost > 0 && !up && ((ab.spellLevel === 1 && this.feat(c, 'spell_mastery')) || ((ab.spellLevel === 2 || ab.spellLevel === 3) && this.feat(c, 'signature_spells')))) cost--;
    if (sustained || via || (ab.ritual && !inCombat)) cost = 0;
    if (via) pay = () => { via.used = (via.used ?? 0) + 1; };
    if (c.mana < cost) throw new GameError(this.t`Not enough mana`);
    const cmod = this.castingMod(c);
    // Cantrips grow with the caster: twice the dice at level 5, three times at 11, four times at 17. Eldritch Blast fires more beams instead.
    const scale = ab.spellLevel === 0 || ab.id === 'breath_weapon' ? cantripScale(c.level) : 1;
    const beams = ab.id === 'eldritch_blast' ? scale : (ab.rays ?? 1) + (ab.raysUp ?? 0) * up;
    const dice = this.spellDice(c, ab, lvl);
    const healBonus = isSpell && ab.spellLevel! > 0 && this.feat(c, 'disciple_of_life') ? 2 + lvl : 0;
    // An evoker's damaging cantrips still do half damage when they miss or are saved against.
    const grazes = ab.spellLevel === 0 && this.feat(c, 'potent_cantrip');
    const sorcery = isSpell && c.conditions.includes('innate sorcery');
    let range = ab.range;
    if (isSpell && this.primed(`${c.id}:distant`)) range = range <= 5 ? 30 : range * 2;
    if (ab.id === 'eldritch_blast' && this.opted(c, 'inv_spear')) range = Math.max(range, 300);
    if (ab.spellLevel === 0 && range > 5 && this.opted(c, 'fury_spellcasting') && this.feat(c, 'improved_elemental_fury')) range += 300;
    let spent = false;
    const spend = () => {
      if (spent) return;
      spent = true;
      if (!ab.free) this.spendAction(asBonus);
      if (cost > 0 && isSpell && lvl <= 4 && c.feats.includes('boon_spell_recall') && this.rng() < 0.25) this.log('roll', this.t`Spell Recall: ${this.n(ab.name)} costs ${c.name} no mana.`);
      else c.mana -= cost;
      pay();
      if (ab.oncePerRest) c.spent.push(ab.id);
      if (quick) this.unprime(`${c.id}:quickened`);
      if (isSpell) this.breakInvisible(c);
      if (sustained) return;
      // One concentration spell at a time: a new one ends the old.
      if (ab.concentration) { this.dropConcentration(c); c.conc = { spell: ab.id, level: lvl }; }
      if (ab.sustain && inCombat) c.sustain = { spell: ab.id, level: lvl };
      if (via) this.log('roll', this.t`${c.name} draws on ${this.n(this.def(via.defId).name)}.`);
      else if (up) this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} at level ${lvl}.`);
    };
    const blessing = () => { if (this.feat(c, 'dark_ones_blessing')) this.giveTemp(c, Math.max(1, this.mod(c, 'cha') + c.level)); };

    switch (ab.kind) {
      case 'surge': {
        const combat = this.s.combat!;
        if (!combat.actionUsed) throw new GameError(this.t`${c.name} still has an action this turn`);
        pay();
        if (ab.oncePerRest) c.spent.push(ab.id);
        combat.actionUsed = false;
        combat.attacksLeft = 0;
        this.log('roll', this.t`${c.name} uses ${this.n(ab.name)} and can act again.`);
        break;
      }
      case 'dash': {
        spend();
        this.s.combat!.movementLeft += Math.floor(c.speed / 5);
        this.log('roll', this.t`${c.name} dashes, gaining ${c.speed} ft of movement.`);
        break;
      }
      case 'step': {
        spend();
        this.s.combat!.movementLeft += Math.floor((ab.step ?? 30) / 5);
        this.s.combat!.disengaged = true;
        this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} and can move ${ab.step ?? 30} ft more this turn without drawing opportunity attacks.`);
        break;
      }
      case 'ward': {
        spend();
        c.conditions.push('mage armor');
        c.ac = this.computeAc(c);
        this.log('roll', this.t`${c.name} casts ${this.n(ab.name)}. Armor class is now ${c.ac}.`);
        break;
      }
      case 'dodge': {
        spend();
        c.conditions.push('dodging');
        this.log('roll', this.t`${c.name} takes the Dodge action.`);
        break;
      }
      case 'self_heal': {
        if (c.hp >= c.maxHp) throw new GameError(this.t`${c.name} is already at full health`);
        spend();
        const healed = this.healChar(c, roll(ab.dice!, this.rng).total + c.level);
        this.log('roll', this.t`${c.name} uses ${this.n(ab.name)} and regains ${healed} HP.`);
        // Tactical Shift: a breather is also a chance to reposition.
        if (ab.id === 'second_wind' && this.feat(c, 'tactical_shift') && this.s.combat) {
          this.s.combat.movementLeft += Math.floor(c.speed / 10);
          this.s.combat.disengaged = true;
        }
        break;
      }
      case 'heal': {
        const first = this.char(targetId ?? c.id);
        const reach = Math.max(5, ab.range);
        const many = (ab.count ?? 1) > 1;
        let targets: Character[];
        if (many) {
          // Mass healing: the chosen ally first, then whoever is hurt worst, within reach.
          targets = this.party().filter((t) => !t.dead && t.hp < t.maxHp && (!inCombat || cheb(c, t) * 5 <= reach))
            .sort((a, b) => Number(b.id === first.id) - Number(a.id === first.id) || a.hp / a.maxHp - b.hp / b.maxHp).slice(0, ab.count);
          if (!targets.length) throw new GameError(this.t`Nobody nearby needs healing`);
        } else {
          if (first.dead) throw new GameError(this.t`${first.name} is beyond healing`);
          if (inCombat && cheb(c, first) * 5 > reach) throw new GameError(this.t`${first.name} is too far away`);
          if (first.hp >= first.maxHp) throw new GameError(this.t`${first.name} is already at full health`);
          targets = [first];
        }
        spend();
        for (const t of targets) {
          const amount = ab.flat !== undefined ? ab.flat + (ab.flatUp ?? 0) * up
            : (this.feat(c, 'supreme_healing') ? this.maxDice(dice!) : roll(dice!, this.rng).total) + cmod + healBonus;
          const healed = this.healChar(t, amount);
          if (t.id !== c.id && isSpell && this.feat(c, 'blessed_healer') && c.hp < c.maxHp) this.healChar(c, 2 + lvl);
          this.log('roll', (t.id === c.id ? this.t`${c.name} casts ${this.n(ab.name)} on themself, restoring ${healed} HP.` : this.t`${c.name} casts ${this.n(ab.name)} on ${t.name}, restoring ${healed} HP.`));
          const cures = ab.id === 'power_word_heal' ? ['charmed', 'frightened', 'paralyzed', 'poisoned', 'stunned'] : ab.id === 'heal' || ab.id === 'mass_heal' ? ['blinded', 'deafened', 'poisoned'] : [];
          if (cures.length) this.endEffects(t, (e) => cures.includes(e.condition));
        }
        break;
      }
      case 'cure': {
        const t = this.char(targetId ?? c.id);
        if (t.dead) throw new GameError(this.t`${t.name} is beyond healing`);
        if (inCombat && cheb(c, t) * 5 > Math.max(5, range)) throw new GameError(this.t`${t.name} is too far away`);
        if (ab.cures![0] === 'dying') {
          if (t.hp > 0 || t.conditions.includes('stable')) throw new GameError(this.t`${t.name} is not dying`);
          spend();
          t.conditions.push('stable');
          t.deathSaves = { successes: 0, failures: 0 };
          this.log('roll', this.t`${c.name} casts ${this.n(ab.name)}: ${t.name} is stable.`);
          break;
        }
        const all = ab.cures![0] === 'all';
        const gone = (t.effects ?? []).filter((e) => all || ab.cures!.includes(e.condition) || (!!e.also && ab.cures!.includes(e.also)));
        if (!gone.length) throw new GameError(this.t`${t.name} has nothing that ${this.n(ab.name)} would cure`);
        spend();
        this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} on ${t.name}.`);
        this.endEffects(t, (e) => gone.includes(e));
        break;
      }
      case 'revive': {
        const t = this.char(targetId ?? '');
        if (!t.dead) throw new GameError(this.t`${t.name} is not dead`);
        if (inCombat && cheb(c, t) * 5 > Math.max(5, range)) throw new GameError(this.t`${t.name} is too far away`);
        spend();
        t.dead = false;
        t.hp = ab.revive || t.maxHp;
        t.effects = [];
        t.conditions = t.conditions.filter((x) => !['unconscious', 'stable', 'dead'].includes(x));
        t.deathSaves = { successes: 0, failures: 0 };
        this.syncConditions(t);
        this.log('roll', this.t`${c.name} casts ${this.n(ab.name)}: ${t.name} draws breath again, with ${t.hp} HP.`);
        break;
      }
      case 'buff': {
        this.castBuff(c, ab, lvl, targetId, range, spend);
        break;
      }
      case 'story': {
        spend();
        const target = targetId ? this.s.characters.find((x) => x.id === targetId)?.name ?? this.s.monsters.find((x) => x.id === targetId)?.name : undefined;
        const haze = HAZE[ab.id];
        if (haze && this.s.phase === 'combat') {
          const at = targetId ? this.s.characters.find((x) => x.id === targetId) ?? this.s.monsters.find((x) => x.id === targetId) : undefined;
          c.haze = { spell: ab.id, x: (at ?? c).x, y: (at ?? c).y, radius: haze };
        }
        this.log('roll', target ? this.t`${c.name} casts ${this.n(ab.name)} on ${target}.` : this.t`${c.name} casts ${this.n(ab.name)}.`);
        this.beats.push({ kind: 'spell', hero: c.name, spell: ab.name, spellId: ab.id, level: lvl, ...(target ? { target } : {}) });
        break;
      }
      case 'smite': {
        const combat = this.s.combat!;
        const m = this.s.monsters.find((x) => x.id === combat.lastHit && x.alive);
        if (!m) throw new GameError(this.t`${this.n(ab.name)} follows a melee hit of yours this turn`);
        spend();
        combat.lastHit = null;
        const type = this.typeFor(ab, m);
        const res = this.damageMonster(m, this.spellDmg(c, ab, dice!), type);
        this.log('roll', this.t`${c.name} casts ${this.n(ab.name)}: ${m.name} takes ${res.dealt} ${this.n(`${type} damage`)}.${res.note}`);
        if (m.alive && ab.inflict && (!ab.saveAbility || !this.monsterSave(m, ab.saveAbility, this.spellDc(c), this.n(ab.name), { spell: true }))) this.spellInflict(c, ab, m);
        if (!m.alive) blessing();
        break;
      }
      case 'weapon': {
        this.canAttack();
        const ranged = this.weaponOf(c)?.weapon?.ranged;
        const m = this.targetMonster(c, targetId ?? '', ranged ? ranged.long : 5);
        spend();
        this.strike(c, m, { cast: true });
        if (!m.alive) blessing();
        break;
      }
      case 'attack': {
        const first = this.targetMonster(c, targetId ?? '', range);
        const bonus = cmod + c.profBonus;
        spend();
        for (let beam = 0; beam < beams; beam++) {
          const m = first.alive ? first : this.s.monsters.find((o) => o.alive && !this.mHas(o, 'banished') && this.mdist(o, c) * 5 <= range && this.los(c, this.mpoint(o, c)));
          if (!m || this.s.phase !== 'combat') break;
          const type = this.typeFor(ab, m);
          const guided = m.conditions.includes('guided');
          // Ranged spells are hard to aim with an enemy in your face; touch spells are not.
          const seen = this.sight(c.name, m.name, this.heroSees(c, m), this.monsterSees(m, c));
          const mode = rollMode(guided || seen.adv || sorcery || this.mExposed(m) || this.buffOn(c, 'attackAdv') || c.conditions.includes('invisible'), seen.dis || this.hampered(c) || (range > 5 && this.hostileAdjacentToChar(c)));
          if (guided) m.conditions = m.conditions.filter((x) => x !== 'guided');
          const cover = this.coverBonus(c, this.mpoint(m, c));
          const ac = this.mAc(m) + cover;
          const why: OddsWhy = [];
          if (guided) why.push({ code: 'guided' });
          if (seen.adv) why.push({ code: 'unseen' });
          if (sorcery || this.buffOn(c, 'attackAdv')) why.push({ code: 'buff_adv' });
          if (this.mExposed(m)) why.push({ code: 'exposed' });
          if (c.conditions.includes('invisible')) why.push({ code: 'invisible' });
          if (seen.dis) why.push({ code: 'cant_see' });
          if (this.hampered(c)) why.push({ code: 'hampered' });
          if (range > 5 && this.hostileAdjacentToChar(c)) why.push({ code: 'foe_adjacent' });
          if (cover) why.push({ code: 'cover', n: cover });
          if (this.blessSides(c).length) why.push({ code: 'bless' });
          const toHit = bonus + this.blessDie(c);
          let r = this.heroD20(c, mode);
          const missed = () => r.value === 1 || (r.value !== 20 && r.value + toHit < ac);
          let luck = '';
          if (missed() && isSpell && this.opted(c, 'meta_seeking') && this.left(c, 'sorcery') > 0) {
            this.spendUse(c, 'sorcery');
            r = this.heroD20(c, mode);
            luck = ` ${this.t`Seeking Spell: the attack is rolled again.`}`;
          }
          const total = r.value + toHit;
          const crit = r.value === 20;
          if (crit) this.tally?.(c.id, 'crits');
          const head = this.t`${c.name} casts ${this.n(ab.name)} at ${m.name}: ${this.d20Text(r, mode)}${signed(toHit)} = ${total} vs AC ${ac}.` + (cover ? ` ${this.t`${m.name} has half cover.`}` : '') + seen.note + luck;
          const info = (outcome: RollInfo['outcome'], damage?: RollInfo['damage']): RollInfo =>
            ({ actor: c.name, label: this.n(ab.name), die: r.value, rolls: r.rolls, mode, modifier: toHit, total, target: { kind: 'AC', value: ac, name: m.name }, outcome, damage, ...(why.length ? { why } : {}) });
          if (missed()) {
            if (grazes) {
              const res = this.damageMonster(m, Math.floor(this.spellDmg(c, ab, dice!) / 2), type);
              this.log('roll', this.t`${head} Miss, but the spell still grazes for ${res.dealt} ${this.n(`${type} damage`)}.${res.note}`, { roll: info('miss', { amount: res.dealt, type }) });
            } else this.log('roll', this.t`${head} Miss.`, { roll: info('miss') });
          } else {
            const parts = [{ amount: this.spellDmg(c, ab, dice!, crit), type }];
            if (c.mark?.monsterId === m.id && c.mark.spell === 'hex') parts.push({ amount: roll('1d6', this.rng, crit).total, type: 'necrotic' });
            const res = this.hitParts(m, parts);
            if (ab.id === 'guiding_bolt' && m.alive) m.conditions.push('guided');
            this.log('roll', this.t`${head} ${crit ? this.t`Critical hit` : this.t`Hit`} for ${res.text}.${res.note}`, { roll: info(crit ? 'crit' : 'hit', { amount: res.total, type }) });
            if (m.alive && ab.id === 'eldritch_blast' && this.opted(c, 'inv_repelling')) this.pushMonster(m, c, 10);
            if (m.alive && ab.inflict) this.spellInflict(c, ab, m);
            if (ab.id === 'vampiric_touch' && res.total > 1) {
              const healed = this.healChar(c, Math.floor(res.total / 2));
              if (healed) this.log('roll', this.t`${c.name} drinks in ${healed} HP.`);
            }
          }
          if (!m.alive) blessing();
        }
        break;
      }
      case 'save': {
        const first = this.targetMonster(c, targetId ?? '', ab.zone?.follow ? Math.max(range, ab.zone.radius) : range);
        this.mustSee(c, first);
        if (ab.only && !ab.only.includes(MONSTERS[first.defId].type)) throw new GameError(this.t`${this.n(ab.name)} has no hold over ${first.name}`);
        const targets = this.spellTargets(c, ab, lvl, first);
        spend();
        this.areaOfSpell(c, ab, first);
        if (ab.zone) c.zone = { spell: ab.id, level: lvl, ...(ab.zone.follow ? { x: c.x, y: c.y } : { x: first.x, y: first.y }), radius: ab.zone.radius, ...(ab.zone.follow ? { follow: true } : {}) };
        this.spellSave(c, ab, dice, targets, first, grazes, () => blessing());
        break;
      }
      case 'auto': {
        const m = this.targetMonster(c, targetId ?? '', range);
        this.mustSee(c, m);
        const targets = ab.zone ? this.spellTargets(c, ab, lvl, m) : [m];
        spend();
        this.areaOfSpell(c, ab, m);
        if (ab.zone) c.zone = { spell: ab.id, level: lvl, x: m.x, y: m.y, radius: ab.zone.radius };
        for (const t of targets) {
          const type = this.typeFor(ab, t);
          const res = this.damageMonster(t, this.spellDmg(c, ab, dice!), type);
          this.log('roll', this.t`${c.name} casts ${this.n(ab.name)} at ${t.name} for ${res.dealt} ${this.n(`${type} damage`)}.${res.note}`);
          if (!t.alive) blessing();
        }
        break;
      }
      case 'feature': {
        this.classAbility(c, ab, targetId, spend, range);
        break;
      }
    }
    // What was readied for "the next spell this turn" is used up by it.
    if (isSpell && ['attack', 'save', 'auto', 'heal', 'ward', 'buff', 'smite'].includes(ab.kind)) for (const k of ['overchannel', 'empowered', 'heightened', 'distant']) this.unprime(`${c.id}:${k}`);
    if (inCombat) this.checkCombatOver();
  }
}
