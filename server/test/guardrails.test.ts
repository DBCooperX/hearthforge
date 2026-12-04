// Where the story and the game part ways: the check of a reply flags it and tells the DM next turn.
import { describe, expect, it } from 'vitest';
import { describeWorld } from '../src/dm/context';
import { applyFindings, type TurnRecord } from '../src/dm/reconcile';
import { Game } from '../src/game/engine';

function newGame() {
  let seed = 7;
  const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Game('guard', rng);
  g.upsertPlayer('p1', 'Tester', true);
  g.addCharacter('p1', 'fighter', 'Brann');
  g.start();
  g.takeBeats();
  return g;
}
const turn = (g: Game, calls: TurnRecord['calls'] = []): TurnRecord => ({ said: [{ player: 'Tester', text: 'Ich gehe hinein.' }], narration: 'x', startMinutes: g.world.minutes, calls });

describe('guardrails after a reply', () => {
  it('flags a clock hour that disagrees with the game clock, and tells the DM', () => {
    const g = newGame();
    g.world.minutes = 10 * 60 + 20;
    applyFindings(g, { clock: '11:00', wait: 540 }, turn(g));
    expect(g.guardLog.map((x) => x.kind)).toContain('time');
    expect(g.nudges[0]).toContain('11:00');
    expect(describeWorld(g)).toContain('Corrections from the check');
    // A matching hour is fine, and the nudges do not pile up.
    applyFindings(g, { clock: '10:30' }, turn(g));
    expect(g.nudges).toEqual([]);
  });

  it('flags a wait that differs from the planned event on the timeline', () => {
    const g = newGame();
    g.world.minutes = 10 * 60 + 20;
    g.s.memory.timeline.push({ id: 'ev1', at: 10 * 60 + 20 + 240, what: 'pickup', where: '', knownBy: '', by: 'story', planned: true } as never);
    applyFindings(g, { wait: 540 }, turn(g));
    expect(g.guardLog.some((x) => x.kind === 'time')).toBe(true);
    applyFindings(g, { wait: 250 }, turn(g));
    expect(g.nudges).toEqual([]);
  });

  it('flags a hero who is made to act, and a risky action with no roll', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    applyFindings(g, { hero_acts: [{ hero: hero.id, what: 'smiles at the guard' }], unrolled: [{ hero: hero.id, what: 'picks the lock' }] }, turn(g));
    expect(g.guardLog.map((x) => x.kind).sort()).toEqual(['agency', 'unrolled']);
    // With a roll asked for, the second is not a slip.
    applyFindings(g, { unrolled: [{ hero: hero.id, what: 'picks the lock' }] }, turn(g, [{ name: 'skill_check', input: {} }]));
    expect(g.nudges).toEqual([]);
  });

  it('flags hit points, spell points and conditions that the sheet does not show', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    hero.hp = 7;
    applyFindings(g, { stated: [{ hero: hero.id, hp: 3, conditions: ['poisoned'] }] }, turn(g));
    expect(g.guardLog[0]).toMatchObject({ kind: 'numbers' });
    expect(g.guardLog[0].text).toContain('hit points');
    expect(g.guardLog[0].text).toContain('poisoned');
    applyFindings(g, { stated: [{ hero: hero.id, hp: 7 }] }, turn(g));
    expect(g.nudges).toEqual([]);
  });
});

describe('skill names from the DM', () => {
  it('turns free text into a known skill and never shows junk on a card', () => {
    const g = newGame();
    const hero = g.s.characters[0];
    const rolled = (skill: string) => { g.skillCheck(hero.id, 'dex', skill, 10); return g.s.log.filter((l) => l.roll).slice(-1)[0].roll!.label; };
    expect(rolled('Sleight_of_Hand')).toBe('Sleight of hand check');
    expect(rolled('stealth.')).toBe('Stealth check');
    // A stray quote mark or an unknown word is a plain ability check.
    expect(rolled('"')).toBe('Dexterity check');
    expect(rolled('lockpicking')).toBe('Dexterity check');
  });
});

describe('group three: promises, silent changes, language, rewards', () => {
  it('keeps open promises, shows them to the DM and drops one that was kept', () => {
    const g = newGame();
    applyFindings(g, { promised: [{ who: 'Mara', what: 'Bring her the herbs by dawn.' }] }, turn(g));
    expect(g.s.memory.promises).toHaveLength(1);
    expect(describeWorld(g)).toContain('Bring her the herbs by dawn.');
    // The same promise is not stored twice.
    applyFindings(g, { promised: [{ who: 'Mara', what: 'bring her the herbs by dawn.' }] }, turn(g));
    expect(g.s.memory.promises).toHaveLength(1);
    applyFindings(g, { kept: [g.s.memory.promises![0].id] }, turn(g));
    expect(g.s.memory.promises).toHaveLength(0);
  });

  it('flags tool changes the reply never shows, and a reply in the wrong language', () => {
    const g = newGame();
    g.s.language = 'de';
    const english = 'You walk into the room and the innkeeper is not there, but you are sure that it is the right place and they are all waiting for you on the other side of the door. '.repeat(2);
    applyFindings(g, { unmentioned: ['50 gold'] }, { ...turn(g, [{ name: 'change_gold', input: { amount: 50 } }]), narration: english });
    expect(g.guardLog.map((x) => x.kind).sort()).toEqual(['language', 'unmentioned']);
  });

  it('warns when a lot of gold is given in one day', () => {
    const g = newGame();
    expect(g.changeGold(100, 'a')).not.toHaveProperty('note');
    expect(g.changeGold(100, 'b')).toHaveProperty('note');
    expect(g.guardLog.at(-1)?.kind).toBe('reward');
  });
});

