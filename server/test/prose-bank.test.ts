// The tricky-text bank: realistic German and English passages with the nasty cases, and what every piece of code that
// reads the Dungeon Master's prose must make of them. No AI is called. See "Code that reads prose" in CONTRIBUTING.md.
//
// A case with `known` is a bug that is already written down: it still runs, and a failure is only listed in the output
// (it never fails the build). Fix the code, then delete the `known` flag.
import { describe, expect, it } from 'vitest';
import { castNames, npcTraits, speechPlan, type CastMember } from '../../shared/npcVoices';
import { parseWhen, since } from '../src/game/timeline';
import { replyLanguage } from '../src/dm/reconcile';
import { cleanDmText, cleanQuestText, departureStatus, dropMetaTalk, looksNameless, storyNameProblem, usesGameName } from '../src/game/prose';
import { DM_TEXT_CASES, META_CASES, STORY_NAME_CASES } from './prose-bank/dmtext';
import { MOTIFS, isCommonName } from '../src/story/ledger';
import { SPEAKER_CASES, SPEAKER_CAST, PLAN_CASES } from './prose-bank/speaker';
import { NOW, WHEN_CASES, SINCE_CASES } from './prose-bank/time';
import { TRAIT_CASES, NAMELESS_CASES, DEPART_CASES } from './prose-bank/people';
import { QUEST_TEXT_CASES } from './prose-bank/quests';
import { LANGUAGE_CASES } from './prose-bank/language';
import { MOTIF_CASES } from './prose-bank/motifs';
import { EVENING_CASES } from './prose-bank/cues';
import { eveningCues } from '../src/admin/liveplayCues';
import { CAST_CASES, COMMON_CASES, GAME_NAME_CASES, TAKEN_CASES } from './prose-bank/names';
import { nameWords } from '../src/data/nameSeeds';
import { BAND_CASES, CUE_CASES } from './prose-bank/daylight';
import { dayCues, inBand } from '../../shared/hex';
import { REPEAT_CASES, STALL_CASES } from './prose-bank/aftermath';
import { repeatedFoes, stallSentences } from '../src/game/aftermath';
import { isEcho } from '../src/game/echoes';
import { ECHO_CASES } from './prose-bank/echoes';

const stillBroken: string[] = [];

/** Runs one case. A known bug that still fails is listed, not failed; one that passes is fine. */
function check(id: string, known: string | undefined, fn: () => void) {
  it(id, () => {
    if (!known) return fn();
    try { fn(); } catch { stillBroken.push(`${id}: ${known}`); }
  });
}

describe('prose bank: who speaks', () => {
  const cast: CastMember[] = (() => {
    const names = castNames(SPEAKER_CAST.map((p) => ({ id: p.name, name: p.name })));
    return SPEAKER_CAST.map((p) => ({ id: p.name, names: names.get(p.name)!, voiced: p.kind === 'npc' }));
  })();

  for (const c of SPEAKER_CASES) {
    check(`${c.id} (narrator): ${c.note}`, c.known, () => {
      const plan = speechPlan(c.text, cast);
      const who = new Set(plan.filter((p) => p.who).map((p) => p.who));
      // Heroes are never voiced; for them the narrator reads the whole line.
      const voiced = c.speaker && cast.find((x) => x.id === c.speaker)?.voiced ? c.speaker : null;
      expect([...who]).toEqual(voiced ? [voiced] : []);
    });
  }

  for (const c of PLAN_CASES) {
    check(`${c.id}: ${c.note}`, undefined, () => {
      const parts = speechPlan(c.text, cast).map((p) => [p.text, p.who] as [string, string | undefined]);
      expect(parts).toEqual(c.parts);
    });
  }
});

