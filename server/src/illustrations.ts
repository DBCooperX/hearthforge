// Story illustrations on the server: what the Innkeeper set up, which pictures were painted, and the painting itself.
// Pictures live in the data folder (pictures/<id>.<ext>) with an index beside them, and are served to the browsers
// of the table by an id nobody can guess. See shared/illustrations.ts.
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { Zip, ZipPassThrough, unzipSync } from 'fflate';
import { imageSize } from './iconLibrary';
import { join } from 'node:path';
import {
  DEFAULT_PICTURE_CONFIG, PICTURE_KEYS, PORTRAIT_STYLE, PICTURE_MOMENTS, PICTURE_PROVIDERS, PICTURE_STYLES, STYLE_PROMPTS, pictureRefs, pictureUsd,
  type FigureKey, type PictureAskNote, type PictureConfig, type PictureGate, type PictureInfo, type PictureLibrary, type PictureMoment, type PictureProvider,
} from '../../shared/illustrations';
import { readJson, writePrivate } from './admin/config';
import { PAINTERS, PictureFailure, type PaintRequest } from './pictureServices';
import { monsterFigurePrompt, npcPortraitKey, npcPortraitPrompt, picturePrompt, portraitKey, portraitPrompt, type PictureAsk } from './game/pictures';
import { baseLook } from '../../shared/monsterLook';
import type { Character, Npc } from '../../shared/types';
import { dayOf } from './day';

export class PictureError extends Error {
  constructor(readonly code: 'bad_request' | 'no_key' | 'refused' | 'failed' | 'busy' | 'not_found') { super(code); }
}

interface Stored extends Omit<PictureInfo, 'url'> { file: string; mime: string; /** The account a portrait was made for. */ account?: string }

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_INDEX = 5000;
const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);
const ID = /^[a-f0-9]{18}$/;

/** A test picture, to try a style. */
const SAMPLE: PictureAsk = {
  moment: 'boss',
  picture: 'In a torchlit crypt, a towering skeletal knight in rusted armour rises from an open sarcophagus, green fire in its eyes, while two heroes raise sword and lantern against it.',
  cast: [
    'Brann: a dwarf man, fighter, tan skin, red short hair, a long braided beard, clothes and trim in red. Broad-shouldered, dented steel breastplate.',
    'Mira: a human woman, cleric, fair skin, auburn braid, clothes and trim in white. Holds up a brass lantern and a holy symbol.',
  ],
};

interface PaintJob {
  table: string;
  tableTitle: string;
  entry: number;
  ask: PictureAsk;
  where?: string;
  time?: string;
}

export class Illustrator {
  private config: PictureConfig;
  private index: Stored[];
  private readonly configFile: string;
  private readonly indexFile: string;
  /** Tables with a picture being painted right now. */
  private busy = new Set<string>();
  /** The latest requests for pictures and what came of them (kept in memory only). */
  private asks: PictureAskNote[] = [];
  /** Portraits that failed in this run, by table, hero and look, so a refusal is not paid for again and again. */
  private failedPortraits = new Set<string>();
  /** The same for the portraits of people the party met, by table, person and look. */
  private failedNpcs = new Set<string>();
  private lastError = '';
  /** The newest painted figure of each subject. */
  private figures = new Map<string, string>();
  /** Figures that failed in this run, so a refusal is not paid for again and again. */
  private failedFigures = new Set<string>();

  constructor(private dir: string, private keyOf: (name: string) => string, private fetchFn: typeof fetch = fetch, private now: () => number = Date.now) {
    mkdirSync(dir, { recursive: true });
    this.configFile = join(dir, 'config.json');
    this.indexFile = join(dir, 'index.json');
    this.config = cleanConfig(readJson<Partial<PictureConfig>>(this.configFile, {}), DEFAULT_PICTURE_CONFIG);
    const saved = readJson<Stored[]>(this.indexFile, []);
    this.index = Array.isArray(saved) ? saved.filter((p) => p && ID.test(p.id) && typeof p.file === 'string') : [];
    this.indexFigures();
  }

