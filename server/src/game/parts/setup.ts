// Setting up a table: players, seats, heroes and the start of an adventure.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { ITEMS } from '../../../../shared/content';
import { buildSheet, checkSpec } from '../../../../shared/build';
import { cleanTraits } from '../../../../shared/traits';
import { REF_ID } from '../../../../shared/accounts';
import { DEFAULT_PREMADE, PREMADE_BY_ID } from '../../../../shared/premades';
import { heroLook } from '../../../../shared/heroLook';
import { ABILITY_KEYS, BACKGROUNDS, SPECIES, loc } from '../../../../shared/rules';
import { BAG_SIZE, GENDERS, JOIN_ERRORS, SLOT_IDS, type Character, type ChatMessage, type CharacterSpec, type ClassId, type ItemDef, type ItemInstance, type PlayerInfo, type SlotId } from '../../../../shared/types';
import { CLASSES } from '../../data/classes';
import { roll } from '../dice';
import { campaignShelf } from '../../campaign/registry';
import { storyLedger } from '../../story/ledger';
import { nameSeedNote } from '../../data/nameSeeds';
import { generateWorld } from '../world';
import { emptyStats } from '../../../../shared/achievements';
import { makeFactions } from '../reputation';
import { newSeed } from '../../../../shared/start';

import { Game, GameError, JoinError, cleanName, sameName, MAX_CHAT } from '../engine';

export class SetupPart {
  // ------------------------------------------------------------ lobby/setup

  upsertPlayer(this: Game, id: string, name: string, connected: boolean) {
    const p = this.s.players.find((p) => p.id === id);
    if (p) { p.name = name || p.name; p.connected = connected; }
    else this.s.players.push({ id, name: name || 'Adventurer', connected });
    this.s.hostId ??= id;
  }

  player(this: Game, id: string) { return this.s.players.find((p) => p.id === id); }

  /**
   * Sit a player down, or let them back onto the seat they already have. `key` is the hash of
   * their secret token: the seat belongs to whoever first presented it.
   */
  seat(this: Game, id: string, key: string, rawName: string, code?: string) {
    const s = this.s;
    const name = cleanName(rawName);
    const clash = (n: string) => s.players.some((p) => p.id !== id && sameName(p.name, n));
    const mine = this.player(id);
    if (mine) {
      if (s.seats[id] && s.seats[id] !== key) throw new JoinError(JOIN_ERRORS.seatTaken);
      s.seats[id] = key;
      // Coming back never fails over a name: a taken or empty one just keeps the old name.
      if (name && !clash(name)) mine.name = name;
      mine.connected = true;
      return mine;
    }
    if (!name) throw new JoinError(JOIN_ERRORS.noName);
    // A solo table belongs to the one who opened it: nobody else sits down there, code or not.
    if (s.table.maxPlayers <= 1 && (s.hostId || s.players.length)) throw new JoinError(JOIN_ERRORS.soloClosed);
    if (s.table.code && String(code ?? '').trim().toUpperCase() !== s.table.code) throw new JoinError(JOIN_ERRORS.wrongCode);
    if (s.players.length >= s.table.maxPlayers) throw new JoinError(JOIN_ERRORS.full);
    if (clash(name)) throw new JoinError(JOIN_ERRORS.nameTaken);
    const p: PlayerInfo = { id, name, connected: true };
    s.players.push(p);
    s.seats[id] = key;
    if (!s.hostId || !this.player(s.hostId)) s.hostId = id;
    return p;
  }

  /** Take a player's seat away. Before the adventure their heroes go with them; later the host looks after them. */
  unseat(this: Game, id: string) {
    const s = this.s;
    const p = this.player(id);
    if (!p) return;
    s.players = s.players.filter((x) => x.id !== id);
    delete s.seats[id];
    delete s.rolled[id];
    s.ready = s.ready.filter((x) => x !== id);
    if (s.hostId === id) s.hostId = (s.players.find((x) => x.connected) ?? s.players[0])?.id ?? null;
    const heroes = s.characters.filter((c) => c.ownerId === id);
    if (s.phase === 'lobby') {
      s.characters = s.characters.filter((c) => c.ownerId !== id);
      return;
    }
    this.log('system', this.t`${p.name} has left the table.`);
    const host = s.hostId ? this.player(s.hostId) : undefined;
    if (host && heroes.length) {
      for (const c of heroes) c.ownerId = host.id;
      this.log('system', this.t`${host.name} now plays ${heroes.map((c) => c.name).join(', ')}.`);
    }
  }

