// Voices for the people of the story. When the Dungeon Master writes a line of speech for someone it has saved
// with remember_npc, that line is read in the person's own voice; the narrator reads everything else. Heroes belong
// to their players and are never voiced. A person keeps the voice they were given for good, one per narrator setup
// (Piper English, Piper German, ElevenLabs), and the Innkeeper can change it.
import type { Lang } from './i18n';
import { PIPER_VOICES, speechParts, type ElevenVoice, type VoiceProvider } from './voice';

export type Gender = 'm' | 'f';
type Age = 'young' | 'adult' | 'old';

/** A voice a person of the story can be given. `key` is what is saved with the person. */
export interface NpcVoiceOption {
  key: string;
  /** English, as shown before translation. ElevenLabs voices carry the account's own name. */
  label: string;
  /** The speaker inside a Piper voice with several, such as p237. */
  speaker?: string;
  gender?: Gender;
  age?: Age;
  tags: string[];
}

/** What is saved with a person of the story, per narrator setup. `none` means the narrator reads their lines. */
interface NpcVoiceRef { key: string; /** The ElevenLabs voice's own name, to show it without asking ElevenLabs. */ name?: string }

/** Which narrator setup a voice belongs to: Piper voices speak one language, ElevenLabs voices speak both. */
export function voiceSlot(provider: VoiceProvider, lang: Lang): string | null {
  if (provider === 'piper') return `piper-${lang}`;
  if (provider === 'elevenlabs') return 'elevenlabs';
  return null;
}

export const NPC_NO_VOICE = 'none';

/** The key of a Piper voice, or of one speaker inside it. */
const piperKey = (model: string, speaker?: string) => `piper:${model}${speaker ? `#${speaker}` : ''}`;
const elevenKey = (id: string) => `eleven:${id}`;