  private indexFigures() {
    this.figures.clear();
    for (const p of this.index) if (p.moment === 'figure' && p.subject) this.figures.set(p.subject, p.id);
  }

  /** The painted battle figure of a subject, while figures are on. Off, everyone sees the drawn ones again at once. */
  figure(subject: string): string | null {
    return this.config.on && this.config.figures ? this.figures.get(subject) ?? null : null;
  }

  /** Why no figure may be painted for this subject now, or null. Credits are checked by whoever bills. */
  figureGate(subject: string): PictureGate | 'figures' | 'done' | null {
    const cfg = this.config;
    if (!cfg.on) return 'off';
    if (!cfg.figures) return 'figures';
    if (!this.key(cfg.provider)) return 'no_key';
    if (this.figures.has(subject)) return 'done';
    if (this.busy.has(`figure:${subject}`) || this.failedFigures.has(subject)) return 'busy';
    if (cfg.monthUsd > 0 && this.spent(monthOf).usd + pictureUsd(cfg, cfg.provider, this.model) > cfg.monthUsd) return 'month';
    return null;
  }

  /**
   * Paint a battle figure on a flat key colour. A hero's portrait goes along so the figure is the same person.
   * Resolves to the picture once it is kept; `bill` is told what it cost.
   */
  async paintFigure(job: { table: string; tableTitle: string; subject: string; caption: string; prompt: string; key: FigureKey; tall: boolean; portraitId?: string; account?: string }, bill: (usd: number) => void): Promise<PictureInfo> {
    const cfg = this.config;
    const provider = cfg.provider, model = this.model, key = this.key(provider);
    if (!key) throw new PictureError('no_key');
    const busyKey = `figure:${job.subject}`;
    if (this.busy.has(busyKey)) throw new PictureError('busy');
    this.busy.add(busyKey);
    try {
      const portrait = job.portraitId ? this.index.find((p) => p.id === job.portraitId) : null;
      const refs: PaintRequest['refs'] = [];
      if (portrait && pictureRefs(provider, model) > 0) { try { refs.push({ mime: portrait.mime, data: readFileSync(join(this.dir, portrait.file)) }); } catch { /* gone: paint from the words */ } }
      let painted;
      try {
        painted = await PAINTERS[provider](this.fetchFn, model, key, { prompt: job.prompt, refs, tall: job.tall, square: !job.tall });
      } catch (err) {
        this.failedFigures.add(job.subject);
        this.lastError = err instanceof Error ? err.message : String(err);
        console.warn(`[pictures] figure of ${job.caption}: ${this.lastError}`);
        throw new PictureError(err instanceof PictureFailure ? err.code : 'failed');
      }
      const stored = this.keep(painted, { table: job.table, tableTitle: job.tableTitle, entry: 0, moment: 'figure', subject: job.subject, caption: job.caption, provider, model, usd: pictureUsd(cfg, provider, model), ...(job.account ? { account: job.account } : {}), keyColor: job.key });
      this.figures.set(job.subject, stored.id);
      console.log(`[pictures] painted the battle figure of ${job.caption} (${stored.id}) with ${provider} ${model}`);
      bill(stored.usd);
      return view(stored);
    } finally {
      this.busy.delete(busyKey);
    }
  }

  private key(p: PictureProvider) { return this.keyOf(PICTURE_KEYS[p]).trim(); }
  private get model() { return this.config.models[this.config.provider]; }

  get enabled() { return this.config.on && !!this.key(this.config.provider); }

  /**
   * The picture service the Innkeeper chose, for the server's own icons, or null without a key. Icons are painted
   * when the Innkeeper presses the button, so they do not wait for story illustrations to be switched on.
   */
  iconPainter(): { label: string; usd: number; paint(prompt: string, shape?: 'square' | 'wide'): Promise<{ data: Buffer; mime: string }> } | null {
    const cfg = this.config, provider = cfg.provider, model = this.model, key = this.key(provider);
    if (!key) return null;
    return { label: `${provider} ${model}`, usd: pictureUsd(cfg, provider, model), paint: (prompt, shape = 'square') => PAINTERS[provider](this.fetchFn, model, key, { prompt, refs: [], square: shape === 'square' }) };
  }