describe('walking inside a place', () => {
  it('takes time, and a walk the DM tells of is not counted twice', () => {
    const g = newGame();
    g.upsertPlayer('p1', 'Tester', true);
    const before = g.world.minutes;
    const a = g.setStage({ spot: 'Marktplatz' }) as { zone_map?: { spot: string } };
    g.setStage({ spot: 'Hafen' });
    const walked = g.world.minutes - before;
    expect(a.zone_map).toBeTruthy();
    expect(walked).toBeGreaterThan(0);
    // The check hears "10 minutes" for a walk the server already counted: only the missing part is added.
    applyFindings(g, { minutes: walked + 5 }, { ...turn(g), startMinutes: before });
    expect(g.world.minutes - before).toBe(walked + 5);
  });
});

describe('the light of the hour', () => {
  it('gives the Dungeon Master cues for the hour, and flags an evening scene in the afternoon', () => {
    const g = newGame();
    g.world.minutes = 15 * 60 + 5;
    expect(describeWorld(g)).toContain('no evening, closing-time or sunset cues yet');
    applyFindings(g, { daypart: 'dusk' }, turn(g));
    expect(g.guardLog.at(-1)).toMatchObject({ kind: 'time' });
    expect(g.nudges[0]).toContain('afternoon');
    // A scene that fits the hour is fine, and so is one at its edge.
    applyFindings(g, { daypart: 'afternoon' }, turn(g));
    expect(g.nudges).toEqual([]);
    g.world.minutes = 18 * 60;
    applyFindings(g, { daypart: 'dusk' }, turn(g));
    expect(g.nudges).toEqual([]);
    g.world.minutes = 23 * 60;
    applyFindings(g, { daypart: 'night' }, turn(g));
    expect(g.nudges).toEqual([]);
  });
});

describe('a march the story tells', () => {
  const here = (g: Game) => ({ ...g.world.party });
  it('puts a place made up on the way on the map and moves the party there, with the time it takes', () => {
    const g = newGame();
    const from = here(g), clock = g.world.minutes;
    const out = applyFindings(g, { new_place: { name: 'Der erste Waystone', kind: 'landmark', direction: 'south', hours: 2, what: 'grauer Stein' } }, turn(g));
    const stone = g.world.locations.find((l) => l.name === 'Der erste Waystone');
    expect(out.skipped).toEqual([]);
    expect(stone).toBeTruthy();
    expect(g.world.placeId).toBe(stone!.id);
    expect(g.world.party).not.toEqual(from);
    expect(g.world.minutes).toBeGreaterThan(clock);
  });

  it('gives a rest the DM called in town its camp scene once the march put the party in the wild', () => {
    const g = newGame();
    g.s.lastLongRest = -2000;
    const t = { ...turn(g), calls: [{ name: 'rest', input: { kind: 'long' } }] };
    g.storyRest('long', 0, true);
    const rest = () => [...g.s.log].reverse().find((e) => e.event?.type === 'rest')!;
    // In town the rest is a room at the inn: a scene by the hearth, with no watches.
    expect(rest().event?.camp?.spot).toBe('tavern');
    expect(rest().event?.camp?.watch).toEqual([]);
    applyFindings(g, { new_place: { name: 'Der erste Waystone', kind: 'landmark', direction: 'south', hours: 2 } }, t);
    expect(g.isSafe()).toBe(false);
    expect(rest().event?.camp?.spot).not.toBe('tavern');
    expect(rest().event?.camp?.watch.length).toBeGreaterThan(0);
  });

  it('does not invent a place for a name that is already on the map or a bad direction', () => {
    const g = newGame();
    const before = g.world.locations.length;
    applyFindings(g, { new_place: { name: 'Nirgendwo', kind: 'landmark', direction: 'sideways', hours: 2 } }, turn(g));
    expect(g.world.locations).toHaveLength(before);
  });
});

describe('a long rest called after the night was told', () => {
  it('adds no hours when it is already morning, and the full night when called in the evening', () => {
    const g = newGame();
    g.s.lastLongRest = -2000;
    g.world.minutes = 21 * 60;
    expect(g.storyRest('long', 0, true)).toMatchObject({ rested: true, kind: 'long' });
    expect(g.world.minutes).toBe(21 * 60 + 8 * 60);
    // Morning, 05:12: the night is over already; the rest restores but the clock stays.
    g.s.lastLongRest = -2000;
    g.world.minutes = 3 * 1440 + 5 * 60 + 12;
    const at = g.world.minutes;
    expect(g.storyRest('long', 0, true)).toMatchObject({ rested: true, kind: 'long' });
    expect(g.world.minutes).toBe(at);
    // A player's own rest from the toolbox still sleeps the whole night.
    g.s.lastLongRest = -2000;
    g.storyRest('long');
    expect(g.world.minutes).toBe(at + 8 * 60);
  });
});
