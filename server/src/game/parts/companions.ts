// Companions: people of the story who travel and fight with the party.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { heroLook } from '../../../../shared/heroLook';

import { BAG_SIZE, MAX_COMPANIONS, SLOT_IDS, type Character, type CombatState, type ItemDef, type ItemInstance, type SlotId } from '../../../../shared/types';
import { MONSTERS } from '../../data/monsters';
import { tr } from '../../../../shared/i18n';

import { cheb } from '../../../../shared/battlemap';
import { companionFigureSubject } from '../pictures';
import { COMPANION_TEMPLATES, COMPANION_TEMPLATE_IDS, companionTemplate, parseStance } from '../../../../shared/companions';

import { GameError, cleanName, sameName, Monster, Pt, type Game } from '../engine';

export class CompanionsPart {
  // ------------------------------------------------------------- companions

  /** A companion by id or name. */
  companionNamed(this: Game, ref: string): Character | null {
    const k = String(ref ?? '').trim().toLocaleLowerCase();
    if (!k) return null;
    return this.s.companions.find((c) => c.id === k || c.name.toLocaleLowerCase() === k)
      ?? this.s.companions.find((c) => c.name.toLocaleLowerCase().split(/\s+/).includes(k)) ?? null;
  }

  /** The stat block names a companion can be asked for by, German included. */
  templateNames(this: Game): Record<string, string[]> {
    return Object.fromEntries(COMPANION_TEMPLATES.map((t) => [t.id, [MONSTERS[t.id]?.name ?? t.id, tr('de', MONSTERS[t.id]?.name ?? t.id)]]));
  }

  /**
   * The Dungeon Master's companion tool: someone of the story joins the party, leaves it, or changes how they help.
   * Every argument is a plain string the engine checks.
   */
  companionTool(this: Game, input: { action?: string; name?: string; role?: string; stats?: string; stance?: string; gear?: string }) {
    const action = String(input.action ?? '').trim().toLowerCase();
    if (action === 'join') return this.addCompanion(input);
    if (action === 'leave') return this.dismissCompanion(String(input.name ?? ''));
    if (action === 'update') return this.updateCompanion(input);
    throw new GameError('action must be "join", "leave" or "update".');
  }

