import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Narrator, type PiperRun } from '../src/voice';
import { planEntry, setNpcVoice } from '../src/npcVoices';
import { NPC_NO_VOICE, castNames, npcTraits, pickNpcVoice, quoteRuns, speechPlan, voiceRefLabel, type CastMember, type NpcVoiceOption } from '../../shared/npcVoices';
import { speechParts } from '../../shared/voice';
import type { Npc } from '../../shared/types';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'npcv-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fakeBin(dir: string) {
  const bin = join(dir, 'piper-bin');
  writeFileSync(bin, '#!/bin/sh\nexit 0\n');
  chmodSync(bin, 0o755);
  return bin;
}
const fakePiper = (calls: { args: string[]; text: string }[]): PiperRun => async (_bin, args, text) => {
  calls.push({ args, text });
  writeFileSync(args[args.indexOf('--output_file') + 1], Buffer.alloc(400, 1));
};
/** Puts a Piper voice on the "server", with speakers when given. */
function install(dir: string, id: string, speakers?: Record<string, number>) {
  mkdirSync(join(dir, 'piper'), { recursive: true });
  writeFileSync(join(dir, 'piper', `${id}.onnx`), 'x');
  writeFileSync(join(dir, 'piper', `${id}.onnx.json`), JSON.stringify(speakers ? { num_speakers: Object.keys(speakers).length, speaker_id_map: speakers } : {}));
}
const noFetch = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;

const npc = (id: string, name: string, description: string, role = ''): Npc => ({ id, name, role, description, disposition: 'neutral', locationId: null, notes: [], origin: 'dm', visual: { description: '', imageId: null } });

describe('who a person is', () => {
  it('reads gender, age and sound from the description, in English and German', () => {
    expect(npcTraits({ description: 'A stout old woman with a gravelly voice. She runs the ferry.' })).toMatchObject({ gender: 'f', age: 'old' });
    expect(npcTraits({ description: 'A stout old woman with a gravelly voice.' }).tags).toEqual(expect.arrayContaining(['gruff', 'old']));
    expect(npcTraits({ role: 'Wirtin', description: 'Eine junge Frau mit flinken Händen. Sie lacht viel.' })).toMatchObject({ gender: 'f', age: 'young' });
    expect(npcTraits({ description: 'Ein Zwerg mit tiefer Stimme. Er schmiedet Äxte.' })).toMatchObject({ gender: 'm' });
    expect(npcTraits({ description: 'Ein Zwerg mit tiefer Stimme.' }).tags).toEqual(expect.arrayContaining(['deep', 'scottish']));
    expect(npcTraits({ description: 'A hooded figure.' }).gender).toBeUndefined();
  });

  it('picks a voice of the same gender, a different one for each person, and none when nothing fits', () => {
    const pool: NpcVoiceOption[] = [
      { key: 'a', label: 'A', gender: 'm', tags: ['deep'] },
      { key: 'b', label: 'B', gender: 'm', tags: [] },
      { key: 'c', label: 'C', gender: 'f', tags: [] },
    ];
    const smith = pickNpcVoice(pool, { name: 'Brom', description: 'A dwarf smith. He growls.' });
    expect(smith?.key).toBe('a');
    expect(pickNpcVoice(pool, { name: 'Tam', description: 'A young man.' }, ['a'])?.key).toBe('b');
    expect(pickNpcVoice(pool, { name: 'Griet', description: 'An old woman. She knits.' })?.key).toBe('c');
    expect(pickNpcVoice(pool.slice(0, 2), { name: 'Griet', description: 'An old woman. She knits.' })).toBeNull();
    // The same person gets the same voice every time.
    expect(pickNpcVoice(pool, { name: 'Someone', description: '' })?.key).toBe(pickNpcVoice(pool, { name: 'Someone', description: '' })?.key);
  });
});