/** Splits a key back into its parts, or null when it is not one. */
export function parseVoiceKey(key: string): { provider: 'piper'; model: string; speaker?: string } | { provider: 'elevenlabs'; id: string } | null {
  const piper = /^piper:([A-Za-z0-9_]+-[A-Za-z0-9_]+-[a-z_]+)(?:#([A-Za-z0-9_]{1,24}))?$/.exec(key);
  if (piper) return { provider: 'piper', model: piper[1], ...(piper[2] ? { speaker: piper[2] } : {}) };
  const eleven = /^eleven:([A-Za-z0-9]{8,40})$/.exec(key);
  if (eleven) return { provider: 'elevenlabs', id: eleven[1] };
  return null;
}

/** Every Piper voice a person can speak in, for one language, before checking which ones are on the server. */
export function piperPeopleVoices(lang: Lang): NpcVoiceOption[] {
  const out: NpcVoiceOption[] = [];
  for (const v of PIPER_VOICES) {
    if (v.lang !== lang) continue;
    if (v.speakers) for (const s of v.speakers) out.push({ key: piperKey(v.id, s.name), label: s.label, speaker: s.name, gender: s.gender, tags: s.tags ?? [], ...(s.tags?.includes('old') ? { age: 'old' as const } : {}) });
    else out.push({ key: piperKey(v.id), label: v.label, ...(v.gender ? { gender: v.gender } : {}), tags: v.tags ?? [], ...(v.tags?.includes('young') ? { age: 'young' as const } : v.tags?.includes('old') ? { age: 'old' as const } : {}) });
  }
  return out;
}

/** What ElevenLabs says about one of its voices, as gender, age and tags. */
export function elevenOption(v: ElevenVoice): NpcVoiceOption {
  return { key: elevenKey(v.id), label: v.name, ...(v.gender ? { gender: v.gender } : {}), ...(v.age ? { age: v.age } : {}), tags: v.tags ?? [] };
}

/** Turns ElevenLabs' labels (gender, age, description, accent) into what the matching understands. */
export function elevenTraits(labels: Record<string, unknown> | undefined, description?: string): Pick<ElevenVoice, 'gender' | 'age' | 'tags'> {
  const l = labels ?? {};
  const gender = /^(male|man)$/i.test(String(l.gender ?? '')) ? 'm' : /^(female|woman)$/i.test(String(l.gender ?? '')) ? 'f' : undefined;
  const ageRaw = String(l.age ?? '').toLowerCase();
  const age = /old|elder|senior/.test(ageRaw) ? 'old' : /young|child|teen/.test(ageRaw) ? 'young' : ageRaw ? 'adult' : undefined;
  const tags = soundTags(`${l.description ?? ''} ${l.accent ?? ''} ${l.use_case ?? ''} ${description ?? ''}`);
  return { ...(gender ? { gender } : {}), ...(age ? { age } : {}), ...(tags.length ? { tags } : {}) } as Pick<ElevenVoice, 'gender' | 'age' | 'tags'>;
}

// ------------------------------------------------------------------ who the person is

const word = (list: string) => new RegExp(`(?<![\\p{L}])(?:${list})(?![\\p{L}])`, 'giu');
const FEMALE = word('she|her|hers|herself|woman|women|girl|lady|mother|mum|daughter|wife|widow|queen|princess|priestess|witch|matron|sister|grandmother|granny|crone|maiden|hag|lass|duchess|baroness|abbess|nun|frau|mädchen|dame|mutter|tochter|ehefrau|witwe|königin|prinzessin|priesterin|hexe|schwester|grossmutter|oma|magd|jungfer|alte vettel|herzogin|baronin|äbtissin|nonne|wirtin|händlerin|schmiedin|wächterin|kriegerin|bäuerin|heilerin|kräuterfrau|zwergin|ihre|ihrem|ihren|ihrer');
const MALE = word('he|er|ihm|zwerg|him|his|himself|man|men|boy|lord|father|dad|son|husband|widower|king|prince|priest|wizard|brother|grandfather|grandpa|lad|duke|baron|abbot|monk|sir|mann|junge|herr|vater|sohn|ehemann|witwer|könig|prinz|priester|zauberer|bruder|grossvater|opa|knecht|bursche|herzog|abt|mönch|wirt|händler|schmied|wächter|krieger|bauer|heiler|greis|seine|seinem|seinen|seiner');
const OLD = word('old|elderly|aged|ancient|grey-haired|gray-haired|white-haired|wrinkled|greybeard|crone|grandmother|grandfather|granny|grandpa|wizened|hunched|alt|alte|alter|alten|greis|greisin|betagt|ergraut|grauhaarig|weisshaarig|runzlig|uralt|grossmutter|grossvater|oma|opa|gebeugt');
const YOUNG = word('young|youth|boy|girl|child|kid|lad|lass|teen|teenage|youngster|apprentice|jung|junge|junger|jungen|mädchen|kind|knabe|bursche|lehrling|halbwüchsig');

const TAGS: [string, RegExp][] = [
  ['deep', word('deep|booming|bass|baritone|rumbling|thunderous|tief|tiefe|tiefer|dröhnend|brummend|bass')],
  ['gruff', word('gruff|gravelly|rough|hoarse|raspy|rasping|growl|growling|grumpy|gruff-voiced|stern|harsh|rau|raue|rauer|heiser|kratzig|brummig|knurrig|barsch|mürrisch|streng|grimmig')],
  ['soft', word('soft|quiet|gentle|timid|shy|calm|soothing|warm|leise|sanft|schüchtern|ruhig|warm|zart')],
  ['whisper', word('whisper|whispers|whispering|hooded|mysterious|secretive|flüstert|flüsternd|geflüstert|vermummt|geheimnisvoll|verschwiegen')],
  ['bright', word('cheerful|bright|chirpy|lively|quick|jolly|merry|bubbly|excited|energetic|fröhlich|munter|lebhaft|hell|heiter|aufgeweckt|quirlig|vergnügt|flink')],
  ['drunk', word('drunk|tipsy|drunkard|sot|boozy|betrunken|angetrunken|beschwipst|säufer|trunkenbold')],
  ['scottish', word('scottish|scots|highland|dwarf|dwarves|dwarven|zwerg|zwergin|zwergen|zwergisch')],
];
/** Kinds of people that sound a certain way. */
const KIND_TAGS: [RegExp, string[]][] = [
  [word('dwarf|dwarves|dwarven|zwerg|zwergin|zwergen|zwergisch'), ['deep', 'gruff', 'scottish']],
  [word('orc|half-orc|ogre|troll|giant|ork|halbork|oger|riese'), ['deep', 'gruff']],
  [word('goblin|kobold|gnome|halfling|pixie|sprite|gnom|halbling|wichtel'), ['bright']],
  [word('elf|elves|elven|elfe|elfin|elfisch'), ['soft']],
];

function soundTags(text: string): string[] {
  const out = new Set<string>();
  for (const [tag, re] of TAGS) if (text.match(re)) out.add(tag);
  return [...out];
}

const KIN = 'mother|father|brother|sister|son|daughter|wife|husband|mum|dad|grandmother|grandfather|mutter|vater|bruder|schwester|sohn|tochter|frau|ehemann|grossmutter|grossvater|oma|opa';
/** "brother of the abbess", "Schwester des Abtes". */
const RELATIVE_OF = new RegExp(`(?<![\\p{L}])(?:${KIN})\\s+(?:of|des|der|von|vom)\\s+(?:the\\s+|dem\\s+)?\\p{L}+`, 'giu');
/** "his mother", "her brother", "seine Schwester". */
const HIS_RELATIVE = new RegExp(`(?<![\\p{L}])(?:his|her|their|sein|seine|seinen|seinem|seiner|ihr|ihre|ihren|ihrem|ihrer)\\s+(?:${KIN})(?![\\p{L}])`, 'giu');
/** An old building or tree is not an old person. */
const OLD_THING = /(?<![\p{L}])(?:old|alt|alte|alten|altes)\s+(?:mill|inn|house|tower|bridge|road|tavern|oak|well|church|chapel|keep|gate|wall|map|book|mühle|haus|turm|brücke|strasse|gasthaus|wirtshaus|eiche|brunnen|kirche|kapelle|tor|mauer|karte|buch)(?![\p{L}])/giu;
const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** What the description of a person says about their gender, age and how they sound. */
export function npcTraits(npc: { name?: string; role?: string; description?: string }): { gender?: Gender; age?: Age; tags: string[] } {
  // Relatives and places are mentioned, not described: "his mother", "brother of the abbess", "the old mill inn".
  const text = `${npc.role ?? ''}. ${npc.description ?? ''}`
    .replace(RELATIVE_OF, ' ').replace(HIS_RELATIVE, ' ').replace(OLD_THING, ' ');
  const f = count(text, FEMALE), m = count(text, MALE);
  const gender = f > m ? 'f' : m > f ? 'm' : undefined;
  const age = count(text, OLD) > 0 ? 'old' : count(text, YOUNG) > 0 ? 'young' : undefined;
  const tags = new Set(soundTags(text));
  for (const [re, add] of KIND_TAGS) if (text.match(re)) add.forEach((t) => tags.add(t));
  if (age === 'old') tags.add('old');
  return { ...(gender ? { gender } : {}), ...(age ? { age } : {}), tags: [...tags] };
}

/** A small stable number from a text, so the same person gets the same voice when everything else is equal. */
function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return (h >>> 0) / 4294967296;
}

