// Weather and light: what the party can see, on the map and in a fight.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { noteFight } from '../aftermath';
import { ITEMS } from '../../../../shared/content';

import { formatTime, hexDistance } from '../../../../shared/hex';
import { type Character, type FightOutcome, type Rarity } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { SAFE_KINDS } from '../../data/world';
import { d20, roll, type RollMode } from '../dice';
import { cheb, tileWalkable } from '../../../../shared/battlemap';
import { reveal, trueTerrain } from '../world';
import { NO_SENSES, SPECIES_DARKVISION, canSee, lightGrid, type LightLevel, type LightSource, type Senses } from '../../../../shared/light';
import { WEATHERS, WEATHER_DEFAULT_HOURS, WEATHER_MAX_HOURS, WEATHER_RULES, isWeather, weatherNow, weatherUntil, type Weather } from '../../../../shared/weather';

import { GameError, Monster, Pt, key, type Game } from '../engine';

export class SurroundingsPart {
  // ------------------------------------------------------------------ weather

  /** The weather where the party is right now. */
  weather(this: Game): Weather {
    const w = this.s.world;
    if (!w) return 'clear';
    return weatherNow(w, trueTerrain(w, w.party));
  }

  /** The weather that counts on the battle map of the current fight. */
  fieldWeather(this: Game): Weather { return this.s.phase === 'combat' ? this.s.fieldWeather ?? 'clear' : 'clear'; }

  /** Strong wind on the battlefield: ranged weapon attacks have Disadvantage. */
  windy(this: Game): boolean { return WEATHER_RULES[this.fieldWeather()].rangedDisadvantage; }

  /** Fog: two creatures farther apart than this many feet cannot see each other. Null when the air is clear. */
  fogFeet(this: Game): number | null { return WEATHER_RULES[this.fieldWeather()].sightFeet ?? null; }

  /**
   * The Dungeon Master calls for weather: it holds for `hours` (default six) and then the natural
   * weather comes back. "natural" ends a call early. Returns the weather now.
   */
  setWeather(this: Game, kind: string, hours?: number): { weather: Weather; until: string; note?: string } {
    const w = this.world;
    const asked = String(kind ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
    const alias: Record<string, Weather> = { sun: 'clear', sunny: 'clear', overcast: 'clouds', cloudy: 'clouds', thunderstorm: 'storm', thunder: 'storm', mist: 'fog', foggy: 'fog', blizzard: 'snow', windy: 'wind', gale: 'wind', drizzle: 'rain' };
    if (asked === 'natural' || asked === 'auto') {
      w.weather = null;
    } else {
      const next = isWeather(asked) ? asked : alias[asked];
      if (!next) throw new GameError(`Unknown weather "${kind}". Use one of: ${WEATHERS.join(', ')}, or "natural".`);
      const h = Number.isFinite(hours) && hours! > 0 ? Math.min(WEATHER_MAX_HOURS, Math.round(hours!)) : WEATHER_DEFAULT_HOURS;
      w.weather = { kind: next, until: w.minutes + h * 60 };
    }
    const now = this.weather();
    const note = this.s.phase === 'combat' ? 'The battle map keeps the weather the fight began in.' : undefined;
    return { weather: now, until: formatTime(weatherUntil(w)), ...(note ? { note } : {}) };
  }

  // ------------------------------------------------------------------ light

  /** Every light on the battle map; carried ones stand where their holder stands. */
  lightSources(this: Game): LightSource[] {
    const out: LightSource[] = [...(this.s.lights ?? [])];
    for (const c of this.party()) if (c.light && !c.dead) out.push({ kind: c.light, x: c.x, y: c.y, holder: c.id });
    for (const m of this.s.monsters) if (m.light && m.alive) out.push({ kind: m.light, x: m.x, y: m.y, holder: m.id });
    return out;
  }

  /** The light on one tile right now. */
  lightAt(this: Game, p: Pt): LightLevel {
    const ambient = this.s.ambient ?? 'bright';
    if (ambient === 'bright' || this.s.phase !== 'combat') return 'bright';
    const sources = this.lightSources();
    const k = `${ambient}|${this.s.rows.join('')}|${sources.map((l) => `${l.kind}${l.x},${l.y}`).join(';')}`;
    if (this.lightCache?.key !== k) this.lightCache = { key: k, grid: lightGrid(this.s.rows, ambient, sources) };
    return this.lightCache.grid[p.y * this.width + p.x] ?? ambient;
  }

  heroSenses(this: Game, c: Character): Senses {
    const dark = Math.max(SPECIES_DARKVISION[c.speciesId] ?? 0, this.opted(c, 'inv_sight') ? 120 : 0, c.feats.includes('boon_truesight') ? 60 : 0, ...this.buffsOf(c).map((b) => b.darkvision ?? 0), ...this.worn(c).map((d) => d.darkvision ?? 0));
    return { darkvision: dark, blindsight: this.feat(c, 'feral_senses') ? 30 : 0 };
  }

  monsterSenses(this: Game, m: Monster): Senses {
    const d = MONSTERS[m.defId];
    return d ? { darkvision: d.darkvision ?? 0, blindsight: Math.max(d.blindsight ?? 0, d.truesight ?? 0, d.tremorsense ?? 0) } : NO_SENSES;
  }

  /** The top-left square of a monster's space. */
  monsterPoint(this: Game, m: Monster): Pt { return { x: m.x, y: m.y }; }

  /** Can the hero make out any square of the monster's space? */
  heroSees(this: Game, c: Character, m: Monster): boolean {
    if (c.conditions.includes('blinded')) return false;
    const n = this.tilesOf(m), senses = this.heroSenses(c);
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      const p = { x: m.x + dx, y: m.y + dy };
      if (this.throughFog(c, p, senses) && canSee(this.s.rows, c, senses, p, this.lightAt(p))) return true;
    }
    return false;
  }

