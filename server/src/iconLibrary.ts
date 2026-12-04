// The server's own icons. A sheet is one picture with four icons in a 2 by 2 grid, painted by the picture service the
// Innkeeper set up; the browser cuts its quarter out and takes the magenta background away (see client/src/game/
// itemArt.ts). Sheets sit in ICONS_DIR/sheets under a name taken from their content, the list in ICONS_DIR/icons.json.
// A repaint asks for four takes of one icon on one sheet, and the Innkeeper picks the one to keep.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Zip, ZipPassThrough, unzipSync } from 'fflate';
import type { ArtRef } from '../../shared/art';
import { ICON_SUBJECTS, ICON_SUBJECT_BY_ID, iconSheetPrompt, type IconLibraryView, type IconSubject, type IconView } from '../../shared/iconLibrary';
import { dayOf } from './day';
import { BIOMES, type Biome } from '../../shared/battlemap';
import { REST_SUBJECTS, parseRestSubject, restScenePrompt, isIndoorRest, type RestLibraryView, type RestRefs } from '../../shared/restScenes';
import { BOARD_LAYERS, BOARD_PLACE, BOARD_SUBJECTS, BOARD_THINGS, boardSubject, groundSheetPrompt, parseBoardSubject, thingsSheetPrompt, type BoardLibraryView, type BoardPart, type BoardSet } from '../../shared/groundLibrary';

export interface IconPainter {
  /** "gemini gemini-3.1-flash-image", for the Innkeeper. */
  label: string;
  usd: number;
  /** Square for icons and boards; wide (3:2) for the rest backdrops. */
  paint(prompt: string, shape?: 'square' | 'wide'): Promise<{ data: Buffer; mime: string }>;
}

/** Who pays: the Innkeeper's account that pressed a button, or the table whose rest asked for a backdrop. */
interface IconPayer { account?: string; table?: string }
interface IconHooks {
  /** The picture service in use, or null when none has a key. Asked again for every sheet. */
  painter: () => IconPainter | null;
  onCost?: (usd: number, payer: IconPayer) => void;
  /** Icons players see changed. */
  onChange?: () => void;
  /** A painted battle board players see changed. */
  onBoardChange?: () => void;
  /** A rest backdrop players see changed. */
  onRestChange?: () => void;
}

export class IconError extends Error {
  constructor(readonly code: 'no_key' | 'not_found' | 'bad_request' | 'busy', detail = '') { super(detail || code); }
}

interface Sheet { id: string; file: string; mime: string; w: number; h: number; subjects: string[]; takes: boolean; usd: number; at: number }
interface Saved {
  sheets: Sheet[];
  /** Subject id to the sheet and quarter (0 top left, 1 top right, 2 bottom left, 3 bottom right) it shows. */
  use: Record<string, { sheet: string; cell: number }>;
  off: string[];
  /** Why the last sheet with this subject failed. */
  errors: Record<string, string>;
}
interface Job { subjects: string[]; takes: boolean; hint: string; payer: IconPayer }

const PARALLEL = 2;
const MAX_BYTES = 30_000_000;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Width and height of a PNG, JPEG or WebP, read from its header. Null when it is none of those. */
export function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
  }
  return null;
}

/** One quarter of a sheet. */
export const cellRect = (s: { w: number; h: number }, cell: number) => {
  const w = Math.floor(s.w / 2), h = Math.floor(s.h / 2);
  return { x: (cell % 2) * w, y: Math.floor(cell / 2) * h, w, h };
};

/** Subjects in the order they are painted: items with items, spells with spells, so a sheet holds things alike. */
const ORDER = [...ICON_SUBJECTS].sort((a, b) => kindOf(a).localeCompare(kindOf(b)) || a.slots[0].localeCompare(b.slots[0]));
function kindOf(s: IconSubject) { const f = s.slots[0]; return f.includes(':') ? f.split(':')[0] : 'item'; }

/** Icons used to be named "author/name" after the set they were first chosen from; the name alone is the id now. */
const bare = (id: string) => id.split('/').pop() ?? id;
/** A subject this library knows: an icon, or a part of a battle board. */
const known = (id: string) => ICON_SUBJECT_BY_ID.has(id) || !!parseBoardSubject(id) || !!parseRestSubject(id);

