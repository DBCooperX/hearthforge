// Backpacks, equipment slots and using items.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ABILITIES } from '../../../../shared/content';
import { armorClass, isLightWeapon, isProficient } from '../../../../shared/build';
import { RESOURCES } from '../../../../shared/classes';

import { formatTime } from '../../../../shared/hex';
import { BAG_SIZE, SLOT_IDS, abilityMod, type Character, type InvLoc, type ItemDef, type ItemInstance, type SlotId } from '../../../../shared/types';
import { CLASSES } from '../../data/classes';
import { ENCOUNTERS } from '../../data/world';
import { roll } from '../dice';
import { cheb } from '../../../../shared/battlemap';
import { trueTerrain } from '../world';
import { campMood } from '../sounds';
import { buildCamp, watchPlan } from '../camp';

import { GameError, type Game } from '../engine';

export class InventoryPart {
  // -------------------------------------------------------------- inventory

  proficient(this: Game, c: Character, def: ItemDef): boolean {
    return isProficient(c, def);
  }

  slotFor(this: Game, def: ItemDef): SlotId | null {
    if (def.kind === 'weapon') return 'mainHand';
    if (def.kind === 'shield') return 'offHand';
    if (def.kind === 'armor') return 'armor';
    if (def.kind === 'wondrous') return def.slot ?? null;
    return null;
  }

  canEquip(this: Game, c: Character, item: ItemInstance, slot: SlotId): string | null {
    const def = this.def(item.defId);
    // A light melee weapon can also go in the off hand, to fight with two weapons.
    const offWeapon = slot === 'offHand' && def.kind === 'weapon';
    if (offWeapon) {
      if (!isLightWeapon(def)) return this.t`${this.n(def.name)} is too heavy for the off hand. Only light melee weapons go there`;
      const main = c.equipment.mainHand ? this.def(c.equipment.mainHand.defId) : null;
      if (!isLightWeapon(main)) return this.t`Hold a light melee weapon in the main hand to wield one in the off hand too`;
    } else if (this.slotFor(def) !== slot) return `${def.name} doesn't go there`;
    if (!this.proficient(c, def)) return `${c.className}s can't use ${def.name}`;
    if (def.attune) {
      const attuned = SLOT_IDS.filter((s) => s !== slot && c.equipment[s] && c.equipment[s]!.uid !== item.uid && this.def(c.equipment[s]!.defId).attune).length;
      if (attuned >= 3) return this.t`${c.name} is already attuned to three magic items`;
    }
    return null;
  }

  computeAc(this: Game, c: Character): number {
    let ac = armorClass(c, Object.fromEntries(SLOT_IDS.map((slot) => [slot, c.equipment[slot] ? this.def(c.equipment[slot]!.defId) : null])));
    // A companion keeps the Armor Class of their stat block unless what they were handed is better.
    if (c.companion) ac = Math.max(ac, c.companion.baseAc);
    for (const b of this.buffsOf(c)) { ac += b.ac ?? 0; if (b.acMin) ac = Math.max(ac, b.acMin); }
    return ac;
  }

  getLoc(this: Game, c: Character, loc: InvLoc): ItemInstance | null {
    if (loc.type === 'slot') return c.equipment[loc.slot] ?? null;
    return c.bag[loc.index] ?? null;
  }

  setLoc(this: Game, c: Character, loc: InvLoc, item: ItemInstance | null) {
    if (loc.type === 'slot') c.equipment[loc.slot] = item;
    else c.bag[loc.index] = item;
  }

  validLoc(this: Game, loc: InvLoc) {
    if (loc?.type === 'slot') return (SLOT_IDS as readonly string[]).includes(loc.slot);
    return loc?.type === 'bag' && Number.isInteger(loc.index) && loc.index >= 0 && loc.index < BAG_SIZE;
  }

  firstFreeBag(this: Game, c: Character) { return c.bag.findIndex((b) => b === null); }

  /** Put an item into a bag, merging stacks. Returns false if the bag is full. */
  addToBag(this: Game, c: Character, defId: string, qty: number): boolean {
    const def = this.def(defId);
    if (def.stackable) {
      const stack = c.bag.find((b) => b?.defId === defId);
      if (stack) { stack.qty += qty; return true; }
    }
    const idx = this.firstFreeBag(c);
    if (idx < 0) return false;
    c.bag[idx] = this.newItem(defId, qty);
    return true;
  }