  /** Can the monster make out the hero? Measured from its square nearest the hero. */
  monsterSees(this: Game, m: Monster, c: Character): boolean {
    const from = this.mpoint(m, c), senses = this.monsterSenses(m);
    return this.throughFog(from, c, senses) && canSee(this.s.rows, from, senses, c, this.lightAt(c));
  }

  /** Fog hides what lies beyond its reach; blindsight still perceives within its range. */
  throughFog(this: Game, from: Pt, at: Pt, senses: Senses): boolean {
    const limit = this.fogFeet();
    if (limit === null) return true;
    const ft = cheb(from, at) * 5;
    return ft <= limit || ft <= senses.blindsight;
  }

  /**
   * Advantage and disadvantage from sight, with a line for the log. Attacking a creature
   * you cannot see has disadvantage; attacking one that cannot see you has advantage.
   */
  sight(this: Game, attacker: string, target: string, attackerSees: boolean, targetSees: boolean): { adv: boolean; dis: boolean; note: string } {
    const notes: string[] = [];
    if (!attackerSees) notes.push(this.fogFeet() !== null ? this.t`${attacker} cannot see ${target} through the fog.` : this.t`${attacker} cannot see ${target} in the dark.`);
    if (!targetSees) notes.push(this.t`${target} cannot see ${attacker} coming.`);
    return { adv: !targetSees, dis: !attackerSees, note: notes.length ? ` ${notes.join(' ')}` : '' };
  }