  addCompanion(this: Game, input: { name?: string; role?: string; stats?: string; stance?: string; gear?: string }) {
    const s = this.s;
    if (s.phase === 'lobby' || !s.world) throw new GameError(this.t`The adventure has not started`);
    const name = cleanName(input.name).slice(0, 40);
    if (!name) throw new GameError(this.t`A companion needs a name`);
    if (this.companionNamed(name)) return { ...this.updateCompanion(input), note: `${name} already travels with the party; their entry was updated.` };
    if (s.characters.some((c) => sameName(c.name, name))) throw new GameError(`${name} is one of the heroes.`);
    if (s.companions.filter((c) => !c.dead).length >= MAX_COMPANIONS) throw new GameError(`The party already has ${MAX_COMPANIONS} companions. Let one leave first.`);
    const asked = String(input.stats ?? '').trim();
    const template = companionTemplate(asked || 'commoner', this.templateNames());
    if (!template) throw new GameError(`Unknown stat block "${asked}". Use one of: ${COMPANION_TEMPLATE_IDS.join(', ')}.`);
    const def = MONSTERS[template.id];
    const scores = def.scores ?? [10, 10, 10, 10, 10, 10];
    const role = String(input.role ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    // They are someone of the story: the party's memory knows them, and their portrait is theirs.
    const known = this.npcNamed(name);
    const npcId = known?.id ?? this.rememberNpc({ name, role }).id;
    const npc = this.s.memory.npcs.find((n) => n.id === npcId)!;
    npc.locationId = null;
    if (npc.disposition === 'wary' || npc.disposition === 'hostile') npc.disposition = 'neutral';
    const equipment = Object.fromEntries(SLOT_IDS.map((x) => [x, null])) as Record<SlotId, ItemInstance | null>;
    const bag: (ItemInstance | null)[] = Array(BAG_SIZE).fill(null);
    const c: Character = {
      id: this.uid('ally'), ownerId: '', name: npc.name.slice(0, 40), classId: 'fighter', className: this.n(def.name), gender: 'neutral', level: 1,
      abilities: { str: scores[0], dex: scores[1], con: scores[2], int: scores[3], wis: scores[4], cha: scores[5] },
      profBonus: 2, maxHp: def.hp, hp: def.hp, maxMana: 0, mana: 0, ac: def.ac, speed: def.speed, conditions: [], equipment, bag,
      x: 0, y: 0, deathSaves: { successes: 0, failures: 0 }, dead: false, hitDice: 1, abilityIds: [], spent: [], skills: [], xp: 0, features: [],
      speciesId: 'human', backgroundId: 'soldier', subclass: null, feats: [], expertise: [], resist: [],
      look: heroLook({ speciesId: 'human', gender: 'neutral', classId: 'fighter', name: npc.name }),
      appearance: npc.visual.description, backstory: '', pending: [], premadeId: null, light: null, opportunity: 'always', uses: {}, options: [], tempHp: 0, form: null, mark: null,
      companion: { npcId: npc.id, role: role || npc.role || this.n(def.name), template: template.id, kind: this.n(def.name), stance: parseStance(input.stance) ?? template.stance, baseAc: def.ac, joinedDay: this.day() },
    };
    const gear = this.companionGear(String(input.gear ?? ''), template.kit);
    gear.forEach((id, i) => {
      const item = this.newItem(id);
      const slot = i === 0 ? this.slotFor(this.def(id)) : null;
      if (slot && !c.equipment[slot]) c.equipment[slot] = item;
      else { const free = c.bag.indexOf(null); if (free >= 0) c.bag[free] = item; }
    });
    this.refreshCompanion(c);
    c.hp = c.maxHp;
    s.companions.push(c);
    this.log('system', this.t`${c.name} joins the party as a companion.`, { event: { type: 'companion' } });
    return this.companionReport(c);
  }

  /** Catalogue items for a new companion: "kit" for what the stat block carries, a comma list of ids, or nothing. */
  companionGear(this: Game, raw: string, kit: string[]): string[] {
    const k = raw.trim().toLowerCase();
    if (!k || k === 'none' || k === 'nothing') return [];
    if (k === 'kit' || k === 'own' || k === 'default') return kit;
    const out: string[] = [];
    for (const part of k.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) {
      if (part === 'kit') { out.push(...kit); continue; }
      const def = this.findItemDef(part);
      if (!def || def.story || def.value > 100) throw new GameError(`Unknown or too valuable item "${part}" for a companion's own gear. Use catalogue ids such as "spear", or "kit".`);
      out.push(def.id);
    }
    return out.slice(0, 4);
  }

  updateCompanion(this: Game, input: { name?: string; role?: string; stats?: string; stance?: string }) {
    const c = this.companionNamed(String(input.name ?? ''));
    if (!c) throw new GameError(`${input.name} is not a companion of the party. Companions: ${this.s.companions.map((x) => x.name).join(', ') || 'none'}.`);
    const info = c.companion!;
    const role = String(input.role ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (role) info.role = role;
    const stance = parseStance(input.stance);
    if (String(input.stance ?? '').trim() && !stance) throw new GameError('stance must be "fight", "guard" or "back".');
    if (stance) info.stance = stance;
    const asked = String(input.stats ?? '').trim();
    if (asked) {
      const template = companionTemplate(asked, this.templateNames());
      if (!template) throw new GameError(`Unknown stat block "${asked}". Use one of: ${COMPANION_TEMPLATE_IDS.join(', ')}.`);
      if (template.id !== info.template) {
        const def = MONSTERS[template.id], scores = def.scores ?? [10, 10, 10, 10, 10, 10];
        const hurt = c.maxHp - c.hp;
        info.template = template.id; info.kind = this.n(def.name); info.baseAc = def.ac;
        c.className = info.kind;
        c.abilities = { str: scores[0], dex: scores[1], con: scores[2], int: scores[3], wis: scores[4], cha: scores[5] };
        c.maxHp = def.hp;
        if (!c.dead) c.hp = Math.max(c.hp > 0 ? 1 : 0, def.hp - hurt);
        this.refreshCompanion(c);
      }
    }
    return this.companionReport(c);
  }

  /** A companion parts from the party. What they carry goes with them, except quest items, which stay with a hero. */
  dismissCompanion(this: Game, ref: string) {
    const c = this.companionNamed(ref);
    if (!c) throw new GameError(`${ref} is not a companion of the party. Companions: ${this.s.companions.map((x) => x.name).join(', ') || 'none'}.`);
    if (this.s.phase === 'combat' && !c.dead) throw new GameError(this.t`${c.name} cannot leave in the middle of a fight`);
    const kept = this.handBack(c, (def) => !!def.story?.quest || c.dead);
    this.s.companions = this.s.companions.filter((x) => x !== c);
    const npc = this.s.memory.npcs.find((n) => n.id === c.companion?.npcId);
    if (npc && !c.dead) npc.locationId = this.s.world?.placeId ?? null;
    this.log('system', c.dead ? this.t`The party lays ${c.name} to rest.` : this.t`${c.name} leaves the party.`, { event: { type: 'companion' } });
    return { left: c.name, ...(kept.length ? { handed_to_heroes: kept } : {}) };
  }

  /** Give what a companion carries back to the heroes, as far as there is room. Returns what went over. */
  handBack(this: Game, c: Character, which: (def: ItemDef) => boolean): string[] {
    const out: string[] = [];
    for (const { item, loc } of this.carried(c)) {
      const def = this.def(item.defId);
      if (!which(def)) continue;
      const taker = this.s.characters.find((h) => !h.dead && this.addToBag(h, item.defId, item.qty));
      if (!taker) continue;
      this.setLoc(c, loc, null);
      out.push(`${this.countOf(def, item.qty)} (${taker.name})`);
    }
    return out;
  }

  /** What the Dungeon Master is told about a companion after a change. */
  companionReport(this: Game, c: Character) {
    const w = this.weaponOf(c);
    return {
      companion: c.name, id: c.id, stats: c.companion!.template, role: c.companion!.role, stance: c.companion!.stance,
      hp: `${c.hp}/${c.maxHp}`, ac: c.ac, weapon: w ? w.name : 'none (unarmed)',
      note: 'They show in the party panel. In a fight the server plays their turns by their stance; you narrate them. Give and take their things with give_item and take_item using their id.',
    };
  }

  /** A companion's sheet follows from their stat block and what they hold: no class, no levels. */
  refreshCompanion(this: Game, c: Character) {
    this.applyBoosts(c);
    c.uses ??= {};
    c.options = [];
    c.tempHp ??= 0;
    c.form = null;
    c.mark ??= null;
    c.subclass = null;
    c.abilityIds = [];
    c.features = [];
    c.maxMana = 0;
    c.mana = 0;
    c.resist = [...new Set(this.worn(c).flatMap((d) => d.resist ?? []))];
    c.speed = (MONSTERS[c.companion!.template]?.speed ?? 30) + this.worn(c).reduce((n, d) => n + (d.speed ?? 0), 0);
    c.buffs ??= [];
    for (const b of this.buffsOf(c)) c.speed = (c.speed + (b.speed ?? 0)) * (b.speedMul ?? 1);
    c.ac = this.computeAc(c);
  }

  /**
   * Play a companion's turn. "fight" goes for the nearest enemy; "guard" strikes what comes within reach and steps
   * in when a hero is attacked; "back" stays out of harm's way and dodges when cornered.
   */
  companionAct(this: Game): { companion: string; did: string } | null {
    const cur = this.current();
    const combat = this.s.combat;
    if (!cur || cur.kind !== 'ally' || !combat || this.s.phase !== 'combat') return null;
    const c = this.char(cur.id);
    let did = 'waits';
    try {
      did = this.companionTurn(c, combat);
    } catch (err) {
      if (!(err instanceof GameError)) throw err;
    }
    // A blow on the way may have felled them or ended the fight; then the turn has already moved on.
    if (this.s.phase === 'combat' && this.current()?.id === c.id) {
      this.heroTurnEnd(c);
      this.legendaryActions();
      this.nextTurn();
    }
    return { companion: c.name, did };
  }

  companionTurn(this: Game, c: Character, combat: CombatState): string {
    const stance = c.companion?.stance ?? 'guard';
    const charmedBy = (m: Monster) => (c.effects ?? []).some((e) => e.condition === 'charmed' && e.sourceId === m.id);
    const foes = () => this.s.monsters.filter((m) => m.alive && !this.mHas(m, 'banished') && !charmedBy(m));
    // In the dark a companion hears the fight even when they cannot see it: a foe is a known target when they or a
    // friend sees it, or when it is close enough to hear. Unknown ones are still walked toward, never ignored.
    const known = (m: Monster, from: Pt = c) => this.heroSees(c, m) || this.mdist(m, from) <= 6 || this.party().some((h) => h !== c && this.conscious(h) && this.heroSees(h, m));
    const shot = this.weaponOf(c)?.weapon?.ranged;
    const reach = shot ? shot.normal : 5;
    const inReach = (m: Monster, from: Pt = c) => this.mdist(m, from) * 5 <= reach && this.los(from, this.mpoint(m, from));
    const still = () => this.s.phase === 'combat' && this.current()?.id === c.id && this.conscious(c);
    if (!foes().length) return 'no enemy left';
    if (stance === 'back') {
      if (this.s.monsters.some((m) => m.alive && this.mdist(m, c) <= 1)) {
        combat.actionUsed = true;
        c.conditions.push('dodging');
        this.log('roll', this.t`${c.name} keeps their head down and dodges.`);
        return 'dodges';
      }
      const spot = this.saferSpot(c);
      if (spot) this.moveChar(c, spot.x, spot.y);
      if (still()) this.log('system', this.t`${c.name} stays back, out of harm's way.`);
      return 'keeps back';
    }
    let targets = foes().filter((m) => inReach(m) && known(m));
    if (!targets.length) {
      // A guard only steps in for a hero under attack; a fighter goes for whoever is closest.
      const goal = stance === 'fight' ? foes() : foes().filter((m) => this.party().some((h) => h !== c && this.conscious(h) && this.mdist(m, h) <= 1));
      if (goal.length && combat.movementLeft > 0) {
        const canEnter = (p: Pt) => !this.monsterAt(p.x, p.y) && !this.charAt(p.x, p.y, c.id);
        // In reach is not enough in the dark: a bow in range of a foe nobody sees or hears would wait there for ever, so
        // the walk goes on until the foe is also known (close enough to hear). PR 184 did this for blades only.
        const path = this.bfs(c, (p) => goal.some((m) => inReach(m, p) && known(m, p)) && (p.x === c.x && p.y === c.y || !this.charAt(p.x, p.y, c.id)), canEnter);
        const steps = path ? this.afford(path, combat.movementLeft).walked : [];
        // A guard does not leave the heroes' side for a fight further than one move away.
        if (steps.length && (stance === 'fight' || steps.length === path!.length)) {
          const end = steps[steps.length - 1];
          this.moveChar(c, end.x, end.y);
          if (!still()) return 'moved';
        }
      }
      targets = foes().filter((m) => inReach(m) && known(m));
    }
    if (!targets.length) {
      this.log('system', stance === 'guard' ? this.t`${c.name} stays by the heroes, on guard.` : this.t`${c.name} closes in.`);
      return stance === 'guard' ? 'guards' : 'closes in';
    }
    const m = [...targets].sort((a, b) => Number(this.heroSees(c, b)) - Number(this.heroSees(c, a)) || a.hp - b.hp || this.mdist(a, c) - this.mdist(b, c))[0];
    combat.actionUsed = true;
    combat.attacksLeft = 0;
    this.strike(c, m);
    this.checkCombatOver();
    return `attacks ${m.name}`;
  }

  /** The square within a move that lies furthest from every enemy, if it is further than where they stand. */
  saferSpot(this: Game, c: Character): Pt | null {
    const combat = this.s.combat;
    if (!combat || combat.movementLeft <= 0) return null;
    const foes = this.s.monsters.filter((m) => m.alive);
    const away = (p: Pt) => Math.min(...foes.map((m) => this.mdist(m, p)));
    let best: Pt | null = null, bestD = away(c);
    const r = combat.movementLeft;
    for (let y = c.y - r; y <= c.y + r; y++) for (let x = c.x - r; x <= c.x + r; x++) {
      if (!this.walkable(x, y) || this.monsterAt(x, y) || this.charAt(x, y, c.id)) continue;
      const d = away({ x, y });
      if (d > bestD || (best && d === bestD && cheb({ x, y }, c) < cheb(best, c))) { best = { x, y }; bestD = d; }
    }
    return best && (best.x !== c.x || best.y !== c.y) ? best : null;
  }

  /** Companions who fell for good are buried at a long rest; the heroes take what they carried. */
  buryCompanions(this: Game) {
    for (const c of this.s.companions.filter((x) => x.dead)) this.dismissCompanion(c.id);
  }

  /** A companion as players see them: with their portrait and painted battle figure, when there are those. */
  companionView(this: Game, c: Character): Character {
    const npc = this.s.memory.npcs.find((n) => n.id === c.companion?.npcId);
    const subject = npc ? companionFigureSubject(npc, c.companion!.template) : null;
    const figureId = subject ? this.pictures?.figure?.(subject) ?? null : null;
    return { ...c, companion: { ...c.companion!, portraitId: npc?.portraitId ?? null }, ...(figureId ? { figureId, figureFacing: 1 } : {}) };
  }
}