  /**
   * Why a table's rest may not have its place's backdrop painted now, or null. Unlike the icons, which the Innkeeper
   * paints by hand, these are asked for by play, so they follow the story pictures' switch and the monthly budget.
   * Credits are checked by whoever bills.
   */
  backdropGate(): PictureGate | null {
    const cfg = this.config;
    if (!cfg.on) return 'off';
    if (!this.key(cfg.provider)) return 'no_key';
    if (cfg.monthUsd > 0 && this.spent(monthOf).usd + pictureUsd(cfg, cfg.provider, this.model) > cfg.monthUsd) return 'month';
    return null;
  }

  /** Dollars and pictures since the start of the month, or of the day. */
  private spent(since: (ms: number) => string) {
    const now = since(this.now());
    const list = this.index.filter((p) => since(p.at) === now);
    return { count: list.length, usd: Math.round(list.reduce((n, p) => n + p.usd, 0) * 1000) / 1000 };
  }

  /** Remember a request, or a scene that could have had a picture, for the Innkeeper's list. A repeat in a row is counted. */
  noteAsk(note: Omit<PictureAskNote, 'at' | 'count'>) {
    // Portraits and figures are asked for on every update of a table, so a repeat among the last few lines is counted
    // too, and a credit refusal does not push the scenes off the list.
    const last = this.asks.slice(-6).reverse().find((a) => a.table === note.table && a.moment === note.moment && a.outcome === note.outcome && (a === this.asks[this.asks.length - 1] || ['portrait', 'npc', 'figure', 'rest'].includes(a.moment)));
    if (last) { last.count++; last.at = this.now(); }
    else {
      this.asks.push({ ...note, at: this.now(), count: 1 });
      if (this.asks.length > 40) this.asks.shift();
      if (note.outcome !== 'painting' && note.outcome !== 'made_by_server') console.log(`[pictures] ${note.table}: ${note.moment} ${note.outcome}`);
    }
  }

  /** Why no picture may be painted at this table now, or null. Credits are checked by whoever bills. */
  gate(table: string, moment: PictureMoment): PictureGate | null {
    const c = this.config;
    if (!c.on) return 'off';
    if (!this.key(c.provider)) return 'no_key';
    if (!c.moments[moment]) return 'moment';
    if (this.busy.has(table)) return 'busy';
    if (c.monthUsd > 0 && this.spent(monthOf).usd + pictureUsd(c, c.provider, this.model) > c.monthUsd) return 'month';
    return null;
  }

  /** The style sentence for the prompt. */
  private styleText(): string {
    const c = this.config;
    return c.style === 'custom' && c.customStyle.trim() ? c.customStyle.trim() : STYLE_PROMPTS[c.style === 'custom' ? 'ink' : c.style];
  }

  /** The portraits of the heroes in the picture, then the newest scenes of this table, to keep its people looking the same. */
  private refsFor(table: string, max: number, portraits: string[] = []): PaintRequest['refs'] {
    if (max <= 0) return [];
    const out: PaintRequest['refs'] = [];
    const ordered = [...portraits.map((id) => this.index.find((p) => p.id === id)).filter((p): p is Stored => !!p), ...[...this.index].reverse().filter((p) => p.table === table && p.moment !== 'portrait' && p.moment !== 'npc' && p.moment !== 'figure')];
    for (const p of ordered) {
      const file = join(this.dir, p.file);
      try { out.push({ mime: p.mime, data: readFileSync(file) }); } catch { continue; }
      if (out.length >= max) break;
    }
    return out;
  }