  requireHost(this: Game, playerId: string) {
    if (this.s.hostId !== playerId) throw new GameError(this.t`Only the host can do that`);
  }

  kick(this: Game, playerId: string, targetId: string) {
    this.requireHost(playerId);
    if (targetId === playerId || !this.player(targetId)) throw new GameError(this.t`No such player at this table`);
    this.unseat(targetId);
  }

  makeHost(this: Game, playerId: string, targetId: string) {
    this.requireHost(playerId);
    const target = this.player(targetId);
    if (!target) throw new GameError(this.t`No such player at this table`);
    this.s.hostId = target.id;
    if (this.s.phase !== 'lobby') this.log('system', this.t`${target.name} is now the host of this table.`);
  }

  /** The host has gone: the player who has sat here longest and is still connected takes over. */
  handOverHost(this: Game): boolean {
    const s = this.s;
    const host = s.hostId ? this.player(s.hostId) : undefined;
    if (host?.connected) return false;
    const next = s.players.find((p) => p.connected);
    if (!next) return false;
    s.hostId = next.id;
    if (s.phase !== 'lobby') this.log('system', this.t`${next.name} is now the host of this table.`);
    return true;
  }

  /** Give the table an invite code, or open it to anyone who can reach the server. */
  setCode(this: Game, playerId: string, code: string | null) {
    this.requireHost(playerId);
    this.s.table.code = code;
  }