describe('prose bank: names a person is known by', () => {
  for (const c of CAST_CASES) {
    check(`${c.id}: ${c.note}`, undefined, () => {
      const got = castNames(c.people.map((n) => ({ id: n, name: n })));
      expect(Object.fromEntries([...got])).toEqual(c.names);
    });
  }
  for (const c of GAME_NAME_CASES) check(`${c.id}: "${c.name}"`, undefined, () => expect(usesGameName(c.name)).toBe(c.uses));
  for (const c of COMMON_CASES) check(`${c.id}: "${c.name}"`, undefined, () => expect(isCommonName(c.name)).toBe(c.common));
  for (const c of TAKEN_CASES) check(`${c.id}: ${JSON.stringify(c.names)}`, undefined, () => expect([...nameWords(c.names)].sort()).toEqual([...c.words].sort()));
  for (const c of NAMELESS_CASES) check(`${c.id}: "${c.name}"`, c.known, () => expect(looksNameless(c.name)).toBe(c.nameless));
});

describe('prose bank: quest texts', () => {
  for (const c of QUEST_TEXT_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(cleanQuestText(c.text, c.min)).toBe(c.clean));
});

describe('prose bank: any text the DM writes through a tool', () => {
  for (const c of DM_TEXT_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(cleanDmText(c.text, c.min)).toBe(c.clean));
});

describe('prose bank: names that are no names of the story world', () => {
  for (const c of STORY_NAME_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(storyNameProblem(c.name, c.heroes)).toBe(c.problem));
});

describe('prose bank: the DM talking about its tools', () => {
  for (const c of META_CASES) check(`${c.id}: ${c.note}`, c.known, () => expect(dropMetaTalk(c.text).dropped).toEqual(c.dropped));
});

describe('prose bank: a line said again', () => {
  for (const c of ECHO_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(isEcho(c.earlier, c.later)).toBe(c.repeat));
});

describe('prose bank: how a person left', () => {
  for (const c of DEPART_CASES) check(`${c.id}: "${c.how}"`, c.known, () => expect(departureStatus(c.how)).toBe(c.status));
});

describe('prose bank: when something happened', () => {
  for (const c of WHEN_CASES) check(`${c.id}: ${c.note}`, c.known, () => expect(parseWhen(c.text, NOW)).toBe(c.at));
  for (const c of SINCE_CASES) check(`${c.id}`, undefined, () => expect(since(NOW - c.delta, NOW)).toBe(c.text));
});

describe('prose bank: who the person is (voices)', () => {
  for (const c of TRAIT_CASES) {
    check(`${c.id}: ${c.note}`, c.known, () => {
      const t = npcTraits({ role: c.role, description: c.description });
      expect(t.gender).toBe(c.gender);
      expect(t.age).toBe(c.age);
      for (const tag of c.tags ?? []) expect(t.tags).toContain(tag);
    });
  }
});

describe('prose bank: language of a reply', () => {
  for (const c of LANGUAGE_CASES) check(`${c.id}: ${c.note}`, c.known, () => expect(replyLanguage(c.text)).toBe(c.lang));
});

describe('prose bank: story devices in a table\'s notes', () => {
  for (const c of MOTIF_CASES) {
    check(`${c.id}: ${c.note}`, c.known, () => expect(MOTIFS.filter((m) => m.re.test(c.text)).map((m) => m.id).sort()).toEqual([...c.motifs].sort()));
  }
});

describe('prose bank: the light of the hour', () => {
  for (const c of BAND_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(inBand(c.band, c.at)).toBe(c.ok));
  for (const c of CUE_CASES) {
    check(`${c.id}: ${c.note}`, undefined, () => {
      const cues = dayCues(c.at);
      for (const w of c.has) expect(cues).toContain(w);
      for (const w of c.hasNot ?? []) expect(cues).not.toContain(w);
    });
  }
});

describe('prose bank: how a fight is closed in the story', () => {
  for (const c of STALL_CASES) check(`${c.id}: ${c.note}`, c.known, () => expect(stallSentences(c.text).length > 0).toBe(c.cue));
  for (const c of REPEAT_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(repeatedFoes(c.fights)).toBe(c.repeat));
});

describe('prose bank: evening cues in the playtest', () => {
  for (const c of EVENING_CASES) check(`${c.id}: ${c.note}`, undefined, () => expect(eveningCues(c.text).length > 0).toBe(c.flagged));
});

it('lists the bugs of the bank that are still open', () => {
  if (stillBroken.length) console.warn(`Prose bank: ${stillBroken.length} known bugs still open\n  ${stillBroken.join('\n  ')}`);
});