  /** Paint a picture and keep it. Resolves to the picture; `bill` is told what it cost, once it exists. */
  async paint(job: PaintJob, bill: (usd: number) => void): Promise<PictureInfo> {
    const c = this.config;
    const provider = c.provider, model = this.model, key = this.key(provider);
    if (!key) throw new PictureError('no_key');
    if (this.busy.has(job.table)) throw new PictureError('busy');
    this.busy.add(job.table);
    try {
      const refs = this.refsFor(job.table, pictureRefs(provider, model), job.ask.portraits);
      const prompt = picturePrompt(this.styleText(), job.ask, { where: job.where, time: job.time, refs: refs.length });
      const started = this.now();
      let painted;
      try {
        painted = await PAINTERS[provider](this.fetchFn, model, key, { prompt, refs });
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        console.warn(`[pictures] ${provider} ${model}: ${this.lastError}`);
        if (err instanceof PictureFailure) throw new PictureError(err.code);
        throw new PictureError('failed');
      }
      const stored = this.keep(painted, {
        table: job.table, tableTitle: job.tableTitle, entry: job.entry, moment: job.table === 'sample' ? 'sample' : job.ask.moment,
        caption: job.ask.picture, provider, model, usd: pictureUsd(c, provider, model),
      });
      const id = stored.id, usd = stored.usd;
      console.log(`[pictures] painted ${id} for ${job.table} (${stored.moment}) with ${provider} ${model} in ${Math.round((this.now() - started) / 1000)} s`);
      bill(usd);
      return view(stored);
    } finally {
      this.busy.delete(job.table);
    }
  }

  /** Whether a player's own picture can steer a portrait now: portraits are painted and the painter takes pictures. */
  canUseReference(): boolean {
    const cfg = this.config;
    return cfg.on && cfg.portraits && !!this.key(cfg.provider) && pictureRefs(cfg.provider, this.model) > 0;
  }

  /** Why no portrait may be painted for this hero now, or null. */
  portraitGate(table: string, c: Character): PictureGate | 'portraits' | 'done' | null {
    const cfg = this.config;
    if (!cfg.on) return 'off';
    if (!cfg.portraits) return 'portraits';
    if (!this.key(cfg.provider)) return 'no_key';
    // Hero ids (pc1, pc2 ...) start over at every table, so every key here names the table as well.
    const key = `${table}|${c.id}|${portraitKey(c)}`;
    if (c.portraitKey === portraitKey(c)) return 'done';
    if (this.busy.has(`portrait:${table}:${c.id}`) || this.failedPortraits.has(key)) return 'busy';
    if (cfg.monthUsd > 0 && this.spent(monthOf).usd + pictureUsd(cfg, cfg.provider, this.model) > cfg.monthUsd) return 'month';
    return null;
  }

  /** Paint a hero's portrait from the choices made in the creator, in the one portrait style every hero shares. */
  async paintPortrait(job: { table: string; tableTitle: string; account: string; hero: Character; /** The owner's own picture of the hero, as a reference for the painter. */ reference?: { mime: string; data: Buffer } | null }, bill: (usd: number) => void): Promise<PictureInfo & { key: string }> {
    const cfg = this.config;
    const provider = cfg.provider, model = this.model, key = this.key(provider);
    const look = portraitKey(job.hero);
    if (!key) throw new PictureError('no_key');
    const busyKey = `portrait:${job.table}:${job.hero.id}`;
    if (this.busy.has(busyKey)) throw new PictureError('busy');
    this.busy.add(busyKey);
    try {
      let painted;
      try {
        // The player's own picture goes along when the painter takes pictures; it is repainted, never kept in the portrait.
        const reference = job.reference && pictureRefs(provider, model) > 0 ? [job.reference] : [];
        painted = await PAINTERS[provider](this.fetchFn, model, key, { prompt: portraitPrompt(PORTRAIT_STYLE, job.hero, reference.length > 0), refs: reference, square: true });
      } catch (err) {
        this.failedPortraits.add(`${job.table}|${job.hero.id}|${look}`);
        this.lastError = err instanceof Error ? err.message : String(err);
        console.warn(`[pictures] portrait of ${job.hero.name}: ${this.lastError}`);
        throw new PictureError(err instanceof PictureFailure ? err.code : 'failed');
      }
      const stored = this.keep(painted, { table: job.table, tableTitle: job.tableTitle, entry: 0, moment: 'portrait', caption: job.hero.name, provider, model, usd: pictureUsd(cfg, provider, model), account: job.account });
      console.log(`[pictures] painted the portrait of ${job.hero.name} (${stored.id}) with ${provider} ${model}`);
      bill(stored.usd);
      return { ...view(stored), key: look };
    } finally {
      this.busy.delete(busyKey);
    }
  }

