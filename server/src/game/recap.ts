// "Previously on…": when a player sits down again after hours away, the table gets a short narrated recap of the story so
// far, with a picture when illustrations allow. It is written by the Dungeon Master's cheap model from the table's own
// notes (deeds, quests, clues, the last scenes); when that is not possible the server writes a plain one from the same notes.
import { tagged } from '../../../shared/i18n';
import type { SceneMeta } from '../../../shared/types';
import type { Game } from './engine';
import { castOf, type PictureAsk } from './pictures';

/** How long a player must be away before the table recaps the story for them. */
export const RECAP_GAP_MS = 6 * 3600 * 1000;
/** A story shorter than this many scenes has nothing to recap. */
const MIN_SCENES = 3;

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Should this player get a recap now? They have been away for the gap, there is a story, and it is quiet enough to read one. */
export function wantsRecap(game: Game, awayMs: number, gapMs = RECAP_GAP_MS): boolean {
  const s = game.s;
  if (gapMs <= 0 || awayMs < gapMs) return false;
  if (s.phase !== 'explore' || !s.world || s.testMode) return false;
  return s.log.filter((l) => l.kind === 'dm').length >= MIN_SCENES;
}

/** What happened lately, in the table's own words, for the model and for the plain recap. */
export function recapNotes(game: Game): { deeds: string[]; quests: string[]; clues: string[]; scenes: { title: string; text: string }[]; where: string; day: number } {
  const mem = game.s.memory;
  const deeds = mem.deeds.slice(-6).map((d) => clean(d.text, 200));
  const quests = mem.quests.filter((q) => q.status === 'active').slice(-3).map((q) => `${q.title}: ${clean(q.notes[q.notes.length - 1] || q.summary, 220)}`);
  const clues = mem.mysteries.filter((m) => !m.solved && m.clues.length).slice(-2).map((m) => `${m.question}: ${clean(m.clues[m.clues.length - 1].text, 160)}`);
  const scenes = game.s.log.filter((l) => l.kind === 'dm' && l.scene).slice(-3).map((l) => ({ title: l.scene!.title, text: clean(l.text, 420) }));
  return { deeds, quests, clues, scenes, where: game.s.world ? game.stage().where : '', day: game.day() };
}

/** The same notes as one block of plain text for the model. */
export function recapDigest(game: Game): string {
  const n = recapNotes(game);
  const lines = [`Day ${n.day}${n.where ? `, the party is at ${n.where}` : ''}.`];
  if (n.deeds.length) lines.push('Deeds so far (oldest first):', ...n.deeds.map((d) => `- ${d}`));
  if (n.quests.length) lines.push('Open quests:', ...n.quests.map((q) => `- ${q}`));
  if (n.clues.length) lines.push('Open questions:', ...n.clues.map((q) => `- ${q}`));
  if (n.scenes.length) lines.push('The last scenes:', ...n.scenes.map((s) => `- [${s.title}] ${s.text}`));
  return lines.join('\n');
}

/** A plain recap from the notes, for when the model cannot write one. */
export function plainRecap(game: Game): string {
  const t = tagged(game.lang);
  const n = recapNotes(game);
  const out: string[] = [];
  if (n.deeds.length) out.push(n.deeds.slice(-3).join(' '));
  else if (n.scenes.length) out.push(t`The last scene was "${n.scenes[n.scenes.length - 1].title}".`);
  const quest = game.s.memory.quests.filter((q) => q.status === 'active').slice(-1)[0];
  if (quest) out.push(t`The task at hand: ${quest.title}. ${clean(quest.notes[quest.notes.length - 1] || quest.summary, 200)}`);
  if (n.where) out.push(t`The party is at ${n.where}, on day ${n.day}.`);
  return out.join('\n\n');
}

/** The picture for a recap, if illustrations are on and the table may afford it. */
export function recapAsk(game: Game, playerId: string, text: string): PictureAsk | null {
  const hooks = game.pictures;
  if (!hooks || hooks.gate('recap')) return null;
  const mine = game.s.characters.filter((c) => c.ownerId === playerId && !c.dead);
  const who = (mine.length ? mine : game.s.characters.filter((c) => !c.dead)).map((c) => c.name);
  const last = recapNotes(game).scenes.slice(-1)[0];
  const picture = clean(`A quiet establishing picture for the "previously" recap of an adventure: the moment the story stands at. ${last ? `${last.title}. ${last.text}` : text} (The text may be in German.) The heroes are small figures in the scene or seen from behind.`, 700);
  const lower = who.map((n) => n.toLocaleLowerCase());
  const portraits = game.s.characters.filter((c) => c.portraitId && lower.includes(c.name.toLocaleLowerCase())).map((c) => c.portraitId!);
  return { moment: 'recap', picture, cast: castOf(game, who), ...(portraits.length ? { portraits } : {}) };
}

/** Put the recap into the story, for one player, and have it illustrated if it may be. */
export function addRecap(game: Game, playerId: string, text: string) {
  const body = text.trim();
  if (!body) return;
  const ask = recapAsk(game, playerId, body);
  const meta: SceneMeta = { title: tagged(game.lang)`Previously on…`, mood: 'somber', actions: [], imageId: null, ...(ask ? { painting: true } : {}) };
  game.log('recap', body, { scene: meta, forPlayer: playerId });
  if (ask) { game.pictures?.note?.('recap', 'painting'); game.pictures?.paint(game.s.logSeq, ask); }
}