function cleanSaved(v: Partial<Saved>): Saved {
  const sheets = (Array.isArray(v.sheets) ? v.sheets : []).filter((x) => x && typeof x.id === 'string' && /^[0-9a-f]{20}\.(png|jpg|webp)$/.test(String(x.file)) && Array.isArray(x.subjects))
    .map((x) => ({ ...x, subjects: x.subjects.map((id) => bare(String(id))) }));
  const use: Saved['use'] = {};
  for (const [id, u] of Object.entries(v.use && typeof v.use === 'object' ? v.use : {})) if (u && typeof u.sheet === 'string' && Number.isInteger(u.cell) && u.cell >= 0 && u.cell < 4) use[bare(id)] = u;
  const errors: Saved['errors'] = {};
  for (const [id, why] of Object.entries(v.errors && typeof v.errors === 'object' ? v.errors : {})) errors[bare(id)] = String(why).slice(0, 300);
  return { sheets, use, off: (Array.isArray(v.off) ? v.off : []).map((id) => bare(String(id))), errors };
}

export class IconLibrary {
  private s: Saved;
  private queue: Job[] = [];
  private running: Job[] = [];
  private idle: (() => void)[] = [];

  constructor(private dir: string, private hooks: IconHooks, private now: () => number = Date.now) {
    mkdirSync(join(dir, 'sheets'), { recursive: true });
    this.s = this.load();
  }

  private load(): Saved {
    try { return cleanSaved(JSON.parse(readFileSync(join(this.dir, 'icons.json'), 'utf8'))); } catch { return { sheets: [], use: {}, off: [], errors: {} }; }
  }
  private save() {
    const file = join(this.dir, 'icons.json');
    writeFileSync(`${file}.part`, JSON.stringify(this.s, null, 1));
    renameSync(`${file}.part`, file);
  }

  private sheet(id: string) { return this.s.sheets.find((x) => x.id === id); }
  private src(sh: Sheet) { return `/icons/${sh.file}`; }
  private painting(id: string) { return [...this.queue, ...this.running].some((j) => j.subjects.includes(id)); }

  /** Every picture there is of a subject: its quarter of group sheets, and the four takes of each repaint. */
  private takesOf(id: string) {
    return this.s.sheets.flatMap((sh) => {
      const cells = sh.takes ? (sh.subjects[0] === id ? [0, 1, 2, 3] : []) : sh.subjects.flatMap((x, i) => (x === id ? [i] : []));
      return cells.map((cell) => ({ sheet: sh.id, cell, src: this.src(sh), rect: cellRect(sh, cell) }));
    });
  }

  view(): IconLibraryView {
    const p = this.hooks.painter();
    const icons: IconView[] = ICON_SUBJECTS.map((subj) => {
      const use = this.s.use[subj.id];
      const sh = use && this.sheet(use.sheet);
      const takes = this.takesOf(subj.id);
      return {
        id: subj.id, name: subj.name, slots: subj.slots, painting: this.painting(subj.id),
        ...(sh ? { src: this.src(sh), rect: cellRect(sh, use.cell) } : {}),
        ...(this.s.off.includes(subj.id) ? { disabled: true } : {}),
        ...(takes.length > 1 ? { takes } : {}),
        ...(this.s.errors[subj.id] ? { error: this.s.errors[subj.id] } : {}),
      };
    });
    return {
      canPaint: !!p, painter: p?.label ?? '', usdPerSheet: p?.usd ?? 0, icons,
      missing: icons.filter((i) => !i.src).length, queued: this.queue.length + this.running.length,
      usd: Math.round(this.s.sheets.reduce((n, sh) => n + sh.usd, 0) * 1000) / 1000,
    };
  }

  /** The pictures for the game: every slot whose subject has an icon that is switched on. */
  refs(): Record<string, ArtRef> {
    const out: Record<string, ArtRef> = {};
    for (const subj of ICON_SUBJECTS) {
      const use = this.s.use[subj.id];
      const sh = use && this.sheet(use.sheet);
      if (!sh || this.s.off.includes(subj.id)) continue;
      const ref: ArtRef = { src: this.src(sh), rect: cellRect(sh, use.cell), key: true };
      for (const slot of subj.slots) out[slot] = ref;
    }
    return out;
  }

  /** Put every icon without a picture on the list, four to a sheet. Returns how many sheets were queued. */
  makeMissing(payer: IconPayer = {}): number {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const todo = ORDER.filter((x) => !this.s.use[x.id] && !this.painting(x.id)).map((x) => x.id);
    for (let i = 0; i < todo.length; i += 4) this.queue.push({ subjects: todo.slice(i, i + 4), takes: false, hint: '', payer });
    this.pump();
    return Math.ceil(todo.length / 4);
  }

