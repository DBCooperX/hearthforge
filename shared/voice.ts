// The narrator: the Dungeon Master's story read aloud. The Innkeeper picks one voice for the
// whole server; each player only mutes it or sets its volume. The speech is made on the server,
// by Piper (free, runs on the server's own CPU) or by ElevenLabs (an API key, paid).
import type { Lang } from './i18n';

export const VOICE_PROVIDERS = ['piper', 'elevenlabs', 'off'] as const;
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];

export const PROVIDER_LABELS: Record<VoiceProvider, string> = {
  piper: 'Piper, on this server (free)',
  elevenlabs: 'ElevenLabs (API key, sounds the most natural)',
  off: 'No narrator',
};

/** A Piper voice. Voices are downloaded from Piper's own collection on Hugging Face, never mirrored. */
export interface PiperVoice {
  /** The file name without .onnx, as Piper names it, for example de_DE-thorsten-high. */
  id: string;
  lang: Lang;
  label: string;
  /** Approximate download size in MB. */
  mb: number;
  /** Who the voice sounds like, so people of the story get a voice that fits them. */
  gender?: 'm' | 'f';
  /** How it sounds: deep, soft, bright, old, scottish, gruff, drunk, whisper. Used to match people to voices. */
  tags?: string[];
  /** Only offered as a voice for people of the story, not as the narrator. */
  people?: boolean;
  /** A voice with several speakers in one download: each one can be a different person. */
  speakers?: PiperSpeaker[];
}

/** One speaker inside a Piper voice with several. `name` is the key in the voice's speaker_id_map. */
export interface PiperSpeaker { name: string; gender: 'm' | 'f'; label: string; tags?: string[] }

const vctk = (names: string, gender: 'm' | 'f', label: string, tags?: string[]): PiperSpeaker[] =>
  names.split(' ').map((name) => ({ name, gender, label, ...(tags ? { tags } : {}) }));

export const PIPER_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0';

/** Where a Piper voice lives in Piper's collection: en/en_GB/alan/medium/en_GB-alan-medium. */
export function piperPath(id: string): string {
  const [locale, name, quality] = id.split('-');
  return `${locale.split('_')[0]}/${locale}/${name}/${quality}/${id}`;
}

/** The page that says who recorded a voice and under which licence. */
export const piperCard = (id: string) => `https://huggingface.co/rhasspy/piper-voices/blob/v1.0.0/${piperPath(id).replace(/\/[^/]+$/, '')}/MODEL_CARD`;

export const PIPER_VOICES: PiperVoice[] = [
  { id: 'en_GB-northern_english_male-medium', lang: 'en', label: 'Northern English man, calm storyteller', mb: 63, gender: 'm' },
  { id: 'en_GB-alan-medium', lang: 'en', label: 'British man, clear', mb: 63, gender: 'm' },
  { id: 'en_GB-cori-high', lang: 'en', label: 'British woman, warm', mb: 114, gender: 'f', tags: ['soft'] },
  { id: 'en_US-ryan-high', lang: 'en', label: 'American man, deep', mb: 121, gender: 'm', tags: ['deep'] },
  { id: 'en_US-lessac-high', lang: 'en', label: 'American woman, bright', mb: 114, gender: 'f', tags: ['bright'] },
  // Voices for the people of the story. One download of the VCTK voice holds many British, Scottish and Irish speakers.
  { id: 'en_GB-vctk-medium', lang: 'en', label: 'Many British, Scottish and Irish speakers', mb: 77, people: true, speakers: [
    ...vctk('p226 p232 p243 p254 p256 p258 p270 p278', 'm', 'English man'),
    ...vctk('p237 p241 p246 p252 p255 p263 p271 p275', 'm', 'Scottish man', ['scottish', 'gruff']),
    ...vctk('p245', 'm', 'Irish man', ['bright']),
    ...vctk('p225 p228 p229 p233 p236 p240 p250 p257 p268', 'f', 'English woman'),
    ...vctk('p234 p249 p262 p264 p265', 'f', 'Scottish woman', ['scottish']),
    ...vctk('p238 p261 p266', 'f', 'Irish woman', ['bright']),
  ] },
  { id: 'en_GB-alba-medium', lang: 'en', label: 'Scottish woman', mb: 63, gender: 'f', people: true, tags: ['scottish'] },
  { id: 'en_GB-jenny_dioco-medium', lang: 'en', label: 'British woman, young', mb: 63, gender: 'f', people: true, tags: ['young', 'bright'] },
  { id: 'en_US-joe-medium', lang: 'en', label: 'American man, plain', mb: 63, gender: 'm', people: true },
  { id: 'en_US-kathleen-low', lang: 'en', label: 'American woman, soft', mb: 63, gender: 'f', people: true, tags: ['soft'] },
  { id: 'de_DE-thorsten-high', lang: 'de', label: 'Thorsten, German man, clear', mb: 114, gender: 'm' },
  { id: 'de_DE-kerstin-low', lang: 'de', label: 'Kerstin, German woman', mb: 63, gender: 'f' },
  { id: 'de_DE-karlsson-low', lang: 'de', label: 'Karlsson, German man, deep', mb: 63, gender: 'm', tags: ['deep', 'gruff'] },
  { id: 'de_DE-ramona-low', lang: 'de', label: 'Ramona, German woman, soft', mb: 63, gender: 'f', tags: ['soft'] },
  { id: 'de_DE-eva_k-x_low', lang: 'de', label: 'Eva, German woman, bright', mb: 20, gender: 'f', people: true, tags: ['bright'] },
  { id: 'de_DE-pavoque-low', lang: 'de', label: 'Pavoque, German man, lively', mb: 63, gender: 'm', people: true, tags: ['bright'] },
  // Thorsten again, in several moods: each one plays a different person.
  { id: 'de_DE-thorsten_emotional-medium', lang: 'de', label: 'Thorsten in several moods', mb: 77, people: true, speakers: [
    { name: 'angry', gender: 'm', label: 'German man, gruff', tags: ['gruff', 'deep'] },
    { name: 'drunk', gender: 'm', label: 'German man, tipsy', tags: ['drunk'] },
    { name: 'whisper', gender: 'm', label: 'German man, whispering', tags: ['whisper', 'soft'] },
    { name: 'sleepy', gender: 'm', label: 'German man, weary', tags: ['old'] },
    { name: 'amused', gender: 'm', label: 'German man, amused', tags: ['bright'] },
  ] },
];