  invMove(this: Game, playerId: string, characterId: string, from: InvLoc, to: InvLoc, qty?: number) {
    this.moveItem(this.actor(playerId, characterId, false), from, to, qty);
  }

  moveItem(this: Game, c: Character, from: InvLoc, to: InvLoc, qty?: number) {
    if (!this.validLoc(from) || !this.validLoc(to)) throw new GameError(this.t`Bad inventory slot`);
    const item = this.getLoc(c, from);
    if (!item) throw new GameError(this.t`Nothing there`);
    const other = this.getLoc(c, to);
    if (from.type === to.type && JSON.stringify(from) === JSON.stringify(to)) return;
    if (to.type === 'slot') {
      const err = this.canEquip(c, item, to.slot);
      if (err) throw new GameError(err);
    }
    if (other && from.type === 'slot') {
      const err = this.canEquip(c, other, from.slot);
      if (err) throw new GameError(err);
    }
    // Part of a stack: split some off into an empty square, or onto a stack of the same thing.
    if (qty !== undefined && from.type === 'bag' && to.type === 'bag' && item.qty > 1) {
      if (!this.def(item.defId).stackable) throw new GameError(this.t`That cannot be split`);
      const n = Math.floor(Number(qty));
      if (!(n >= 1 && n < item.qty)) throw new GameError(this.t`Pick a number between 1 and ${item.qty - 1}`);
      if (other && other.defId !== item.defId) throw new GameError(this.t`Put it in an empty square`);
      if (other) other.qty += n;
      else c.bag[to.index] = this.newItem(item.defId, n);
      item.qty -= n;
      return;
    }
    // Stack merge inside the bag.
    if (other && to.type === 'bag' && from.type === 'bag' && other.defId === item.defId && this.def(item.defId).stackable) {
      other.qty += item.qty;
      this.setLoc(c, from, null);
      return;
    }
    this.setLoc(c, to, item);
    this.setLoc(c, from, other);
    // Two-handed weapons and shields exclude each other.
    const main = c.equipment.mainHand ? this.def(c.equipment.mainHand.defId) : null;
    const offDef = c.equipment.offHand ? this.def(c.equipment.offHand.defId) : null;
    if (main?.weapon && offDef && (main.weapon.twoHanded || (offDef.kind === 'weapon' && !isLightWeapon(main)))) {
      const drop = to.type === 'slot' && to.slot === 'offHand' ? 'mainHand' : 'offHand';
      const idx = this.firstFreeBag(c);
      if (idx < 0) {
        this.setLoc(c, from, item);
        this.setLoc(c, to, other);
        throw new GameError(this.t`No bag space to free a hand`);
      }
      c.bag[idx] = c.equipment[drop];
      c.equipment[drop] = null;
    }
    this.refresh(c);
  }

  /**
   * The story has a hero draw, wield, put on or strap on something they carry. It goes into the slot
   * it belongs in, through the same rules as dragging it there in the inventory. Returns what changed.
   */
  equipItem(this: Game, characterId: string, ref: string) {
    const c = this.char(characterId);
    if (c.dead) throw new GameError(this.t`${c.name} is dead`);
    const def = this.findItemDef(ref);
    if (!def) throw new GameError(this.t`Unknown item "${ref}"`);
    const slot = this.slotFor(def);
    if (!slot) throw new GameError(`${def.name} is not something to wear or wield.`);
    if (c.equipment[slot]?.defId === def.id) return { character: c.name, item: def.name, slot, changed: false };
    const index = c.bag.findIndex((b) => b?.defId === def.id);
    if (index < 0) throw new GameError(`${c.name} does not carry ${def.name}.`);
    const before = c.equipment[slot] ? this.def(c.equipment[slot]!.defId).name : null;
    this.moveItem(c, { type: 'bag', index }, { type: 'slot', slot });
    this.log('system', before ? this.t`${c.name} puts away ${this.n(before)} and takes up ${this.n(def.name)}.` : this.t`${c.name} takes up ${this.n(def.name)}.`);
    return { character: c.name, item: def.name, slot, changed: true, ...(before ? { put_away: before } : {}) };
  }

