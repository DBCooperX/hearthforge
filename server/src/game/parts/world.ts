// The open world: places, travel and the clock.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.

import { HEX_MILES, TERRAIN, direction, encounterChance, findRoute, formatHours, formatTime, hoursFor, sameHex, type Hex } from '../../../../shared/hex';
import { ENCOUNTERS, MAJOR_KINDS, SAFE_KINDS } from '../../data/world';

import { isExplored, knownTerrain, reveal, trueTerrain, type LocationState, type NpcState } from '../world';
import { logEvent } from '../timeline';
import { enterPlace } from '../zone';

import { GameError, InternalState, STORY_TRAVEL_HEXES, findByRef, type Game } from '../engine';

/** A walk the story tells inside one hex (to the tavern, across the village) takes a few minutes of the clock. */
export const STORY_WALK_MINUTES = 5;

export class WorldPart {
  // ------------------------------------------------------------------ world

  day(this: Game) { return Math.floor((this.s.world?.minutes ?? 0) / 1440) + 1; }

  location(this: Game, id: string): LocationState | undefined {
    const all = this.s.world?.locations ?? [];
    return all.find((l) => l.id === id) ?? findByRef(all.filter((l) => l.discovered), id);
  }

  /** The place the party is in, or null in the wilderness. */
  place(this: Game): LocationState | null {
    const w = this.s.world;
    return (w?.placeId && w.locations.find((l) => l.id === w.placeId)) || null;
  }

