// What the Dungeon Master's tools do to the game: memory, quests, story items, reputation and rumours.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.
import { noteScene } from '../aftermath';
import { noteEchoes } from '../echoes';
import { parseActionTag } from '../../../../shared/skillTag';
import { ABILITIES, ABILITY_NAMES, ITEMS } from '../../../../shared/content';
import { inspirationDie } from '../../../../shared/classes';
import { SPELL_BUFFS } from '../../../../shared/spells';

import { pickIcon } from '../../../../shared/items';
import { COMPASS, HEX_MILES, TERRAIN, direction, hexDistance, sameHex, timeOfDay, type Compass, type Hex } from '../../../../shared/hex';
import { ITEM_CATEGORIES, SLOT_IDS, abilityMod, type PendingCheck, type AbilityKey, type Character, type Disposition, type InvLoc, type ItemCategory, type ItemDef, type ItemInstance, type LocationKind, type Mood, type QuestStatus, type RollInfo, type SceneMeta, type ScenePerson } from '../../../../shared/types';

import { roll, rollDie, rollMode, signed, type RollMode } from '../dice';
import { trueTerrain, type LocationState, type NpcState } from '../world';
import { logEvent } from '../timeline';
import { npcPortraitKey, placeAsk } from '../pictures';
import { DM_PICTURE_MOMENTS } from '../../../../shared/illustrations';
import { enterSpot, followHeader, zoneRoot } from '../zone';
import { addRumour, changeStanding, checkTrophies, hearRumour, shiftStanding } from '../reputation';

import { cleanDmText, cleanQuestText, looksNameless, storyNameProblem, usesGameName } from '../prose';
import { GameError, cleanSkill, skillAbility, Beat, slug, type Game } from '../engine';

export class DmToolsPart {
  // ------------------------------------------------ Dungeon Master's tools

  /** What a check will add to the d20, part by part, before anything is rolled. */
  checkPreview(this: Game, c: Character, ability: AbilityKey, skill: string): { parts: PendingCheck['parts']; modifier: number; mode: RollMode; label: string } {
    const name = skill.trim().toLowerCase();
    const proficient = c.skills.includes(name);
    const parts: PendingCheck['parts'] = [{ label: this.n(ABILITY_NAMES[ability]), value: signed(abilityMod(c.abilities[ability])) }];
    let modifier = abilityMod(c.abilities[ability]);
    const prof = proficient ? c.profBonus * (c.expertise.includes(name) ? 2 : 1) : this.feat(c, 'jack_of_all_trades') ? Math.floor(c.profBonus / 2) : 0;
    if (prof) { parts.push({ label: proficient && c.expertise.includes(name) ? this.n('Expertise') : proficient ? this.n('Proficiency') : this.n('Jack of All Trades'), value: signed(prof) }); modifier += prof; }
    const guide = (c.buffs ?? []).find((b) => SPELL_BUFFS[b.id]?.check);
    if (guide) parts.push({ label: this.n(ABILITIES[guide.id]?.name ?? 'Guidance'), value: `+${SPELL_BUFFS[guide.id].check}` });
    if ((this.opted(c, 'order_thaumaturge') && ['arcana', 'religion'].includes(name)) || (this.opted(c, 'primal_magician') && ['arcana', 'nature'].includes(name))) {
      const w = Math.max(1, this.mod(c, 'wis'));
      parts.push({ label: this.n(ABILITY_NAMES.wis), value: signed(w) });
      modifier += w;
    }
    const adv = (name === 'athletics' && this.feat(c, 'remarkable_athlete')) || (ability === 'str' && c.conditions.includes('raging'));
    const mode = rollMode(adv, c.conditions.includes('poisoned'));
    const skillName = name ? this.n(name) : '';
    const label = name ? this.t`${skillName[0].toUpperCase() + skillName.slice(1)} check` : this.t`${this.n(ABILITY_NAMES[ability])} check`;
    return { parts, modifier, mode, label };
  }

  /**
   * A check the Dungeon Master asks for. When the hero's player is at the table, the game waits
   * for them to press Roll (or for the time to run out) before the die is cast: the pen-and-paper moment.
   */
  async requestCheck(this: Game, characterId: string, ability: AbilityKey, skill: string, dc: number) {
    skill = cleanSkill(skill, (k) => this.n(k));
    ability = skillAbility(skill, ability);
    const c = this.char(characterId);
    if (!this.conscious(c)) throw new GameError(this.t`${c.name} is in no state to try that`);
    const waiter = this.checkWaiter;
    if (!waiter || !this.player(c.ownerId)?.connected || this.pendingCheck) return this.skillCheck(characterId, ability, skill, dc);
    const preview = this.checkPreview(c, ability, skill);
    const check: PendingCheck = { id: `check-${Date.now().toString(36)}-${++this.checkSeq}`, characterId, hero: c.name, label: preview.label, ability, skill: skill.trim().toLowerCase(), dc, mode: preview.mode, parts: preview.parts, modifier: preview.modifier, since: Date.now(), until: Date.now() + this.checkWaitMs };
    this.pendingCheck = check;
    try { await waiter(check); } finally { this.pendingCheck = null; }
    return this.skillCheck(characterId, ability, skill, dc, check.id);
  }

  /** A player presses Roll: only someone who may play the hero. */
  pressRoll(this: Game, playerId: string, id: string) {
    const p = this.pendingCheck;
    if (!p || p.id !== id) throw new GameError(this.t`There is nothing to roll right now`);
    if (!this.mayControl(playerId, this.char(p.characterId))) throw new GameError(this.t`That hero belongs to another player`);
  }