  give(this: Game, playerId: string, characterId: string, from: InvLoc, toCharacterId: string, qty?: number) {
    const c = this.actor(playerId, characterId, false);
    const t = this.char(toCharacterId);
    if (t.id === c.id) return;
    if (t.dead) throw new GameError(this.t`${t.name} is dead`);
    if (!this.validLoc(from)) throw new GameError(this.t`Bad inventory slot`);
    const item = this.getLoc(c, from);
    if (!item) throw new GameError(this.t`Nothing there`);
    if (this.s.phase === 'combat' && cheb(c, t) > 1) throw new GameError(this.t`${t.name} is too far away to hand that over mid-fight`);
    const part = qty !== undefined && item.qty > 1 ? Math.floor(Number(qty)) : item.qty;
    if (!(part >= 1 && part <= item.qty)) throw new GameError(this.t`Pick a number between 1 and ${item.qty}`);
    if (part < item.qty && !this.def(item.defId).stackable) throw new GameError(this.t`That cannot be split`);
    if (!this.addToBag(t, item.defId, part)) throw new GameError(this.t`${t.name}'s bag is full`);
    if (part < item.qty) item.qty -= part;
    else this.setLoc(c, from, null);
    this.refresh(c);
    this.log('system', part > 1
      ? this.t`${c.name} hands ${part} × ${this.n(this.def(item.defId).name)} to ${t.name}.`
      : this.t`${c.name} hands ${this.n(this.def(item.defId).name)} to ${t.name}.`);
    this.armCompanion(t, item.defId);
  }

  /** A companion with empty hands takes up a weapon or shield they are handed. */
  armCompanion(this: Game, t: Character, defId: string) {
    if (!t.companion || t.dead) return;
    const def = this.def(defId);
    const slot = this.slotFor(def);
    if ((slot !== 'mainHand' && slot !== 'offHand') || t.equipment[slot]) return;
    if (slot === 'offHand' && t.equipment.mainHand && this.def(t.equipment.mainHand.defId).weapon?.twoHanded) return;
    try { this.equipItem(t.id, def.id); } catch { /* it stays in the backpack */ }
  }

  /**
   * The story hands something from one member of the party to another, such as a hero giving a companion a spear.
   * Used by the check that keeps the game in step with the narration; it has no player behind it.
   */
  handItem(this: Game, fromId: string, toId: string, ref: string, qty = 1) {
    const from = this.char(fromId), to = this.char(toId);
    if (from.id === to.id) throw new GameError('Giver and receiver are the same.');
    if (to.dead) throw new GameError(this.t`${to.name} is dead`);
    const def = this.findItemDef(ref);
    if (!def) throw new GameError(this.t`Unknown item "${ref}"`);
    const found = this.carried(from).find((x) => x.item.defId === def.id);
    if (!found) throw new GameError(`${from.name} does not carry ${def.name}.`);
    const part = Math.max(1, Math.min(found.item.qty, Math.floor(qty) || 1));
    if (!this.addToBag(to, def.id, part)) throw new GameError(this.t`${to.name}'s bag is full`);
    if (part < found.item.qty) found.item.qty -= part;
    else this.setLoc(from, found.loc, null);
    this.refresh(from);
    this.log('system', part > 1 ? this.t`${from.name} hands ${part} × ${this.n(def.name)} to ${to.name}.` : this.t`${from.name} hands ${this.n(def.name)} to ${to.name}.`);
    this.armCompanion(to, def.id);
    return { from: from.name, to: to.name, item: def.name, quantity: part };
  }

