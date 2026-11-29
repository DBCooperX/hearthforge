// Hit chances and damage shown before a player commits to an action.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ABILITIES } from '../../../../shared/content';
import { castingAbility, weaponAttack } from '../../../../shared/build';
import { critFrom, rageDamage, sneakDice } from '../../../../shared/classes';
import { SPELL_BUFFS } from '../../../../shared/spells';
import { abilityMod, type AbilityDef, type Character, type GameState, type Location } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { rollMode } from '../dice';
import { addFlat, damageSpread, failChance, hitChance, percent, type CombatOdds, type DamageSpread, type Odds } from '../../../../shared/odds';
import { lookKey } from '../../../../shared/monsterLook';
import { maskedTerrain } from '../world';
import { toldBy } from '../facts';
import { soundtrackNow } from '../sounds';
import { currentZone } from '../zone';
import { factionViews, rumourViews, trophyViews } from '../reputation';

import { Monster, type Game } from '../engine';

export class OddsPart {
  // ----------------------------------------------------------------- odds before committing

  /** The dice a hero's blessings add to an attack roll, as die sizes (Bless: 4). */
  blessSides(this: Game, c: Character): number[] {
    return this.buffsOf(c).flatMap((b) => { const m = b.roll ? /^1d(\d+)$/.exec(b.roll) : null; return m ? [Number(m[1])] : []; });
  }

  /** What a hit does once the monster's resistances have had their say. */
  oddsDamage(this: Game, m: Monster, dice: string, type: string, reasons: Odds['reasons']): DamageSpread {
    const def = MONSTERS[m.defId];
    let scale = 1;
    if (def.immune?.includes(type)) { scale = 0; reasons.push({ code: 'immune' }); }
    else if (def.vulnerable?.includes(type)) { scale = 2; reasons.push({ code: 'vulnerable' }); }
    else if (def.resist?.includes(type)) { scale = 0.5; reasons.push({ code: 'resists' }); }
    return damageSpread(dice, type, scale);
  }