  skillCheck(this: Game, characterId: string, ability: AbilityKey, skill: string, dc: number, checkId?: string) {
    skill = cleanSkill(skill, (k) => this.n(k));
    ability = skillAbility(skill, ability);
    const c = this.char(characterId);
    if (!this.conscious(c)) throw new GameError(this.t`${c.name} is in no state to try that`);
    const name = skill.trim().toLowerCase();
    const proficient = c.skills.includes(name);
    // Jack of All Trades: half proficiency where there is none.
    const prof = proficient ? c.profBonus * (c.expertise.includes(name) ? 2 : 1) : this.feat(c, 'jack_of_all_trades') ? Math.floor(c.profBonus / 2) : 0;
    let mod = abilityMod(c.abilities[ability]) + prof;
    // Guidance: a die for the next check, which uses it up.
    const guide = (c.buffs ?? []).find((b) => SPELL_BUFFS[b.id]?.check);
    if (guide) { mod += roll(SPELL_BUFFS[guide.id].check!, this.rng).total; this.removeBuffs(c, (b) => b === guide, true); }
    if ((this.opted(c, 'order_thaumaturge') && ['arcana', 'religion'].includes(name)) || (this.opted(c, 'primal_magician') && ['arcana', 'nature'].includes(name))) mod += Math.max(1, this.mod(c, 'wis'));
    const adv = (name === 'athletics' && this.feat(c, 'remarkable_athlete')) || (ability === 'str' && c.conditions.includes('raging'));
    const mode = rollMode(adv, c.conditions.includes('poisoned'));
    let r = this.heroD20(c, mode).value;
    // Reliable Talent: a practised rogue never rolls below 10.
    if (proficient && this.feat(c, 'reliable_talent') && r < 10) r = 10;
    let total = r + mod;
    if (ability === 'str' && this.feat(c, 'indomitable_might')) total = Math.max(total, c.abilities.str);
    let success = total >= dc;
    const skillName = name ? this.n(name) : '';
    const label = name ? this.t`${skillName[0].toUpperCase() + skillName.slice(1)} check` : this.t`${this.n(ABILITY_NAMES[ability])} check`;
    const info: RollInfo = { actor: c.name, label, die: r, rolls: [r], mode, modifier: mod, total, target: { kind: 'DC', value: dc }, outcome: success ? 'success' : 'failure', ...(checkId ? { checkId } : {}) };
    this.log('roll', this.t`${c.name}: ${label}, ${r}${signed(mod)} = ${total} vs DC ${dc}. ${success ? this.t`Success.` : this.t`Failure.`}`, { roll: info });
    // Heroic Inspiration: the first failed check is rerolled once, and the new roll counts.
    if (!success && c.heroic) {
      c.heroic = false;
      let again = this.heroD20(c, mode).value;
      if (proficient && this.feat(c, 'reliable_talent') && again < 10) again = 10;
      r = again;
      total = r + mod;
      if (ability === 'str' && this.feat(c, 'indomitable_might')) total = Math.max(total, c.abilities.str);
      success = total >= dc;
      this.log('roll', this.t`${c.name}: Inspiration rerolls, ${r}${signed(mod)} = ${total} vs DC ${dc}. ${success ? this.t`Success.` : this.t`Failure.`}`);
    }
    // Peerless Skill: a failed check gets an inspiration die, spent only if it turns the result.
    if (!success && this.feat(c, 'peerless_skill') && this.left(c, 'inspiration') > 0) {
      const die = rollDie(inspirationDie(c), this.rng);
      total += die;
      success = total >= dc;
      if (success) this.spendUse(c, 'inspiration');
      this.log('roll', this.t`${c.name}: ${this.n('Peerless Skill')} adds ${die}, ${total} vs DC ${dc}. ${success ? this.t`Success.` : this.t`Failure.`}`);
    }
    // A Stealth check that succeeded lets the next fight open with the enemies caught unawares.
    if (name === 'stealth') {
      const sneaks = (this.s.sneaks ??= {});
      if (success) sneaks[c.id] = { total, at: this.s.world ? this.world.minutes : 0 };
      else delete sneaks[c.id];
    }
    return { character: c.name, roll: r, modifier: mod, total, dc, success };
  }

  /** Narration shown to the players as a scene card, headed by where it plays, when, and who is there. */
  addScene(this: Game, scene: { title: string; mood: Mood; text: string; actions: string[] }, opts: { battle?: boolean } = {}) {
    this.spoilsOpen = false;
    // "[Persuasion] Convince Hendrick": the tag becomes the chip's skill icon and the hero's bonus.
    const tagged = scene.actions.map((a) => parseActionTag(String(a))).map((a) => ({ text: a.text.slice(0, 80), skill: a.skill })).filter((a) => a.text).slice(0, 5);
    const meta: SceneMeta = { title: scene.title.trim().slice(0, 80), mood: scene.mood, actions: tagged.map((a) => a.text), imageId: null };
    if (tagged.some((a) => a.skill)) meta.actionSkills = tagged.map((a) => a.skill);
    if (this.s.world) Object.assign(meta, this.stage(), { time: timeOfDay(this.world.minutes), weather: this.weather() });
    let ask = this.pictureAsk;
    this.pictureAsk = null;
    if (!ask && this.pictures) {
      ask = placeAsk(this, scene.text);
      if (ask) { this.newPlace = null; this.pictures.note?.('place', 'made_by_server'); }
      else if (this.s.phase !== 'lobby') {
        // Say why nothing was painted, so the Innkeeper can see it: a limit, or the Dungeon Master simply did not ask.
        const open = DM_PICTURE_MOMENTS.some((m) => !this.pictures!.gate(m));
        this.pictures.note?.('none', open ? 'dm_skipped' : (this.pictures.gate('boss') ?? 'moment'));
      }
    }
    if (ask && this.pictures) meta.painting = true;
    // The opening and the end of a fight, and answers during one, are big moments.
    noteScene(this, scene.text);
    noteEchoes(this, scene.text);
    this.log('dm', scene.text.trim(), { scene: meta, ...(opts.battle || this.s.phase === 'combat' ? { battle: 'key' as const } : {}) });
    if (ask && this.pictures) this.pictures.paint(this.s.logSeq, ask);
  }

  /** An illustration arrived for a story entry (id null: it could not be painted). */
  setPicture(this: Game, entryId: number, id: string | null): boolean {
    const entry = this.s.log.find((l) => l.id === entryId);
    if (!entry?.scene) return false;
    delete entry.scene.painting;
    if (id) entry.scene.imageId = id;
    return true;
  }

  /**
   * After the story was brought in line with the game (the party moved, time passed, people left),
   * the newest scene's header shows the corrected place, time and people.
   */
  restageLastScene(this: Game) {
    if (!this.s.world) return;
    const last = [...this.s.log].reverse().find((l) => l.kind === 'dm' && l.scene);
    if (last?.scene) Object.assign(last.scene, this.stage(), { time: timeOfDay(this.world.minutes), weather: this.weather() });
  }