  useItem(this: Game, playerId: string, characterId: string, uid: string, targetId?: string) {
    const c = this.actor(playerId, characterId);
    const idx = c.bag.findIndex((b) => b?.uid === uid);
    const held = SLOT_IDS.map((s) => c.equipment[s]).find((e) => e?.uid === uid) ?? null;
    if (idx < 0 && !held) throw new GameError(this.t`That item is not in the bag`);
    const item = held ?? c.bag[idx]!;
    const def = this.def(item.defId);
    // A wand casts from the bag; a staff or a ring has to be held or worn first.
    if (def.casts && (held || !this.slotFor(def))) {
      const spell = ABILITIES[def.casts.spell];
      if (!spell) throw new GameError(this.t`${this.n(def.name)} can't be used`);
      if ((item.used ?? 0) >= def.casts.charges) throw new GameError(this.t`${this.n(def.name)} has no charges left until a long rest`);
      this.useAbility(playerId, characterId, spell.id, targetId, def.casts.level, item);
      return;
    }
    if (held) throw new GameError(this.t`${this.n(def.name)} can't be used`);
    if (def.consumable && !def.consumable.heal) {
      this.drink(c, item, idx, def, targetId);
      return;
    }
    if (!def.consumable?.heal) {
      const slot = this.slotFor(def);
      if (!slot) throw new GameError(this.t`${this.n(def.name)} can't be used`);
      this.invMove(playerId, characterId, { type: 'bag', index: idx }, { type: 'slot', slot });
      return;
    }
    const t = this.char(targetId ?? c.id);
    if (t.dead) throw new GameError(this.t`${t.name} is beyond healing`);
    if (cheb(c, t) > 1) throw new GameError(this.t`${t.name} is too far away`);
    if (t.hp >= t.maxHp) throw new GameError(this.t`${t.name} is already at full health`);
    // A thief's Fast Hands: potions only cost the bonus action.
    const fast = this.feat(c, 'fast_hands');
    this.canAct(fast);
    this.spendAction(fast);
    const healed = this.healChar(t, roll(def.consumable!.heal!, this.rng).total);
    item.qty--;
    if (item.qty <= 0) c.bag[idx] = null;
    this.log('roll', (t.id === c.id ? this.t`${c.name} drinks a ${this.n(def.name)}, restoring ${healed} HP.` : this.t`${c.name} feeds ${t.name} a ${this.n(def.name)}, restoring ${healed} HP.`));
  }

  /** A potion with a spell's effect (Speed, Heroism, Invisibility) or temporary hit points. */
  drink(this: Game, c: Character, item: ItemInstance, idx: number, def: ItemDef, targetId?: string) {
    const t = this.char(targetId ?? c.id);
    if (t.dead) throw new GameError(this.t`${t.name} is dead`);
    if (cheb(c, t) > 1 && this.s.phase === 'combat') throw new GameError(this.t`${t.name} is too far away`);
    const fast = this.feat(c, 'fast_hands');
    if (this.s.phase === 'combat') { this.canAct(fast); this.spendAction(fast); }
    item.qty--;
    if (item.qty <= 0) c.bag[idx] = null;
    this.log('roll', t.id === c.id ? this.t`${c.name} drinks a ${this.n(def.name)}.` : this.t`${c.name} feeds ${t.name} a ${this.n(def.name)}.`);
    const buff = def.consumable!.buff;
    const spell = buff ? Object.values(ABILITIES).find((a) => a.buff === buff && a.spellLevel !== undefined) : undefined;
    if (spell) this.addBuff(t, t, { ...spell, id: `potion:${def.id}` }, spell.spellLevel!);
    if (def.consumable!.temp) this.giveTemp(t, def.consumable!.temp);
  }

  shortRest(this: Game) {
    this.needExplore();
    if (this.s.shortRestsLeft <= 0) throw new GameError(this.t`The party needs a long rest before another short one helps`);
    const camp = buildCamp(this, undefined, 'short');
    this.advanceTime(60);
    this.log('system', this.t`The party rests for an hour. ${this.recoverShort()}`, { event: { type: 'rest', camp } });
    if (camp.talks.length) this.campAsk = this.s.logSeq;
  }