  /**
   * The hero's weapon attack against a monster, as the attack itself would roll it right now:
   * the same bonus, advantage, cover and armour class, without rolling or using anything up.
   */
  attackOdds(this: Game, c: Character, m: Monster): Odds {
    const reasons: Odds['reasons'] = [];
    const formAtk = c.form ? weaponAttack(c, null) : null;
    const w = c.form ? null : this.weaponOf(c);
    const wp = w?.weapon;
    const ranged = wp?.ranged;
    const dist = this.mdist(m, c) * 5;
    const lend = !ranged && !c.form && this.buffOn(c, 'shillelagh');
    const atk = formAtk ?? weaponAttack({ ...c, form: null, abilities: lend ? { ...c.abilities, str: Math.max(c.abilities.str, c.abilities[castingAbility(c)]) } : c.abilities }, w);
    const magicWeapon = c.form ? 0 : Math.max(0, ...(c.buffs ?? []).map((b) => SPELL_BUFFS[b.id]?.weapon?.[b.level] ?? 0));
    const usesStr = !c.form && !ranged && atk.mod === this.mod(c, 'str');
    const reckless = c.conditions.includes('reckless') && usesStr;
    const bonus = atk.bonus + (c.conditions.includes('sacred weapon') && !c.form ? Math.max(1, this.mod(c, 'cha')) : 0) + magicWeapon;
    const bless = this.blessSides(c);
    if (bless.length) reasons.push({ code: 'bless' });
    const marked = c.mark?.monsterId === m.id ? c.mark.spell : null;
    const seesIt = this.heroSees(c, m), seesMe = this.monsterSees(m, c);
    const prone = this.mHas(m, 'prone');
    const adv: Odds['reasons'] = [];
    if (m.conditions.includes('guided')) adv.push({ code: 'guided' });
    if (!seesMe) adv.push({ code: 'unseen' });
    if (m.studiedBy?.includes(c.id)) adv.push({ code: 'studied' });
    if (this.primed(`${c.id}:aim`) || this.primed(`${c.id}:unseen`)) adv.push({ code: 'aimed' });
    if (reckless) adv.push({ code: 'reckless' });
    if (this.mExposed(m)) adv.push({ code: 'exposed' });
    if (this.buffOn(c, 'attackAdv')) adv.push({ code: 'buff_adv' });
    if (prone && dist <= 5) adv.push({ code: 'prone_near' });
    if (c.conditions.includes('invisible')) adv.push({ code: 'invisible' });
    if (marked === 'hunters_mark' && this.feat(c, 'precise_hunter')) adv.push({ code: 'hunted' });
    const dis: Odds['reasons'] = [];
    if (!seesIt) dis.push({ code: 'cant_see' });
    if (this.hampered(c)) dis.push({ code: 'hampered' });
    if (prone && dist > 5) dis.push({ code: 'prone_far' });
    if (ranged && dist > ranged.normal) dis.push({ code: 'long_range' });
    if (ranged && this.hostileAdjacentToChar(c)) dis.push({ code: 'foe_adjacent' });
    if (ranged && this.windy()) dis.push({ code: 'wind' });
    const mode = rollMode(adv.length > 0, dis.length > 0);
    reasons.push(...adv, ...dis);
    const cover = ranged ? this.coverBonus(c, this.mpoint(m, c)) : 0;
    if (cover) reasons.push({ code: 'cover', n: cover });
    const slowed = this.mHas(m, 'slowed');
    if (slowed) reasons.push({ code: 'slowed', n: 2 });
    const ac = this.mAc(m) + cover;
    const critAt = critFrom(c);
    if (critAt < 20) reasons.push({ code: 'crit_range', n: critAt });
    // Damage: the weapon's dice and modifier, a magic weapon, rage, Sneak Attack when it would apply, a mark.
    const type = formAtk ? formAtk.type : wp?.damageType ?? 'bludgeoning';
    let flat = magicWeapon + (c.conditions.includes('raging') && usesStr ? rageDamage(c) : 0);
    if (!c.form && this.offWeaponOf(c) && atk.flat) flat -= atk.flat;
    let dice = addFlat(atk.damage, flat);
    const flanked = this.s.characters.some((a) => a.id !== c.id && this.conscious(a) && this.mdist(m, a) <= 1);
    if (this.feat(c, 'sneak_attack') && wp && (wp.finesse || ranged) && (flanked || mode === 'advantage') && !this.s.combat?.once?.includes(`${c.id}:sneak`)) {
      dice = `${dice}+${sneakDice(c)}d6`;
      reasons.push({ code: 'sneak' });
    }
    if (marked === 'hunters_mark') { dice = `${dice}+${this.feat(c, 'foe_slayer') ? '1d10' : '1d6'}`; reasons.push({ code: 'mark' }); }
    if (marked === 'hex') { dice = `${dice}+1d6`; reasons.push({ code: 'mark' }); }
    const reach = ranged ? ranged.long : 5;
    const blocked = dist > Math.max(5, reach) ? 'range' as const : !this.los(c, this.mpoint(m, c)) ? 'sight' as const : undefined;
    return {
      kind: 'attack', chance: percent(hitChance(bonus, ac, mode, { critAt, lucky: c.speciesId === 'halfling', dice: bless })), mode, bonus, ac,
      damage: atk.dice || formAtk ? this.oddsDamage(m, dice, type, reasons) : damageSpread(String(Math.max(1, 1 + this.mod(c, 'str'))), type),
      reasons, ...(blocked ? { blocked } : {}),
    };
  }