  /** A key for where the party stands, so a stage set in one place is not shown in another. */
  stageKey(this: Game) { const w = this.world; return w.placeId ?? `${w.party.q},${w.party.r}`; }

  /**
   * Where the current scene plays and who is in it besides the heroes. What the Dungeon Master
   * set holds while the party stays put; otherwise it is the place and the people known to be there.
   */
  stage(this: Game): { where: string; present: string[] } {
    const set = this.s.stage;
    if (set && set.at === this.stageKey()) return { where: set.where, present: [...set.present] };
    const place = this.place();
    const parent = place?.parentId ? this.location(place.parentId) : null;
    const where = place ? (parent ? `${place.name}, ${parent.name}` : place.name) : this.n(TERRAIN[trueTerrain(this.world, this.world.party)].name);
    return { where, present: this.presentNpcs().filter((n) => n.met).map((n) => n.name).slice(0, 6) };
  }

  /** The scene header for the side panel: the people in it, matched to the people the party knows. */
  sceneView(this: Game): { where: string; present: ScenePerson[] } {
    const { where, present } = this.stage();
    return { where, present: present.map((name) => {
      const n = this.npcNamed(name);
      return n ? { name: n.name, npcId: n.id, role: n.role, disposition: n.disposition } : { name };
    }) };
  }

