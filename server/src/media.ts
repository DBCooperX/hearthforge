// The Innkeeper's media routes: campaign books, the icon and sound libraries, the narrator and the story
// pictures. Each answers JSON (or a file) and maps its own errors to HTTP statuses; index.ts only dispatches.
import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { TooBig, readBody as readRaw } from './http';
import { LibraryError, type SoundLibrary } from './library';
import { IconError, type IconLibrary } from './iconLibrary';
import { isLibraryKind } from '../../shared/library';
import { byteRange } from './music';
import { VoiceError, langOf, type Narrator } from './voice';
import { type VoiceQuality } from '../../shared/voice';
import { planEntry, setNpcVoice } from './npcVoices';
import { SESSION_HEADER } from './accountApi';
import type { Room } from './room';
import { MONSTERS } from './data/monsters';
import type { MonsterLook } from '../../shared/monsterLook';
import type { Accounts } from './accounts';
import type { Usage } from './admin/usage';
import type { Credits, CostKind } from './credits';
import { PictureError, type Illustrator } from './illustrations';
import { heroFigureSubject, monsterFigureSubject } from './game/pictures';
import { CampaignError, type CampaignLibrary } from './campaign/library';
import { CAMPAIGN_MAX_BYTES, CAMPAIGN_SOURCES } from '../../shared/campaign';

/** The biggest library or icons zip that can be put back from the Innkeeper. */
const ZIP_MAX = 600 * 1024 * 1024;
const readBody = (req: IncomingMessage, max: number) => readRaw(req, max, () => new TooBig());