/**
 * The best voice for a person: the same gender first, then age and sound, then one nobody else at the table has.
 * Null when no voice fits, for example only men's voices for a woman: the narrator then reads her lines.
 */
export function pickNpcVoice(pool: NpcVoiceOption[], npc: { name: string; role?: string; description?: string }, used: string[] = []): NpcVoiceOption | null {
  const who = npcTraits(npc);
  let best: NpcVoiceOption | null = null, bestScore = -Infinity;
  for (const v of pool) {
    let score = 0;
    if (who.gender && v.gender) score += who.gender === v.gender ? 10 : -100;
    if (who.age && v.age) score += who.age === v.age ? 3 : (who.age === 'adult' || v.age === 'adult') ? 0 : -3;
    else if (v.age && v.age !== 'adult' && !who.age) score -= 1;
    for (const t of v.tags) if (who.tags.includes(t)) score += 2;
    // A drunk or whispering voice suits only someone who is described that way.
    for (const t of ['drunk', 'whisper']) if (v.tags.includes(t) && !who.tags.includes(t)) score -= 3;
    score -= 4 * used.filter((u) => u === v.key).length;
    score += hash(`${npc.name}|${v.key}`);
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return best && bestScore > -50 ? best : null;
}

// ------------------------------------------------------------------ who says what

const QUOTE_PAIRS: Record<string, string[]> = { '"': ['"'], '„': ['“', '”', '"'], '“': ['”', '“'], '”': ['”'], '«': ['»'], '»': ['«'], '‹': ['›'] };
const OPEN_QUOTE = /["„“”«»‹]/u;

/** Someone who may speak in the story: a person of the story (voiced) or a hero (never voiced). */
export interface CastMember { id: string; names: string[]; voiced: boolean }

function namePattern(cast: CastMember[]): RegExp | null {
  const names = [...new Set(cast.flatMap((c) => c.names))].filter((n) => n.length > 2).sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
}

/** The names a person is known by in the story: the whole name, and the first name when nobody else shares it. */
export function castNames(people: { id: string; name: string }[]): Map<string, string[]> {
  const first = new Map<string, number>();
  const firstOf = (n: string) => n.trim().split(/\s+/)[0] ?? '';
  for (const p of people) { const f = firstOf(p.name); first.set(f, (first.get(f) ?? 0) + 1); }
  const out = new Map<string, string[]>();
  for (const p of people) {
    const f = firstOf(p.name);
    const names = [p.name.trim()];
    if (f && f !== p.name.trim() && f.length > 2 && first.get(f) === 1 && !/^(the|der|die|das|old|alte|alter|sir|lady|frau|herr|mother|father|mutter|vater|bruder|brother|sister|schwester)$/i.test(f)) names.push(f);
    out.set(p.id, names);
  }
  return out;
}

/** A preposition right before a name: the name is somebody addressed or talked about. */
const ADDRESSEE = /(?<![\p{L}])(?:zu|zum|zur|an|auf|gegen|mit|ohne|für|nach|von|vom|über|bei|vor|to|at|towards|toward|with|for|about|of|from|beside|behind|by|against)\s+(?:(?:dem|den|der|die|das|einem|einer|seinem|seiner|ihrem|ihrer|his|her|the|old|alten?)\s+)?$/iu;
/** Words that put a name in quotation marks: "call a", "genannt", "so-called". */
const SCARE = /(?<![\p{L}])(?:call|calls|called|known as|dubbed|so-called|nennen|nennt|genannt|sogenannte[rn]?|namens|word|term|wort|begriff)\s+(?:(?:a|an|the|ein|eine|einen|den|die|das)\s+)?$/iu;
/** "'s" or "’s" right after a name: somebody of theirs, not them. */
const POSSESSIVE = /^['’]s(?![\p{L}])/u;
const CLOSE_QUOTE = /["“”«»›]/u;
const PRONOUN = /^[^\p{L}]*(?:\p{L}+\s+(?:er|sie|he|she)|(?:er|sie|he|she))(?![\p{L}])/iu;

/**
 * Who speaks in a paragraph: the first named person before the first quotation mark. When the quote opens the paragraph,
 * the one named after its closing mark, or, with only a pronoun there ("…", sagt er), the one person of the scene.
 * A name inside the words never counts: it is somebody they talk about.
 */
export function paragraphSpeaker(text: string, cast: CastMember[], pattern = namePattern(cast), presentIds: string[] = []): CastMember | null {
  if (!pattern) return null;
  const q = text.search(OPEN_QUOTE);
  if (q < 0) return null;
  // A quoted word that only names a thing ("what the locals call a "fixer"") is not speech.
  if (SCARE.test(text.slice(Math.max(0, q - 30), q))) return null;
  // Something has to be said: empty quote marks are no speech.
  if (!quoteRuns(text).some((r) => r.quoted && hasWords(r.text))) return null;
  const find = (from: number, to: number) => {
    for (const m of text.slice(from, to).matchAll(pattern)) {
      const at = from + m.index!;
      // Somebody spoken to or about ("zu Hartwin gewandt", "turning to Hartwin"), or whose relative is meant ("Griet's brother"), is not the speaker.
      if (ADDRESSEE.test(text.slice(Math.max(0, at - 24), at)) || POSSESSIVE.test(text.slice(at + m[0].length, at + m[0].length + 3))) continue;
      const c = cast.find((x) => x.names.includes(m[0]));
      if (c) return c;
    }
    return null;
  };
  const before = find(0, q);
  if (before || q > 2) return before;
  const close = text.slice(q + 1).search(CLOSE_QUOTE);
  if (close < 0) return null;
  const from = q + 1 + close + 1;
  const next = text.slice(from).search(OPEN_QUOTE);
  const to = next < 0 ? text.length : from + next;
  const named = find(from, to);
  if (named) return named;
  if (!PRONOUN.test(text.slice(from, to))) return null;
  const here = cast.filter((c) => c.voiced && presentIds.includes(c.id));
  return here.length === 1 ? here[0] : null;
}

/** Splits a paragraph into what the narrator says and what is quoted. */
export function quoteRuns(text: string): { text: string; quoted: boolean }[] {
  const out: { text: string; quoted: boolean }[] = [];
  let i = 0, plain = '';
  while (i < text.length) {
    const ch = text[i];
    const closers = QUOTE_PAIRS[ch];
    // An opening mark starts a word: after a space, a dash, a colon or the start of the paragraph.
    if (closers && (i === 0 || /[\s(:–—-]/.test(text[i - 1]))) {
      let end = -1;
      for (let j = i + 1; j < text.length; j++) if (closers.includes(text[j])) { end = j; break; }
      if (end > i + 1) {
        if (plain) out.push({ text: plain, quoted: false });
        plain = '';
        out.push({ text: text.slice(i + 1, end), quoted: true });
        i = end + 1;
        continue;
      }
    }
    plain += ch;
    i++;
  }
  if (plain) out.push({ text: plain, quoted: false });
  return out;
}

/** One part of a story entry as the narrator reads it, with the person who says it when it is theirs. */
interface SpeechPart { text: string; who?: string }

const hasWords = (t: string) => /[\p{L}\p{N}]/u.test(t);

/**
 * A story entry cut into parts to read one after another. Quoted lines of a person of the story are their own parts,
 * marked with who says them; with nobody voiced the parts are exactly those of speechParts.
 */
export function speechPlan(text: string, cast: CastMember[], max = 320, presentIds: string[] = []): SpeechPart[] {
  const pattern = namePattern(cast);
  const out: SpeechPart[] = [];
  for (const para of text.split(/\n{2,}/)) {
    const flat = para.replace(/\s+/g, ' ').trim();
    if (!flat) continue;
    const who = paragraphSpeaker(flat, cast, pattern, presentIds);
    if (!who?.voiced) { for (const p of speechParts(flat, max)) out.push({ text: p }); continue; }
    for (const run of quoteRuns(flat)) {
      const t = run.text.trim();
      if (!hasWords(t)) continue;
      for (const p of speechParts(t, max)) out.push(run.quoted ? { text: p, who: who.id } : { text: p });
    }
  }
  return out;
}

/** What to call a saved voice: the English label to translate, and the speaker or account name that tells it apart. */
export function voiceRefLabel(ref: NpcVoiceRef | undefined): { label: string; extra?: string } | null {
  if (!ref || ref.key === NPC_NO_VOICE) return null;
  const k = parseVoiceKey(ref.key);
  if (!k) return null;
  if (k.provider === 'elevenlabs') return { label: ref.name ?? 'ElevenLabs voice' };
  const v = [...piperPeopleVoices('en'), ...piperPeopleVoices('de')].find((o) => o.key === ref.key);
  // Only numbered speakers need telling apart; a mood is already in the label.
  return v ? { label: v.label, ...(v.speaker && /^p\d+$/.test(v.speaker) ? { extra: v.speaker } : {}) } : null;
}
