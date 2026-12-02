// What the players see of the game, and the test mode toolbox.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.

import { MAX_LEVEL, XP_THRESHOLDS, type Character } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { HERO_CONDITIONS } from '../../../../shared/conditions';
import { type MonsterLook } from '../../../../shared/monsterLook';
import { type NpcState } from '../world';
import { heroFigureSubject, monsterFigureSubject, npcFigureSubject } from '../pictures';
import { enterSpot } from '../zone';

import { GameError, Monster, type Game } from '../engine';

export class ViewsPart {
  // ------------------------------------------------------------ public view

  // ------------------------------------------------------------ test mode
  // Moves only the host's test toolbox uses (see playtest.ts). They set the state directly and
  // skip the rules that stop the Dungeon Master from doing the same, such as the XP clamp.

  /** Raise a hero by whole levels, with everything a normal level-up brings. */
  testLevel(this: Game, characterId: string, levels = 1) {
    const c = this.char(characterId);
    if (c.dead) throw new GameError(this.t`${c.name} is dead`);
    const from = c.level;
    for (let i = 0; i < Math.max(1, Math.min(MAX_LEVEL, Math.round(levels) || 1)) && c.level < MAX_LEVEL; i++) {
      c.xp = Math.max(c.xp, XP_THRESHOLDS[c.level]);
      this.levelUp(c);
    }
    if (c.level === from) throw new GameError(this.t`${c.name} is already at the highest level`);
    this.beats.push({ kind: 'level_up', heroes: [c.name] });
    return c;
  }

  /** Set a hero's hit points. Zero knocks the hero out like a blow would. */
  testHp(this: Game, characterId: string, hp: number) {
    const c = this.char(characterId);
    if (c.dead) throw new GameError(this.t`${c.name} is dead`);
    const target = Math.max(0, Math.min(c.maxHp, Math.round(hp)));
    if (target <= 0) this.damageChar(c, c.hp);
    else if (target < c.hp) c.hp = target;
    else if (target > c.hp) { c.effects = (c.effects ?? []).filter((e) => !e.noHealing); this.healChar(c, target - c.hp); }
    return c;
  }

  testRevive(this: Game, characterId: string) {
    const c = this.char(characterId);
    c.dead = false;
    c.hp = Math.max(1, c.maxHp);
    c.conditions = c.conditions.filter((x) => x !== 'unconscious' && x !== 'stable' && x !== 'dead');
    c.deathSaves = { successes: 0, failures: 0 };
    this.log('system', this.t`${c.name} is back on their feet.`);
    return c;
  }

  /** Put a condition on a hero, or lift it. Only the conditions the engine knows how to play. */
  testCondition(this: Game, characterId: string, condition: string, on: boolean) {
    const c = this.char(characterId);
    if (!(HERO_CONDITIONS as readonly string[]).includes(condition)) throw new GameError(`Unknown condition "${condition}"`);
    if (on) {
      if (!(c.effects ?? []).some((e) => e.condition === condition)) (c.effects ??= []).push({ condition, ends: 'none' });
      this.syncConditions(c);
    } else this.endEffects(c, (e) => e.condition === condition || e.also === condition, true);
    return c;
  }

  /** Mana, class resources and abilities back to full; hit points stay. */
  testRestore(this: Game, characterId?: string) {
    const heroes = characterId ? [this.char(characterId)] : this.s.characters.filter((c) => !c.dead);
    for (const c of heroes) {
      c.mana = c.maxMana;
      c.hitDice = c.level;
      c.spent = [];
      c.uses = {};
      c.inspired = undefined;
      for (const it of [...c.bag, ...Object.values(c.equipment)]) if (it?.used) it.used = 0;
    }
    this.log('system', this.t`Mana and class resources are restored.`);
  }

  testGold(this: Game, amount: number) {
    const delta = Math.max(-1e6, Math.min(1e6, Math.round(amount) || 0));
    this.s.gold = Math.max(0, this.s.gold + delta);
    if (delta) this.log('system', (delta > 0 ? this.t`The party gains ${delta} gp` : this.t`The party pays ${-delta} gp`) + '.', { event: { type: 'gold', amount: delta } });
  }

  /** Walk the party into a known place at once, and to a spot on its zone map. */
  testJump(this: Game, locationId: string, spot = '') {
    this.needExplore();
    const loc = this.location(locationId);
    if (!loc) throw new GameError(this.t`You do not know that place`);
    const w = this.world;
    loc.discovered = true;
    w.party = { q: loc.q, r: loc.r };
    const i = loc.r * w.width + loc.q;
    if (i >= 0 && i < w.explored.length) w.explored = w.explored.slice(0, i) + '1' + w.explored.slice(i + 1);
    this.log('system', this.t`The party heads to ${loc.name}.`, { event: { type: 'travel' } });
    this.arriveAt(loc);
    if (spot.trim()) enterSpot(this, spot.trim());
    return loc;
  }

  /** Put every place of the region on the map. */
  testReveal(this: Game) {
    const w = this.world;
    for (const l of w.locations) l.discovered = true;
    w.explored = '1'.repeat(w.width * w.height);
    this.log('system', this.t`Every place of the region is now on the map.`, { event: { type: 'place' } });
  }

  /** What a test fight needs to catch the enemies unawares: a Stealth success from just now. */
  testSneak(this: Game, heroId: string) {
    const c = this.char(heroId);
    (this.s.sneaks ??= {})[c.id] = { total: 30, at: this.world.minutes };
  }

  /** A hero as players see them: with the painted battle figure, when there is one. */
  withFigure(this: Game, c: Character): Character {
    const subject = heroFigureSubject(c);
    const id = subject ? this.pictures?.figure?.(subject) ?? null : null;
    return id ? { ...c, figureId: id, figureFacing: 1 } : c;
  }

  /** The person the party met who this monster is, by name, when they have a painted portrait. */
  npcOfMonster(this: Game, m: Pick<Monster, 'name'>): NpcState | null {
    const name = m.name.toLocaleLowerCase();
    return this.s.memory.npcs.find((n) => n.portraitId && n.name.toLocaleLowerCase() === name) ?? null;
  }

  /** A monster's look as players see it: with the painted figure of its kind, when there is one. */
  figureLook(this: Game, m: Monster): MonsterLook {
    const look = m.look ?? MONSTERS[m.defId].look;
    const own = this.npcOfMonster(m);
    const npcSubject = own ? npcFigureSubject(own, look) : null;
    // A named person with a portrait fights as themselves; until their figure is painted the kind's own one stands in.
    const id = (npcSubject && this.pictures?.figure?.(npcSubject)) || this.pictures?.figure?.(monsterFigureSubject(m.defId, look)) || null;
    return id ? { ...look, imageId: id, facing: 1 } : look;
  }
}