  /** Why no portrait may be painted for this person now, or null. The limit is per table and day; the table pays. */
  npcPortraitGate(table: string, n: Pick<Npc, 'id' | 'portraitKey'> & Parameters<typeof npcPortraitKey>[0]): PictureGate | 'npcs' | 'done' | null {
    const cfg = this.config;
    if (!cfg.on) return 'off';
    if (!cfg.npcPortraits) return 'npcs';
    if (!this.key(cfg.provider)) return 'no_key';
    const look = npcPortraitKey(n);
    if (!look || n.portraitKey === look) return 'done';
    if (this.busy.has(`npc:${table}:${n.id}`) || this.failedNpcs.has(`${table}|${n.id}|${look}`)) return 'busy';
    if (cfg.monthUsd > 0 && this.spent(monthOf).usd + pictureUsd(cfg, cfg.provider, this.model) > cfg.monthUsd) return 'month';
    return null;
  }

  /** Paint the portrait of a person the party met, in the one portrait style the heroes share. */
  async paintNpcPortrait(job: { table: string; tableTitle: string; npc: Npc }, bill: (usd: number) => void): Promise<PictureInfo & { key: string }> {
    const cfg = this.config;
    const provider = cfg.provider, model = this.model, key = this.key(provider);
    const look = npcPortraitKey(job.npc);
    if (!key) throw new PictureError('no_key');
    const busyKey = `npc:${job.table}:${job.npc.id}`;
    if (this.busy.has(busyKey)) throw new PictureError('busy');
    this.busy.add(busyKey);
    try {
      let painted;
      try {
        painted = await PAINTERS[provider](this.fetchFn, model, key, { prompt: npcPortraitPrompt(PORTRAIT_STYLE, job.npc), refs: [], square: true });
      } catch (err) {
        this.failedNpcs.add(`${job.table}|${job.npc.id}|${look}`);
        this.lastError = err instanceof Error ? err.message : String(err);
        console.warn(`[pictures] portrait of ${job.npc.name}: ${this.lastError}`);
        throw new PictureError(err instanceof PictureFailure ? err.code : 'failed');
      }
      const stored = this.keep(painted, { table: job.table, tableTitle: job.tableTitle, entry: 0, moment: 'npc', caption: job.npc.name, provider, model, usd: pictureUsd(cfg, provider, model) });
      console.log(`[pictures] painted the portrait of ${job.npc.name} (${stored.id}) for ${job.table} with ${provider} ${model}`);
      bill(stored.usd);
      return { ...view(stored), key: look };
    } finally {
      this.busy.delete(busyKey);
    }
  }

  /** Write a painted picture to disk and into the index. */
  private keep(painted: { data: Buffer; mime: string }, info: Omit<Stored, 'id' | 'file' | 'mime' | 'at'>): Stored {
    const id = randomBytes(9).toString('hex');
    const file = `${id}.${EXT[painted.mime] ?? 'png'}`;
    writeFileSync(join(this.dir, file), painted.data);
    const stored: Stored = { ...info, id, at: this.now(), file, mime: EXT[painted.mime] ? painted.mime : 'image/png' };
    this.index.push(stored);
    if (this.index.length > MAX_INDEX) { this.index.splice(0, this.index.length - MAX_INDEX); this.indexFigures(); }
    this.save();
    this.lastError = '';
    return stored;
  }

  /** A test picture in the current style, for the Innkeeper. */
  sample(bill: (usd: number) => void): Promise<PictureInfo> {
    return this.paint({ table: 'sample', tableTitle: '', entry: 0, ask: SAMPLE, where: 'A crypt under an old chapel', time: 'night' }, bill);
  }