  /**
   * Stands the monsters on the far side of the map, the biggest first. A big
   * creature gets a lane cleared through the middle so it can reach the party.
   */
  placeMonsters(this: Game, midY: number) {
    const s = this.s;
    const W = this.width, H = this.height;
    const rows = s.rows.map((r) => [...r]);
    const open = s.biome === 'tavern' ? '=' : '.';
    const clear = (x: number, y: number) => {
      if (x < 1 || y < 1 || x > W - 2 || y > H - 2 || tileWalkable(rows[y][x])) return;
      rows[y][x] = rows[y][x] === 'W' ? (s.biome === 'bridge' ? '=' : '~') : open;
    };
    const biggest = Math.max(...s.monsters.map((m) => this.tilesOf(m)));
    if (biggest > 1) {
      const top = midY - Math.floor(biggest / 2);
      for (let y = top - 1; y <= top + biggest; y++) for (let x = 1; x < W - 1; x++) clear(x, y);
    }
    const taken = new Set<string>();
    for (const m of [...s.monsters].sort((a, b) => this.tilesOf(b) - this.tilesOf(a))) {
      const n = this.tilesOf(m);
      const xs = n === 1 ? [W - 4, W - 3, W - 5, W - 6, W - 7, W - 8] : [W - 2 - n, W - 3 - n, W - 4 - n, W - 5 - n, W - 6 - n, W - 7 - n];
      const top = Math.max(1, Math.min(H - 1 - n, midY - Math.floor(n / 2)));
      let spot: Pt | null = null;
      for (const x of xs) {
        for (const dy of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5]) {
          const y = top + dy;
          if (y < 1 || y + n > H - 1) continue;
          let free = true;
          for (let j = 0; j < n && free; j++) for (let i = 0; i < n; i++) if (taken.has(key(x + i, y + j))) { free = false; break; }
          if (free) { spot = { x, y }; break; }
        }
        if (spot) break;
      }
      spot ??= { x: xs[0], y: top };
      m.x = spot.x; m.y = spot.y;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { taken.add(key(m.x + i, m.y + j)); clear(m.x + i, m.y + j); }
    }
    s.rows = rows.map((r) => r.join(''));
  }

  initiativeFor(this: Game, dexMod: number, surprised = false) { return d20(this.rng, surprised ? 'disadvantage' : 'normal').value + dexMod; }

  /** A hero's d20. Halfling Luck rerolls a natural 1 once. */
  heroD20(this: Game, c: Character, mode: RollMode = 'normal') {
    const r = d20(this.rng, mode);
    return c.speciesId === 'halfling' && r.value === 1 ? d20(this.rng, mode) : r;
  }

  nameOf(this: Game, id: string): string {
    return this.party().find((c) => c.id === id)?.name ?? this.s.monsters.find((m) => m.id === id)?.name ?? id;
  }

  current(this: Game) {
    const c = this.s.combat;
    return c ? c.order[c.turnIndex] : undefined;
  }

  isMonsterTurn(this: Game) { return this.s.phase === 'combat' && this.current()?.kind === 'monster'; }
  /** A companion is up: the server plays their turn with companionAct. */
  isAllyTurn(this: Game) { return this.s.phase === 'combat' && this.current()?.kind === 'ally'; }

  /** Advance to the next combatant able to act, resolving death saves on the way. */
  nextTurn(this: Game) {
    const s = this.s;
    for (let guard = 0; guard < 200; guard++) {
      const combat = s.combat;
      if (!combat || s.phase !== 'combat') return;
      if (this.checkCombatOver()) return;
      combat.turnIndex++;
      if (combat.turnIndex >= combat.order.length) { combat.turnIndex = 0; combat.round++; (combat.roundFrom ??= []).push(s.logSeq + 1); }
      const cur = combat.order[combat.turnIndex];
      combat.actionUsed = false;
      combat.bonusUsed = false;
      combat.attacksLeft = 0;
      combat.attacked = false;
      combat.savageUsed = false;
      combat.disengaged = false;
      combat.once = [];
      combat.primed = [];
      combat.lastHit = null;
      combat.moved = false;
      // A reaction comes back at the start of one's own turn.
      combat.reacted = (combat.reacted ?? []).filter((id) => id !== cur.id);
      if (cur.kind === 'pc' || cur.kind === 'ally') {
        const c = this.char(cur.id);
        if (c.dead) continue;
        if (c.hp <= 0) { this.deathSave(c); continue; }
        c.conditions = c.conditions.filter((x) => x !== 'dodging');
        combat.movementLeft = Math.floor(c.speed / 5);
        if (!this.heroTurnStart(c)) continue;
        this.log('system', this.t`${c.name}'s turn.`);
        return;
      }
      const m = this.monster(cur.id);
      if (!m.alive) continue;
      combat.movementLeft = Math.floor(MONSTERS[m.defId].speed / 5);
      return;
    }
  }

  deathSave(this: Game, c: Character) {
    if (c.conditions.includes('stable')) return;
    // Survivor: death saves with advantage, and 18 to 20 counts as a 20.
    const tough = this.feat(c, 'survivor');
    const rolled = this.heroD20(c, tough ? 'advantage' : 'normal').value;
    const r = tough && rolled >= 18 ? 20 : rolled;
    if (r === 20) {
      this.healChar(c, 1);
      this.log('roll', this.t`${c.name} rolls a natural 20 on a death save and staggers back up with 1 HP!`);
      return;
    }
    if (r >= 10) c.deathSaves.successes++;
    else c.deathSaves.failures += r === 1 ? 2 : 1;
    if (c.deathSaves.failures >= 3) {
      c.dead = true;
      c.conditions = ['dead'];
      this.tally?.(c.id, 'deaths');
      this.log('roll', this.t`${c.name} rolls ${r} on a death save and dies.`);
    } else if (c.deathSaves.successes >= 3) {
      c.conditions.push('stable');
      this.log('roll', this.t`${c.name} rolls ${r} on a death save and is stable.`);
    } else {
      this.log('roll', this.t`${c.name} rolls ${r} on a death save (${c.deathSaves.successes} successes, ${c.deathSaves.failures} failures).`);
    }
  }

  /** Ends combat on victory or defeat. Returns true if combat is over. */
  checkCombatOver(this: Game): boolean {
    const s = this.s;
    if (!s.combat) return true;
    this.settleDeaths();
    const rounds = s.combat.round;
    const seq = (s.lastFight?.seq ?? 0) + 1;
    const slainNames = s.monsters.filter((m) => !m.alive).map((m) => m.name);
    const boss = !!s.encounter?.boss;
    const ending = (result: FightOutcome['result'], extra: Partial<FightOutcome> = {}): FightOutcome =>
      ({ seq, result, xp: 0, xpEach: 0, gold: 0, loot: [], slain: slainNames, rounds, boss, leveled: [], ...extra });
    if (!this.consciousHeroes().length) {
      this.clearEffects();
      for (const c of this.party()) this.leaveFight(c);
      s.combat = null;
      s.encounter = null;
      s.monsters = [];
      s.rows = [];
      const survivors = s.characters.filter((c) => !c.dead);
      if (!survivors.length) {
        s.phase = 'defeat';
        s.lastFight = ending('defeat');
        this.log('system', this.t`The party has fallen.`, { event: { type: 'defeat' } });
        this.beats.push({ kind: 'defeat' });
        return true;
      }
      // Left for dead, the survivors are carried back to the nearest safe place.
      for (const c of [...survivors, ...s.companions.filter((x) => !x.dead)]) { c.hp = 1; c.conditions = []; c.deathSaves = { successes: 0, failures: 0 }; }
      const w = this.world;
      const haven = w.locations.filter((l) => !l.parentId && l.visited && SAFE_KINDS.includes(l.kind)).sort((a, b) => hexDistance(a, w.party) - hexDistance(b, w.party))[0];
      const lost = Math.floor(s.gold / 2);
      s.gold -= lost;
      w.minutes = (Math.floor(w.minutes / 1440) + 1) * 1440 + 8 * 60;
      if (haven) { w.party = { q: haven.q, r: haven.r }; this.settleIn(haven); reveal(w, w.party, 1); }
      s.phase = 'explore';
      s.lastFight = ending('rescued', { gold: -lost });
      this.log('system', (haven ? this.t`The party is overwhelmed. The survivors wake in ${haven.name} the next morning with 1 HP.` : this.t`The party is overwhelmed. The survivors wake where they fell the next morning with 1 HP.`) + (lost ? ` ${this.t`They are ${lost} gp lighter.`}` : ''), { event: { type: 'defeat' } });
      this.beats.push({ kind: 'rescued' });
      return true;
    }
    if (s.monsters.some((m) => m.alive)) return false;
    const enc = s.encounter;
    s.combat = null;
    s.encounter = null;
    s.phase = 'explore';
    this.clearEffects();
    for (const c of this.party()) {
      this.leaveFight(c);
      c.conditions = c.conditions.filter((x) => x !== 'dodging');
      if (!c.dead && c.hp <= 0) {
        this.healChar(c, 1);
        this.log('system', this.t`${c.name} is tended to and comes around with 1 HP.`);
      }
    }
    const rewards: string[] = [];
    let gold = 0;
    for (const m of s.monsters) { const g = MONSTERS[m.defId].gold; if (g) gold += roll(g, this.rng).total; }
    const xp = s.monsters.reduce((n, m) => n + Math.round(MONSTERS[m.defId].xp * (m.xpScale ?? 1)), 0);
    const slain = s.monsters.map((m) => m.name).join(', ');
    const loc = enc?.source === 'dungeon' && enc.locationId ? this.location(enc.locationId) : undefined;
    const stage = loc?.stages?.[loc.cleared ?? 0];
    let questDone: string | null = null;
    if (loc && stage) {
      loc.cleared = (loc.cleared ?? 0) + 1;
      gold += stage.loot.gold;
      const items = this.giveLoot(stage.loot.items);
      if (items.length) rewards.push(items.join(', '));
      if (loc.cleared >= loc.stages!.length && loc.questId) questDone = loc.questId;
    }
    const found = this.magicLoot(xp, !!enc?.boss);
    if (found) rewards.push(...this.giveLoot([{ id: found }]));
    if (gold) { s.gold += gold; rewards.unshift(this.t`${gold} gp`); }
    this.log('system', [
      stage ? this.t`Victory in ${stage.name}.` : this.t`Victory.`,
      rewards.length ? this.t`The party finds ${rewards.join(', ')}.` : '',
      loc && stage && loc.cleared! >= loc.stages!.length ? this.t`${loc.name} is cleared.` : '',
    ].filter(Boolean).join(' '), { event: { type: 'victory' } });
    noteFight(this, { foes: s.monsters.map((m) => m.name), reason: enc?.reason ?? '' });
    s.monsters = [];
    s.rows = [];
    const levels = new Map(s.characters.map((c) => [c.id, c.level]));
    this.grantXp(xp, this.t`defeating ${slain}`);
    const living = s.characters.filter((c) => !c.dead).length;
    s.lastFight = ending('victory', {
      // As grantXp shares it: whole points for each living hero.
      xpEach: living && xp > 0 ? Math.max(1, Math.floor(xp / living)) : 0, xp: living && xp > 0 ? Math.max(1, Math.floor(xp / living)) * living : 0, gold, loot: rewards.filter((r) => r !== this.t`${gold} gp`),
      leveled: s.characters.filter((c) => c.level > (levels.get(c.id) ?? c.level)).map((c) => c.name),
    });
    // What the Dungeon Master hands out while telling of the aftermath belongs to the spoils too.
    this.spoilsOpen = true;
    if (questDone) this.setQuest({ id: questDone, status: 'completed' });
    this.beats.push({ kind: 'combat_end', boss: !!enc?.boss, rewards: [this.t`${xp} XP`, ...rewards].join(', ') });
    return true;
  }

  /**
   * Now and then a fight leaves a magic item behind: likelier for a hard fight or a boss, and
   * rarer finds as the party grows. Returns the item id, or null.
   */
  magicLoot(this: Game, xp: number, boss: boolean): string | null {
    const heroes = this.s.characters.filter((c) => !c.dead);
    if (!heroes.length) return null;
    const level = Math.max(...heroes.map((c) => c.level));
    const chance = Math.min(0.6, (boss ? 0.35 : 0.06) + xp / (heroes.length * 400 * level));
    if (this.rng() >= chance) return null;
    // The best rarity within reach, and each step below it twice as likely.
    const top = level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
    const order: Rarity[] = ['common', 'uncommon', 'rare', 'very_rare', 'legendary'];
    let r = 1;
    while (r < top && this.rng() < (boss ? 0.5 : 0.33)) r++;
    const pool = Object.values(ITEMS).filter((d) => d.rarity === order[r] && !d.story && d.id !== 'potion_superior_healing');
    return pool.length ? pool[Math.floor(this.rng() * pool.length)].id : null;
  }

  /** Hand items to whoever has room. Returns readable names of what was taken. */
  giveLoot(this: Game, items: { id: string; qty?: number }[]): string[] {
    const got: string[] = [];
    for (const it of items) {
      const qty = it.qty ?? 1;
      const taker = this.s.characters.find((c) => !c.dead && this.addToBag(c, it.id, qty));
      got.push(`${qty > 1 ? `${qty}× ` : ''}${this.n(this.def(it.id).name)} ${taker ? `(${taker.name})` : this.t`(left behind, bags are full)`}`);
    }
    return got;
  }
}