  /**
   * A person the party has met, by the name the scene uses: the full name, or a part of it such as
   * "Bram" for "Bram Riedel". Ambiguous short names match nobody, and so do descriptions like "the guard".
   */
  npcNamed(this: Game, name: string): NpcState | null {
    const key = name.trim().toLowerCase();
    if (!key) return null;
    const met = this.s.memory.npcs.filter((n) => n.met);
    const exact = met.find((n) => n.name.toLowerCase() === key);
    if (exact) return exact;
    const words = (x: string) => x.toLowerCase().split(/[\s,.'"„“]+/).filter((w) => w.length > 2);
    const asked = words(key);
    const hits = met.filter((n) => { const own = words(n.name); return asked.length > 0 && asked.every((w) => own.includes(w)); });
    if (hits.length === 1) return hits[0];
    const here = hits.filter((n) => n.locationId && n.locationId === this.s.world?.placeId);
    return here.length === 1 ? here[0] : null;
  }

  /**
   * The Dungeon Master says where exactly the scene plays and who is in it. Plain strings:
   * an empty "where" keeps the place, "present" is a comma-separated list of names, or "none".
   */
  setStage(this: Game, input: { where?: string; present?: string; spot?: string; nearby?: string }) {
    // The zone map follows the scene: the spot named, or one the header names. It may step the party into or out of the tavern.
    const spot = (input.spot ?? '').trim();
    const zone = spot || (input.nearby ?? '').trim() ? enterSpot(this, spot, input.nearby ?? '') : null;
    if (!spot && input.where) followHeader(this, input.where);
    const now = this.stage();
    const root = zoneRoot(this, this.place());
    const named = spot && zone && 'spot' in zone && !now.where.toLowerCase().includes(zone.spot.toLowerCase())
      ? (root && zone.spot !== root.name ? `${zone.spot}, ${root.name}` : zone.spot) : '';
    const where = (input.where ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || named || now.where;
    const raw = (input.present ?? '').trim();
    const heroes = new Set(this.s.characters.map((c) => c.name.toLowerCase()));
    const present = !raw ? now.present : /^(none|nobody|niemand|keine?r?)$/i.test(raw) ? [] : [...new Set(raw.split(/[,;\n]+/).map((x) => x.trim().slice(0, 40)).filter((x) => x && !heroes.has(x.toLowerCase())))].slice(0, 8);
    // The dead and the departed cannot stand in a scene, whatever the text says.
    const out = present.filter((x) => this.npcNamed(x)?.status);
    if (out.length) present.splice(0, present.length, ...present.filter((x) => !out.includes(x)));
    this.s.stage = { at: this.stageKey(), where, present };
    // People the party knows who are in the scene were last seen here, not where they were before.
    const placeId = this.world.placeId;
    if (placeId) for (const name of present) { const n = this.npcNamed(name); if (n) n.locationId = placeId; }
    return { where, present: present.length ? present : 'nobody but the party', ...(out.length ? { removed: out, note: `${out.join(', ')} cannot be in the scene: dead or gone. Do not have them speak or act unless you bring them back with remember_npc status alive and a reason in note.` } : {}), ...(zone ? { zone_map: zone } : {}) };
  }

  /**
   * File what the party found out under the open question it helps to answer, so the journal
   * can show what they know. A new question opens a new entry; "solved" closes it.
   */
  noteClue(this: Game, input: { question?: string; clue?: string; source?: string; solved?: boolean }) {
    const mem = this.s.memory;
    const question = cleanDmText(input.question, 4).slice(0, 120);
    const text = cleanDmText(input.clue, 4).slice(0, 300);
    if (!question) throw new GameError(this.t`Name the question this clue belongs to`);
    const key = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    let m = mem.mysteries.find((x) => x.id === question || key(x.question) === key(question));
    let added = false;
    if (!m) {
      if (!text) throw new GameError(this.t`Describe what the party found out`);
      if (mem.mysteries.length >= 40) {
        const old = mem.mysteries.findIndex((x) => x.solved);
        if (old < 0) throw new GameError(this.t`The journal has no room for another open question`);
        mem.mysteries.splice(old, 1);
      }
      m = { id: this.uniqueId('mystery', question, (id) => mem.mysteries.some((x) => x.id === id)), question, solved: false, clues: [] };
      mem.mysteries.push(m);
    }
    let note: string | undefined;
    if (text && !m.clues.some((c) => key(c.text) === key(text))) {
      added = true;
      m.clues.push({ day: this.day(), text, source: (input.source ?? '').trim().slice(0, 60), place: this.stage().where });
      if (m.clues.length > 15) m.clues.shift();
      this.log('system', this.t`A clue for your journal: ${m.question}`, { event: { type: 'clue' } });
    }
    // A question that was only just asked is not answered by its first clue, and a name or a step on the way is not the end.
    if (input.solved && !m.solved && added && m.clues.length <= 1) {
      input = { ...input, solved: false };
      note = 'Not closed: a question whose first clue you are only writing now stays open. Write the clue; close it later, when the whole question is answered and nothing it asks for is still open.';
    }
    if (input.solved !== undefined && input.solved !== m.solved) {
      m.solved = input.solved;
      if (m.solved) this.log('system', this.t`Solved: ${m.question}`, { event: { type: 'clue' } });
    }
    return { id: m.id, question: m.question, clues: m.clues.length, solved: m.solved, ...(note ? { note } : {}) };
  }

  addJournal(this: Game, text: string) {
    const clean = text.trim().slice(0, 300);
    if (!clean) return;
    const j = this.s.memory.journal;
    j.push({ day: this.day(), text: clean, at: this.world.minutes });
    if (j.length > 120) j.splice(0, j.length - 120);
  }

  uniqueId(this: Game, prefix: string, name: string, taken: (id: string) => boolean) {
    const base = `${prefix}_${slug(name) || 'x'}`;
    let id = base;
    for (let n = 2; taken(id); n++) id = `${base}_${n}`;
    return id;
  }

  /**
   * Refuses a new name that is no name of the story world: the game's own name (PR 178), a hero's name, which would mix
   * the person up with the hero in the log and the voices, and a placeholder such as "Unknown" or "NSC 2".
   */
  checkStoryName(this: Game, name: string) {
    const problem = storyNameProblem(name, this.s.characters.map((c) => c.name));
    if (problem === 'game') throw new GameError(this.t`Hearthforge is the name of the game, not a name in the story. Choose another name`);
    if (problem === 'hero') throw new GameError(`"${name}" is the name of a hero at this table (${this.s.characters.map((c) => c.name).join(', ')}). Give this person or place a name of their own.`);
    if (problem === 'placeholder') throw new GameError(`"${name}" is not a name. Give a real name, or save them by how the party sees them (the hooded woman, der hagere Fremde).`);
  }

  /** Create or update someone the party has met. */
  rememberNpc(this: Game, input: { name: string; role?: string; description?: string; appearance?: string; disposition?: Disposition; locationId?: string; note?: string; formerly?: string; status?: string }) {
    const name = input.name.trim().slice(0, 60);
    if (!name) throw new GameError(this.t`An NPC needs a name`);
    const mem = this.s.memory;
    let npc = mem.npcs.find((n) => n.name.toLowerCase() === name.toLowerCase() || n.id === name);
    let renamedFrom: string | undefined;
    if (!npc) {
      // The party learned a name for someone already saved under a description ("the gaunt figure").
      const former = input.formerly?.trim().toLowerCase();
      let known = former ? mem.npcs.find((n) => n.name.toLowerCase() === former || n.id === input.formerly?.trim()) : undefined;
      // No guess when `formerly` is missing: a name the party heard may belong to somebody else (the man who sends the
      // thief, the victim, a rival), and renaming whoever stands in the room would hand them a stranger's name.
      if (known) {
        this.checkStoryName(name);
        const keepPortrait = !!known.portraitId && known.portraitKey === npcPortraitKey(known);
        renamedFrom = known.name;
        known.notes.push(`Earlier known as ${known.name}.`.slice(0, 200));
        if (known.notes.length > 12) known.notes.shift();
        known.name = name;
        if (keepPortrait) known.portraitKey = npcPortraitKey(known);
        npc = known;
      }
    }
    const created = !npc;
    if (!npc) {
      this.checkStoryName(name);
      if (mem.npcs.length >= 150) throw new GameError(this.t`The cast is full; reuse an existing character`);
      npc = { id: this.uniqueId('npc', name, (id) => mem.npcs.some((n) => n.id === id)), name, role: '', description: '', disposition: 'neutral', locationId: null, notes: [], origin: 'dm', visual: { description: '', imageId: null }, met: true };
      mem.npcs.push(npc);
    }
    // The Dungeon Master may have forgotten `formerly`: say so, but do not guess.
    const unnamed = created && !input.formerly?.trim()
      ? this.presentNpcs().filter((n) => looksNameless(n.name))
      : [];
    const wanted = (input.status ?? '').trim().toLowerCase();
    let statusNote: string | undefined;
    if (wanted === 'dead' || wanted === 'gone') this.setNpcStatus(npc, wanted);
    else if ((wanted === 'alive' || wanted === 'here') && npc.status) {
      // Back from the dead or from far away needs a reason the story gives, kept as a note.
      if (!cleanDmText(input.note, 3)) throw new GameError(`${npc.name} is ${npc.status === 'dead' ? 'dead' : 'gone'}. To bring them back, give the reason in note (how they survived, who raised them, why they returned).`);
      npc.status = undefined;
      statusNote = 'Back in the story.';
    }
    npc.met = true;
    // Every text is cleaned like quest texts (PR 185): debris of a mangled argument never reaches the journal.
    const role = cleanDmText(input.role, 3), description = cleanDmText(input.description, 8), appearance = cleanDmText(input.appearance, 8), note = cleanDmText(input.note, 3);
    if (role) npc.role = role.slice(0, 80);
    if (description) npc.description = description.slice(0, 400);
    // The look is fixed once written, so later pictures of this person stay consistent.
    if (appearance && !npc.visual.description) npc.visual.description = appearance.slice(0, 400);
    if (input.disposition) npc.disposition = input.disposition;
    const loc = input.locationId?.trim();
    if (loc && this.location(loc)) npc.locationId = loc;
    else if (created || loc === '') npc.locationId = this.s.world?.placeId ?? npc.locationId;
    if (note) { npc.notes.push(note.slice(0, 200)); if (npc.notes.length > 12) npc.notes.shift(); }
    return { id: npc.id, name: npc.name, created, location_id: npc.locationId, ...(renamedFrom ? { renamed_from: renamedFrom, note: 'Same person as before: portrait and memory are kept.' } : {}), ...(npc.status ? { status: npc.status } : {}), ...(statusNote ? { note: statusNote } : {}), ...(unnamed.length ? { check: `A new person was saved. If ${name} is in fact ${unnamed.map((n) => `"${n.name}"`).join(' or ')} (they just said their own name), call remember_npc again with formerly set to that name. If ${name} is somebody they only spoke of, nothing more to do.` } : {}) };
  }

  /** Someone died or left the story: they leave the scene and the places where they were last seen. */
  setNpcStatus(this: Game, npc: NpcState, status: 'gone' | 'dead') {
    npc.status = status;
    const st = this.s.stage;
    if (st) st.present = st.present.filter((p) => p.toLowerCase() !== npc.name.toLowerCase());
  }

  /** The Innkeeper corrects a wrong name. Keeps the picture, the memory, and what the person told the party. */
  renameNpc(this: Game, id: string, input: string) {
    const name = input.replace(/\s+/g, ' ').trim().slice(0, 60);
    const mem = this.s.memory;
    const npc = mem.npcs.find((n) => n.id === id);
    if (!npc) throw new GameError(this.t`Nobody is called that`);
    if (!name) throw new GameError(this.t`An NPC needs a name`);
    if (usesGameName(name) && !usesGameName(npc.name)) throw new GameError(this.t`Hearthforge is the name of the game, not a name in the story. Choose another name`);
    if (mem.npcs.some((n) => n !== npc && n.name.toLowerCase() === name.toLowerCase())) throw new GameError(this.t`Somebody else already has that name`);
    const was = npc.name;
    if (was === name) return npc;
    const keepPortrait = !!npc.portraitId && npc.portraitKey === npcPortraitKey(npc);
    npc.notes.push(`Earlier known as ${was}.`.slice(0, 200));
    if (npc.notes.length > 12) npc.notes.shift();
    npc.name = name;
    if (keepPortrait) npc.portraitKey = npcPortraitKey(npc);
    for (const f of mem.facts ?? []) for (const t of f.told) if (t.npcId === npc.id) t.who = name;
    const st = this.s.stage;
    if (st) st.present = st.present.map((p) => (p.toLowerCase() === was.toLowerCase() ? name : p));
    return npc;
  }

  /** The Innkeeper opens a question of the journal again that was closed too early. */
  reopenClue(this: Game, id: string) {
    const m = this.s.memory.mysteries.find((x) => x.id === id);
    if (!m) throw new GameError(this.t`No such question`);
    m.solved = false;
    return m;
  }

  /** Put a new place on the map. `direction` is a compass direction or "here". */
  createLocation(this: Game, input: { name: string; kind: LocationKind; description: string; appearance?: string; direction: Compass | 'here'; distance: number }) {
    const w = this.world;
    const name = input.name.trim().slice(0, 60);
    if (!name) throw new GameError(this.t`A location needs a name`);
    if (!w.locations.some((l) => l.name.toLowerCase() === name.toLowerCase())) this.checkStoryName(name);
    const existing = w.locations.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.discovered = true;
      return { id: existing.id, name: existing.name, created: false, note: 'A place with this name already exists.', ...this.whereIs(existing) };
    }
    if (w.locations.filter((l) => l.origin === 'dm').length >= 80) throw new GameError(this.t`The map is full; reuse an existing location`);
    const distance = Math.max(0, Math.min(8, Math.round(input.distance) || 0));
    let at: Hex = w.party;
    let parentId: string | null = null;
    if (input.direction === 'here' || distance === 0) {
      parentId = w.locations.find((l) => !l.parentId && sameHex(l, w.party))?.id ?? null;
    } else {
      // Aim at a point in that direction, then take the nearest free, walkable hex.
      const angle = COMPASS.indexOf(input.direction) * (Math.PI / 4);
      const col = w.party.q + 0.5 * (w.party.r & 1) + Math.cos(angle) * distance;
      const row = w.party.r - (Math.sin(angle) * distance) / 0.866;
      const aim = { q: Math.max(0, Math.min(w.width - 1, Math.round(col - 0.5 * (Math.round(row) & 1)))), r: Math.max(0, Math.min(w.height - 1, Math.round(row))) };
      let best: Hex | null = null;
      for (let r = 0; r < w.height; r++) {
        for (let q = 0; q < w.width; q++) {
          const h = { q, r };
          if (sameHex(h, w.party) || !TERRAIN[trueTerrain(w, h)].passable || w.locations.some((l) => !l.parentId && sameHex(l, h))) continue;
          if (!best || hexDistance(h, aim) < hexDistance(best, aim)) best = h;
        }
      }
      if (!best) throw new GameError(this.t`There is no room on the map for a new place`);
      at = best;
    }
    const loc: LocationState = {
      id: this.uniqueId('loc', name, (id) => w.locations.some((l) => l.id === id)), name, kind: input.kind, q: at.q, r: at.r, parentId,
      description: cleanDmText(input.description, 8).slice(0, 500), visited: false, origin: 'dm', visual: { description: cleanDmText(input.appearance, 8).slice(0, 400), imageId: null }, zone: null, discovered: true,
    };
    w.locations.push(loc);
    this.log('system', parentId || sameHex(at, w.party) ? this.t`New place: ${loc.name}.` : this.t`${loc.name} is marked on the map, ${hexDistance(w.party, at) * HEX_MILES} miles to the ${this.n(direction(w.party, at))}.`, { event: { type: 'place' } });
    return { id: loc.id, name: loc.name, created: true, ...this.whereIs(loc) };
  }

  whereIs(this: Game, loc: { q: number; r: number }) {
    const w = this.world;
    const d = hexDistance(w.party, loc);
    return d === 0 ? { where: 'here' } : { where: `${d * HEX_MILES} miles ${direction(w.party, loc)}`, hexes: d };
  }

  /** Create a quest or change its state. Completing one pays out its reward once. */
  setQuest(this: Game, input: { id?: string; title?: string; status?: QuestStatus; summary?: string; note?: string }) {
    const mem = this.s.memory;
    const title = (input.title ?? '').trim().slice(0, 80);
    let q = mem.quests.find((x) => x.id === input.id || (title && x.title.toLowerCase() === title.toLowerCase()));
    const created = !q;
    if (!q) {
      if (!title) throw new GameError(this.t`A quest needs a title`);
      if (mem.quests.length >= 60) throw new GameError(this.t`The quest log is full`);
      q = { id: this.uniqueId('quest', title, (id) => mem.quests.some((x) => x.id === id)), title, status: 'active', summary: '', notes: [] };
      mem.quests.push(q);
      this.log('system', this.t`New quest: ${q.title}.`, { event: { type: 'quest' } });
      if (this.s.world) logEvent(this, { what: `The party took on the quest "${q.title}".`, by: 'party' });
    }
    // A mangled tool argument (just `")`) must never become the text the journal shows.
    const summary = cleanQuestText(input.summary, 8).slice(0, 400);
    const note = cleanQuestText(input.note, 3).slice(0, 200);
    if (summary) q.summary = summary;
    if (note) { q.notes.push(note); if (q.notes.length > 12) q.notes.shift(); }
    // A new quest keeps its first usable lead as the summary until the Dungeon Master writes a real one.
    if (!q.summary && note) q.summary = note;
    if (input.status && input.status !== q.status) {
      const was = q.status;
      q.status = input.status;
      this.log('system', this.t`Quest ${this.n(q.status)}: ${q.title}.`, { event: { type: q.status === 'completed' ? 'quest-done' : q.status === 'failed' ? 'quest-failed' : 'quest' } });
      if (this.s.world) logEvent(this, { what: `The party ${q.status} the quest "${q.title}".`, by: 'party' });
      if (was === 'active' && q.status === 'completed') {
        if (q.rewardGold) { this.s.gold += q.rewardGold; this.log('system', this.t`Reward: ${q.rewardGold} gp.`, { event: { type: 'gold', amount: q.rewardGold } }); }
        if (q.rewardXp) this.grantXp(q.rewardXp, this.t`completing "${q.title}"`);
        q.rewardGold = 0;
        q.rewardXp = 0;
        shiftStanding(this, 'commons', 6, this.t`finished "${q.title}"`);
      } else if (was === 'active' && q.status === 'failed') shiftStanding(this, 'commons', -4, this.t`failed "${q.title}"`);
    }
    // A new quest without a first step leaves the journal saying "no leads yet".
    if (!q.summary) return { id: q.id, title: q.title, status: q.status, hint: 'The quest summary was empty or unreadable. Call update_quest again with a summary of one or two full sentences: what is asked and why.' };
    if (created && !q.notes.length) return { id: q.id, title: q.title, status: q.status, hint: 'Add a concrete first lead as a note: who to ask or where to look.' };
    return { id: q.id, title: q.title, status: q.status };
  }

  recordDeed(this: Game, text: string) {
    const clean = cleanDmText(text, 4).slice(0, 240);
    if (!clean) throw new GameError(this.t`Describe the deed`);
    const deeds = this.s.memory.deeds;
    deeds.push({ id: this.uid('deed'), day: this.day(), text: clean });
    if (deeds.length > 60) deeds.shift();
    // Word gets around: the people here talk about it, and it travels on from them.
    if (this.place()) addRumour(this, { text: clean, aboutParty: true });
    return { recorded: clean };
  }

  /** Story experience for things other than winning fights. Clamped so the DM cannot skip levels. */
  /** The Dungeon Master rewards in-character play. One Heroic Inspiration at a time, only for a hero a player runs. */
  inspire(this: Game, heroId: string, reason: string) {
    const c = this.s.characters.find((h) => h.id === heroId);
    if (!c || c.dead) throw new GameError(this.t`Unknown character`);
    if (c.heroic) return { already: true };
    c.heroic = true;
    const why = reason.trim().slice(0, 100);
    this.log('system', this.t`${c.name} is inspired` + (why ? ` (${why})` : '') + '.');
    return { granted: true };
  }

  awardXp(this: Game, amount: number, reason: string) {
    const heroes = this.s.characters.filter((c) => !c.dead);
    const top = Math.max(1, ...heroes.map((c) => c.level));
    const granted = Math.max(10, Math.min(Math.round(amount) || 0, 75 * top * Math.max(1, heroes.length)));
    this.grantXp(granted, reason.trim().slice(0, 120) || this.t`their deeds`);
    return { granted };
  }

  changeGold(this: Game, amount: number, reason: string) {
    const delta = Math.max(-100000, Math.min(500, Math.round(amount) || 0));
    if (this.s.gold + delta < 0) throw new GameError(this.t`The party only has ${this.s.gold} gp`);
    this.s.gold += delta;
    this.spoils({ gold: delta });
    let rich: string | undefined;
    if (delta > 0) {
      const day = this.day();
      const led = (this.goldToday = this.goldToday?.day === day ? this.goldToday : { day, total: 0 });
      led.total += delta;
      const top = Math.max(1, ...this.s.characters.filter((c) => !c.dead).map((c) => c.level));
      if (led.total > 120 * top) { rich = `The party has been given ${led.total} gp today, a lot for level ${top}. Rewards should grow slowly; make the next ones small or in kind.`; this.guardLog.push({ kind: 'reward', text: rich }); }
    }
    if (delta) this.log('system', (delta > 0 ? this.t`The party gains ${delta} gp` : this.t`The party pays ${-delta} gp`) + (reason.trim() ? ` (${reason.trim().slice(0, 100)})` : '') + '.', { event: { type: 'gold', amount: delta } });
    return { gold: this.s.gold, ...(rich ? { note: rich } : {}) };
  }

  spoils(this: Game, add: { item?: string; gold?: number }) {
    const f = this.s.lastFight;
    if (!this.spoilsOpen || !f || f.result !== 'victory' || this.s.phase !== 'explore') return;
    if (add.item && f.loot.length < 12) f.loot.push(add.item);
    if (add.gold && add.gold > 0) f.gold += add.gold;
  }

  /** Where the party stands, as a key for things left lying about: the place, or the hex in the wilderness. */
  spotKey(this: Game): string {
    const w = this.s.world;
    return w ? (w.placeId ?? `${w.party.q},${w.party.r}`) : '';
  }

  /** What lies where the party stands now. */
  lyingHere(this: Game): { defId: string; name: string; qty: number; by: string }[] {
    const key = this.spotKey();
    return (this.s.lying ?? []).filter((x) => x.at === key && this.def(x.defId)).map((x) => ({ defId: x.defId, name: this.n(this.def(x.defId)!.name), qty: x.qty, by: x.by }));
  }

  grantItem(this: Game, characterId: string, itemId: string, qty: number) {
    const c = this.char(characterId);
    const def = this.def(itemId);
    if (!def) throw new GameError(this.t`Unknown item "${itemId}"`);
    if (c.dead) throw new GameError(this.t`${c.name} is dead`);
    const n = Math.max(1, Math.min(def.stackable ? 10 : 1, Math.round(qty) || 1));
    if (!this.addToBag(c, itemId, n)) throw new GameError(this.t`${c.name}'s bag is full`);
    // Taking back what was left lying here: it is no longer on the ground.
    const lying = this.s.lying?.find((x) => x.defId === def.id && x.at === this.spotKey());
    if (lying) { lying.qty -= n; if (lying.qty <= 0) this.s.lying = this.s.lying!.filter((x) => x !== lying); }
    this.log('system', this.t`${c.name} receives ${`${n > 1 ? `${n}× ` : ''}${this.n(def.name)}`}.`, { event: { type: 'item', itemId: def.id } });
    this.spoils({ item: `${n > 1 ? `${n}× ` : ''}${this.n(def.name)} (${c.name})` });
    return { character: c.name, item: def.name, quantity: n };
  }

  // ------------------------------------------------------------ story items

  /** Every item a hero carries or wears, with where it is. */
  carried(this: Game, c: Character): { item: ItemInstance; loc: InvLoc }[] {
    const out: { item: ItemInstance; loc: InvLoc }[] = [];
    c.bag.forEach((item, index) => { if (item) out.push({ item, loc: { type: 'bag', index } }); });
    for (const slot of SLOT_IDS) { const item = c.equipment[slot]; if (item) out.push({ item, loc: { type: 'slot', slot } }); }
    return out;
  }

  /** Find an item by id or by name, in English or the table's language. Story items win over the catalogue. */
  findItemDef(this: Game, ref: string): ItemDef | null {
    const key = ref.trim().toLowerCase();
    if (!key) return null;
    const all = [...Object.values(this.s.items), ...Object.values(ITEMS)];
    return all.find((d) => d.id.toLowerCase() === key) ?? all.find((d) => d.name.toLowerCase() === key || this.n(d.name).toLowerCase() === key) ?? null;
  }

  /** Story items the party holds right now, with who has them. */
  heldStoryItems(this: Game): { def: ItemDef; holder: Character; qty: number }[] {
    const out: { def: ItemDef; holder: Character; qty: number }[] = [];
    for (const c of this.party()) {
      for (const { item } of this.carried(c)) {
        const def = this.s.items[item.defId];
        if (def) out.push({ def, holder: c, qty: item.qty });
      }
    }
    return out;
  }

  addItemNote(this: Game, def: ItemDef, note?: string) {
    const clean = cleanDmText(note, 3).slice(0, 240);
    if (!clean || !def.story || def.story.notes.some((n) => n.text === clean)) return;
    def.story.notes.push({ day: this.day(), text: clean });
    if (def.story.notes.length > 8) def.story.notes.splice(0, def.story.notes.length - 8);
  }

  /**
   * The DM hands a hero something that is not in the catalogue. The server builds the item:
   * any rules it has are copied from a catalogue item, so the DM can rename and describe
   * gear freely but cannot invent stronger gear than the game already has.
   */
  giveStoryItem(this: Game, input: {
    characterId: string; name: string; description?: string; category?: ItemCategory; icon?: string; rarity?: string;
    value?: number; quantity?: number; quest?: boolean; baseItemId?: string; note?: string;
  }) {
    const name = input.name.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!name) throw new GameError('The item needs a name');
    const first = this.char(input.characterId);
    const qtyAsked = Math.round(input.quantity ?? 1) || 1;
    let def = this.findItemDef(name);
    // A name the game already knows: hand out more of that item instead of making a twin.
    if (def && !def.story) return { ...this.grantItem(first.id, def.id, qtyAsked), item_id: def.id, created: false, quest_item: false };
    const created = !def;
    if (!def) {
      if (Object.keys(this.s.items).length >= 150) throw new GameError('This table already has as many story items as it can hold. Reuse or update an existing one.');
      const base = input.baseItemId && input.baseItemId !== 'none' ? ITEMS[input.baseItemId] : undefined;
      if (input.baseItemId && input.baseItemId !== 'none' && !base) throw new GameError(`Unknown base item "${input.baseItemId}"`);
      const category: ItemCategory = ITEM_CATEGORIES.includes(input.category as ItemCategory)
        ? input.category!
        : base?.weapon ? 'weapon' : base?.armor || base?.kind === 'shield' ? 'armor' : base?.consumable ? 'consumable' : 'trinket';
      const description = cleanDmText(input.description, 8).slice(0, 400);
      const rarity = input.rarity === 'uncommon' || input.rarity === 'rare' ? input.rarity : base?.rarity;
      def = {
        id: this.uniqueId('story', name, (id) => !!this.def(id)),
        name,
        kind: base?.kind ?? 'misc',
        icon: pickIcon(input.icon, name, description, category),
        description,
        value: Math.max(0, Math.min(Math.round(input.value ?? base?.value ?? 0) || 0, Math.max(500, base?.value ?? 0))),
        ...(base?.slot ? { slot: base.slot } : {}),
        ...(base?.weapon ? { weapon: base.weapon } : {}),
        ...(base?.armor ? { armor: base.armor } : {}),
        ...(base?.acBonus ? { acBonus: base.acBonus } : {}),
        ...(base?.consumable ? { consumable: base.consumable } : {}),
        ...(base ? (base.stackable ? { stackable: true } : {}) : category === 'material' || category === 'consumable' || qtyAsked > 1 ? { stackable: true } : {}),
        ...(rarity && rarity !== 'common' ? { rarity } : {}),
        story: {
          category,
          quest: !!input.quest || category === 'quest',
          baseId: base?.id ?? null,
          foundDay: this.day(),
          foundAt: this.s.world ? this.place()?.name ?? null : null,
          notes: [],
          imageId: null,
        },
      };
    }
    const qty = Math.max(1, Math.min(def.stackable ? 20 : 1, qtyAsked));
    // Nothing found in a story should be lost to a full backpack while a friend has room.
    const alive = this.s.characters.filter((c) => !c.dead);
    const taker = [first, ...alive.filter((c) => c.id !== first.id)].find((c) => !c.dead && (created ? this.firstFreeBag(c) >= 0 : this.hasRoomFor(c, def!)));
    if (!taker) throw new GameError(this.t`${first.name}'s bag is full`);
    if (created) this.s.items[def.id] = def;
    this.addToBag(taker, def.id, qty);
    this.addItemNote(def, input.note);
    this.log('system', this.t`${taker.name} receives ${`${qty > 1 ? `${qty}× ` : ''}${def.name}`}.`, { event: { type: 'item', itemId: def.id } });
    this.spoils({ item: `${qty > 1 ? `${qty}× ` : ''}${def.name} (${taker.name})` });
    return { character: taker.name, item: def.name, item_id: def.id, quantity: qty, created, quest_item: !!def.story?.quest };
  }

  hasRoomFor(this: Game, c: Character, def: ItemDef) {
    return this.firstFreeBag(c) >= 0 || (!!def.stackable && c.bag.some((b) => b?.defId === def.id));
  }

  /** Rename, re-describe or annotate a story item as the party learns more about it. */
  updateStoryItem(this: Game, input: { item: string; name?: string; description?: string; note?: string; quest?: boolean }) {
    const def = this.findItemDef(input.item);
    if (!def?.story) throw new GameError(`No story item called "${input.item}". Story items: ${Object.values(this.s.items).map((d) => d.name).join(', ') || 'none yet'}.`);
    const name = (input.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (name && name !== def.name) {
      const clash = this.findItemDef(name);
      if (clash && clash !== def) throw new GameError(`Another item is already called "${name}"`);
      def.name = name;
    }
    const description = cleanDmText(input.description, 8).slice(0, 400);
    if (description) def.description = description;
    if (typeof input.quest === 'boolean') def.story.quest = input.quest;
    this.addItemNote(def, input.note);
    return { item: def.name, item_id: def.id, quest_item: def.story.quest, notes: def.story.notes.length };
  }

  /**
   * Take an item away because the story used it up, or the party sold, gave or lost it.
   * Quest items are only released when the DM says so explicitly.
   */
  takeItem(this: Game, input: { characterId?: string; item: string; quantity?: number; allowQuest?: boolean; left?: boolean }) {
    const def = this.findItemDef(input.item);
    if (!def) throw new GameError(this.t`Unknown item "${input.item}"`);
    const owners = input.characterId ? [this.char(input.characterId)] : this.party();
    let found: { c: Character; item: ItemInstance; loc: InvLoc } | null = null;
    for (const c of owners) {
      const hit = this.carried(c).find((x) => x.item.defId === def.id);
      if (hit) { found = { c, ...hit }; break; }
    }
    if (!found) throw new GameError(`${input.characterId ? this.char(input.characterId).name : 'Nobody in the party'} has no ${def.name}`);
    if (def.story?.quest && !input.allowQuest) {
      throw new GameError(`${def.name} is a quest item, so it stays with the party. If the story really uses it up or the party knowingly parts with it, call again with allow_quest_item set to true.`);
    }
    const qty = Math.max(1, Math.min(found.item.qty, Math.round(input.quantity ?? 1) || 1));
    found.item.qty -= qty;
    if (found.item.qty <= 0) this.setLoc(found.c, found.loc, null);
    found.c.ac = this.computeAc(found.c);
    this.log('system', this.t`${found.c.name} no longer has ${`${qty > 1 ? `${qty}× ` : ''}${this.n(def.name)}`}.`);
    if (input.left) {
      const lying = (this.s.lying ??= []);
      const here = lying.find((x) => x.defId === def.id && x.at === this.spotKey());
      if (here) here.qty += qty; else lying.push({ defId: def.id, qty, at: this.spotKey(), by: found.c.name, day: this.day() });
      if (lying.length > 30) lying.shift();
      return { character: found.c.name, item: def.name, removed: qty, left: Math.max(0, found.item.qty), note: `${def.name} now lies here. When a hero picks it up again, hand it back with give_item.` };
    }
    return { character: found.c.name, item: def.name, removed: qty, left: Math.max(0, found.item.qty) };
  }

  // -------------------------------------------- reputation, rumours, trophies

  /** The Dungeon Master moves the party's standing with a faction. */
  adjustStanding(this: Game, input: { faction: string; change: number; reason: string }) { return changeStanding(this, input); }

  /** The Dungeon Master lets a rumour loose where the party stands. */
  startRumour(this: Game, text: string, aboutParty: boolean, heard: boolean) {
    this.needExplore();
    const r = addRumour(this, { text, aboutParty });
    if (heard && r.heard === null) { r.heard = this.day(); this.s.stats.heard++; }
    return { id: r.id, text: r.text, note: 'People here already repeat it. It reaches other places over the following days.' };
  }

  /** The Dungeon Master has the party hear a rumour that is going round here. */
  hearRumour(this: Game, ref: string) { return hearRumour(this, ref); }

  /** A player took back a line of the story before it was answered. */
  retract(this: Game, logId: number) {
    const at = this.s.log.findIndex((l) => l.id === logId && l.kind === 'chat');
    if (at < 0) return;
    this.s.log.splice(at, 1);
    this.s.stats.undos++;
  }

  /** Award the trophies whose goals are reached. Called whenever state is sent out. */
  checkTrophies(this: Game) { return checkTrophies(this); }

  /** Forget pending beats of a kind the DM is already narrating itself. */
  dropBeats(this: Game, kind: Beat['kind']) { this.beats = this.beats.filter((b) => b.kind !== kind); }

  takeBeats(this: Game): Beat[] {
    const b = this.beats;
    this.beats = [];
    for (const beat of b) {
      if (beat.kind === 'combat_end') { this.s.stats.fights++; if (beat.boss) this.s.stats.bosses++; }
      else if (beat.kind === 'rescued') this.s.stats.rescued++;
    }
    return b;
  }
  takeMoves(this: Game) { const m = this.moves; this.moves = []; return m; }
}