  /** A test portrait in the shared portrait style, for the Innkeeper. */
  async samplePortrait(bill: (usd: number) => void): Promise<PictureInfo> {
    const hero = { id: 'sample', name: 'Brann', speciesId: 'dwarf', classId: 'fighter', className: 'Fighter', gender: 'male', look: { skin: 'tan', hair: 'short', hairColor: 'auburn', beard: 'braided', color: 'red' }, appearance: 'Broad-shouldered, a dented steel breastplate and a round shield on his back.', dead: false } as unknown as Character;
    const p = await this.paintPortrait({ table: 'sample', tableTitle: '', account: '', hero }, bill);
    const stored = this.index.find((x) => x.id === p.id);
    if (stored) { stored.moment = 'sample'; this.save(); }
    return { ...p, moment: 'sample' };
  }

  /** A test battle figure, a goblin, for the Innkeeper. It does not stand in for real goblins. */
  async sampleFigure(bill: (usd: number) => void): Promise<PictureInfo> {
    const look = baseLook('humanoid', 'small', 'green', { weapon: 'sword', armor: 'leather' });
    const { prompt, key } = monsterFigurePrompt({ id: 'goblin', name: 'Goblin', type: 'humanoid', look }, look);
    const subject = `sample:${randomBytes(4).toString('hex')}`;
    const p = await this.paintFigure({ table: 'sample', tableTitle: '', subject, caption: 'Goblin', prompt, key, tall: true }, bill);
    const stored = this.index.find((x) => x.id === p.id);
    if (stored) { stored.moment = 'sample'; this.save(); }
    this.figures.delete(subject);
    return { ...p, moment: 'sample' };
  }


  // ------------------------------------------------------------------ keeping a copy

  /** The index and the setup without the picture files, for the backup. The files travel next to it. */
  exportable() { return { index: this.index, config: this.config }; }

  /** The picture files that exist, as backup paths ("pictures/<name>") with where they are. */
  mediaFiles(): { rel: string; abs: string }[] {
    return this.index.filter((p) => existsSync(join(this.dir, p.file))).map((p) => ({ rel: `pictures/${p.file}`, abs: join(this.dir, p.file) }));
  }

  /** Where a picture file of a backup goes, or null when the name is not one of ours. */
  mediaTarget(name: string): string | null {
    return /^[a-f0-9]{18}\.(png|jpg|webp)$/.test(name) ? join(this.dir, name) : null;
  }