/** Answer with JSON that no browser keeps. */
export const jsonTo = (res: ServerResponse) => (status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

/** What the media routes need from the rest of the server. */
export interface MediaDeps {
  accounts: Accounts;
  admin: { authorised(req: IncomingMessage): boolean };
  campaigns: CampaignLibrary;
  /** A real AI Dungeon Master is set up, so campaign books can be read. */
  claude: unknown;
  credits: Credits;
  usage: Usage;
  icons: IconLibrary;
  library: SoundLibrary;
  narrator: Narrator;
  illustrator: Illustrator;
  rooms: Map<string, Room>;
  libraryDownloads: Map<string, { kind: string; until: number; name?: string }>;
  tableId(raw: unknown): string;
  moneyNow(): { currency: string; rate: number };
  creditAccount(id: string): Parameters<Credits['mayPlay']>[0] | null;
  bill(table: string, usd: number, kind: CostKind): void;
  figureArrived(subject: string): void;
  paintFigures(room: Room): void;
  npcSubjectOf(room: Room, m: { name: string; defId: string; look?: MonsterLook }): string | null;
}

export function mediaRoutes(d: MediaDeps) {
  const { accounts, admin, campaigns, claude, credits, usage, icons, library, narrator, illustrator, rooms, libraryDownloads, tableId, moneyNow, creditAccount, bill, figureArrived, paintFigures, npcSubjectOf } = d;

  /** Campaign books: every signed-in player may bring one; the Innkeeper sees and manages them all. */
  async function campaignApi(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = jsonTo(res);
    const me = accounts.account(req.headers[SESSION_HEADER]);
    const viewer = me ? { id: me.id, innkeeper: me.role === 'innkeeper' } : null;
    const shelf = () => ({ books: campaigns.list(viewer), ai: !!claude });
    try {
      if (!viewer) { req.resume(); return json(401, { error: 'signed_out' }); }
      if (req.method === 'GET' && url.pathname === '/api/campaigns') return json(200, shelf());
      if (req.method !== 'POST') return json(405, { error: 'bad_request' });
      // Reading a book is paid from the credit of whoever brings it, so it needs some left.
      const broke = () => { const a = creditAccount(viewer.id); return !!a && !credits.mayPlay(a); };
      if (url.pathname === '/api/campaigns/upload') {
        if (!claude) { req.resume(); return json(400, { error: 'no_dm' }); }
        if (broke()) { req.resume(); return json(402, { error: 'out_of_credit' }); }
        const body = await readBody(req, CAMPAIGN_MAX_BYTES);
        campaigns.add(String(url.searchParams.get('name') ?? 'campaign.pdf').slice(0, 160), new Uint8Array(body), viewer.id);
        return json(200, shelf());
      }
      if (url.pathname === '/api/campaigns/action') {
        const m = JSON.parse((await readBody(req, 4 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
        const id = String(m.id ?? '');
        if ((m.do === 'fetch' || m.do === 'retry') && broke()) return json(402, { error: 'out_of_credit' });
        if (m.do === 'fetch') {
          if (!claude) return json(400, { error: 'no_dm' });
          if (!CAMPAIGN_SOURCES.some((x) => x.id === m.source)) throw new CampaignError('bad_request');
          await campaigns.fetchSource(String(m.source), viewer.id);
        } else if (m.do === 'remove') campaigns.remove(id, viewer);
        else if (m.do === 'retry') campaigns.retry(id, viewer);
        else if (m.do === 'share') campaigns.share(id, viewer, m.everyone === true);
        else throw new CampaignError('bad_request');
        return json(200, shelf());
      }
      return json(404, { error: 'bad_request' });
    } catch (err) {
      if (err instanceof CampaignError) return json(err.code === 'not_found' ? 404 : err.code === 'forbidden' ? 403 : 400, { error: err.code });
      if (err instanceof TooBig) return json(413, { error: 'too_big' });
      if (err instanceof SyntaxError) return json(400, { error: 'bad_request' });
      console.warn('[campaign]', err);
      return json(500, { error: 'failed' });
    }
  }

  /** The icons belong to the owner of the server: they are painted and picked from the Innkeeper. */
  async function iconsApi(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = jsonTo(res);
    try {
      if (!admin.authorised(req)) { req.resume(); return json(403, { error: 'forbidden' }); }
      if (req.method === 'GET' && url.pathname === '/api/icons') return json(200, { ...icons.view(), money: moneyNow() });
      if (url.pathname === '/api/icons/boards') {
        // Battle boards: the ground and the standing things of each kind of place.
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
          const payer = { account: accounts.account(req.headers[SESSION_HEADER])?.id };
          if (body.do === 'make') icons.makeBoards(payer);
          else if (body.do === 'repaint') icons.repaintBoard(body.biome, body.part, body.hint, payer);
          else if (body.do === 'enable') icons.setBoardEnabled(body.biome, body.on !== false);
          else throw new IconError('bad_request');
        } else if (req.method !== 'GET') return json(405, { error: 'bad_request' });
        return json(200, { ...icons.boardView(), money: moneyNow() });
      }
      if (req.method !== 'POST') return json(405, { error: 'bad_request' });
      if (url.pathname === '/api/icons/rests') {
        // Rest scenes: the empty spot round the fire of each kind of place, by day and by night.
        if (req.method === 'POST') {
          const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
          const payer = { account: accounts.account(req.headers[SESSION_HEADER])?.id };
          if (body.do === 'make') icons.makeRests(payer);
          else if (body.do === 'repaint') icons.paintRest(body.subject, body.hint, payer);
          else if (body.do === 'enable') icons.setRestEnabled(body.subject, body.on !== false);
          else throw new IconError('bad_request');
        } else if (req.method !== 'GET') return json(405, { error: 'bad_request' });
        return json(200, { ...icons.restView(), money: moneyNow() });
      }
      if (url.pathname === '/api/icons/restore') {
        const restored = icons.restoreZip(new Uint8Array(await readBody(req, ZIP_MAX)));
        return json(200, { ...icons.view(), money: moneyNow(), restored });
      }
      const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
      const me = accounts.account(req.headers[SESSION_HEADER]);
      const payer = { account: me?.id };
      if (url.pathname === '/api/icons/make') icons.makeMissing(payer);
      else if (url.pathname === '/api/icons/action') {
        if (body.do === 'repaint') icons.repaint(body.id, body.hint, payer);
        else if (body.do === 'choose') icons.choose(body.id, body.sheet, body.cell);
        else if (body.do === 'enable') icons.setEnabled(body.id, body.on !== false);
        else throw new IconError('bad_request');
      } else return json(404, { error: 'bad_request' });
      return json(200, { ...icons.view(), money: moneyNow() });
    } catch (err) {
      if (err instanceof TooBig) return json(413, { error: 'too_big' });
      if (err instanceof IconError) return json(err.code === 'not_found' ? 404 : 400, { error: err.code });
      if (err instanceof SyntaxError) return json(400, { error: 'bad_request' });
      console.warn('[icons]', err);
      return json(500, { error: 'failed' });
    }
  }

  /** The sound library belongs to the owner of the server, like the music: it is changed from the Innkeeper. */
  async function libraryApi(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = jsonTo(res);
    try {
      if (!admin.authorised(req)) { req.resume(); return json(403, { error: 'forbidden' }); }
      if (req.method === 'GET' && url.pathname === '/api/library') return json(200, library.library());
      if (req.method !== 'POST') return json(405, { error: 'bad_request' });
      if (url.pathname === '/api/library/restore') {
        const restored = library.restoreZip(new Uint8Array(await readBody(req, ZIP_MAX)));
        return json(200, { ...library.library(), restored });
      }
      const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
      const me = accounts.account(req.headers[SESSION_HEADER]);
      const payer = { account: me?.id };
      if (url.pathname === '/api/library/make') {
        library.make(body, 'innkeeper', payer);
        return json(200, library.library());
      }
      if (url.pathname === '/api/library/starter') {
        library.makeStarter(body.kinds, payer, body.again === true);
        return json(200, library.library());
      }
      if (url.pathname === '/api/library/action') {
        if (body.do === 'set') library.set(body.id, body);
        else if (body.do === 'remove') library.remove(body.id);
        else if (body.do === 'clear') library.clear(body.kinds);
        else if (body.do === 'regenerate') library.regenerate(body.id, payer);
        else throw new LibraryError('bad_request');
        return json(200, library.library());
      }
      if (url.pathname === '/api/library/download') {
        const kind = isLibraryKind(body.kind) || body.kind === 'icons' || body.kind === 'pictures' || body.kind === 'backup' ? body.kind : 'all';
        const token = randomBytes(18).toString('hex');
        const now = Date.now();
        for (const [k, v] of libraryDownloads) if (v.until < now) libraryDownloads.delete(k);
        libraryDownloads.set(token, { kind, until: now + 120_000, ...(kind === 'backup' && typeof body.name === 'string' && body.name ? { name: body.name } : {}) });
        return json(200, { url: `/library-download/${token}` });
      }
      return json(404, { error: 'bad_request' });
    } catch (err) {
      if (err instanceof TooBig) return json(413, { error: 'too_big' });
      if (err instanceof LibraryError) return json(err.code === 'not_found' ? 404 : 400, { error: err.code, detail: err.detail });
      if (err instanceof TooBig) return json(413, { error: 'bad_request' });
      if (err instanceof SyntaxError) return json(400, { error: 'bad_request' });
      console.warn('[library]', err);
      return json(500, { error: 'failed' });
    }
  }

  /** Send a finished speech file. Browsers ask for audio in byte ranges. */
  function sendAudio(req: IncomingMessage, res: ServerResponse, file: string, type: string, extra: Record<string, string> = {}) {
    const size = statSync(file).size;
    const range = byteRange(req.headers.range, size);
    const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400', ...extra };
    if (range) {
      res.writeHead(206, { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${size}`, 'content-length': range.end - range.start + 1 });
      createReadStream(file, range).pipe(res);
    } else {
      res.writeHead(200, { ...headers, 'content-length': size });
      createReadStream(file).pipe(res);
    }
  }

  /**
   * The narrator. Anyone may ask what it can do; a player at a table may hear that table's story read aloud, one part at a
   * time; only the Innkeeper chooses the voice. Nothing but the Dungeon Master's own story is ever spoken, so a key for a
   * paid voice cannot be spent on anything else.
   */
  async function voiceApi(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = jsonTo(res);
    try {
      if (url.pathname === '/api/voice') return json(200, narrator.manifest());
      if (req.method === 'GET' && url.pathname === '/api/voice/line') {
        const account = accounts.account(req.headers[SESSION_HEADER]);
        const room = rooms.get(tableId(url.searchParams.get('table')));
        if (!account || !room || !room.game.player(account.id)) return json(403, { error: 'forbidden' });
        // A player whose credit is used up hears the story in silence; the others' narrator reads on.
        if (!credits.mayPlay(account)) return json(402, { error: 'out_of_credit' });
        const id = Number(url.searchParams.get('entry'));
        const entry = room.game.s.log.find((l) => l.id === id);
        if (!entry || entry.kind !== 'dm' && entry.kind !== 'recap') return json(404, { error: 'bad_request' });
        const lang = langOf(room.game.s.language);
        // Important people speak their quoted lines in their own voice; a person heard for the first time gets one now.
        const { parts, changed } = planEntry(narrator, room.game.s, lang, entry.text);
        if (changed) room.flush();
        const part = Math.max(0, Math.floor(Number(url.searchParams.get('part')) || 0));
        if (part >= parts.length) return json(404, { error: 'bad_request' });
        const paid = (chars: number, quality: VoiceQuality) => bill(room.name, credits.voiceCost(chars, quality), 'voice');
        const audio = await narrator.speak(parts[part].text, lang, undefined, paid, parts[part].voice);
        // The next part is made while this one plays.
        if (part + 1 < parts.length) void narrator.speak(parts[part + 1].text, lang, undefined, paid, parts[part + 1].voice).catch(() => {});
        return sendAudio(req, res, audio.file, audio.type, { 'x-parts': String(parts.length), 'access-control-expose-headers': 'x-parts' });
      }
      if (!admin.authorised(req)) { req.resume(); return json(403, { error: 'forbidden' }); }
      if (req.method === 'GET' && url.pathname === '/api/voice/library') return json(200, narrator.library());
      // The voices people of the story can be given, for one language, and what each person of a table has now.
      if (req.method === 'GET' && url.pathname === '/api/voice/people') {
        const lang = langOf(url.searchParams.get('lang'));
        return json(200, { provider: narrator.manifest().provider, on: narrator.library().choice.npcVoices, voices: narrator.npcPool(lang) });
      }
      if (req.method === 'GET' && url.pathname === '/api/voice/preview') {
        const lang = langOf(url.searchParams.get('lang'));
        const person = url.searchParams.get('npc') ?? undefined;
        const sample = person ? (lang === 'de' ? '«Ihr seid spät. Setzt euch, die Strasse nach Norden ist nicht mehr sicher.»' : '"You are late. Sit down, the north road is no longer safe."') : lang === 'de'
          ? 'Der Regen trommelt auf das Dach der Taverne. Am Kamin hebt eine Fremde den Kopf und mustert euch lange. «Ihr seid spät», sagt sie leise. «Setzt euch. Die Strasse nach Norden ist nicht mehr sicher.»'
          : 'Rain drums on the roof of the tavern. By the hearth, a stranger lifts her head and studies you for a long moment. "You are late," she says quietly. "Sit. The north road is no longer safe."';
        const over: Record<string, unknown> = {};
        for (const k of ['provider', 'elevenlabs', 'quality', 'speed'] as const) if (url.searchParams.has(k)) over[k] = k === 'speed' ? Number(url.searchParams.get(k)) : url.searchParams.get(k);
        if (url.searchParams.has('piper')) over.piper = { ...narrator.library().choice.piper, [lang]: url.searchParams.get('piper') };
        // The Innkeeper trying voices pays for it like anyone else: it shows in their own costs.
        const me = accounts.account(req.headers[SESSION_HEADER]);
        // Like a picture sample, it counts in the AI costs even when no account is signed in.
        const audio = await narrator.speak(sample, lang, over, (chars, quality) => {
          const usd = credits.voiceCost(chars, quality);
          usage.recordExtra('Innkeeper samples', 'voice', usd);
          if (me) credits.charge([me.id], usd, 'voice');
        }, person);
        return sendAudio(req, res, audio.file, audio.type);
      }
      if (req.method === 'POST' && url.pathname === '/api/voice/action') {
        const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}');
        if (body?.do === 'npc_voice') {
          const room = rooms.get(tableId(String(body.table ?? '')));
          const npc = room?.game.s.memory.npcs.find((n) => n.id === String(body.npc ?? ''));
          if (!room || !npc || !setNpcVoice(narrator, npc, langOf(room.game.s.language), String(body.voice ?? ''))) return json(400, { error: 'bad_request' });
          room.flush();
          return json(200, narrator.library());
        }
        await narrator.action(body);
        return json(200, narrator.library());
      }
      return json(404, { error: 'bad_request' });
    } catch (err) {
      if (err instanceof VoiceError) return json(err.code === 'failed' ? 500 : 400, { error: err.code });
      if (err instanceof SyntaxError) return json(400, { error: 'bad_request' });
      console.warn('[voice]', err instanceof Error ? err.message : err);
      return json(502, { error: 'failed' });
    }
  }

  /** Story illustrations: the pictures themselves for anyone with the link, the setup for the Innkeeper. */
  async function picturesApi(req: IncomingMessage, res: ServerResponse, url: URL) {
    const json = jsonTo(res);
    try {
      if (!admin.authorised(req)) { req.resume(); return json(403, { error: 'forbidden' }); }
      if (req.method === 'GET' && url.pathname === '/api/pictures/library') return json(200, { ...illustrator.library(), money: moneyNow() });
      if (req.method === 'POST' && url.pathname === '/api/pictures/restore') {
        const restored = illustrator.restoreZip(new Uint8Array(await readBody(req, ZIP_MAX)));
        return json(200, { ...illustrator.library(), money: moneyNow(), restored });
      }
      if (req.method === 'POST' && url.pathname === '/api/pictures/action') {
        const body = JSON.parse((await readRaw(req, 16 * 1024, () => new PictureError('bad_request'))).toString('utf8') || '{}') as Record<string, unknown>;
        if (body.do === 'sample' || body.do === 'sample_portrait' || body.do === 'sample_figure') {
          // The Innkeeper trying a style pays for it like anyone else: it shows in their own costs.
          const me = accounts.account(req.headers[SESSION_HEADER]);
          const pay = (usd: number) => { usage.recordExtra('Innkeeper samples', 'images', usd); if (me) credits.charge([me.id], usd, 'images'); };
          const picture = body.do === 'sample' ? await illustrator.sample(pay) : body.do === 'sample_figure' ? await illustrator.sampleFigure(pay) : await illustrator.samplePortrait(pay);
          return json(200, { ...illustrator.library(), money: moneyNow(), sample: picture });
        }
        // "Repaint" deletes a battle figure and paints it anew at once, at every table where its hero or monster stands.
        const repaint = body.do === 'repaint';
        const gone = body.do === 'delete' || repaint ? illustrator.info(String(body.id)) : null;
        if (repaint && gone?.moment !== 'figure') throw new PictureError('bad_request');
        const done = illustrator.action(repaint ? { do: 'delete', id: body.id } : body);
        // A deleted battle figure leaves the drawn one at once; the next time it is needed it is painted anew.
        if (gone?.moment === 'figure' && gone.subject) {
          figureArrived(gone.subject);
          if (repaint) {
            for (const r of rooms.values()) {
              const s = r.game.s;
              if (s.phase === 'combat' && (s.characters.some((c) => heroFigureSubject(c) === gone.subject) || s.monsters.some((m) => m.alive && monsterFigureSubject(m.defId, m.look ?? MONSTERS[m.defId].look) === gone.subject || npcSubjectOf(r, m) === gone.subject))) paintFigures(r);
            }
          }
        }
        // A deleted portrait leaves its hero with the drawn bust until the look changes.
        if (body.do === 'delete') {
          for (const r of rooms.values()) {
            const hero = r.game.s.characters.find((c) => c.portraitId === body.id);
            if (hero) { hero.portraitId = null; r.flush(); }
            // A deleted portrait of a person the party met is painted anew the next time they come up.
            const person = r.game.s.memory.npcs.find((n) => n.portraitId === body.id);
            if (person) { person.portraitId = null; person.portraitKey = undefined; r.flush(); }
          }
        }
        const room = done.removed ? rooms.get(done.removed.table) : null;
        if (room && done.removed) {
          const entry = room.game.s.log.find((l) => l.id === done.removed!.entry);
          if (entry?.scene) { entry.scene.imageId = null; room.flush(); }
        }
        return json(200, { ...illustrator.library(), money: moneyNow() });
      }
      return json(404, { error: 'bad_request' });
    } catch (err) {
      if (err instanceof TooBig) return json(413, { error: 'too_big' });
      if (err instanceof PictureError) return json(err.code === 'failed' ? 502 : 400, { error: err.code });
      if (err instanceof SyntaxError) return json(400, { error: 'bad_request' });
      console.warn('[pictures]', err instanceof Error ? err.message : err);
      return json(500, { error: 'failed' });
    }
  }

  return { campaignApi, iconsApi, libraryApi, sendAudio, voiceApi, picturesApi };
}