  /** A spell or feature aimed at an enemy: its attack roll or the save it forces, at its lowest level. */
  abilityOdds(this: Game, c: Character, ab: AbilityDef, m: Monster): Odds | null {
    if (ab.target !== 'enemy' || !['attack', 'save', 'weapon'].includes(ab.kind)) return null;
    if (ab.kind === 'weapon') return this.attackOdds(c, m);
    const isSpell = ab.spellLevel !== undefined;
    const lvl = ab.spellLevel ?? 0;
    const dice = this.spellDice(c, ab, lvl);
    const type = this.typeFor(ab, m);
    const reasons: Odds['reasons'] = [];
    const dist = this.mdist(m, c) * 5;
    const blocked = dist > Math.max(5, ab.range) ? 'range' as const : !this.los(c, this.mpoint(m, c)) ? 'sight' as const : undefined;
    const flat = isSpell ? (this.feat(c, 'empowered_evocation') ? Math.max(0, this.mod(c, 'int')) : 0)
      + (ab.spellLevel === 0 && this.opted(c, 'fury_spellcasting') && this.feat(c, 'elemental_fury') ? Math.max(0, this.mod(c, 'wis')) : 0)
      + (ab.damageType && this.opted(c, `aff_${ab.damageType}`) ? Math.max(0, this.mod(c, 'cha')) : 0)
      + (ab.id === 'eldritch_blast' && this.opted(c, 'inv_agonizing') ? Math.max(0, this.mod(c, 'cha')) : 0) : 0;
    const damage = dice ? this.oddsDamage(m, addFlat(dice, flat), type, reasons) : undefined;
    if (ab.kind === 'attack') {
      const sorcery = isSpell && c.conditions.includes('innate sorcery');
      const seesIt = this.heroSees(c, m), seesMe = this.monsterSees(m, c);
      const adv: Odds['reasons'] = [];
      if (m.conditions.includes('guided')) adv.push({ code: 'guided' });
      if (!seesMe) adv.push({ code: 'unseen' });
      if (sorcery || this.buffOn(c, 'attackAdv')) adv.push({ code: 'buff_adv' });
      if (this.mExposed(m)) adv.push({ code: 'exposed' });
      if (c.conditions.includes('invisible')) adv.push({ code: 'invisible' });
      const dis: Odds['reasons'] = [];
      if (!seesIt) dis.push({ code: 'cant_see' });
      if (this.hampered(c)) dis.push({ code: 'hampered' });
      if (ab.range > 5 && this.hostileAdjacentToChar(c)) dis.push({ code: 'foe_adjacent' });
      const mode = rollMode(adv.length > 0, dis.length > 0);
      const cover = this.coverBonus(c, this.mpoint(m, c));
      if (cover) reasons.unshift({ code: 'cover', n: cover });
      if (this.mHas(m, 'slowed')) reasons.unshift({ code: 'slowed', n: 2 });
      const bless = this.blessSides(c);
      if (bless.length) reasons.unshift({ code: 'bless' });
      reasons.unshift(...adv, ...dis);
      const bonus = this.castingMod(c) + c.profBonus;
      const ac = this.mAc(m) + cover;
      return { kind: 'attack', chance: percent(hitChance(bonus, ac, mode, { lucky: c.speciesId === 'halfling', dice: bless })), mode, bonus, ac, damage, reasons, ...(blocked ? { blocked } : {}) };
    }
    // A save: words of power ask none.
    if (!ab.saveAbility) return { kind: 'save', chance: 100, mode: 'normal', damage, reasons, ...(blocked ? { blocked } : {}) };
    const mdef = MONSTERS[m.defId];
    const own = 8 + c.profBonus + (ab.dcAbility ? abilityMod(c.abilities[ab.dcAbility]) : this.castingMod(c)) + (isSpell && c.conditions.includes('innate sorcery') ? 1 : 0);
    const saveMod = mdef.saves[ab.saveAbility] ?? 0;
    const resists = !!mdef.flags?.magicResistance && isSpell;
    const heightened = isSpell && this.primed(`${c.id}:heightened`);
    if (resists) reasons.unshift({ code: 'magic_resistance' });
    if (heightened) reasons.unshift({ code: 'heightened' });
    const baned = this.mHas(m, 'baned');
    if (baned) reasons.unshift({ code: 'bane' });
    const helpless = (ab.saveAbility === 'str' || ab.saveAbility === 'dex') && (this.mHas(m, 'stunned') || this.mHas(m, 'paralyzed'));
    if (helpless) reasons.unshift({ code: 'helpless' });
    const mode = rollMode(resists, heightened);
    const chance = helpless ? 100 : percent(failChance(saveMod, own, mode, baned ? [-4] : []));
    return { kind: 'save', chance, mode, save: ab.saveAbility, dc: own, saveMod, half: !!ab.half, damage, reasons, ...(blocked ? { blocked } : {}) };
  }

  /** The odds for whoever may act now, if a hero: their weapon and each spell they can aim at an enemy. */
  combatOdds(this: Game): CombatOdds | null {
    const cur = this.current();
    if (this.s.phase !== 'combat' || !cur || cur.kind !== 'pc') return null;
    const c = this.s.characters.find((x) => x.id === cur.id);
    if (!c || !this.conscious(c)) return null;
    const foes = this.s.monsters.filter((m) => m.alive && !this.mHas(m, 'banished'));
    const attack: Record<string, Odds> = {};
    const abilities: Record<string, Record<string, Odds>> = {};
    for (const m of foes) attack[m.id] = this.attackOdds(c, m);
    for (const id of c.abilityIds) {
      const ab = ABILITIES[id];
      if (!ab || ab.target !== 'enemy' || !['attack', 'save', 'weapon'].includes(ab.kind)) continue;
      const row: Record<string, Odds> = {};
      for (const m of foes) { const o = this.abilityOdds(c, ab, m); if (o) row[m.id] = o; }
      abilities[id] = row;
    }
    return { heroId: c.id, attack, abilities };
  }