  /** Four new takes of one icon. The one in use stays until the Innkeeper picks another (a first icon takes the first). */
  repaint(id: unknown, hint: unknown, payer: IconPayer = {}) {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const subj = typeof id === 'string' ? ICON_SUBJECT_BY_ID.get(id) : undefined;
    if (!subj) throw new IconError('not_found');
    if (this.painting(subj.id)) throw new IconError('busy');
    const words = String(hint ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    this.queue.push({ subjects: [subj.id], takes: true, hint: words, payer });
    this.pump();
  }

  /** Use another take of an icon. */
  choose(id: unknown, sheet: unknown, cell: unknown) {
    const subj = typeof id === 'string' ? ICON_SUBJECT_BY_ID.get(id) : undefined;
    if (!subj) throw new IconError('not_found');
    const c = Number(cell);
    if (!this.takesOf(subj.id).some((t) => t.sheet === sheet && t.cell === c)) throw new IconError('bad_request');
    this.s.use[subj.id] = { sheet: String(sheet), cell: c };
    this.save();
    this.hooks.onChange?.();
  }

  setEnabled(id: unknown, on: boolean) {
    const subj = typeof id === 'string' ? ICON_SUBJECT_BY_ID.get(id) : undefined;
    if (!subj) throw new IconError('not_found');
    this.s.off = this.s.off.filter((x) => x !== subj.id);
    if (!on) this.s.off.push(subj.id);
    this.save();
    this.hooks.onChange?.();
  }

  // ---- Battle boards: per kind of place, a sheet of ground textures and a sheet of standing things ----

  /** Every place's battle board as the Innkeeper sees it. */
  boardView(): BoardLibraryView {
    const p = this.hooks.painter();
    const places = BIOMES.map((biome) => {
      const parts = (['ground', 'things'] as BoardPart[]).filter((part) => part === 'ground' || BOARD_THINGS[biome].length > 0).map((part) => {
        const id = boardSubject(biome, part), use = this.s.use[id], sh = use && this.sheet(use.sheet);
        return { part, painting: this.painting(id), ...(sh ? { src: this.src(sh) } : {}), ...(this.s.errors[id] ? { error: this.s.errors[id] } : {}) };
      });
      return { biome, place: BOARD_PLACE[biome], parts, ...(this.s.off.includes(boardSubject(biome, 'ground')) ? { disabled: true } : {}) };
    });
    return {
      canPaint: !!p, painter: p?.label ?? '', usdPerSheet: p?.usd ?? 0, places,
      missing: BOARD_SUBJECTS.filter((id) => !this.s.use[id]).length,
      queued: [...this.queue, ...this.running].filter((j) => parseBoardSubject(j.subjects[0] ?? '')).length,
    };
  }

  /** The painted boards for the game: per place that is switched on, its textures by layer and its things by kind. */
  boardRefs(): Partial<Record<Biome, BoardSet>> {
    const out: Partial<Record<Biome, BoardSet>> = {};
    for (const biome of BIOMES) {
      if (this.s.off.includes(boardSubject(biome, 'ground'))) continue;
      const set: BoardSet = {};
      const g = this.s.use[boardSubject(biome, 'ground')], gs = g && this.sheet(g.sheet);
      if (gs) set.layers = Object.fromEntries(BOARD_LAYERS[biome].map((layer, cell) => [layer, { src: this.src(gs), rect: cellRect(gs, cell) }]));
      const t = this.s.use[boardSubject(biome, 'things')], ts = t && this.sheet(t.sheet);
      if (ts) {
        const things: NonNullable<BoardSet['things']> = {};
        BOARD_THINGS[biome].forEach((thing, cell) => { (things[thing] ??= []).push({ src: this.src(ts), rect: cellRect(ts, cell) }); });
        set.things = things;
      }
      if (set.layers || set.things) out[biome] = set;
    }
    return out;
  }

  /** Paint every board sheet that is missing, one picture each. Returns how many were queued. */
  makeBoards(payer: IconPayer = {}): number {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const todo = BOARD_SUBJECTS.filter((id) => !this.s.use[id] && !this.painting(id));
    for (const id of todo) this.queue.push({ subjects: [id], takes: false, hint: '', payer });
    this.pump();
    return todo.length;
  }

  /** Paint one part of a place's board again; the new sheet replaces the old one when it arrives. */
  repaintBoard(biome: unknown, part: unknown, hint: unknown, payer: IconPayer = {}) {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const id = typeof biome === 'string' && (part === 'ground' || part === 'things') ? `board:${biome}:${part}` : '';
    if (!BOARD_SUBJECTS.includes(id)) throw new IconError('not_found');
    if (this.painting(id)) throw new IconError('busy');
    const words = String(hint ?? '').split('').filter((ch) => ch >= ' ').join('').replace(/\s+/g, ' ').trim().slice(0, 200);
    this.queue.push({ subjects: [id], takes: false, hint: words, payer });
    this.pump();
  }

  /** Switch a place's painted board off (the board is then painted in the browser, as before) or on again. */
  setBoardEnabled(biome: unknown, on: boolean) {
    const id = typeof biome === 'string' ? `board:${biome}:ground` : '';
    if (!BOARD_SUBJECTS.includes(id)) throw new IconError('not_found');
    this.s.off = this.s.off.filter((x) => x !== id);
    if (!on) this.s.off.push(id);
    this.save();
    this.hooks.onBoardChange?.();
  }

  // ---- Rest backdrops: per kind of place (and day or night under the sky), the empty spot round the fire ----

  /** Every rest backdrop as the Innkeeper sees it. */
  restView(): RestLibraryView {
    const p = this.hooks.painter();
    const scenes = REST_SUBJECTS.map((subject) => {
      const { place, light } = parseRestSubject(subject)!;
      const use = this.s.use[subject], sh = use && this.sheet(use.sheet);
      return {
        subject, place, light, indoor: isIndoorRest(place), painting: this.painting(subject),
        ...(sh ? { src: this.src(sh) } : {}),
        ...(this.s.errors[subject] ? { error: this.s.errors[subject] } : {}),
        ...(this.s.off.includes(subject) ? { disabled: true } : {}),
      };
    });
    return {
      canPaint: !!p, painter: p?.label ?? '', usdPerSheet: p?.usd ?? 0, scenes,
      missing: scenes.filter((x) => !x.src).length,
      queued: [...this.queue, ...this.running].filter((j) => parseRestSubject(j.subjects[0] ?? '')).length,
    };
  }

  /** The rest backdrops for the game: subject to picture, for those painted and switched on. */
  restRefs(): RestRefs {
    const out: RestRefs = {};
    for (const id of REST_SUBJECTS) {
      const use = this.s.use[id], sh = use && this.sheet(use.sheet);
      if (sh && !this.s.off.includes(id)) out[id] = this.src(sh);
    }
    return out;
  }

  /**
   * Whether a table's rest may ask for this backdrop now: a known subject that is not painted, not being painted and
   * did not fail before (the Innkeeper paints a failed one again by hand, so a refusal is not paid for again and again).
   */
  restWanted(id: string): boolean {
    return REST_SUBJECTS.includes(id) && !this.s.use[id] && !this.painting(id) && !this.s.errors[id] && !this.s.off.includes(id) && !!this.hooks.painter();
  }

  /** Paint one rest backdrop: the first time a table rests in such a place, or again from the Innkeeper with a wish. */
  paintRest(id: unknown, hint: unknown = '', payer: IconPayer = {}) {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const subject = typeof id === 'string' && REST_SUBJECTS.includes(id) ? id : '';
    if (!subject) throw new IconError('not_found');
    if (this.painting(subject)) throw new IconError('busy');
    const words = String(hint ?? '').split('').filter((ch) => ch >= ' ').join('').replace(/\s+/g, ' ').trim().slice(0, 200);
    this.queue.push({ subjects: [subject], takes: false, hint: words, payer });
    this.pump();
  }

  /** Paint every rest backdrop that is missing, one picture each. Returns how many were queued. */
  makeRests(payer: IconPayer = {}): number {
    if (!this.hooks.painter()) throw new IconError('no_key');
    const todo = REST_SUBJECTS.filter((id) => !this.s.use[id] && !this.painting(id));
    for (const id of todo) this.queue.push({ subjects: [id], takes: false, hint: '', payer });
    this.pump();
    return todo.length;
  }

  /** Switch a rest backdrop off (the scene is then drawn in the browser, as before) or on again. */
  setRestEnabled(id: unknown, on: boolean) {
    const subject = typeof id === 'string' && REST_SUBJECTS.includes(id) ? id : '';
    if (!subject) throw new IconError('not_found');
    this.s.off = this.s.off.filter((x) => x !== subject);
    if (!on) this.s.off.push(subject);
    this.save();
    this.hooks.onRestChange?.();
  }

  whenIdle(): Promise<void> {
    if (!this.running.length && !this.queue.length) return Promise.resolve();
    return new Promise((r) => this.idle.push(r));
  }

  private pump() {
    while (this.running.length < PARALLEL && this.queue.length) {
      const job = this.queue.shift()!;
      this.running.push(job);
      void this.paint(job).finally(() => {
        this.running = this.running.filter((j) => j !== job);
        this.pump();
        if (!this.running.length && !this.queue.length) for (const r of this.idle.splice(0)) r();
      });
    }
  }

  private async paint(job: Job) {
    const painter = this.hooks.painter();
    const board = parseBoardSubject(job.subjects[0] ?? '');
    const rest = parseRestSubject(job.subjects[0] ?? '');
    const subjects: IconSubject[] = board
      ? [{ id: job.subjects[0], name: `battle ${board.part} for ${BOARD_PLACE[board.biome]}`, slots: [] }]
      : rest ? [{ id: job.subjects[0], name: `rest scene (${rest.place}, ${rest.light})`, slots: [] }]
      : job.subjects.map((id) => ICON_SUBJECT_BY_ID.get(id)).filter((x): x is IconSubject => !!x);
    const fail = (why: string) => {
      for (const id of job.subjects) this.s.errors[id] = why.slice(0, 300);
      this.save();
      console.warn(`[icons] Could not paint ${subjects.map((x) => x.name).join(', ')}: ${why}`);
    };
    if (!painter) { fail('no picture service with a key'); return; }
    let painted;
    try {
      const prompt = rest ? restScenePrompt(rest.place, rest.light, job.hint) : !board ? iconSheetPrompt(subjects, job.hint) : board.part === 'ground' ? groundSheetPrompt(board.biome, job.hint) : thingsSheetPrompt(board.biome, job.hint);
      painted = await painter.paint(prompt, rest ? 'wide' : 'square');
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
      return;
    }
    // A picture that came back is paid for, even when it turns out unusable.
    this.hooks.onCost?.(painter.usd, job.payer);
    const size = imageSize(painted.data);
    if (!size || painted.data.length > MAX_BYTES || !EXT[painted.mime]) { fail('the picture service sent something that is not a picture'); return; }
    const file = `${createHash('sha256').update(painted.data).digest('hex').slice(0, 20)}.${EXT[painted.mime]}`;
    writeFileSync(join(this.dir, 'sheets', `${file}.part`), painted.data);
    renameSync(join(this.dir, 'sheets', `${file}.part`), join(this.dir, 'sheets', file));
    const sheet: Sheet = { id: `sheet-${randomBytes(5).toString('hex')}`, file, mime: painted.mime, ...size, subjects: job.subjects, takes: job.takes, usd: painter.usd, at: this.now() };
    this.s.sheets.push(sheet);
    job.subjects.forEach((id, i) => {
      delete this.s.errors[id];
      // A repaint leaves the icon in use alone; a new icon takes its quarter.
      // A battle board always takes its newest sheet.
      if (board || rest) this.s.use[id] = { sheet: sheet.id, cell: 0 };
      else if (!job.takes || !this.s.use[id]) this.s.use[id] = { sheet: sheet.id, cell: job.takes ? 0 : i };
    });
    this.save();
    console.log(`[icons] Painted ${job.takes ? `four takes of ${subjects[0]?.name}` : subjects.map((x) => x.name).join(', ')} ($${painter.usd.toFixed(3)}).`);
    if (board) this.hooks.onBoardChange?.();
    else if (rest) this.hooks.onRestChange?.();
    else this.hooks.onChange?.();
  }

  /** The sheet files that exist, as backup paths ("icons/<name>") with where they are. */
  mediaFiles(): { rel: string; abs: string }[] {
    return this.s.sheets.filter((sh) => existsSync(join(this.dir, 'sheets', sh.file))).map((sh) => ({ rel: `icons/${sh.file}`, abs: join(this.dir, 'sheets', sh.file) }));
  }

  /** Where a sheet file of a backup goes, or null when the name is not one of ours. */
  mediaTarget(name: string): string | null {
    return /^[0-9a-f]{20}\.(png|jpg|webp)$/.test(name) ? join(this.dir, 'sheets', name) : null;
  }

  /** The list of icons without the pictures, for the daily backup. */
  exportable() { return this.s; }

  /** Take in sheets and choices from a backup whose sheet files are still in the folder. What is already here wins. */
  restoreList(d: unknown): number {
    const v = cleanSaved((d ?? {}) as Partial<Saved>);
    return this.merge(v, (sh) => existsSync(join(this.dir, 'sheets', sh.file)));
  }

  private merge(v: Saved, haveFile: (sh: Sheet) => boolean): number {
    let added = 0;
    for (const sh of v.sheets) {
      if (this.sheet(sh.id) || !haveFile(sh)) continue;
      this.s.sheets.push(sh);
      added++;
    }
    for (const [id, u] of Object.entries(v.use)) if (!this.s.use[id] && this.sheet(u.sheet) && known(id)) this.s.use[id] = u;
    for (const id of v.off) if (!this.s.off.includes(id) && known(id)) this.s.off.push(id);
    if (added) { this.save(); this.hooks.onChange?.(); }
    return added;
  }

  /** Put a downloaded icons zip back. Sheets already here are skipped. */
  restoreZip(zip: Uint8Array): { added: number; skipped: number } {
    let files: Record<string, Uint8Array>;
    try { files = unzipSync(zip); } catch { throw new IconError('bad_request', 'not a zip'); }
    let meta: Partial<Saved> & { format?: unknown };
    try { meta = JSON.parse(new TextDecoder().decode(files['icons.json'])); } catch { throw new IconError('bad_request', 'no icons.json'); }
    if (meta.format !== 'hearthforge-icons') throw new IconError('bad_request', 'not a Hearthforge icons zip');
    const v = cleanSaved(meta);
    let skipped = 0;
    mkdirSync(join(this.dir, 'sheets'), { recursive: true });
    const ok = (sh: Sheet) => {
      const bytes = files[`sheets/${sh.file}`];
      const size = bytes ? imageSize(Buffer.from(bytes)) : null;
      if (!bytes || !size || bytes.length > MAX_BYTES || createHash('sha256').update(bytes).digest('hex').slice(0, 20) !== sh.file.split('.')[0]) { skipped++; return false; }
      if (!existsSync(join(this.dir, 'sheets', sh.file))) writeFileSync(join(this.dir, 'sheets', sh.file), bytes);
      return true;
    };
    const added = this.merge(v, ok);
    return { added, skipped };
  }

  /** The sheet behind /icons/<name>, or null. */
  file(name: string): { path: string; mime: string } | null {
    const sh = this.s.sheets.find((x) => x.file === name);
    const path = sh && join(this.dir, 'sheets', sh.file);
    return sh && path && existsSync(path) ? { path, mime: sh.mime } : null;
  }

  /** Every sheet and icons.json, as a zip, for the Innkeeper's own copy. */
  archive(res: ServerResponse) {
    const day = dayOf(this.now());
    res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="hearthforge-icons-${day}.zip"`, 'cache-control': 'no-store' });
    const zip = new Zip((err, chunk, final) => {
      if (err) { console.warn('[icons] zip failed:', err); res.destroy(err); return; }
      res.write(chunk);
      if (final) res.end();
    });
    const list = new ZipPassThrough('icons.json');
    zip.add(list);
    list.push(new TextEncoder().encode(JSON.stringify({ format: 'hearthforge-icons', version: 1, ...this.s }, null, 1)), true);
    const sheets = this.s.sheets.filter((sh) => existsSync(join(this.dir, 'sheets', sh.file)));
    const next = (i: number) => {
      if (i >= sheets.length) { zip.end(); return; }
      const part = new ZipPassThrough(`sheets/${sheets[i].file}`);
      zip.add(part);
      const stream = createReadStream(join(this.dir, 'sheets', sheets[i].file));
      stream.on('data', (c) => part.push(c as Uint8Array));
      stream.on('end', () => { part.push(new Uint8Array(0), true); next(i + 1); });
      stream.on('error', () => { part.push(new Uint8Array(0), true); next(i + 1); });
    };
    next(0);
  }

  summary(): string {
    const have = ICON_SUBJECTS.filter((x) => this.s.use[x.id]).length;
    return `${have} of ${ICON_SUBJECTS.length} own icons`;
  }
}