  /** Known places in the party's hex, the enclosing one first. */
  placesHere(this: Game): LocationState[] {
    const w = this.world;
    return w.locations.filter((l) => l.discovered && sameHex(l, w.party)).sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId));
  }

  presentNpcs(this: Game): NpcState[] {
    const id = this.s.world?.placeId;
    return id ? this.s.memory.npcs.filter((n) => n.locationId === id && !n.status) : [];
  }

  isSafe(this: Game) { const p = this.place(); return !!p && SAFE_KINDS.includes(p.kind); }

  needExplore(this: Game) {
    if (this.s.phase === 'lobby') throw new GameError(this.t`The adventure has not started`);
    if (this.s.phase === 'defeat') throw new GameError(this.t`The party has fallen. Start a new adventure.`);
    if (this.s.phase === 'combat') throw new GameError(this.t`Finish the fight first`);
    if (this.s.travel) throw new GameError(this.t`The party is on the road`);
    if (!this.consciousHeroes().length) throw new GameError(this.t`Nobody in the party can act`);
  }

  advanceTime(this: Game, minutes: number) { this.world.minutes += Math.max(0, Math.round(minutes)); }

  /** Mark a place as visited and its people as met. */
  settleIn(this: Game, loc: LocationState): boolean {
    const first = !loc.visited;
    this.newPlace = null;
    this.world.placeId = loc.id;
    delete this.s.stage; // a new place starts with its own scene
    loc.visited = true;
    loc.discovered = true;
    for (const n of this.s.memory.npcs) if (n.locationId === loc.id) n.met = true;
    if (first) logEvent(this, { what: `The party came to ${loc.name} for the first time.`, by: 'party' });
    enterPlace(this, loc);
    return first;
  }

  /** The story already walked the party into this place in its hex (the tavern, or back out into the village). */
  enterQuietly(this: Game, loc: LocationState) {
    if (!sameHex(loc, this.world.party)) return;
    this.settleIn(loc);
  }

  arriveAt(this: Game, loc: LocationState, journey?: string) {
    const firstVisit = this.settleIn(loc);
    this.newPlace = firstVisit ? { id: loc.id, name: loc.name } : null;
    this.beats.push({ kind: 'arrive', location: loc.name, firstVisit, major: MAJOR_KINDS.includes(loc.kind), journey });
  }

  /** Step into a known place in the party's hex, such as a tavern in town. */
  goTo(this: Game, locationId: string, walkMinutes = 0) {
    this.needExplore();
    const loc = this.location(locationId);
    if (!loc || !loc.discovered) throw new GameError(this.t`You do not know that place`);
    if (!sameHex(loc, this.world.party)) throw new GameError(this.t`${loc.name} is not here. Travel there on the map.`);
    if (this.world.placeId === loc.id) return;
    this.log('system', this.t`The party heads to ${loc.name}.`, { event: { type: 'travel' } });
    this.advanceTime(walkMinutes);
    this.arriveAt(loc);
  }

  /**
   * The story took the party somewhere: walking back to town, or on to the tavern there. Places in
   * this hex are a step away; others are reached along a known route of at most a few hexes, with
   * the time it takes and no ambush roll, because the Dungeon Master already told how the way went.
   * Longer journeys stay on the map, where the players pick the route.
   */
  journeyTo(this: Game, ref: string) {
    const { loc, route } = this.planJourney(ref);
    if (!route) {
      this.goTo(loc.id, STORY_WALK_MINUTES);
      return { now_at: loc.name, moved: true, minutes: STORY_WALK_MINUTES };
    }
    return this.makeJourney(loc, route);
  }

  /**
   * The story wants the party somewhere else. A place in this hex is a step away and happens at
   * once; anywhere else becomes a proposal the players confirm, so a scouting trip in the story
   * never moves everyone and skips the hours by itself.
   */
  proposeJourney(this: Game, ref: string) {
    const { loc, route } = this.planJourney(ref);
    if (!route) {
      this.goTo(loc.id, STORY_WALK_MINUTES);
      return { now_at: loc.name, moved: true, minutes: STORY_WALK_MINUTES };
    }
    this.s.trip = { locationId: loc.id, yes: [] };
    return {
      moved: false,
      proposed: true,
      note: `${loc.name} is ${route.length * HEX_MILES} miles away. The players now see a confirm card and the party has NOT moved and no time has passed. Narrate only scouting or moving about nearby, and end the scene on the choice to set out; the trip happens only after the players confirm it.`,
    };
  }

  /**
   * The reply already told that the party got somewhere: put them there, along the true way and with the time it takes,
   * even over ground the party has not charted yet. At most a story trip long; no confirm card, no ambush roll.
   */
  arriveByStory(this: Game, ref: string) {
    this.needExplore();
    const w = this.world;
    const key = ref.trim().toLowerCase();
    const loc = w.locations.find((l) => l.discovered && (l.id.toLowerCase() === key || l.name.toLowerCase() === key));
    if (!loc) throw new GameError(`No known place "${ref}".`);
    if (w.placeId === loc.id || sameHex(loc, w.party)) { this.goTo(loc.id, STORY_WALK_MINUTES); return { now_at: loc.name, moved: true, minutes: STORY_WALK_MINUTES }; }
    const route = findRoute(w.width, w.height, (h) => trueTerrain(w, h), w.party, loc);
    if (!route) throw new GameError(`There is no way on foot to ${loc.name}.`);
    if (route.length > STORY_TRAVEL_HEXES) throw new GameError(`${loc.name} is ${route.length * HEX_MILES} miles away: more than a story trip.`);
    return this.makeJourney(loc, route);
  }

  /** Read the place and the way there. A place in this hex has no route. */
  planJourney(this: Game, ref: string): { loc: LocationState; route: Hex[] | null } {
    this.needExplore();
    const w = this.world;
    const key = ref.trim().toLowerCase();
    const loc = w.locations.find((l) => l.discovered && l.id.toLowerCase() === key)
      ?? w.locations.find((l) => l.discovered && l.name.toLowerCase() === key);
    if (!loc) throw new GameError(`No known place "${ref}". Known places: ${w.locations.filter((l) => l.discovered).map((l) => `${l.name} [${l.id}]`).join(', ')}.`);
    if (w.placeId === loc.id || sameHex(loc, w.party)) return { loc, route: null };
    const route = this.knownRoute(loc);
    if (!route) throw new GameError(`The party knows no way to ${loc.name}.`);
    if (route.length > STORY_TRAVEL_HEXES) throw new GameError(`${loc.name} is ${route.length * HEX_MILES} miles away. Tell the players to travel there on the map, which tracks the days on the road.`);
    return { loc, route };
  }

  /** What the confirm card shows. */
  tripView(this: Game) {
    const s = this.s, w = s.world, trip = s.trip;
    if (!trip || !w || s.phase !== 'explore' || s.travel) return null;
    const loc = this.location(trip.locationId);
    const route = loc && !sameHex(loc, w.party) ? this.knownRoute(loc) : null;
    if (!loc || !route) return null;
    let minutes = 0;
    for (const h of route) minutes += hoursFor(trueTerrain(w, h)) * 60;
    return { locationId: loc.id, name: loc.name, miles: route.length * HEX_MILES, hours: minutes / 60, yes: trip.yes, needed: this.tripVotesNeeded() };
  }

  /** Votes it takes: just one at a solo table, otherwise more than half of those who are here. */
  tripVotesNeeded(this: Game) {
    const here = this.s.players.filter((p) => p.connected).length;
    return Math.floor(here / 2) + 1;
  }

  /** A player agrees to the proposed trip. The host's yes is enough; otherwise a majority carries it. Returns true once the party sets out. */
  confirmTrip(this: Game, playerId: string): boolean {
    const s = this.s;
    const view = this.tripView();
    if (!s.trip || !view) { s.trip = null; throw new GameError(this.t`There is no trip to confirm`); }
    if (!this.player(playerId)) throw new GameError(this.t`You are not at this table`);
    if (!s.trip.yes.includes(playerId)) s.trip.yes.push(playerId);
    const live = s.trip.yes.filter((id) => this.player(id)?.connected).length;
    if (!(s.hostId === playerId || live >= view.needed)) return false;
    const loc = this.location(s.trip.locationId)!;
    s.trip = null;
    const route = this.knownRoute(loc);
    if (!route) throw new GameError(this.t`The party knows no way there`);
    const r = this.makeJourney(loc, route);
    // The Dungeon Master tells the arrival now, as the party reaches the place.
    this.newPlace = r.firstVisit ? { id: loc.id, name: loc.name } : null;
    this.beats.push({ kind: 'arrive', location: loc.name, firstVisit: r.firstVisit, major: MAJOR_KINDS.includes(loc.kind), journey: r.journey });
    return true;
  }

  /** Anyone at the table can call the trip off: the party stays where it is and no time passes. */
  cancelTrip(this: Game, playerId: string) {
    const s = this.s;
    if (!s.trip) return;
    if (!this.player(playerId)) throw new GameError(this.t`You are not at this table`);
    const name = this.location(s.trip.locationId)?.name ?? '';
    s.trip = null;
    this.log('system', this.t`The party stays where it is and does not set out for ${name}.`);
  }

  makeJourney(this: Game, loc: LocationState, route: Hex[]) {
    const w = this.world;
    this.s.trip = null;
    let minutes = 0;
    const terrain: string[] = [];
    for (const h of route) {
      const code = trueTerrain(w, h);
      minutes += hoursFor(code) * 60;
      if (!terrain.includes(TERRAIN[code].name)) terrain.push(TERRAIN[code].name);
      reveal(w, h, code === 'h' || code === 'm' ? 2 : 1);
    }
    for (const sh of Object.values(this.s.shops)) if (!sh.locationId) delete this.s.shops[sh.id];
    w.party = { q: loc.q, r: loc.r };
    w.placeId = null;
    w.minutes += minutes;
    const journey = this.journeyText({ to: loc, hexes: route.length, minutes, terrain });
    // A tavern in a town: arrive in the town first, so the town counts as visited too.
    const root = this.rootOf(loc);
    if (root !== loc) this.settleIn(root);
    const firstVisit = this.settleIn(loc);
    this.log('system', this.t`The party travels ${journey} and reaches ${loc.name}. ${formatTime(w.minutes, this.lang)}.`, { event: { type: 'travel' } });
    return { now_at: loc.name, moved: true, minutes, journey, firstVisit };
  }

  knownRoute(this: Game, to: Hex): Hex[] | null {
    const w = this.world;
    return findRoute(w.width, w.height, (h) => knownTerrain(w, h), w.party, to);
  }

  beginTravel(this: Game, q: number, r: number) {
    this.needExplore();
    const w = this.world;
    const to = { q, r };
    if (!Number.isInteger(q) || !Number.isInteger(r) || q < 0 || r < 0 || q >= w.width || r >= w.height) throw new GameError(this.t`That is off the map`);
    if (sameHex(to, w.party)) throw new GameError(this.t`You are already there`);
    const charted = isExplored(w, to) || w.locations.some((l) => l.discovered && sameHex(l, to));
    if (!charted) throw new GameError(this.t`That is uncharted. Travel to the edge of what you know first.`);
    if (!this.knownRoute(to)) throw new GameError(isExplored(w, to) && !TERRAIN[trueTerrain(w, to)].passable ? this.t`You cannot cross open water` : this.t`You know no way there`);
    // A peddler met on the road does not follow the party.
    for (const sh of Object.values(this.s.shops)) if (!sh.locationId) delete this.s.shops[sh.id];
    this.s.travel = { to, hexes: 0, minutes: 0, terrain: [] };
  }

  /** Advance the journey by one hex. Returns true while the party is still travelling. */
  travelStep(this: Game): boolean {
    const s = this.s, w = this.world, t = s.travel;
    if (!t || s.phase !== 'explore') { s.travel = null; return false; }
    const route = this.knownRoute(t.to);
    if (!route?.length) return this.endTravel(route ? 'arrived' : 'blocked');
    const next = route[0];
    const code = trueTerrain(w, next);
    const minutes = hoursFor(code) * 60;
    w.party = next;
    w.placeId = null;
    delete this.s.stage;
    w.minutes += minutes;
    t.hexes++;
    t.minutes += minutes;
    if (!t.terrain.includes(TERRAIN[code].name)) t.terrain.push(TERRAIN[code].name);
    const found = reveal(w, next, code === 'h' || code === 'm' ? 2 : 1).filter((l) => !l.parentId);
    const here = w.locations.find((l) => !l.parentId && sameHex(l, next));
    if (sameHex(next, t.to) || (here && found.includes(here))) return this.endTravel('arrived');
    // A campaign book has its own wandering monsters, which the Dungeon Master runs from the book.
    if (!here && !s.setting?.campaign && this.rng() < encounterChance(code, w.minutes)) {
      const journey = this.journeyText(t);
      s.travel = null;
      this.log('system', this.t`After ${journey}, the party is set upon. ${formatTime(w.minutes, this.lang)}.`, { event: { type: 'ambush' } });
      const table = ENCOUNTERS[code] ?? ENCOUNTERS.p;
      this.startEncounter(table[Math.floor(this.rng() * table.length)], { source: 'wild', context: `The party is ambushed on the road after ${journey}, in ${TERRAIN[code].name}.` });
      return false;
    }
    if (found.length) return this.endTravel('discovery', found);
    return true;
  }

  journeyText(this: Game, t: NonNullable<InternalState['travel']>) {
    return this.t`${t.hexes * HEX_MILES} miles and ${formatHours(t.minutes / 60, this.lang)} through ${t.terrain.map(this.n).join(', ') || this.t`open country`}`;
  }

  endTravel(this: Game, reason: 'arrived' | 'blocked' | 'discovery', found: LocationState[] = []): false {
    const s = this.s, w = this.world, t = s.travel!;
    s.travel = null;
    const journey = this.journeyText(t);
    const here = w.locations.find((l) => !l.parentId && sameHex(l, w.party));
    if (!t.hexes) {
      this.log('system', this.t`The party finds no way forward.`, { event: { type: 'travel' } });
      return false;
    }
    const sighted = found.filter((l) => l !== here);
    const when = formatTime(w.minutes, this.lang);
    const far = sighted.length ? ` ${this.t`In the distance: ${sighted.map((l) => l.name).join(', ')}.`}` : '';
    this.log('system', (here ? this.t`The party travels ${journey} and reaches ${here.name}. ${when}.` : this.t`The party travels ${journey}. ${when}.`) + far, { event: { type: 'travel' } });
    if (here) this.arriveAt(here, journey);
    else if (sighted.length) this.beats.push({ kind: 'discover', locations: sighted.map((l) => `${l.name} (${l.kind}) to the ${direction(w.party, l)}`), journey });
    else this.beats.push({ kind: 'travel_end', journey, reason: reason === 'blocked' ? 'blocked' : 'arrived' });
    return false;
  }

  /** Push into the next unexplored section of the dungeon the party is standing in. */
  delve(this: Game) {
    this.needExplore();
    const loc = this.place();
    const stage = loc?.stages?.[loc.cleared ?? 0];
    if (!loc || !stage) throw new GameError(loc?.stages ? this.t`${loc.name} has been cleared` : this.t`There is nothing to delve into here`);
    this.log('system', this.t`The party pushes into ${stage.name}.`, { event: { type: 'travel' } });
    this.startEncounter(stage.monsters, { source: 'dungeon', locationId: loc.id, context: `The party delves into ${stage.name} of ${loc.name}. ${stage.description}` });
  }
}