  setReady(this: Game, playerId: string, ready: boolean) {
    const s = this.s;
    if (s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    if (ready && !s.characters.some((c) => c.ownerId === playerId)) throw new GameError(this.t`Choose a hero before you say you are ready`);
    s.ready = s.ready.filter((x) => x !== playerId);
    if (ready) s.ready.push(playerId);
  }

  /** A player may act for their own heroes, and for those of a player who is away, so a dropped connection never stalls a fight. */
  mayControl(this: Game, playerId: string, c: Character): boolean {
    return c.ownerId === playerId || !this.player(c.ownerId)?.connected;
  }

  /** Table talk. `toId` makes it a whisper only that player and the sender get to see. */
  addChat(this: Game, fromId: string, raw: string, toId?: string): ChatMessage {
    const from = this.player(fromId);
    const text = String(raw ?? '').trim().slice(0, 500);
    if (!from || !text) throw new GameError(this.t`Nothing to say`);
    const to = toId ? this.player(toId) : undefined;
    if (toId && (!to || to.id === fromId)) throw new GameError(this.t`No such player at this table`);
    const msg: ChatMessage = { id: ++this.s.chatSeq, from: from.id, name: from.name, text, to: to?.id ?? null, toName: to?.name ?? null, at: Date.now() };
    this.s.chat.push(msg);
    if (this.s.chat.length > MAX_CHAT) this.s.chat.splice(0, this.s.chat.length - MAX_CHAT);
    return msg;
  }

  /** The table talk one player is allowed to read. */
  chatFor(this: Game, playerId: string): ChatMessage[] {
    return this.s.chat.filter((m) => !m.to || m.to === playerId || m.from === playerId);
  }

  /**
   * Hand a seat to another player id: a seat from before accounts becomes the seat of an account.
   * When that account already sits here, the old seat's heroes join it and the old seat goes.
   * Returns false when there is no such seat.
   */
  reassignPlayer(this: Game, from: string, to: string, name?: string): boolean {
    const s = this.s;
    const old = this.player(from);
    if (!old || from === to) return false;
    const already = this.player(to);
    if (already) s.players = s.players.filter((p) => p.id !== from);
    else { old.id = to; if (name) old.name = cleanName(name) || old.name; }
    // The old secret goes with the old id: the new owner proves the seat their own way when they sit down.
    delete s.seats[from];
    if (s.hostId === from) s.hostId = to;
    s.ready = [...new Set(s.ready.map((x) => (x === from ? to : x)))];
    if (s.rolled[from]) { s.rolled[to] ??= s.rolled[from]; delete s.rolled[from]; }
    for (const c of s.characters) if (c.ownerId === from) c.ownerId = to;
    for (const m of s.chat) {
      if (m.from === from) m.from = to;
      if (m.to === from) m.to = to;
    }
    return true;
  }

  /** An account got a new name: its seat follows, unless someone at the table already goes by it. */
  renamePlayer(this: Game, id: string, name: string): boolean {
    const p = this.player(id);
    const next = cleanName(name);
    if (!p || !next || p.name === next) return false;
    if (this.s.players.some((o) => o.id !== id && o.name.toLocaleLowerCase() === next.toLocaleLowerCase())) return false;
    p.name = next;
    return true;
  }

  setConnected(this: Game, id: string, connected: boolean) {
    const p = this.s.players.find((p) => p.id === id);
    if (p) p.connected = connected;
  }

  /** An item's definition: from the catalogue, or one the DM created for this table. */
  def(this: Game, defId: string): ItemDef {
    return ITEMS[defId] ?? this.s.items[defId];
  }

  newItem(this: Game, defId: string, qty = 1): ItemInstance {
    if (!this.def(defId)) throw new Error(`Unknown item ${defId}`);
    return { uid: this.uid('i'), defId, qty };
  }

  /** One click in the old lobby: the default premade hero of that class. */
  addCharacter(this: Game, playerId: string, classId: ClassId, name: string): Character {
    if (!CLASSES[classId]) throw new GameError(this.t`Unknown class`);
    const pre = PREMADE_BY_ID[DEFAULT_PREMADE[classId]];
    const own = String(name ?? '').trim();
    // A name of the player's own says nothing about gender, looks or history, so those stay open.
    if (own && own !== pre.spec.name) return this.createCharacter(playerId, { ...pre.spec, name: own, gender: 'neutral', look: undefined, appearance: '', backstory: '', premadeId: undefined });
    return this.addPremade(playerId, pre.id, '');
  }

  addPremade(this: Game, playerId: string, premadeId: string, name: string): Character {
    const pre = PREMADE_BY_ID[premadeId];
    if (!pre) throw new GameError(this.t`Unknown hero`);
    return this.createCharacter(playerId, { ...pre.spec, name: String(name ?? '').trim() || pre.spec.name, appearance: loc(pre.appearance, this.lang), backstory: loc(pre.bio, this.lang) });
  }

  /** Roll 4d6 and drop the lowest, six times. The creator only accepts these scores for the "roll" method. */
  rollAbilities(this: Game, playerId: string): number[] {
    if (this.s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    const scores = Array.from({ length: 6 }, () => {
      const dice = roll('4d6', this.rng).rolls.sort((a, b) => b - a);
      return dice[0] + dice[1] + dice[2];
    });
    this.s.rolled[playerId] = scores;
    return scores;
  }

  /** Build a hero from the choices made in the character creator, after checking every one of them. */
  createCharacter(this: Game, playerId: string, spec: CharacterSpec, templateId?: string): Character {
    if (this.s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    if (this.s.characters.length >= 4) throw new GameError(this.t`The party is full (4 heroes)`);
    if (!spec || typeof spec !== 'object') throw new GameError(this.t`Unknown hero`);
    const problems = checkSpec(spec, this.s.rolled[playerId]);
    if (problems.length) this.fail(problems[0].text);
    const sheet = buildSheet(spec)!;
    const cls = CLASSES[spec.classId], sp = SPECIES[spec.speciesId];
    const taken = new Set(this.s.characters.map((c) => c.name));
    const clean = String(spec.name ?? '').trim().slice(0, 20) || sp.names.find((n) => !taken.has(n)) || cls.name;
    const equipment = Object.fromEntries(SLOT_IDS.map((s) => [s, null])) as Record<SlotId, ItemInstance | null>;
    for (const [slot, id] of Object.entries(sheet.equipment)) equipment[slot as SlotId] = this.newItem(id);
    const bag: (ItemInstance | null)[] = Array(BAG_SIZE).fill(null);
    sheet.bag.slice(0, BAG_SIZE).forEach((b, i) => { bag[i] = this.newItem(b.id, b.qty); });
    const c: Character = {
      id: this.uid('pc'),
      ownerId: playerId,
      name: clean,
      classId: spec.classId,
      className: cls.name,
      level: 1,
      abilities: sheet.abilities,
      profBonus: 2,
      maxHp: sheet.maxHp,
      hp: sheet.maxHp,
      maxMana: sheet.maxMana,
      mana: sheet.maxMana,
      ac: sheet.ac,
      speed: sheet.speed,
      conditions: [],
      equipment,
      bag,
      x: 0,
      y: 0,
      deathSaves: { successes: 0, failures: 0 },
      dead: false,
      hitDice: 1,
      abilityIds: sheet.abilityIds,
      spent: [],
      skills: sheet.skills,
      xp: 0,
      features: sheet.features,
      speciesId: spec.speciesId,
      backgroundId: spec.backgroundId,
      gender: GENDERS.includes(spec.gender) ? spec.gender : 'neutral',
      subclass: null,
      feats: sheet.feats,
      expertise: sheet.expertise,
      resist: sheet.resist,
      look: heroLook({ speciesId: spec.speciesId, gender: GENDERS.includes(spec.gender) ? spec.gender : 'neutral', classId: spec.classId, name: clean, look: spec.look }),
      appearance: String(spec.appearance ?? '').trim().slice(0, 400),
      backstory: String(spec.backstory ?? '').trim().slice(0, 1200),
      ...(cleanTraits(spec.traits) ? { traits: cleanTraits(spec.traits)! } : {}),
      ...(typeof spec.refId === 'string' && REF_ID.test(spec.refId) ? { refId: spec.refId } : {}),
      pending: [],
      premadeId: spec.premadeId && PREMADE_BY_ID[spec.premadeId] ? spec.premadeId : null,
      templateId: templateId ?? null,
      light: null,
      opportunity: 'ask',
      uses: {},
      options: sheet.options ?? [],
      tempHp: 0,
      form: null,
      mark: null,
    };
    this.refresh(c);
    c.hp = c.maxHp;
    c.mana = c.maxMana;
    this.s.characters.push(c);
    (this.s.origins ??= {})[c.id] = { ...spec, name: clean, premadeId: undefined };
    this.s.ready = this.s.ready.filter((x) => x !== playerId);
    return c;
  }

  /**
   * A saved hero joins the party as a fresh level 1 copy, built and checked like any new hero. Rolled
   * scores were checked when the template was saved, so they count again here without a new roll.
   */
  addTemplate(this: Game, playerId: string, templateId: string, spec: CharacterSpec | null): Character {
    if (!spec) throw new GameError(this.t`Unknown hero`);
    if (this.s.characters.some((c) => c.ownerId === playerId && c.templateId === templateId)) throw new GameError(this.t`That hero is already in the party`);
    const before = this.s.rolled[playerId];
    if (spec.method === 'roll' && spec.base) this.s.rolled[playerId] = ABILITY_KEYS.map((k) => spec.base[k]);
    try {
      return this.createCharacter(playerId, { ...spec, premadeId: undefined }, templateId);
    } finally {
      if (before) this.s.rolled[playerId] = before; else delete this.s.rolled[playerId];
    }
  }

  /** The creator's choices behind a hero of this player, as they are now named and drawn: what a template keeps. */
  recipe(this: Game, playerId: string, characterId: string): CharacterSpec | null {
    const c = this.char(characterId);
    if (c.ownerId !== playerId) throw new GameError(this.t`That hero belongs to another player`);
    const origin = this.s.origins?.[characterId];
    if (!origin) return null;
    return { ...origin, name: c.name, gender: c.gender, look: c.look, appearance: c.appearance, backstory: c.backstory, ...(c.traits ? { traits: c.traits } : {}), ...(c.refId ? { refId: c.refId } : {}) };
  }

  removeCharacter(this: Game, playerId: string, characterId: string) {
    if (this.s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    const c = this.char(characterId);
    if (c.ownerId !== playerId) throw new GameError(this.t`That hero belongs to another player`);
    this.s.characters = this.s.characters.filter((x) => x.id !== characterId);
    if (this.s.origins) delete this.s.origins[characterId];
    this.s.ready = this.s.ready.filter((x) => x !== playerId);
  }

  /** `playerId` is who asked. Only the host may; without it (tests, scripts) nobody is checked. */
  start(this: Game, playerId?: string) {
    if (playerId !== undefined) this.requireHost(playerId);
    if (this.s.phase !== 'lobby') throw new GameError(this.t`The adventure has already begun`);
    if (!this.s.characters.length) throw new GameError(this.t`Add at least one hero first`);
    const s = this.s;
    // The room gives every table a seed to show and share; a bare engine (tests, scripts) builds one fixed world.
    // A campaign book that has since left the shelf: the table falls back to its own region.
    const pick = s.table.start.campaign;
    const digest = pick ? campaignShelf()?.book(pick.id)?.digest : null;
    // What earlier tables of this server drew is drawn last, so the opening quests differ from theirs.
    const used = pick && digest ? undefined : storyLedger()?.usedKit(s.room);
    const { world, memory, setting } = generateWorld({ ...s.table.start, seed: s.table.start.seed || 'HEARTH' }, this.lang, pick && digest ? { id: pick.id, digest } : undefined, used);
    s.world = world;
    s.memory = memory;
    s.setting = setting;
    if (!setting.campaign) {
      // Fresh candidate names for this table, other than names already used elsewhere, by a hero or in the opening cast.
      const taken = [...(storyLedger()?.summary(s.room).npcs ?? []), ...s.characters.map((c) => c.name), ...memory.npcs.map((n) => n.name)];
      const avoid = [storyLedger()?.note(s.room), nameSeedNote(this.lang, Math.random, taken)].filter(Boolean).join('\n');
      if (avoid) setting.avoid = avoid;
    }
    // A campaign book brings its own powers and people; the rolled guild, temple and watch would be inventions of ours.
    s.factions = setting.campaign ? [] : makeFactions(setting.seed, this.lang, setting.region === 'classic');
    s.achievements = [];
    s.stats = emptyStats();
    s.gold = s.characters.reduce((sum, c) => sum + 5 + (BACKGROUNDS[c.backgroundId]?.gold ?? 10), 0);
    // House rule: small parties get the Hearth's Blessing so solo play is survivable.
    const blessing = (4 - s.characters.length) * 4;
    if (blessing > 0) {
      for (const c of s.characters) { c.maxHp += blessing; c.hp = c.maxHp; }
      this.log('system', this.t`The Hearth's Blessing warms the party: +${blessing} maximum HP for each hero.`);
    }
    s.phase = 'explore';
    s.combat = null;
    s.encounter = null;
    s.rows = [];
    s.monsters = [];
    this.log('system', this.t`The adventure begins.`);
    this.log('system', this.t`World seed: ${setting.seed}`);
    const here = this.place();
    if (here) this.settleIn(here);
    this.beats.push({ kind: 'start' });
  }

  reset(this: Game, playerId?: string) {
    if (playerId !== undefined) this.requireHost(playerId);
    const { players, table, hostId, seats, chat, chatSeq } = this.s;
    // The next adventure gets a world of its own. The old seed is in nobody's way: the host can type it back in.
    this.s = { ...Game.freshState(this.s.room, players, this.lang), table: { ...table, start: { ...table.start, seed: newSeed() } }, hostId, seats, chat, chatSeq };
    this.beats = [];
    this.moves = [];
  }
}