  publicState(this: Game, dm: { busy: boolean; mode: 'claude' | 'scripted'; model: string | null; gathering?: boolean; unanswered?: { logId: number; playerId: string }[] }): GameState {
    const s = this.s;
    const w = s.world;
    const shops = this.shopsHere();
    return {
      room: s.room,
      phase: s.phase,
      map: { width: this.width, height: this.height, rows: s.rows, biome: s.biome ?? 'dungeon', weather: this.fieldWeather() },
      light: s.phase === 'combat' ? { ambient: s.ambient ?? 'bright', sources: this.lightSources() } : { ambient: 'bright', sources: [] },
      characters: this.pictures?.figure ? s.characters.map((c) => this.withFigure(c)) : s.characters,
      companions: s.companions.map((c) => this.companionView(c)),
      monsters: s.monsters.map((m) => ({
        id: m.id, defId: m.defId, name: m.name, x: m.x, y: m.y, hp: m.hp, maxHp: m.maxHp,
        ac: MONSTERS[m.defId].ac, alive: m.alive, conditions: m.conditions,
        effects: (m.effects ?? []).map(({ condition, turns, save, untilHero, onHurt, by, spell }) => ({ condition, turns, save, untilHero, onHurt, by, spell })),
        sprite: MONSTERS[m.defId].sprite,
        tiles: this.tilesOf(m), look: this.figureLook(m), restyled: !!m.look && lookKey(m.look) !== lookKey(MONSTERS[m.defId].look),
        kind: MONSTERS[m.defId].type, description: m.description ?? this.n(MONSTERS[m.defId].description),
        senses: this.monsterSenses(m), light: m.light ?? null, reach: this.monsterReach(m),
        cr: MONSTERS[m.defId].cr, abilities: this.notable(MONSTERS[m.defId]),
        ...(MONSTERS[m.defId].legendary ? { legendary: { left: m.legLeft ?? MONSTERS[m.defId].legendary!.uses, uses: MONSTERS[m.defId].legendary!.uses } } : {}),
      })),
      combat: s.combat,
      bossFight: s.phase === 'combat' && !!s.encounter?.boss,
      gold: s.gold,
      items: s.items,
      shops: shops.map((sh) => this.shopView(sh)),
      tradeOffer: s.tradeOffer && shops.some((sh) => sh.id === s.tradeOffer!.shopId) ? s.tradeOffer : null,
      shortRestsLeft: s.shortRestsLeft,
      log: s.log.slice(-150),
      players: s.players,
      language: this.lang,
      hostId: s.hostId,
      table: s.table,
      ready: s.ready,
      gathering: !!dm.gathering,
      rolled: s.rolled,
      factions: factionViews(this),
      rumours: rumourViews(this),
      trophies: trophyViews(this),
      unanswered: dm.unanswered ?? [],
      lastFight: s.lastFight ?? null,
      odds: this.combatOdds(),
      check: this.pendingCheck,
      testMode: s.testMode ? { since: s.testMode.since } : null,
      soundtrack: soundtrackNow(this),
      world: w && {
        name: s.setting?.name ?? this.n('the Emberfall Vale'),
        width: w.width,
        height: w.height,
        terrain: maskedTerrain(w),
        party: w.party,
        minutes: w.minutes,
        weather: this.weather(),
        locations: (currentZone(this), w.locations).filter((l) => l.discovered).map((l): Location => ({
          id: l.id, name: l.name, kind: l.kind, q: l.q, r: l.r, parentId: l.parentId, description: l.description, visited: l.visited, origin: l.origin, visual: l.visual, zone: !l.parentId ? l.zone ?? null : null,
          ...(l.stages ? { dungeon: { total: l.stages.length, cleared: l.cleared ?? 0, next: l.stages[l.cleared ?? 0]?.name ?? null } } : {}),
        })),
        placeId: w.placeId,
        safe: this.isSafe(),
      },
      memory: {
        npcs: s.memory.npcs.filter((n) => n.met).map(({ met: _met, ...n }) => { const told = toldBy(this, n.id); return told.length ? { ...n, told } : n; }),
        quests: s.memory.quests.map(({ rewardXp: _x, rewardGold: _g, ...q }) => q),
        deeds: s.memory.deeds,
        mysteries: s.memory.mysteries,
        handouts: s.memory.handouts,
      },
      scene: w && s.phase !== 'lobby' ? this.sceneView() : null,
      travelling: !!s.travel,
      trip: this.tripView(),
      dmBusy: dm.busy,
      dmMode: dm.mode,
      dmModel: dm.model,
    };
  }
}
