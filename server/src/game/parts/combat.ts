// Starting and ending fights, turns and initiative.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { type Character, type Combatant, type SurpriseInfo } from '../../../../shared/types';
import { MONSTERS, passivePerception, stealthBonus, type MonsterDef } from '../../data/monsters';
import { resolveMonster, suggestMonsters } from '../../data/monsterSearch';
import { type GroupSpec } from '../../data/world';
import { d20 } from '../dice';
import { buildBattleMap, chooseBiome } from '../../../../shared/battlemap';
import { POWER, SIZE_TILES, applyLookTokens, inFootprint, type Power } from '../../../../shared/monsterLook';
import { trueTerrain } from '../world';
import { LIGHT_ITEMS, OPEN_FLAME, ambientLight, isLightLevel, placeFixedLights, type LightKindId } from '../../../../shared/light';
import { WEATHER_RULES, WEATHER_TEXT, battleWeather } from '../../../../shared/weather';

import { GameError, Monster, EncounterState, SNEAK_MINUTES, Opening, Pt, type Game } from '../engine';

export class CombatPart {
  // ----------------------------------------------------------------- combat

  /** Set up a battle map and roll initiative. Group counts are for a party of four. */
  startEncounter(this: Game, groups: GroupSpec[], opts: { source: EncounterState['source']; locationId?: string; context: string; setting?: string; light?: string; surprise?: string; opener?: string; why?: string; watcher?: string }): Opening | null {
    const s = this.s;
    if (s.phase !== 'explore') throw new GameError(s.phase === 'combat' ? 'A fight is already under way' : 'The adventure is not under way');
    const heroes = s.characters.filter((c) => !c.dead);
    if (!this.consciousHeroes().length) throw new GameError(this.t`Nobody in the party can fight`);
    // Companions fight too: a hero with a companion meets more than one wolf.
    const scale = Math.min(1, (heroes.length + s.companions.filter((c) => !c.dead).length) / 4);
    const chosen: MonsterDef[] = [];
    const specs: GroupSpec[] = [];
    for (const g of groups) {
      const def = resolveMonster(g.defId);
      if (!def) {
        const close = suggestMonsters(String(g.defId));
        throw new GameError(this.t`Unknown monster type "${g.defId}".` + (close.length ? ` ${this.t`Closest in the catalogue: ${close.join(', ')}.`}` : '') + ' Use find_monsters to search the catalogue by name, type or challenge rating.');
      }
      const wanted = Math.max(1, Math.min(8, Math.round(Number(g.count) || 1)));
      const count = def.boss ? wanted : Math.max(1, Math.ceil(wanted * scale));
      for (let i = 0; i < count && chosen.length < 8; i++) { chosen.push(def); specs.push(g); }
    }
    if (!chosen.length) throw new GameError(this.t`An encounter needs at least one monster`);
    // The battle log beside the map starts here, with any ambush roll.
    const logFrom = s.logSeq + 1;
    s.travel = null;
    const place = this.place();
    const terrain = trueTerrain(this.world, this.world.party);
    s.biome = chooseBiome({ setting: opts.setting, placeKind: place?.kind, terrain, dungeonDelve: opts.source === 'dungeon' });
    s.rows = buildBattleMap(s.biome, this.rng, terrain);
    const midY = Math.floor(this.height / 2);
    const column = (xs: number[]) => {
      const out: Pt[] = [];
      for (const x of xs) for (const dy of [0, -1, 1, -2, 2, -3, 3, -4, 4]) out.push({ x, y: midY + dy });
      return out;
    };
    // Heroes stand on a diagonal, never two in one column next to each other, so the miniatures in
    // the 2.5D view (taller than a square) do not hide one another.
    const spaced = [[3, 0], [2, -1], [4, 1], [2, 1], [4, -1], [3, -2], [3, 2], [2, -3], [4, 3]].map(([x, dy]) => ({ x, y: midY + dy }))
      .filter((p) => p.y >= 1 && p.y < this.height - 1);
    const heroSpots = [...spaced, ...column([3, 2]).filter((p) => !spaced.some((q) => q.x === p.x && q.y === p.y))];
    heroes.forEach((c, i) => { c.x = heroSpots[i].x; c.y = heroSpots[i].y; });
    // Companions stand behind the heroes, or beside them when the column is full.
    const allies = s.companions.filter((c) => !c.dead);
    const allySpots = column([1, 2, 3]).filter((p) => !heroes.some((c) => c.x === p.x && c.y === p.y) && p.y >= 1 && p.y < this.height - 1);
    allies.forEach((c, i) => { const p = allySpots[i] ?? heroSpots[heroes.length + i]; c.x = p.x; c.y = p.y; });
    const boss = chosen.some((d) => d.boss || d.legendary) || specs.some((g) => g.boss);
    const label = (i: number) => specs[i].name?.trim().slice(0, 40) || this.n(chosen[i].name);
    s.monsters = chosen.map((def, i) => {
      const spec = specs[i];
      const name = label(i);
      const total = chosen.filter((_, j) => label(j) === name).length;
      const n = chosen.slice(0, i + 1).filter((_, j) => label(j) === name).length;
      const power = POWER[(spec.power ?? 'standard') as Power] ?? 1;
      const base = def.boss ? Math.max(Math.ceil(def.hp * 0.5), Math.round(def.hp * Math.max(scale, 0.5))) : def.hp;
      const hp = Math.max(1, Math.round(base * power));
      const look = applyLookTokens(def.look, spec.look ?? []).look;
      const m: Monster = { id: this.uid('m'), defId: def.id, name: total > 1 ? `${name} ${n}` : name, x: 0, y: 0, hp, maxHp: hp, alive: true, conditions: [], tiles: SIZE_TILES[look.size], look, description: spec.description?.trim().slice(0, 300) || this.n(def.description) };
      if (power !== 1) m.xpScale = power;
      return m;
    });
    this.placeMonsters(midY);
    this.lightTheField(opts.light);
    s.encounter = { source: opts.source, locationId: opts.locationId ?? null, boss, ...(opts.source === 'story' && opts.context ? { reason: opts.context.slice(0, 200) } : {}) };
    this.spoilsOpen = false;
    const ambush = opts.watcher ? this.watchSurprise(heroes, opts.watcher) : this.surprise(heroes, opts.surprise, opts.opener);
    s.sneaks = {};
    for (const c of heroes) this.enterFight(c);
    const caught = new Set(ambush?.caughtIds ?? []);
    const mark = (id: string) => (caught.has(id) ? { surprised: true } : {});
    const order: Combatant[] = [
      ...heroes.map((c) => ({ id: c.id, kind: 'pc' as const, initiative: this.heroInitiative(c, caught.has(c.id)), ...mark(c.id) })),
      ...allies.map((c) => ({ id: c.id, kind: 'ally' as const, initiative: this.heroInitiative(c, caught.has(c.id)), ...mark(c.id) })),
      ...s.monsters.map((m) => ({ id: m.id, kind: 'monster' as const, initiative: this.initiativeFor(MONSTERS[m.defId].dexMod, caught.has(m.id)), ...mark(m.id) })),
    ].sort((a, b) => b.initiative - a.initiative || (a.kind === 'monster' ? 1 : 0) - (b.kind === 'monster' ? 1 : 0) || (a.kind === 'pc' ? -1 : b.kind === 'pc' ? 1 : 0));
    // The hero who strikes from hiding takes the first turn, and that turn's attack is the strike.
    const opener = ambush?.opener;
    if (opener) {
      const i = order.findIndex((o) => o.id === opener.c.id);
      const [entry] = order.splice(i, 1);
      order.unshift({ ...entry, ambush: true });
    }
    s.combat = { round: 1, order, turnIndex: -1, movementLeft: 0, actionUsed: false, bonusUsed: false, attacksLeft: 0, logFrom, roundFrom: [logFrom], ...(ambush ? { surprise: { side: ambush.side, ...(opener ? { opener: opener.c.id } : {}) } } : {}) };
    s.phase = 'combat';
    const waiting = this.readyWaitMs > 0 ? s.players.filter((p) => p.connected && heroes.some((c) => c.ownerId === p.id)).map((p) => p.id) : [];
    if (waiting.length) s.combat.ready = { why: this.whyFight(opts.why, ambush?.side ?? null, ambush?.caughtIds.length ?? 0), waiting, until: Date.now() + this.readyWaitMs };
    this.log('system', this.t`Combat! Initiative: ${order.map((o) => `${this.nameOf(o.id)} ${o.ambush ? `(${this.t`first, from hiding`})` : o.initiative}`).join(', ')}.`);
    this.beats.push({ kind: 'combat_start', monsters: s.monsters.map((m) => m.name), boss, context: opts.context });
    this.nextTurn();
    if (!ambush) return null;
    const out: Opening = { side: ambush.side, caught: ambush.caughtIds.map((id) => this.nameOf(id)), noticed: ambush.noticedIds.map((id) => this.nameOf(id)), stealth: ambush.stealth };
    if (ambush.noStrike) out.noStrike = ambush.noStrike;
    if (opener && this.current()?.id === opener.c.id) out.strike = this.openingStrike(opener.c, opener.m);
    return out;
  }

