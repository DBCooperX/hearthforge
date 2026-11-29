// Monsters: placing them, and how they choose and take their actions.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { targetHabit } from '../../../../shared/style';
import { type Character, OPPORTUNITY_MODES, type OpportunityMode, type LogEntry } from '../../../../shared/types';
import { MONSTERS, type LegendaryOption, type MonsterAttack, type MonsterDef, type MonsterSpecial } from '../../data/monsters';
import { inArea } from '../areas';
import { affordablePrefix, bestSpot, reachableSpots, type Board, type Foe, type Spot, type SpotQuery, type Stance } from '../tactics';
import { roll, rollDie } from '../dice';
import { cheb, hasCover, tileCost } from '../../../../shared/battlemap';
import { distToFootprint, nearestFootprintTile } from '../../../../shared/monsterLook';

import { GameError, Monster, MONSTER_SKIPS, MonsterIntent, MonsterActResult, MonsterPlan, Pt, pickByHabit, type Game } from '../engine';

export class MonstersPart {
  // -------------------------------------------------------------- monsters

  /** Consecutive living monsters starting at the current turn. */
  monsterBlock(this: Game): Monster[] {
    const combat = this.s.combat;
    if (!combat || !this.isMonsterTurn()) return [];
    const out: Monster[] = [];
    for (let i = combat.turnIndex; i < combat.order.length; i++) {
      const o = combat.order[i];
      if (o.kind !== 'monster') {
        const c = this.char(o.id);
        if (this.conscious(c)) break;
        continue;
      }
      const m = this.monster(o.id);
      if (m.alive) out.push(m);
    }
    return out;
  }

  /** Called once every monster in the block has acted. */
  finishMonsterBlock(this: Game, block: Monster[]) {
    const combat = this.s.combat;
    if (!combat || this.s.phase !== 'combat') return;
    const last = block[block.length - 1];
    const idx = last ? combat.order.findIndex((o) => o.id === last.id) : -1;
    if (idx >= 0) combat.turnIndex = idx;
    this.nextTurn();
  }