describe('who says what', () => {
  const cast: CastMember[] = [
    { id: 'n1', names: ['Griet Halm', 'Griet'], voiced: true },
    { id: 'hero:h1', names: ['Arwen'], voiced: false },
  ];

  it('reads quoted lines of a person in their voice and the rest with the narrator', () => {
    const text = 'Rain on the roof.\n\nGriet stops at the door and says quietly: "You are late. Sit down."\n\nArwen nods. "We came as fast as we could."';
    expect(speechPlan(text, cast)).toEqual([
      { text: 'Rain on the roof.' },
      { text: 'Griet stops at the door and says quietly:' },
      { text: 'You are late. Sit down.', who: 'n1' },
      // A hero is never voiced: the narrator reads the whole paragraph.
      { text: 'Arwen nods. "We came as fast as we could."' },
    ]);
  });

  it('understands Swiss and German quotation marks, and a quote that opens the paragraph', () => {
    expect(quoteRuns('Sie sagt: «Komm rein.» Dann geht sie.')).toEqual([{ text: 'Sie sagt: ', quoted: false }, { text: 'Komm rein.', quoted: true }, { text: ' Dann geht sie.', quoted: false }]);
    expect(speechPlan('„Komm rein“, sagt Griet.', cast)).toEqual([{ text: 'Komm rein', who: 'n1' }, { text: ', sagt Griet.' }]);
    // An apostrophe is not a quote.
    expect(quoteRuns("Griet's door")).toEqual([{ text: "Griet's door", quoted: false }]);
  });

  it('reads exactly as before when nobody has a voice', () => {
    const text = 'The door creaks open. "Who goes there?" a voice asks.\n\nYou hear footsteps.';
    expect(speechPlan(text, []).map((p) => p.text)).toEqual(speechParts(text));
  });

  it('knows people by their first name unless two share it', () => {
    const names = castNames([{ id: 'a', name: 'Griet Halm' }, { id: 'b', name: 'Tam Holt' }, { id: 'c', name: 'Tam Reed' }, { id: 'd', name: 'Old Wenna' }]);
    expect(names.get('a')).toEqual(['Griet Halm', 'Griet']);
    expect(names.get('b')).toEqual(['Tam Holt']);
    expect(names.get('d')).toEqual(['Old Wenna']);
  });
});