  /** The line on the "get ready" card: the Dungeon Master's reason, or one from how the fight began. */
  whyFight(this: Game, asked: string | undefined, side: SurpriseInfo['side'] | null, caught: number): string {
    const why = String(asked ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (why) return why;
    if (side === 'party') return caught ? this.t`Ambush! The enemies are upon you before you see them.` : this.t`Ambush! But you spot the enemies in time.`;
    if (side === 'enemies') return caught ? this.t`You catch the enemies unawares.` : this.t`The enemies notice you before you can strike.`;
    return this.t`The enemies attack. The fight begins!`;
  }

  /** A player is ready for the fight to begin. Once nobody is left, the monsters may move. */
  pressReady(this: Game, playerId: string): boolean {
    const r = this.s.combat?.ready;
    if (!r) return true;
    r.waiting = r.waiting.filter((id) => id !== playerId);
    if (!r.waiting.length) this.s.combat!.ready = null;
    return !this.s.combat!.ready;
  }

  /** The time to get ready is over: the fight begins. */
  endReady(this: Game) {
    if (this.s.combat?.ready) this.s.combat.ready = null;
  }

  /**
   * Who is caught unawares as a fight begins (SRD 5.2.1: a surprised creature has Disadvantage
   * on its Initiative roll). The heroes catch the enemies unawares only on a Stealth check that
   * succeeded a moment ago, measured against each enemy's Passive Perception; the Dungeon
   * Master's word alone is not enough. In an ambush the enemies roll Stealth against each
   * hero's Passive Perception. A hero who struck from hiding is set down next to the target.
   */
  surprise(this: Game, heroes: Character[], asked?: string, openerRef?: string) {
    const s = this.s;
    const word = String(asked ?? '').trim().toLowerCase();
    const ref = String(openerRef ?? '').trim();
    let side: SurpriseInfo['side'] | null = ['enemies', 'enemy', 'monsters', 'them'].includes(word) ? 'enemies' : ['party', 'heroes', 'players', 'us', 'ambush'].includes(word) ? 'party' : null;
    if (ref && !['none', 'no', '-'].includes(ref.toLowerCase())) side = 'enemies';
    else if (!side) return null;
    const result = { side, caughtIds: [] as string[], noticedIds: [] as string[], stealth: 0, opener: null as { c: Character; m: Monster } | null, noStrike: '' };
    if (side === 'party') {
      // The enemies creep up as a group: the worst roll among their kinds is the one that counts.
      const kinds = [...new Set(s.monsters.map((m) => m.defId))];
      result.stealth = Math.min(...kinds.map((id) => d20(this.rng).value + stealthBonus(MONSTERS[id])));
      for (const c of heroes) (this.heroPassivePerception(c) < result.stealth ? result.caughtIds : result.noticedIds).push(c.id);
      this.log('roll', result.caughtIds.length
        ? this.t`Ambush! The enemies' Stealth: ${result.stealth}. Caught unawares, with Disadvantage on Initiative: ${result.caughtIds.map((id) => this.nameOf(id)).join(', ')}.`
        : this.t`Ambush! The enemies' Stealth: ${result.stealth}. Every hero notices them in time.`);
      return result;
    }
    const now = s.world ? this.world.minutes : 0;
    const fresh = Object.entries(s.sneaks ?? {}).filter(([id, r]) => now - r.at <= SNEAK_MINUTES && heroes.some((h) => h.id === id && this.conscious(h)));
    const sneaker = ref ? heroes.find((h) => h.id === ref || h.name.toLowerCase() === ref.toLowerCase()) : null;
    if (ref && !sneaker) throw new GameError(`Unknown hero "${ref}" for opener. Use a hero id such as "pc1".`);
    if (!fresh.length || (sneaker && !fresh.some(([id]) => id === sneaker.id))) {
      throw new GameError(`${sneaker ? `${sneaker.name} has` : 'No hero has'} a successful Stealth check from just now, so nobody is caught unawares. Call skill_check with ability "dex" and skill "stealth" first and start the fight by surprise only if it succeeds; otherwise start it without surprise.`);
    }
    result.stealth = sneaker ? s.sneaks![sneaker.id].total : Math.min(...fresh.map(([, r]) => r.total));
    for (const m of s.monsters) (result.stealth >= passivePerception(MONSTERS[m.defId]) ? result.caughtIds : result.noticedIds).push(m.id);
    const names = (ids: string[]) => ids.map((id) => this.nameOf(id)).join(', ');
    this.log('roll', [
      result.caughtIds.length ? this.t`Surprise! Stealth ${result.stealth}. Caught unawares, with Disadvantage on Initiative: ${names(result.caughtIds)}.` : this.t`Stealth ${result.stealth}: the enemies notice the heroes in time.`,
      result.caughtIds.length && result.noticedIds.length ? this.t`Not fooled: ${names(result.noticedIds)}.` : '',
    ].filter(Boolean).join(' '));
    if (!sneaker) return result;
    const target = s.monsters[0];
    if (!result.caughtIds.includes(target.id)) {
      result.noStrike = `${target.name} noticed ${sneaker.name} (Passive Perception ${passivePerception(MONSTERS[target.defId])} against Stealth ${result.stealth}), so there is no strike from hiding.`;
      return result;
    }
    if (!this.weaponOf(sneaker)?.weapon?.ranged) this.standBeside(sneaker, target);
    result.opener = { c: sneaker, m: target };
    return result;
  }

  /**
   * Night raiders against a camp. The hero on watch rolls Perception against the raiders' Stealth (the worst roll among
   * their kinds). A good roll wakes the camp in time and nobody is caught; a bad one catches the watcher, and every
   * sleeper whose Passive Perception does not reach the Stealth total.
   */
  watchSurprise(this: Game, heroes: Character[], watcherId: string) {
    const s = this.s;
    const watcher = heroes.find((c) => c.id === watcherId);
    const kinds = [...new Set(s.monsters.map((m) => m.defId))];
    const result = { side: 'party' as SurpriseInfo['side'], caughtIds: [] as string[], noticedIds: [] as string[], stealth: Math.min(...kinds.map((id) => d20(this.rng).value + stealthBonus(MONSTERS[id]))), opener: null as { c: Character; m: Monster } | null, noStrike: '' };
    if (!watcher) return this.surprise(heroes, 'party');
    const bonus = this.heroPassivePerception(watcher) - 10;
    const rolled = this.heroD20(watcher).value + bonus;
    if (rolled >= result.stealth) {
      result.noticedIds.push(...heroes.map((c) => c.id));
      this.log('roll', this.t`${watcher.name} is on watch and rolls Perception ${rolled} against the raiders' Stealth ${result.stealth}: the camp is woken in time.`);
      return result;
    }
    for (const c of heroes) (c.id === watcher.id || this.heroPassivePerception(c) < result.stealth ? result.caughtIds : result.noticedIds).push(c.id);
    this.log('roll', this.t`${watcher.name} is on watch and rolls Perception ${rolled} against the raiders' Stealth ${result.stealth}: caught unawares, with Disadvantage on Initiative: ${result.caughtIds.map((id) => this.nameOf(id)).join(', ')}.`);
    return result;
  }

  /** Puts a hero on a free square next to a monster, behind it as seen from the party if possible. */
  standBeside(this: Game, c: Character, m: Monster) {
    const n = this.tilesOf(m);
    const spots: Pt[] = [];
    for (let y = m.y - 1; y <= m.y + n; y++) for (let x = m.x - 1; x <= m.x + n; x++) {
      if (inFootprint(m, n, x, y) || x < 0 || y < 0 || x >= this.width || y >= this.height) continue;
      if (!this.walkable(x, y) || this.monsterAt(x, y) || this.charAt(x, y, c.id)) continue;
      spots.push({ x, y });
    }
    const midY = m.y + (n - 1) / 2;
    spots.sort((a, b) => b.x - a.x || Math.abs(a.y - midY) - Math.abs(b.y - midY));
    if (spots[0]) { c.x = spots[0].x; c.y = spots[0].y; }
  }

  /** The strike from hiding that opens the fight: the hero's first attack, with Advantage because the target cannot see it coming. */
  openingStrike(this: Game, c: Character, m: Monster): NonNullable<Opening['strike']> | null {
    const ranged = this.weaponOf(c)?.weapon?.ranged;
    try {
      this.canAttack();
      this.targetMonster(c, m.id, ranged ? ranged.long : 5);
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      return null;
    }
    const before = m.hp;
    this.log('roll', this.t`${c.name} strikes from hiding!`);
    this.prime(`${c.id}:unseen`);
    this.spendAttack(c);
    const hit = this.strike(c, m);
    this.unprime(`${c.id}:unseen`);
    const sneakAttack = !!this.s.combat?.once?.includes(`${c.id}:sneak`);
    this.checkCombatOver();
    return { hero: c.name, target: m.name, hit, damage: Math.max(0, before - Math.max(0, m.hp)), sneakAttack, targetDown: !m.alive };
  }

  /** Passive Perception: 10 plus the Perception bonus. */
  heroPassivePerception(this: Game, c: Character): number {
    const prof = c.skills.includes('perception') ? c.profBonus * (c.expertise.includes('perception') ? 2 : 1) : this.feat(c, 'jack_of_all_trades') ? Math.floor(c.profBonus / 2) : 0;
    return 10 + this.mod(c, 'wis') + prof;
  }

  /**
   * How the battlefield is lit: the time of day or the depth of the dungeon, unless the
   * Dungeon Master said otherwise, plus the lights that belong to the place. Heroes who
   * cannot see in the dark come in with a lantern or torch held high if they carry one,
   * and monsters that need light bring their own.
   */
  lightTheField(this: Game, asked?: string) {
    const s = this.s;
    const biome = s.biome ?? 'dungeon';
    s.fieldWeather = s.world ? battleWeather(biome, this.weather()) : 'clear';
    const rule = WEATHER_RULES[s.fieldWeather];
    s.ambient = isLightLevel(asked) ? asked : ambientLight(biome, this.world.minutes);
    s.lights = s.ambient === 'bright' ? [] : placeFixedLights(biome, s.rows, this.rng);
    this.lightCache = null;
    let blownOut = false;
    for (const c of this.party()) {
      c.light = null;
      if (s.ambient === 'bright' || c.dead || this.heroSenses(c).darkvision > 0) continue;
      const kind = this.lightItemOf(c, rule.flamesOut);
      if (kind) c.light = kind;
      else if (rule.flamesOut && this.lightItemOf(c, false)) blownOut = true;
    }
    for (const m of s.monsters) {
      const own = s.ambient !== 'bright' ? MONSTERS[m.defId].carriesLight ?? null : null;
      m.light = own && rule.flamesOut && OPEN_FLAME.has(own) ? null : own;
    }
    const lit = this.party().filter((c) => c.light);
    if (s.fieldWeather !== 'clear' && s.fieldWeather !== 'clouds') {
      const sky = this.n(WEATHER_TEXT[s.fieldWeather]);
      const effects: string[] = [];
      if (rule.sightFeet) effects.push(this.t`nobody sees farther than ${rule.sightFeet} ft`);
      if (rule.rangedDisadvantage) effects.push(this.t`ranged weapon attacks have Disadvantage`);
      this.log('system', effects.length ? this.t`Weather on the battlefield: ${sky}; ${effects.join(', ')}.` : this.t`Weather on the battlefield: ${sky}.`);
    }
    if (s.ambient !== 'bright') {
      const level = this.n(s.ambient === 'dark' ? 'Darkness' : 'Dim light');
      this.log('system', lit.length ? this.t`${level} on the battlefield. Lights held up: ${lit.map((c) => c.name).join(', ')}.` : this.t`${level} on the battlefield.`);
      if (blownOut) this.log('system', this.t`The wind will not let a torch burn.`);
    }
  }

  /** The best light a hero carries: a lantern before a torch. In strong wind only lights that are not open flames. */
  lightItemOf(this: Game, c: Character, noFlames = false): LightKindId | null {
    const held = new Set(this.carried(c).map((x) => x.item.defId));
    return LIGHT_ITEMS.find((l) => held.has(l.itemId) && !(noFlames && OPEN_FLAME.has(l.kind)))?.kind ?? null;
  }
}