  /** Take in index entries whose file is in the folder (`haveFile`). Pictures already here win. Returns how many came back. */
  private merge(list: unknown, haveFile: (p: Stored) => boolean): number {
    if (!Array.isArray(list)) return 0;
    const known = new Set(this.index.map((p) => p.id));
    let added = 0;
    for (const raw of list as Partial<Stored>[]) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID.test(raw.id) || known.has(raw.id)) continue;
      const mime = typeof raw.mime === 'string' && EXT[raw.mime] ? raw.mime : null;
      if (!mime || raw.file !== `${raw.id}.${EXT[mime]}` || !PICTURE_PROVIDERS.includes(raw.provider as PictureProvider)) continue;
      const entry: Stored = {
        id: raw.id, file: raw.file, mime,
        table: String(raw.table ?? '').slice(0, 64), tableTitle: String(raw.tableTitle ?? '').slice(0, 120), entry: Number.isFinite(raw.entry) ? Number(raw.entry) : 0,
        moment: (typeof raw.moment === 'string' ? raw.moment.slice(0, 24) : 'scene') as Stored['moment'],
        caption: String(raw.caption ?? '').slice(0, 600), provider: raw.provider as PictureProvider, model: String(raw.model ?? '').slice(0, 120),
        usd: Number.isFinite(raw.usd) ? Number(raw.usd) : 0, at: Number.isFinite(raw.at) ? Number(raw.at) : this.now(),
        ...(typeof raw.subject === 'string' ? { subject: raw.subject.slice(0, 200) } : {}),
        ...(typeof raw.keyColor === 'string' ? { keyColor: raw.keyColor as FigureKey } : {}),
        ...(typeof raw.account === 'string' ? { account: raw.account.slice(0, 64) } : {}),
      };
      if (!haveFile(entry)) continue;
      this.index.push(entry);
      known.add(entry.id);
      added++;
    }
    if (added) { this.index.sort((a, b) => a.at - b.at); this.indexFigures(); this.save(); }
    return added;
  }

  /** Bring pictures back from a backup whose files were already put in the folder. `withSetup` also takes the style, budget and prices. */
  restoreList(d: unknown, withSetup: boolean): number {
    const v = (d ?? {}) as { index?: unknown; config?: unknown };
    if (withSetup && v.config && typeof v.config === 'object') {
      this.config = cleanConfig(v.config as Partial<PictureConfig>, this.config);
      writePrivate(this.configFile, JSON.stringify(this.config, null, 2));
    }
    return this.merge(v.index, (p) => existsSync(join(this.dir, p.file)));
  }

  /** Every picture and its list, as one zip for the Innkeeper's own copy. Images do not shrink, so they are stored as they are. */
  archive(res: ServerResponse) {
    const day = dayOf(this.now());
    res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="hearthforge-pictures-${day}.zip"`, 'cache-control': 'no-store' });
    const zip = new Zip((err, chunk, final) => {
      if (err) { console.warn('[pictures] zip failed:', err); res.destroy(err); return; }
      res.write(chunk);
      if (final) res.end();
    });
    const pick = this.index.filter((p) => existsSync(join(this.dir, p.file)));
    const list = new ZipPassThrough('pictures.json');
    zip.add(list);
    list.push(new TextEncoder().encode(JSON.stringify({ format: 'hearthforge-pictures', version: 1, pictures: pick }, null, 1)), true);
    const next = (i: number) => {
      if (i >= pick.length) { zip.end(); return; }
      const part = new ZipPassThrough(`pictures/${pick[i].file}`);
      zip.add(part);
      const stream = createReadStream(join(this.dir, pick[i].file));
      stream.on('data', (c) => part.push(c as Uint8Array));
      stream.on('end', () => { part.push(new Uint8Array(0), true); next(i + 1); });
      stream.on('error', () => { part.push(new Uint8Array(0), true); next(i + 1); });
    };
    next(0);
  }

  /** Put a downloaded pictures zip back. Pictures already here are skipped, so it is safe to restore twice. */
  restoreZip(zip: Uint8Array): { added: number; skipped: number } {
    let files: Record<string, Uint8Array>;
    try { files = unzipSync(zip); } catch { throw new PictureError('bad_request'); }
    let meta: { format?: unknown; pictures?: unknown };
    try { meta = JSON.parse(new TextDecoder().decode(files['pictures.json'])); } catch { throw new PictureError('bad_request'); }
    if (meta.format !== 'hearthforge-pictures' || !Array.isArray(meta.pictures)) throw new PictureError('bad_request');
    const added = this.merge(meta.pictures, (p) => {
      const bytes = files[`pictures/${p.file}`];
      if (!bytes || bytes.length > 25 * 1024 * 1024 || !imageSize(Buffer.from(bytes))) return false;
      if (!existsSync(join(this.dir, p.file))) writeFileSync(join(this.dir, p.file), bytes);
      return true;
    });
    return { added, skipped: meta.pictures.length - added };
  }

  /** One picture, by id. */
  info(id: string): PictureInfo | null {
    const p = this.index.find((x) => x.id === id);
    return p ? view(p) : null;
  }

  /** The file of a picture, for serving it. */
  file(id: string): { path: string; mime: string } | null {
    const p = ID.test(id) ? this.index.find((x) => x.id === id) : null;
    if (!p) return null;
    const path = join(this.dir, p.file);
    return existsSync(path) ? { path, mime: p.mime } : null;
  }

  library(): PictureLibrary {
    let bytes = 0;
    for (const p of this.index) { try { bytes += statSync(join(this.dir, p.file)).size; } catch { /* gone */ } }
    return {
      config: structuredClone(this.config),
      keys: Object.fromEntries(PICTURE_PROVIDERS.map((p) => [p, !!this.key(p)])) as PictureLibrary['keys'],
      month: this.spent(monthOf),
      today: this.spent(dayOf),
      recent: this.index.slice(-400).reverse().map(view),
      asks: [...this.asks].reverse(),
      diskMb: Math.round((bytes / 1024 / 1024) * 10) / 10,
      error: this.lastError,
    };
  }

  /** Change the setup, or remove a picture. Pictures of a table are removed when the Innkeeper says so. */
  action(raw: Record<string, unknown>): { removed?: { table: string; entry: number } } {
    if (raw.do === 'config') {
      this.config = cleanConfig((raw.config ?? {}) as Partial<PictureConfig>, this.config);
      writePrivate(this.configFile, JSON.stringify(this.config, null, 2));
      return {};
    }
    if (raw.do === 'delete') {
      const at = this.index.findIndex((p) => p.id === raw.id);
      if (at < 0) throw new PictureError('not_found');
      const [p] = this.index.splice(at, 1);
      rmSync(join(this.dir, p.file), { force: true });
      this.save();
      if (p.moment === 'figure') { this.indexFigures(); if (p.subject) this.failedFigures.delete(p.subject); }
      return { removed: { table: p.table, entry: p.entry } };
    }
    throw new PictureError('bad_request');
  }

  private save() {
    // Written beside the old index and swapped in, so a crash mid-write never leaves half a list.
    try { writeFileSync(`${this.indexFile}.tmp`, JSON.stringify(this.index)); renameSync(`${this.indexFile}.tmp`, this.indexFile); } catch (err) { console.error('[pictures] the index could not be saved:', err); }
  }
}

function view(p: Stored): PictureInfo {
  const { file: _file, mime: _mime, ...rest } = p;
  return { ...rest, url: `/pictures/${p.id}` };
}

const bound = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, Math.round(n * 100) / 100));
};

/** The setup with every value checked; anything missing or wrong keeps what `base` had. */
export function cleanConfig(raw: Partial<PictureConfig>, base: PictureConfig): PictureConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const models = { ...base.models };
  for (const p of PICTURE_PROVIDERS) {
    const m = String(r.models?.[p] ?? '').trim();
    if (m && /^[a-z0-9][a-z0-9./:_-]{0,120}$/i.test(m)) models[p] = m;
  }
  const moments = { ...base.moments };
  for (const m of PICTURE_MOMENTS) if (typeof r.moments?.[m] === 'boolean') moments[m] = r.moments[m];
  const usd: PictureConfig['usd'] = { ...base.usd };
  if (r.usd && typeof r.usd === 'object') {
    for (const [k, v] of Object.entries(r.usd as Record<string, unknown>)) {
      if (!/^[a-z]+:[a-z0-9./:_-]{1,120}$/i.test(k)) continue;
      if (v === null || v === '') delete usd[k];
      else if (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 5) usd[k] = Number(v);
    }
  }
  return {
    on: typeof r.on === 'boolean' ? r.on : base.on,
    provider: PICTURE_PROVIDERS.includes(r.provider) ? r.provider : base.provider,
    models,
    style: PICTURE_STYLES.includes(r.style) ? r.style : base.style,
    portraits: typeof r.portraits === 'boolean' ? r.portraits : base.portraits ?? true,
    npcPortraits: typeof r.npcPortraits === 'boolean' ? r.npcPortraits : base.npcPortraits ?? true,
    figures: typeof r.figures === 'boolean' ? r.figures : base.figures ?? true,
    customStyle: typeof r.customStyle === 'string' ? r.customStyle.replace(/\s+/g, ' ').trim().slice(0, 600) : base.customStyle,
    moments,
    monthUsd: bound(r.monthUsd, 0, 1000, base.monthUsd),
    usd,
  };
}
