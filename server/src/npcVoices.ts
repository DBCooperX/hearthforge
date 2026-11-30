// Gives the people of a table their voices and cuts a story entry into what the narrator and each person say.
// Heroes are part of the cast only so that a paragraph about a hero is never read in someone else's voice.
import type { Lang } from '../../shared/i18n';
import { NPC_NO_VOICE, castNames, pickNpcVoice, speechPlan, voiceSlot, type CastMember, type NpcVoiceOption } from '../../shared/npcVoices';
import type { Npc } from '../../shared/types';
import type { VoiceProvider } from '../../shared/voice';

interface VoiceSource {
  manifest(): { provider: VoiceProvider };
  npcPool(lang: Lang): NpcVoiceOption[];
}

interface TableState { memory: { npcs: Npc[] }; characters: { id: string; name: string }[]; stage?: { present: string[] } | null }

/** The parts of a story entry to read, each with the voice key of the person saying it. `changed` when someone got a new voice. */
export function planEntry(voices: VoiceSource, s: TableState, lang: Lang, text: string): { parts: { text: string; voice?: string }[]; changed: boolean } {
  const slot = voiceSlot(voices.manifest().provider, lang);
  const pool = slot ? voices.npcPool(lang) : [];
  if (!slot || !pool.length) return { parts: speechPlan(text, []).map((p) => ({ text: p.text })), changed: false };
  const npcs = s.memory.npcs;
  const names = castNames([...npcs.map((n) => ({ id: n.id, name: n.name })), ...s.characters.map((c) => ({ id: `hero:${c.id}`, name: c.name }))]);
  const cast: CastMember[] = [
    ...npcs.map((n) => ({ id: n.id, names: names.get(n.id) ?? [n.name], voiced: true })),
    ...s.characters.map((c) => ({ id: `hero:${c.id}`, names: names.get(`hero:${c.id}`) ?? [c.name], voiced: false })),
  ];
  const here = (s.stage?.present ?? []).map((n) => npcs.find((x) => x.name.toLowerCase() === n.toLowerCase())?.id).filter((x): x is string => !!x);
  const plan = speechPlan(text, cast, undefined, here);
  let changed = false;
  const keyOf = (id: string): string | undefined => {
    const npc = npcs.find((n) => n.id === id);
    if (!npc) return undefined;
    const had = npc.voices?.[slot];
    if (had) return had.key === NPC_NO_VOICE ? undefined : had.key;
    const used = npcs.flatMap((n) => (n.voices?.[slot] ? [n.voices[slot].key] : []));
    const pick = pickNpcVoice(pool, npc, used);
    if (!pick) return undefined;
    npc.voices = { ...npc.voices, [slot]: { key: pick.key, ...(slot === 'elevenlabs' ? { name: pick.label } : {}) } };
    changed = true;
    return pick.key;
  };
  return { parts: plan.map((p) => { const voice = p.who ? keyOf(p.who) : undefined; return voice ? { text: p.text, voice } : { text: p.text }; }), changed };
}

/** The Innkeeper sets a person's voice: a key from the pool, `none` for the narrator, or empty to let the server choose again. */
export function setNpcVoice(voices: VoiceSource, npc: Npc, lang: Lang, key: string): boolean {
  const slot = voiceSlot(voices.manifest().provider, lang);
  if (!slot) return false;
  if (!key) { if (npc.voices) { const { [slot]: _gone, ...rest } = npc.voices; npc.voices = rest; } return true; }
  if (key === NPC_NO_VOICE) { npc.voices = { ...npc.voices, [slot]: { key } }; return true; }
  const v = voices.npcPool(lang).find((o) => o.key === key);
  if (!v) return false;
  npc.voices = { ...npc.voices, [slot]: { key, ...(slot === 'elevenlabs' ? { name: v.label } : {}) } };
  return true;
}