  /**
   * Eight hours of sleep. Outside a safe place the party makes camp: `watch` is the order in which heroes keep watch, and
   * the camp may be attacked instead. The attack falls on one watch; whoever keeps it rolls Perception against the raiders.
   */
  longRest(this: Game, watch?: unknown) {
    this.needExplore();
    const w = this.world;
    if (w.minutes - this.s.lastLongRest < 16 * 60) throw new GameError(this.t`The party is not tired enough for another long rest yet`);
    const wild = !this.isSafe();
    const plan = wild ? watchPlan(this, watch) : [];
    if (wild && !this.s.setting?.campaign && this.rng() < 0.3) {
      this.advanceTime(4 * 60);
      const watcher = plan.length ? plan[Math.floor(this.rng() * plan.length)] : undefined;
      this.log('system', this.t`The camp is attacked in the night!`, { event: { type: 'ambush' } });
      const code = trueTerrain(w, w.party);
      const table = ENCOUNTERS[code] ?? ENCOUNTERS.p;
      this.startEncounter(table[Math.floor(this.rng() * table.length)], { source: 'wild', context: 'The party made camp in the wild and is attacked in the middle of the night.', ...(watcher ? { watcher } : {}) });
      return;
    }
    // Every rest has its scene: the campfire in the open, the hearth of a room at the inn in a safe place.
    const camp = buildCamp(this, plan, 'long');
    const from = w.minutes;
    this.advanceTime(8 * 60);
    this.log('system', this.t`The party sleeps for eight hours and wakes restored. ${formatTime(w.minutes, this.lang)}. ${this.recoverLong()}`, { event: { type: 'rest', camp } });
    if (camp.talks.length) this.campAsk = this.s.logSeq;
    this.beats.push({ kind: 'rest', long: true, from, to: w.minutes });
    campMood(this);
  }

  /**
   * The story let the party rest: an hour or more is a short rest, eight hours a long one, as in
   * the rules. The Dungeon Master already told how it went, so no ambush is rolled. `passed` is how
   * much of the rest is already on the clock; only the remainder is added. A long rest too soon
   * after the last one counts as a short rest, and with no short rest left nothing is restored.
   */
  storyRest(this: Game, kind: 'short' | 'long', passed = 0, told = false) {
    this.needExplore();
    const w = this.world;
    let long = kind === 'long';
    // The story calls it in the morning, after the night was already told: the sleep is over, so nothing is added to the clock.
    const hour = Math.floor(w.minutes / 60) % 24;
    if (long && told && hour >= 4 && hour < 10) passed = Math.max(passed, 8 * 60);
    if (long && w.minutes + Math.max(0, 8 * 60 - passed) - this.s.lastLongRest < 16 * 60) long = false;
    if (!long && this.s.shortRestsLeft <= 0) {
      return { rested: false, note: 'The party has had both its short rests since the last long rest; nothing is restored until it sleeps.' };
    }
    // The scene shows the hour the party sat down, not the hour it got up.
    const camp = buildCamp(this, watchPlan(this), long ? 'long' : 'short');
    camp.minutes = Math.max(0, w.minutes - Math.max(0, passed));
    this.advanceTime(Math.max(0, (long ? 8 * 60 : 60) - Math.max(0, passed)));
    const restored = long ? this.recoverLong() : this.recoverShort();
    this.log('system', long ? this.t`Long rest. ${restored}` : this.t`Short rest. ${restored}`, { event: { type: 'rest', camp } });
    if (camp.talks.length) this.campAsk = this.s.logSeq;
    if (long) campMood(this);
    return { rested: true, kind: long ? 'long' : 'short', restored, ...(kind === 'long' && !long ? { note: 'Too soon after the last long rest, so it counts as a short rest.' } : {}) };
  }

  /**
   * The Dungeon Master rested the party and only afterwards did the story's march put it somewhere unsafe: the rest was
   * logged as if in town. Give that rest its camp scene now that the party stands where it really slept.
   */
  campAfterMove(this: Game, sinceSeq: number) {
    if (this.isSafe()) return;
    const rest = [...this.s.log].reverse().find((e) => e.id > sinceSeq && e.event?.type === 'rest');
    const had = rest?.event?.camp;
    // Only a rest that was set in a safe place (the inn room, or no scene at all) moves out into the open.
    if (!rest || !rest.event || (had && (had.watch.length || had.spot !== 'tavern'))) return;
    const long = had ? had.rest !== 'short' : /^(Long rest|Lange Rast)/.test(rest.text);
    const camp = buildCamp(this, watchPlan(this), long ? 'long' : 'short');
    if (had) { camp.minutes = had.minutes; camp.talks = had.talks; }
    rest.event = { type: 'rest', camp } as typeof rest.event;
    if (camp.talks.length) this.campAsk = rest.id;
  }