  /** Could this monster not stand with its top-left square at p? Checks every square of its space. */
  monsterBlocked(this: Game, p: Pt, self: Monster) {
    const n = this.tilesOf(self);
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      const x = p.x + dx, y = p.y + dy;
      if (!this.walkable(x, y)) return true;
      const m = this.monsterAt(x, y);
      if ((m && m.id !== self.id) || this.charAt(x, y)) return true;
    }
    return false;
  }

  /** The battle map as the movement planner sees it, for one monster. */
  tacticsBoard(this: Game, m: Monster): Board {
    const n = this.tilesOf(m);
    const foeAt = (x: number, y: number) => !!this.charAt(x, y);
    return {
      canPass: (p) => {
        for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) if (!this.walkable(p.x + dx, p.y + dy) || foeAt(p.x + dx, p.y + dy)) return false;
        return true;
      },
      canStop: (p) => !this.monsterBlocked(p, m),
      cost: (p) => tileCost(this.tile(p.x, p.y)),
      cutsCorner: (a, b) => !this.walkable(b.x, a.y) || !this.walkable(a.x, b.y),
    };
  }

  /** A path to the free square nearest a hero it cannot reach, so it at least closes in. */
  closestApproach(this: Game, m: Monster, board: Board, t: Character): Pt[] {
    const size = this.tilesOf(m);
    const spots = reachableSpots(board, { x: m.x, y: m.y }, 60);
    let best: Spot | null = null;
    let bestD = this.mdist(m, t);
    for (const s of spots) {
      const d = distToFootprint(s.p, size, t);
      if (d < bestD || (best && d === bestD && s.cost < best.cost)) { best = s; bestD = d; }
    }
    return best?.path ?? [];
  }

  /**
   * Where a shooter or a creature backing off ends its move: a square it can shoot its target
   * from, out of reach and in cover, or as far off and as hidden as it can get. If its target
   * cannot be shot from anywhere it can reach, another hero who can becomes the target.
   */
  pickSpot(this: Game, m: Monster, board: Board, tactic: Stance, target: Character, atk: MonsterAttack | null, speed: number, flyby: boolean): { path: Pt[]; shot: boolean; target?: Character } {
    const start = { x: m.x, y: m.y };
    const size = this.tilesOf(m);
    const budget = tactic === 'hold_position' ? Math.min(speed, 2) : speed;
    const spots = reachableSpots(board, start, budget);
    const heroes = this.consciousChars();
    const foes: Foe[] = heroes.map((c) => ({ id: c.id, x: c.x, y: c.y, threatens: !this.incapacitated(c) }));
    const shot = atk?.ranged ? { range: atk.range, long: atk.longRange ?? atk.range } : null;
    const query = (t: Character): SpotQuery => ({
      spots, start, size, foes, target: foes.find((f) => f.id === t.id)!, shot, stance: tactic,
      noProvoke: tactic === 'disengage' || flyby,
      los: (a, b) => this.los(a, b),
      cover: (from, to) => cheb(from, to) > 1 && hasCover(this.s.rows, from, to),
    });
    let best = bestSpot(query(target));
    let chosen = target;
    if (shot && tactic === 'engage' && best.shot === 0) {
      for (const c of heroes) {
        if (c.id === target.id) continue;
        const r = bestSpot(query(c));
        if (r.shot > best.shot || (r.shot === best.shot && r.score > best.score)) { best = r; chosen = c; }
      }
    }
    return { path: best.spot.path, shot: best.shot > 0, target: chosen };
  }

  /**
   * Play one monster's turn. It plans its whole move first, then walks it step by step:
   * stepping out of a hero's reach lets that hero make an opportunity attack, unless the
   * monster disengaged. When a hero's player is asked, the walk stops with `waiting` set,
   * and `resumeMonster` finishes it once they have answered.
   */
  monsterAct(this: Game, monsterId: string, intent: MonsterIntent = {}): MonsterActResult {
    const m = this.monster(monsterId);
    const def = MONSTERS[m.defId];
    if (!m.alive || this.s.phase !== 'combat') return { monster: m.name, moved: 0, note: 'cannot act' };
    if (this.s.combat?.reaction) return { monster: m.name, moved: 0, waiting: true, note: 'waiting for a hero to decide on an opportunity attack' };
    // Its own turn begins: its reaction is back.
    if (this.s.combat) this.s.combat.reacted = (this.s.combat.reacted ?? []).filter((id) => id !== m.id);
    this.monsterTurnStart(m);
    if (!m.alive) { this.acting = null; this.checkCombatOver(); return { monster: m.name, moved: 0, note: `${m.name} died at the start of its turn` }; }
    if (this.mHelpless(m)) {
      const why = [...new Set((m.effects ?? []).filter((e) => MONSTER_SKIPS.includes(e.condition)).map((e) => this.n(e.condition)))].join(', ');
      this.log('system', this.t`${m.name} is ${why} and loses the turn.`);
      this.monsterTurnEnd(m);
      return { monster: m.name, moved: 0, note: `${m.name} is ${why} and loses its turn` };
    }
    if (this.mHas(m, 'confused') && this.rng() < 0.5) {
      this.log('system', this.t`${m.name} is confused and stumbles about, doing nothing.`);
      this.monsterTurnEnd(m);
      return { monster: m.name, moved: 0, note: `${m.name} is confused and loses its turn` };
    }
    const targets = this.consciousChars();
    if (!targets.length) { this.acting = null; return { monster: m.name, moved: 0, note: 'no targets' }; }
    // A flier moves at its flying speed: a bat or a stirge barely crawls on foot.
    let speed = Math.floor(Math.max(def.speed, def.fly ?? 0) / 5);
    if (this.mHas(m, 'restrained')) speed = 0;
    else if (this.mHas(m, 'slowed')) speed = Math.floor(speed / 2);
    if (this.mHas(m, 'prone')) {
      m.effects = (m.effects ?? []).filter((e) => e.condition !== 'prone');
      this.syncMonster(m);
      speed = Math.ceil(speed / 2);
      this.log('roll', this.t`${m.name} gets back up, which costs half the movement.`);
    }
    const size = this.tilesOf(m);
    const board = this.tacticsBoard(m);
    const canStop = (p: Pt) => (p.x === m.x && p.y === m.y) || board.canStop(p);
    // Allies can be walked through, but not stood on.
    const pathToAdjacent = (t: Character) => this.bfs(m, (p) => distToFootprint(p, size, t) <= 1 && canStop(p), board.canPass);

    let target = targets.find((t) => t.id === intent.targetId);
    const paths = new Map<string, Pt[] | null>();
    const pathTo = (t: Character) => { if (!paths.has(t.id)) paths.set(t.id, pathToAdjacent(t)); return paths.get(t.id)!; };
    const byPath = () => targets.map((t) => { const p = pathTo(t); return { t, d: p ? this.pathCost(p) : 999 }; })
      .sort((a, b) => a.d - b.d || this.mdist(m, a.t) - this.mdist(m, b.t));
    // No target named: whom the monster picks depends on the table's challenge level.
    if (!target) target = pickByHabit(targetHabit(this.s.table.style.rules), byPath(), speed);
    const tactic = (['engage', 'hold_position', 'retreat', 'disengage'] as const).find((x) => x === intent.tactic) ?? 'engage';
    const backOff = tactic === 'retreat' || tactic === 'disengage';
    let meleePath = pathTo(target);
    let choice = this.chooseAction(m, def, String(intent.attack ?? ''), target, meleePath !== null && this.pathCost(meleePath) <= speed, backOff);
    // A brute whose chosen foe is walled in by others goes for one it can reach.
    if (!meleePath && tactic === 'engage' && (!choice.rep || !choice.rep.ranged)) {
      const other = byPath()[0];
      if (other.d < 999) {
        target = other.t;
        meleePath = pathTo(target);
        choice = this.chooseAction(m, def, String(intent.attack ?? ''), target, this.pathCost(meleePath!) <= speed, backOff);
      }
    }
    const chosen = choice.rep;

    let walked: Pt[] = [];
    const shooter = !!chosen?.ranged;
    if (tactic === 'engage' && !shooter) {
      // Creatures with a long reach stop as soon as the target is within it.
      const reach = chosen ? Math.max(1, Math.floor(chosen.range / 5)) : 1;
      const path = meleePath ?? this.closestApproach(m, board, target);
      const steps = affordablePrefix(board, path, speed);
      const stop = steps.findIndex((p) => canStop(p) && distToFootprint(p, size, target!) <= reach && this.los(nearestFootprintTile(p, size, target!), target!));
      walked = reach > 1 && stop >= 0 ? steps.slice(0, stop + 1) : steps;
      if (reach > 1 && this.mdist(m, target) <= reach && this.los(this.mpoint(m, target), target)) walked = [];
    } else if (shooter || backOff) {
      const pick = this.pickSpot(m, board, tactic, target, chosen ?? null, speed, !!def.flags?.flyby);
      if (pick.target && pick.target.id !== target.id) target = pick.target;
      walked = pick.path;
      // Nowhere within a move to shoot from: close in along the way, stopping once in range.
      if (tactic === 'engage' && shooter && !pick.shot) {
        const inRange = (p: Pt) => distToFootprint(p, size, target!) * 5 <= (chosen!.longRange ?? chosen!.range) && this.los(nearestFootprintTile(p, size, target!), target!);
        const steps = affordablePrefix(board, meleePath ?? this.closestApproach(m, board, target), speed);
        const stop = steps.findIndex((p) => canStop(p) && inRange(p));
        walked = stop >= 0 ? steps.slice(0, stop + 1) : steps;
      }
    }
    // A goblin slipping out of reach to shoot uses Nimble Escape for it, as its bonus action.
    const leaves = walked.length > 0 && !def.flags?.flyby && this.consciousChars().some((c) => !this.incapacitated(c) && this.mdist(m, c) <= 1 && distToFootprint(walked[walked.length - 1], size, c) > 1);
    const disengage = tactic === 'disengage' || (!!def.nimbleEscape && leaves);
    const plan: MonsterPlan = {
      monsterId: m.id, targetId: target.id, attack: choice.name, tactic, path: walked, done: 0,
      // Disengage takes the action, except for a creature that can do it as a bonus action (Nimble Escape).
      disengage, noAttack: disengage && !def.nimbleEscape, asked: [], struckBy: [],
      ...(def.flags?.flyby ? { noProvoke: true } : {}),
    };
    if (disengage) this.log('roll', def.nimbleEscape ? this.t`${m.name} disengages nimbly.` : this.t`${m.name} takes the Disengage action.`);
    return this.runPlan(plan);
  }

  /** Finish a monster's turn after the hero's player answered the reaction prompt. */
  resumeMonster(this: Game, take: boolean): MonsterActResult | null {
    const combat = this.s.combat;
    const plan = this.plan;
    const prompt = combat?.reaction;
    if (!combat || !plan || !prompt) return null;
    combat.reaction = null;
    const c = this.s.characters.find((x) => x.id === prompt.heroId);
    const m = this.monster(plan.monsterId);
    if (c && take && this.conscious(c) && m.alive && this.s.phase === 'combat') this.heroOpportunity(c, m, plan);
    else if (c) this.log('roll', this.t`${c.name} lets ${m.name} go.`);
    return this.runPlan(plan);
  }

  /** The hero whose player is being asked about an opportunity attack. */
  reactionPrompt(this: Game) { return this.s.combat?.reaction ?? null; }

  /** May this player answer the reaction prompt for this hero? */
  checkReaction(this: Game, playerId: string, characterId: string) {
    const prompt = this.reactionPrompt();
    if (!prompt || prompt.heroId !== characterId) throw new GameError(this.t`There is nothing to react to right now`);
    if (!this.mayControl(playerId, this.char(characterId))) throw new GameError(this.t`That hero belongs to another player`);
  }

  /** Walk the planned path from where it stopped, then attack. */
  runPlan(this: Game, plan: MonsterPlan): MonsterActResult {
    const m = this.monster(plan.monsterId);
    const combat = this.s.combat!;
    const walked: Pt[] = [];
    const flushWalk = () => { if (walked.length) this.moves.push({ id: m.id, path: walked.splice(0) }); };
    const result = (extra: Partial<MonsterActResult> = {}): MonsterActResult =>
      ({ monster: m.name, moved: plan.done, ...(plan.struckBy.length ? { struckBy: [...plan.struckBy] } : {}), ...(plan.disengage ? { disengaged: true } : {}), ...extra });
    while (plan.done < plan.path.length && m.alive && this.s.phase === 'combat') {
      const q = plan.path[plan.done];
      if (!plan.disengage && !plan.noProvoke) {
        for (const c of this.heroesLeftBy(m, q)) {
          if (plan.asked.includes(c.id)) continue;
          plan.asked.push(c.id);
          const choice = this.opportunityChoice(c);
          if (choice === 'never') continue;
          if (choice === 'ask') {
            flushWalk();
            combat.reaction = { heroId: c.id, monsterId: m.id, until: Date.now() + this.reactionWaitMs };
            this.plan = plan;
            return result({ waiting: true });
          }
          this.heroOpportunity(c, m, plan);
          if (!m.alive) break;
        }
        if (!m.alive) break;
      }
      m.x = q.x; m.y = q.y; walked.push(q);
      m.movedFt = (m.movedFt ?? 0) + 5;
      plan.done++;
    }
    flushWalk();
    this.plan = null;
    if (!m.alive) {
      this.acting = null;
      this.checkCombatOver();
      return result({ note: `${m.name} was slain by an opportunity attack before it could attack` });
    }
    const acts = plan.noAttack || this.s.phase !== 'combat' ? {} : this.monsterActs(m, plan);
    this.monsterTurnEnd(m);
    return result(acts);
  }

  /** Heroes whose reach the monster leaves by stepping to q, who could see it go and still have their reaction. */
  heroesLeftBy(this: Game, m: Monster, q: Pt): Character[] {
    const reacted = this.s.combat?.reacted ?? [];
    return this.consciousChars().filter((c) => !reacted.includes(c.id) && !this.incapacitated(c) && this.mdist(m, c) <= 1 && distToFootprint(q, this.tilesOf(m), c) > 1 && this.heroSees(c, m));
  }

  /** Whether the hero strikes, lets the enemy go, or their player is asked. Nobody waits for a player who is away. */
  opportunityChoice(this: Game, c: Character): OpportunityMode {
    const mode = OPPORTUNITY_MODES.includes(c.opportunity) ? c.opportunity : 'ask';
    if (mode !== 'ask') return mode;
    return this.interactiveReactions && this.player(c.ownerId)?.connected ? 'ask' : 'always';
  }

  heroOpportunity(this: Game, c: Character, m: Monster, plan: MonsterPlan) {
    const combat = this.s.combat!;
    (combat.reacted ??= []).push(c.id);
    plan.struckBy.push(c.name);
    this.strike(c, m, { reaction: true });
  }

  // ------------------------------------------------------- monster actions

  /** Dice of damage, or a plain number for the weakest creatures. */
  rollDmg(this: Game, dice: string, crit = false): number {
    return /^\d+$/.test(dice) ? Number(dice) : roll(dice, this.rng, crit).total;
  }

  /** Has this limited attack or spell any uses left in this fight? */
  usable(this: Game, m: Monster, a: { name: string; perDay?: number }) {
    return !a.perDay || (m.used?.[a.name] ?? 0) < a.perDay;
  }

  /** Is this special available: recharged, not used up, not on cooldown? */
  ready(this: Game, m: Monster, sp: MonsterSpecial) {
    return !m.spent?.includes(sp.name) && this.usable(m, sp) && !(sp.cooldown && m.legCooldown?.includes(sp.name));
  }

  spend(this: Game, m: Monster, a: { name: string; perDay?: number; recharge?: number }) {
    if (a.recharge) (m.spent ??= []).push(a.name);
    if (a.perDay) (m.used ??= {})[a.name] = (m.used[a.name] ?? 0) + 1;
  }

  /** What begins with a monster's turn: its reaction and legendary actions return, it regenerates, spent breath may recharge. */
  monsterTurnStart(this: Game, m: Monster) {
    const def = MONSTERS[m.defId];
    this.acting = m.id;
    m.movedFt = 0;
    if (this.s.combat) this.s.combat.once = [];
    // Holy Nimbus: enemies that start their turn in the paladin's aura burn.
    for (const p of this.party()) {
      if (!m.alive || !p.conditions.includes('holy nimbus') || !this.conscious(p) || this.mdist(m, p) > (this.feat(p, 'aura_expansion') ? 6 : 2)) continue;
      const res = this.damageMonster(m, Math.max(1, this.mod(p, 'cha') + p.profBonus), 'radiant');
      this.log('roll', this.t`${m.name} burns in ${p.name}'s holy nimbus for ${res.dealt} ${this.n('radiant damage')}.${res.note}`);
    }
    if (!m.alive) return;
    if (def.legendary) { m.legLeft = def.legendary.uses; m.legCooldown = []; }
    for (const c of this.party()) this.endEffects(c, (e) => e.sourceId === m.id && e.ends === 'source_start');
    const regen = def.flags?.regeneration;
    if (regen && m.hp < m.maxHp) {
      if (m.noRegen) this.log('roll', this.t`${m.name}'s wounds do not close this turn.`);
      else {
        const healed = Math.min(regen.amount, m.maxHp - m.hp);
        m.hp += healed;
        this.log('roll', this.t`${m.name} regenerates ${healed} HP.`);
      }
    }
    m.noRegen = false;
    for (const sp of def.specials ?? []) {
      if (!sp.recharge || !m.spent?.includes(sp.name)) continue;
      const r = rollDie(6, this.rng);
      if (r >= sp.recharge) {
        m.spent = m.spent.filter((x) => x !== sp.name);
        this.log('roll', this.t`${m.name} gathers itself: ${this.n(sp.name)} is ready again.`);
      }
    }
  }

  /** What ends with a monster's turn: a burning aura sears those next to it, and short effects it caused run out. */
  monsterTurnEnd(this: Game, m: Monster) {
    const def = MONSTERS[m.defId];
    if (m.alive && this.s.phase === 'combat') {
      const aura = def.flags?.aura;
      if (aura) {
        for (const c of this.consciousChars()) {
          if (this.mdist(m, c) * 5 > aura.size) continue;
          const res = this.hurtHero(c, [{ amount: this.rollDmg(aura.dice), type: aura.type }]);
          this.log('roll', this.t`${c.name} is seared by the aura around ${m.name}: ${this.dmgText(res.parts)}.` + (res.down ? ` ${this.t`${c.name} falls unconscious!`}` : ''));
        }
      }
      // Conditions heroes put on it: a save may end them, and the short ones run out.
      for (const e of [...(m.effects ?? [])]) {
        if (!m.effects?.includes(e)) continue;
        if (e.save && this.monsterSave(m, e.save.ability, e.save.dc, this.n(e.condition))) { this.liftMonster(m, (x) => x === e); continue; }
        if (e.turns !== undefined && --e.turns <= 0) this.liftMonster(m, (x) => x === e);
      }
      // "Until the end of its next turn": effects it caused on this very turn stay for one more.
      for (const c of this.party()) {
        const fresh = (c.effects ?? []).filter((e) => e.sourceId === m.id && e.ends === 'source_end' && e.skip);
        this.endEffects(c, (e) => e.sourceId === m.id && e.ends === 'source_end' && !e.skip);
        for (const e of fresh) e.skip = false;
      }
    }
    this.acting = null;
  }

  /** The centre of the space a monster fills, in tiles. */
  mcentre(this: Game, m: Monster): Pt {
    const half = (this.tilesOf(m) - 1) / 2;
    return { x: m.x + half, y: m.y + half };
  }

  /**
   * The heroes a special would catch from where the monster stands. An area is aimed to
   * catch as many as it can, with the preferred target among them if possible.
   */
  specialTargets(this: Game, m: Monster, sp: MonsterSpecial, prefer?: Character): Character[] {
    const heroes = this.consciousChars().filter((c) => !m.shrugged?.includes(`${sp.name}:${c.id}`));
    const sees = (c: Character) => this.los(this.mpoint(m, c), c);
    const held = (c: Character) => (c.effects ?? []).some((e) => e.sourceId === m.id && (e.condition === 'grappled' || e.also === 'grappled'));
    const fits = (c: Character) => (sp.needs === 'grappled' ? held(c) : sp.needs === 'prone' ? c.conditions.includes('prone') : true);
    if (!sp.area) {
      const inRange = heroes.filter((c) => fits(c) && this.mdist(m, c) * 5 <= Math.max(5, sp.range ?? 5) && sees(c));
      if (!inRange.length) return [];
      // Not twice on someone who already suffers from it.
      const fresh = inRange.filter((c) => !sp.rider?.condition || !(c.effects ?? []).some((e) => e.sourceId === m.id && e.source === sp.name));
      const pool = fresh.length ? fresh : sp.damage.length ? inRange : [];
      if (!pool.length) return [];
      return [prefer && pool.includes(prefer) ? prefer : pool.sort((a, b) => this.mdist(m, a) - this.mdist(m, b))[0]];
    }
    const area = sp.area;
    if (area.shape === 'emanation') return heroes.filter((c) => this.mdist(m, c) * 5 <= area.size && sees(c));
    const origin = this.mcentre(m);
    let best: Character[] = [];
    for (const aim of heroes) {
      const reach = area.shape === 'sphere' ? area.range ?? 60 : area.size;
      if (this.mdist(m, aim) * 5 > reach || !sees(aim)) continue;
      const caught = heroes.filter((c) => inArea(area, origin, aim, c) && (area.shape === 'sphere' ? this.los(aim, c) || c === aim : this.mdist(m, c) * 5 <= area.size && sees(c)));
      if (caught.length > best.length || (caught.length === best.length && prefer && caught.includes(prefer) && !best.includes(prefer))) best = caught;
    }
    return best;
  }

  /** A stand-in attack that makes the movement planner walk a special into range. */
  aimFor(this: Game, sp: MonsterSpecial): MonsterAttack {
    const range = sp.area ? (sp.area.shape === 'sphere' ? sp.area.range ?? 60 : Math.max(5, sp.area.size - 5)) : Math.max(5, sp.range ?? 5);
    return { name: sp.name, toHit: 0, damage: '1d4', damageType: 'force', range, ranged: range > 10 };
  }

  /**
   * What a monster does with its action. The Dungeon Master may name an attack, a special
   * or "Multiattack"; otherwise a breath weapon is used as soon as it is back, other specials
   * when they catch enough heroes, and a creature with Multiattack uses it.
   */
  chooseAction(this: Game, m: Monster, def: MonsterDef, wanted: string, target: Character, reachable: boolean, backOff: boolean): { name: string; rep?: MonsterAttack } {
    const w = wanted.trim().toLowerCase();
    const melee = def.attacks.find((a) => !a.ranged && this.usable(m, a));
    const rangedAtk = def.attacks.find((a) => a.ranged && this.usable(m, a));
    const specials = (def.specials ?? []).filter((s) => s.slot === 'action' && this.ready(m, s));
    const multiRep = () => {
      const names = [...(def.multi?.fixed ?? []), ...(def.multi?.options?.[0] ?? [])].map(([n]) => n);
      const steps = def.attacks.filter((a) => names.includes(a.name) && this.usable(m, a));
      const near = steps.find((a) => !a.ranged), far = steps.find((a) => a.ranged);
      if (backOff && far) return far;
      return (reachable || !far ? near : far) ?? near ?? far ?? melee ?? rangedAtk;
    };
    if (w) {
      const sp = specials.find((s) => s.name.toLowerCase() === w);
      if (sp) return { name: sp.name, rep: this.aimFor(sp) };
      if (w === 'multiattack' && def.multi) return { name: 'Multiattack', rep: multiRep() };
      const named = def.attacks.filter((a) => a.name.toLowerCase() === w && this.usable(m, a));
      if (named.length) return { name: named[0].name, rep: named.find((a) => !a.ranged && reachable) ?? named.find((a) => a.ranged) ?? named[0] };
    }
    for (const sp of specials) {
      if (sp.needs && !this.specialTargets(m, sp, target).length) continue;
      if (sp.recharge) return { name: sp.name, rep: this.aimFor(sp) };
      const caught = this.specialTargets(m, sp, target).length;
      if (caught >= 2 || (caught === 1 && this.rng() < 0.35)) return { name: sp.name, rep: this.aimFor(sp) };
    }
    if (def.multi) {
      // Now and then the one attack that cripples (a ghoul's paralysing claw) instead of the usual flurry.
      const flurry = [...def.multi.fixed, ...(def.multi.options ?? []).flat()].map(([n]) => n);
      const trick = def.attacks.find((a) => !a.ranged && a.rider?.condition && !flurry.includes(a.name) && this.usable(m, a) && !target.conditions.includes(a.rider.condition));
      if (trick && reachable && this.rng() < 0.3) return { name: trick.name, rep: trick };
      return { name: 'Multiattack', rep: multiRep() };
    }
    let chosen = melee && (reachable || !rangedAtk) ? melee : rangedAtk ?? melee;
    if (backOff && rangedAtk) chosen = rangedAtk;
    return { name: chosen?.name ?? '', rep: chosen };
  }

  /** The steps of a multiattack: the fixed ones, plus one of the alternatives the stat block offers. */
  multiSteps(this: Game, m: Monster, def: MonsterDef, prefer?: Character): string[] {
    const multi = def.multi!;
    const can = (name: string) => {
      const sp = (def.specials ?? []).find((s) => s.name === name);
      if (sp) return this.ready(m, sp) && this.specialTargets(m, sp, prefer).length > 0;
      return def.attacks.some((a) => a.name === name && this.usable(m, a));
    };
    const steps = [...multi.fixed];
    const options = (multi.options ?? []).filter((o) => o.every(([name]) => can(name)));
    if (options.length) {
      // A special that is ready beats another swing; between plain attacks, the first that can reach.
      const special = options.find((o) => o.some(([name]) => (def.specials ?? []).some((s) => s.name === name) || def.attacks.some((a) => a.name === name && a.spell)));
      const target = prefer ?? this.consciousChars()[0];
      const reaches = options.find((o) => o.every(([name]) => def.attacks.some((a) => a.name === name && target && this.mdist(m, target) * 5 <= (a.ranged ? a.longRange ?? a.range : a.range))));
      steps.push(...(special && this.rng() < 0.5 ? special : reaches ?? options[0]));
    }
    return steps.flatMap(([name, count]) => Array.from({ length: Math.max(1, Math.min(6, count)) }, () => name));
  }

  /** Everything a monster does after moving: its action (one attack, a multiattack or a special), then a bonus action if it has one to use. */
  monsterActs(this: Game, m: Monster, plan: MonsterPlan): Partial<MonsterActResult> {
    const def = MONSTERS[m.defId];
    const prefer = () => this.party().find((c) => c.id === plan.targetId && this.conscious(c));
    const names = plan.attack === 'Multiattack' && def.multi ? this.multiSteps(m, def, prefer()) : [plan.attack];
    const attacks: NonNullable<MonsterActResult['attack']>[] = [];
    const specials: string[] = [];
    const notes: string[] = [];
    for (const name of names) {
      if (!m.alive || this.s.phase !== 'combat' || !this.consciousChars().length) break;
      const r = this.monsterUse(m, def, name, plan);
      if (r.attack) attacks.push(r.attack);
      if (r.special) specials.push(r.special);
      if (r.note) notes.push(r.note);
      if (r.stop) break;
    }
    for (const sp of (def.specials ?? []).filter((s) => s.slot === 'bonus')) {
      if (!m.alive || this.s.phase !== 'combat' || !this.ready(m, sp)) continue;
      const caught = this.specialTargets(m, sp, prefer());
      if (caught.length) specials.push(this.resolveSpecial(m, sp, caught));
    }
    return {
      ...(attacks.length ? { attack: attacks[0] } : {}),
      ...(attacks.length > 1 ? { attacks } : {}),
      ...(specials.length ? { specials } : {}),
      ...(notes.length && !attacks.length && !specials.length ? { note: notes.join('; ') } : {}),
    };
  }

  /** One step of a monster's action by name: a special if it is ready and catches someone, otherwise an attack. */
  monsterUse(this: Game, m: Monster, def: MonsterDef, name: string, plan: MonsterPlan): { attack?: NonNullable<MonsterActResult['attack']>; special?: string; note?: string; stop?: boolean } {
    let target = this.party().find((c) => c.id === plan.targetId && this.conscious(c));
    const sp = (def.specials ?? []).find((s) => s.name === name && s.slot !== 'aura' && s.slot !== 'death');
    if (sp && this.ready(m, sp)) {
      const caught = this.specialTargets(m, sp, target);
      if (caught.length) return { special: this.resolveSpecial(m, sp, caught) };
    }
    const all = def.attacks.filter((a) => this.usable(m, a));
    const named = all.filter((a) => a.name === name);
    const melee = named.find((a) => !a.ranged) ?? all.find((a) => !a.ranged && !a.spell) ?? all.find((a) => !a.ranged);
    const rangedAtk = named.find((a) => a.ranged) ?? all.find((a) => a.ranged && !a.spell) ?? all.find((a) => a.ranged);
    let chosen = named[0] ?? melee ?? rangedAtk;
    if (!chosen) return { note: sp ? `nobody in reach of ${sp.name}` : `${m.name} has no attack to make`, stop: true };
    const byDist = (a: Character, b: Character) => this.mdist(m, a) - this.mdist(m, b);
    target ??= this.consciousChars().sort(byDist)[0];
    if (!target) return { note: 'its target is down', stop: true };
    const backOff = plan.tactic === 'retreat' || plan.tactic === 'disengage';
    const inReach = (t: Character, a: MonsterAttack) => this.mdist(m, t) * 5 <= (a.ranged ? a.longRange ?? a.range : a.range) && this.los(this.mpoint(m, t), t);
    const dist = this.mdist(m, target) * 5;
    if (!chosen.ranged && dist > chosen.range && rangedAtk && this.los(this.mpoint(m, target), target)) chosen = rangedAtk;
    if (chosen.ranged && dist <= 5 && melee && !backOff) chosen = melee;
    if (!inReach(target, chosen)) {
      // The one it went for is out of reach or already down; someone else may not be.
      const pick = chosen;
      const other = this.consciousChars().filter((c) => inReach(c, pick)).sort(byDist)[0];
      if (!other) {
        this.log('roll', plan.done ? this.t`${m.name} moves but cannot reach ${target.name}.` : this.t`${m.name} cannot reach ${target.name}.`);
        return { note: `could not reach ${target.name}`, stop: true };
      }
      target = other;
    }
    this.spend(m, chosen);
    if (chosen.spell) this.log('roll', this.t`${m.name} casts ${this.n(chosen.name)}.`);
    let last: NonNullable<MonsterActResult['attack']> | undefined;
    for (let i = 0; i < (chosen.count ?? 1); i++) {
      if (!m.alive) break;
      if (!this.conscious(target)) {
        const pick = chosen;
        const other = this.consciousChars().filter((c) => inReach(c, pick)).sort(byDist)[0];
        if (!other) break;
        target = other;
      }
      last = this.monsterStrike(m, target, chosen);
    }
    return { attack: last };
  }

  /**
   * A breath weapon, a gaze, a stench, a spell: every hero caught makes the saving throw.
   * Damage is rolled once for all. Returns a line for the Dungeon Master.
   */
  resolveSpecial(this: Game, m: Monster, sp: MonsterSpecial, targets: Character[]): string {
    this.spend(m, sp);
    if (sp.cooldown) (m.legCooldown ??= []).push(sp.name);
    if (sp.spell && this.counter(m, this.n(sp.name))) return `${sp.name} was countered`;
    const rolled = sp.damage.map((d) => ({ type: d.type, amount: this.rollDmg(d.dice) }));
    const label = this.n(sp.name);
    const origin = this.mcentre(m);
    const aim = targets[0] ? { x: targets[0].x, y: targets[0].y } : origin;
    const shape = sp.area?.shape === 'emanation' ? 'sphere' : sp.area?.shape;
    const area: Partial<Pick<LogEntry, 'area'>> = sp.area && shape ? { area: {
      shape, x: shape === 'sphere' && sp.area.shape !== 'emanation' ? aim.x : origin.x, y: shape === 'sphere' && sp.area.shape !== 'emanation' ? aim.y : origin.y,
      ax: aim.x, ay: aim.y, size: sp.area.size, ...(sp.area.width ? { width: sp.area.width } : {}), ...(sp.damage[0] ? { type: sp.damage[0].type } : {}),
    } } : {};
    this.log('roll', sp.slot === 'death' ? this.t`${m.name} bursts apart: ${label}!` : sp.spell ? this.t`${m.name} casts ${label}!` : this.t`${m.name} uses ${label}!`, area);
    const out: string[] = [];
    for (const c of targets) {
      if (!this.conscious(c)) continue;
      const ok = this.heroSave(c, sp.save, sp.dc, label, sp.rider?.condition);
      let dealt = 0, down = false;
      // Evasion: nothing on a successful Dexterity save for half, and only half on a failure.
      const evades = sp.save === 'dex' && !!sp.half && this.feat(c, 'evasion') && !this.incapacitated(c);
      const halved = ok || evades;
      if (rolled.length && (!ok || sp.half) && !(ok && evades)) {
        const res = this.hurtHero(c, rolled.map((p) => ({ type: p.type, amount: halved ? Math.floor(p.amount / 2) : p.amount })));
        dealt = res.total; down = res.down;
        this.log('roll', (halved ? this.t`${c.name} takes half: ${this.dmgText(res.parts)}.` : this.t`${c.name} takes ${this.dmgText(res.parts)}.`) + (res.resisted ? ` ${this.t`(resisted, halved)`}` : '') + (down ? ` ${this.t`${c.name} falls unconscious!`}` : ''));
      }
      let condition: string | null = null;
      if (!ok && sp.rider && this.conscious(c)) condition = this.applyRider(c, { ...sp.rider, save: undefined }, m, sp.name, { ability: sp.save, dc: sp.dc });
      if (ok && sp.slot === 'aura') (m.shrugged ??= []).push(`${sp.name}:${c.id}`);
      out.push(`${c.name} ${ok ? 'saved' : 'failed'}${dealt ? `, ${dealt} damage (HP ${c.hp}/${c.maxHp})` : ''}${condition ? `, now ${condition}` : ''}${down ? ', down' : ''}`);
    }
    return `${sp.name} (${sp.save.toUpperCase()} save DC ${sp.dc}): ${out.join('; ') || 'nobody caught'}`;
  }

  /**
   * After a hero's turn, each legendary creature may spend one of its legendary actions:
   * an extra attack, a short move and a strike, a spell. They come back at the start of
   * its own turn. The engine picks one that can reach someone.
   */
  legendaryActions(this: Game) {
    for (const m of this.s.monsters) {
      if (this.mHelpless(m)) continue;
      if (this.s.phase !== 'combat' || !this.consciousChars().length) return;
      const def = MONSTERS[m.defId];
      if (!m.alive || !def.legendary) continue;
      const left = m.legLeft ?? def.legendary.uses;
      if (left <= 0) continue;
      const viable = def.legendary.options.map((o) => ({ o, run: this.legendaryPlan(m, def, o) })).filter((x) => x.run);
      if (!viable.length) continue;
      const pick = viable[Math.floor(this.rng() * viable.length)];
      m.legLeft = left - 1;
      if (pick.o.cooldown) (m.legCooldown ??= []).push(pick.o.name);
      this.log('roll', this.t`Legendary action: ${m.name} uses ${this.n(pick.o.name)}.`);
      pick.run!();
      this.settleDeaths();
    }
  }

  /** How a legendary option would play out right now, or null when it has nobody to reach. */
  legendaryPlan(this: Game, m: Monster, def: MonsterDef, o: LegendaryOption): (() => void) | null {
    if (o.cooldown && m.legCooldown?.includes(o.name)) return null;
    const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const sp = (def.specials ?? []).find((s) => (o.use && s.name === o.use) || (o.spell && s.spell && slugOf(s.name) === o.spell));
    if (sp) {
      if (!this.ready(m, sp)) return null;
      const caught = this.specialTargets(m, sp);
      return caught.length ? () => { this.resolveSpecial(m, sp, caught); } : null;
    }
    const atk = def.attacks.find((a) => (o.use && a.name === o.use && !a.ranged) || (o.spell && a.spell && slugOf(a.name) === o.spell)) ?? def.attacks.find((a) => o.use && a.name === o.use);
    if (!atk || !this.usable(m, atk)) return null;
    const heroes = this.consciousChars();
    const inReach = (t: Character) => this.mdist(m, t) * 5 <= (atk.ranged ? atk.longRange ?? atk.range : atk.range) && this.los(this.mpoint(m, t), t);
    const strike = (t: Character) => {
      this.spend(m, atk);
      for (let i = 0; i < (atk.count ?? 1) && this.conscious(t); i++) this.monsterStrike(m, t, atk);
    };
    const near = heroes.filter(inReach).sort((a, b) => a.hp - b.hp)[0];
    if (near) return () => strike(near);
    if (!o.move || atk.ranged) return null;
    // A short move first. Legendary movement is not stopped for opportunity attacks.
    const size = this.tilesOf(m);
    const reach = Math.max(1, Math.floor(atk.range / 5));
    const budget = Math.floor(def.speed / 5 / (o.move === 'half' ? 2 : 1));
    for (const t of [...heroes].sort((a, b) => this.mdist(m, a) - this.mdist(m, b))) {
      const path = this.bfs(m, (p) => distToFootprint(p, size, t) <= reach && !this.monsterBlocked(p, m), (p) => !this.monsterBlocked(p, m));
      if (!path || this.pathCost(path) > budget) continue;
      return () => {
        const end = path[path.length - 1];
        if (end) { m.x = end.x; m.y = end.y; this.moves.push({ id: m.id, path }); }
        strike(t);
      };
    }
    return null;
  }

  /** What follows from monsters dying: their grip and their spells let go, and some burst. */
  settleDeaths(this: Game) {
    while (this.fallen.length) {
      const m = this.s.monsters.find((x) => x.id === this.fallen[0]);
      this.fallen.shift();
      if (!m) continue;
      for (const c of this.party()) this.endEffects(c, (e) => e.sourceId === m.id && (['escape', 'source_start', 'source_end'].includes(e.ends) || e.condition === 'charmed' || e.condition === 'frightened'));
      if (this.s.phase !== 'combat') continue;
      for (const sp of (MONSTERS[m.defId].specials ?? []).filter((s) => s.slot === 'death')) {
        const caught = this.consciousChars().filter((c) => this.mdist(m, c) * 5 <= (sp.area?.size ?? 5));
        if (caught.length) this.resolveSpecial(m, sp, caught);
      }
    }
  }

  /** What the players see a creature can do beyond its plain attacks. */
  notable(this: Game, def: MonsterDef): string[] {
    const f = def.flags ?? {};
    const names = [
      def.multi ? 'Multiattack' : '',
      ...(def.specials ?? []).filter((s) => !s.spell).map((s) => s.name),
      def.specials?.some((s) => s.spell) || def.attacks.some((a) => a.spell) ? 'Spellcasting' : '',
      f.regeneration ? 'Regeneration' : '', f.packTactics ? 'Pack Tactics' : '', f.magicResistance ? 'Magic Resistance' : '', f.legendaryResistance ? 'Legendary Resistance' : '',
      f.undeadFortitude ? 'Undead Fortitude' : '', f.parry ? 'Parry' : '', f.flyby ? 'Flyby' : '', f.aura ? 'Fire Aura' : '', def.legendary ? 'Legendary actions' : '',
    ].filter(Boolean);
    return [...new Set(names)].map((x) => this.n(x));
  }
}