/** George, one of ElevenLabs' own voices: a warm British storyteller. */
export const ELEVENLABS_DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
/** Quality is Eleven v4 ($0.08 per 1000 characters); Cheaper is Eleven v4 Turbo, which costs half as much. Both speak German. */
export const VOICE_QUALITIES = ['quality', 'cheaper'] as const;
export type VoiceQuality = (typeof VOICE_QUALITIES)[number];
export const ELEVENLABS_MODELS: Record<VoiceQuality, string> = { quality: 'eleven_v4', cheaper: 'eleven_v4_turbo' };
/** What a character costs next to the Quality model. */
export const VOICE_QUALITY_FACTOR: Record<VoiceQuality, number> = { quality: 1, cheaper: 0.5 };

export interface VoiceChoice {
  provider: VoiceProvider;
  /** Piper speaks one language per voice, so there is one for each language of the story. */
  piper: Record<Lang, string>;
  /** ElevenLabs voices speak both languages. */
  elevenlabs: string;
  /** Which ElevenLabs model reads: the best, or the cheaper one. */
  quality: VoiceQuality;
  /** 0.8 is slower, 1.2 faster. */
  speed: number;
  /** Important people of the story speak their quoted lines in a voice of their own. */
  npcVoices: boolean;
}

export const DEFAULT_VOICE: VoiceChoice = {
  provider: 'piper',
  piper: { en: 'en_GB-northern_english_male-medium', de: 'de_DE-thorsten-high' },
  elevenlabs: ELEVENLABS_DEFAULT_VOICE,
  quality: 'quality',
  speed: 1,
  npcVoices: true,
};

/** What every browser learns about the narrator. */
export interface VoiceManifest {
  /** A narrator is chosen and can speak in at least one language. */
  enabled: boolean;
  provider: VoiceProvider;
  /** The languages the narrator can read right now. */
  langs: Lang[];
}

export interface PiperVoiceState extends PiperVoice { installed: boolean; downloading: boolean; card: string }

/** A voice of the ElevenLabs account, with what ElevenLabs says about it. */
export interface ElevenVoice { id: string; name: string; gender?: 'm' | 'f'; age?: 'young' | 'adult' | 'old'; tags?: string[] }

/** What the Innkeeper sees. */
export interface VoiceLibrary {
  choice: VoiceChoice;
  /** The Piper program is in the image. */
  piperReady: boolean;
  piper: PiperVoiceState[];
  keys: { elevenlabs: boolean };
  /** The voices of the ElevenLabs account, when its key is set and the list could be read. */
  elevenlabsVoices: ElevenVoice[];
  /** Megabytes of speech kept on disk, so a story read once is not paid for twice. */
  cacheMb: number;
  /** The last thing that went wrong, for the Innkeeper. */
  error: string;
  /** How many voices people of the story can speak in right now, per language. */
  npcPool: Record<Lang, number>;
}

export const VOICE_ERRORS = {
  failed: 'That did not work. The server log says more.',
  forbidden: 'The narrator is set up in the Innkeeper, by the owner of this server.',
  no_key: 'This needs an API key first (Sound and voice → Switches and keys).',
  not_installed: 'This voice is not on the server yet. Download it first.',
  no_piper: 'Piper is not part of this server. Rebuild the image with the current Dockerfile.',
  bad_request: 'That did not work. The server log says more.',
} as const;

/** How the server splits a story entry into parts, so the first one is read while the next is still being made. */
export function speechParts(text: string, max = 320): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n{2,}/)) {
    const flat = para.replace(/\s+/g, ' ').trim();
    if (!flat) continue;
    // Whole sentences, gathered until a part is long enough.
    const sentences = flat.match(/[^.!?…]+(?:[.!?…]+["»«“”']?|$)\s*/g) ?? [flat];
    let cur = '';
    for (const s of sentences) {
      if (cur && (cur + s).length > max) { out.push(cur.trim()); cur = ''; }
      cur += s;
      while (cur.length > max * 1.6) {
        const cut = cur.lastIndexOf(' ', max) > 0 ? cur.lastIndexOf(' ', max) : max;
        out.push(cur.slice(0, cut).trim());
        cur = cur.slice(cut);
      }
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

/** Text as the narrator should say it: no markup, Swiss spelling kept. */
export function speakable(text: string): string {
  return text.replace(/[*_#`>]+/g, '').replace(/\s+/g, ' ').trim();
}