  /** What a short rest brings back, as one line for the log: "Maeve: +9 HP, +2 mana; Brann: Second Wind". */
  recoverShort(this: Game): string {
    this.s.shortRestsLeft--;
    const parts: string[] = [];
    for (const c of this.party()) {
      if (c.dead) continue;
      this.dropConcentration(c);
      this.expireBuffs(c, 'short');
      let healed = 0;
      if (c.hitDice > 0 && c.hp < c.maxHp) {
        c.hitDice--;
        healed = this.healChar(c, Math.max(1, roll(`1d${CLASSES[c.classId].hitDie}`, this.rng).total + abilityMod(c.abilities.con)));
      }
      c.spent = [];
      c.inspired = undefined;
      // Class resources: some come back whole, some one use at a time.
      const back: string[] = [];
      for (const [id, used] of Object.entries(c.uses ?? {})) {
        const def = RESOURCES[id];
        if (!def || !used) continue;
        if (def.rest === 'short' || (id === 'inspiration' && this.feat(c, 'font_of_inspiration'))) c.uses![id] = 0;
        else if (def.shortGain) this.regain(c, id, def.shortGain);
        else continue;
        if (def.show) back.push(this.lang === 'de' ? def.de : def.name);
      }
      if (c.uses) delete c.uses._relentless;
      // A warlock's pact magic returns in full. Others recover a little, and once per long rest a caster's recovery feature adds more.
      let more = c.classId === 'warlock' ? c.maxMana : 2;
      if (this.left(c, 'recovery') > 0 && (c.mana < c.maxMana || this.feat(c, 'sorcerous_restoration'))) {
        this.spendUse(c, 'recovery');
        if (this.feat(c, 'sorcerous_restoration')) this.regain(c, 'sorcery', Math.floor(c.level / 2));
        else more += c.level;
      }
      const mana = c.maxMana ? Math.min(c.maxMana - c.mana, more) : 0;
      c.mana += mana;
      const line = this.restoredLine(c, healed, mana, back);
      if (line) parts.push(line);
    }
    return parts.length ? this.t`Restored: ${parts.join('; ')}.` : this.t`Nobody needed it.`;
  }

  /** Everything back to full after a long rest, as one line for the log. */
  recoverLong(this: Game): string {
    this.buryCompanions();
    const w = this.world;
    this.s.lastLongRest = w.minutes;
    this.s.shortRestsLeft = 2;
    const parts: string[] = [];
    for (const c of this.party()) {
      if (c.dead) continue;
      const hp = c.maxHp - c.hp, mana = c.maxMana - c.mana;
      const back = Object.entries(c.uses ?? {}).filter(([id, used]) => used && RESOURCES[id]?.show).map(([id]) => (this.lang === 'de' ? RESOURCES[id].de : RESOURCES[id].name));
      this.dropConcentration(c);
      this.expireBuffs(c, 'long');
      this.healChar(c, c.maxHp);
      c.mana = c.maxMana;
      c.hitDice = c.level;
      c.spent = [];
      c.uses = {};
      c.tempHp = 0;
      c.inspired = undefined;
      c.conditions = c.conditions.filter((x) => x !== 'mage armor');
      for (const it of [...c.bag, ...Object.values(c.equipment)]) if (it?.used) it.used = 0;
      c.ac = this.computeAc(c);
      const line = this.restoredLine(c, Math.max(0, hp), Math.max(0, mana), back);
      if (line) parts.push(line);
    }
    return parts.length ? this.t`Restored: ${parts.join('; ')}.` : this.t`Nobody needed it.`;
  }

  restoredLine(this: Game, c: Character, hp: number, mana: number, back: string[]): string | null {
    const bits = [...(hp ? [this.t`+${hp} HP`] : []), ...(mana ? [this.t`+${mana} mana`] : []), ...back];
    return bits.length ? `${c.name}: ${bits.join(', ')}` : null;
  }
}