describe('voices on the server', () => {
  it('offers installed Piper voices and their speakers, never the narrator voice, and reads with the speaker', async () => {
    const dir = tmp();
    const calls: { args: string[]; text: string }[] = [];
    const n = new Narrator(dir, { HEARTHFORGE_PIPER: fakeBin(dir) }, noFetch, fakePiper(calls));
    install(dir, 'en_GB-northern_english_male-medium');
    install(dir, 'en_GB-cori-high');
    install(dir, 'en_GB-vctk-medium', { p225: 0, p226: 1, p237: 7 });
    const pool = n.npcPool('en');
    expect(pool.map((v) => v.key)).toEqual(['piper:en_GB-cori-high', 'piper:en_GB-vctk-medium#p226', 'piper:en_GB-vctk-medium#p237', 'piper:en_GB-vctk-medium#p225']);
    expect(n.library().npcPool).toEqual({ en: 4, de: 0 });

    await n.speak('You are late.', 'en', undefined, undefined, 'piper:en_GB-vctk-medium#p237');
    expect(calls[0].args).toEqual(expect.arrayContaining(['--speaker', '7']));
    expect(calls[0].args[calls[0].args.indexOf('--model') + 1]).toMatch(/en_GB-vctk-medium\.onnx$/);
    // A voice that is gone, or of the other language, falls back to the narrator.
    await n.speak('Hello there.', 'en', undefined, undefined, 'piper:de_DE-pavoque-low');
    expect(calls[1].args[calls[1].args.indexOf('--model') + 1]).toMatch(/northern_english_male/);
    expect(calls[1].args).not.toContain('--speaker');

    await n.action({ do: 'choose', choice: { npcVoices: false } });
    expect(n.npcPool('en')).toEqual([]);
  });

  it('gives each person a lasting voice the first time they speak, and lets the Innkeeper change it', () => {
    const dir = tmp();
    const n = new Narrator(dir, { HEARTHFORGE_PIPER: fakeBin(dir) }, noFetch, fakePiper([]));
    install(dir, 'en_GB-northern_english_male-medium');
    install(dir, 'en_GB-cori-high');
    install(dir, 'en_US-ryan-high');
    const s = { memory: { npcs: [npc('n1', 'Griet Halm', 'An old woman. She runs the ferry.'), npc('n2', 'Brom', 'A dwarf. He growls.')] }, characters: [{ id: 'h1', name: 'Arwen' }] };
    const text = 'Griet says: "Two coppers."\n\nBrom grunts: "Too much."';
    const first = planEntry(n, s, 'en', text);
    expect(first.changed).toBe(true);
    expect(first.parts.filter((p) => p.voice).map((p) => p.voice)).toEqual(['piper:en_GB-cori-high', 'piper:en_US-ryan-high']);
    expect(s.memory.npcs[0].voices).toEqual({ 'piper-en': { key: 'piper:en_GB-cori-high' } });
    expect(planEntry(n, s, 'en', text).changed).toBe(false);
    expect(voiceRefLabel(s.memory.npcs[0].voices?.['piper-en'])).toEqual({ label: 'British woman, warm' });

    expect(setNpcVoice(n, s.memory.npcs[0], 'en', NPC_NO_VOICE)).toBe(true);
    expect(planEntry(n, s, 'en', text).parts.filter((p) => p.voice).map((p) => p.voice)).toEqual(['piper:en_US-ryan-high']);
    expect(setNpcVoice(n, s.memory.npcs[0], 'en', 'piper:not-a-voice-x')).toBe(false);
    expect(setNpcVoice(n, s.memory.npcs[0], 'en', '')).toBe(true);
    expect(s.memory.npcs[0].voices).toEqual({});
  });

  it('uses the other voices of the ElevenLabs account', async () => {
    const dir = tmp();
    const urls: string[] = [];
    const fetchFn = (async (url: string | URL) => {
      urls.push(String(url));
      if (String(url).endsWith('/v1/voices')) return Response.json({ voices: [
        { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', labels: { gender: 'male' } },
        { voice_id: 'aaaaaaaaaaaaaaaaaaaa', name: 'Matilda', labels: { gender: 'female', age: 'middle_aged', description: 'warm' } },
        { voice_id: 'bbbbbbbbbbbbbbbbbbbb', name: 'Clyde', labels: { gender: 'male', age: 'old', description: 'gravelly' } },
      ] });
      return new Response(new Uint8Array(500).fill(2), { status: 200 });
    }) as unknown as typeof fetch;
    const n = new Narrator(dir, { ELEVENLABS_API_KEY: 'sk' }, fetchFn);
    await n.action({ do: 'choose', choice: { provider: 'elevenlabs' } });
    await n.loadElevenVoices();
    const pool = n.npcPool('de');
    expect(pool.map((v) => v.label)).toEqual(['Matilda', 'Clyde']);
    expect(pool[1]).toMatchObject({ gender: 'm', age: 'old', tags: ['gruff'] });
    const s = { memory: { npcs: [npc('n1', 'Ulrich', 'Ein alter Mann mit rauer Stimme. Er fischt.')] }, characters: [] };
    const plan = planEntry(n, s, 'de', 'Ulrich brummt: «Nicht heute.»');
    expect(plan.parts[1]).toEqual({ text: 'Nicht heute.', voice: 'eleven:bbbbbbbbbbbbbbbbbbbb' });
    expect(s.memory.npcs[0].voices).toEqual({ elevenlabs: { key: 'eleven:bbbbbbbbbbbbbbbbbbbb', name: 'Clyde' } });
    await n.speak(plan.parts[1].text, 'de', undefined, undefined, plan.parts[1].voice);
    expect(urls.at(-1)).toContain('/v1/text-to-speech/bbbbbbbbbbbbbbbbbbbb');
  });
});

describe('who speaks when a name is only mentioned', () => {
  const cast: CastMember[] = [
    { id: 'n1', names: ['Lutz Tolland', 'Tolland'], voiced: true },
    { id: 'n2', names: ['Hartwin'], voiced: true },
  ];
  const line = '„Ein Zwerg im Mönchsgewand, den Hartwin heute früh ins Buch gezählt hat“, sagt er trocken.';
  it('does not give the lines to a name inside the words', () => {
    expect(speechPlan(line, cast).every((p) => !p.who)).toBe(true);
    expect(speechPlan(line, cast, 320, ['n1'])[0]).toMatchObject({ who: 'n1' });
    // Two people in the scene: nobody is guessed.
    expect(speechPlan(line, cast, 320, ['n1', 'n2']).every((p) => !p.who)).toBe(true);
    // A name after the words wins.
    expect(speechPlan('„Fragt Hartwin“, sagt Tolland.', cast, 320, ['n2'])[0]).toMatchObject({ who: 'n1' });
  });
});
