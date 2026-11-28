// Background music. One player for the whole page: it follows the game's music context,
// crossfades between tracks, and remembers each player's mute and volume in the browser.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { SoundPick, Soundtrack } from '../../shared/types';
import { MUSIC_CONTEXTS, MUSIC_FALLBACK, ambientFor, moodNow, type MusicContext, type MusicManifest, type MusicMood, type MusicTrack, type Sting } from '../../shared/music';
import type { Weather } from '../../shared/weather';
import { useT } from './i18n';
import { sfx } from './sfx';
import { STING_DOM_EVENT, type SfxEvent } from '../../shared/sfx';
import { narrator, useNarratorState } from './narrator';
import { masterLevel, onMasterChange, setPrefs, usePrefs } from './ui/prefs';
import { sfx as uiSound } from './ui/sound';

const KEY = 'hearthforge.music';
const FADE = 2.2;
/** How often a browser re-reads the track list, so a track the owner switched off stops soon. */
const MANIFEST_REFRESH_MS = 30_000;
/** Fights cut in faster than a walk into town. */
const FADE_FIGHT = 0.9;
/** Leaving a fight: the battle music resolves slowly into the scene's music instead of cutting. */
const FADE_AFTER_FIGHT = 4;
/** How loud music and ambient sound stay while the narrator reads or a sting plays. */
const DUCK = 0.35;
/** Moods drift in and out; a mood never cuts. */
const FADE_MOOD = 4;
/** A sting plays at most this long, then fades over the last moment of it. */
const STING_MAX = 8;
const STING_TAIL = 1.5;
/** The same sting is not played twice within this many milliseconds. */
const STING_GAP_MS = 3000;
/** After a sting the music comes back slowly. */
const DUCK_RELEASE_STING = 1.2;

interface Settings { muted: boolean; volume: number; ambient: number; ambientMuted: boolean }
interface Voice { track: MusicTrack; context: MusicContext; mood: MusicMood | null; el: HTMLAudioElement; gain: GainNode }
/** Where a piece was left is kept per scene and mood, so the tavern tune resumes after a mood has passed. */
const slot = (context: MusicContext, mood: MusicMood | null) => (mood ? `${context}:${mood}` : context);
export interface MusicSnapshot extends Settings {
  /** The server has music switched on. */
  enabled: boolean;
  /** At least one track is on the server. */
  available: boolean;
  /** At least one ambient loop is on the server. */
  ambientAvailable: boolean;
  pending: boolean;
  /** The browser has let us start playing (it needs a first click or key press). */
  unlocked: boolean;
  context: MusicContext;
  track: MusicTrack | null;
  ambientTrack: MusicTrack | null;
}

function storedSettings(): Settings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && typeof v.muted === 'boolean' && typeof v.volume === 'number') return { muted: v.muted, volume: Math.min(1, Math.max(0, v.volume)), ambient: typeof v.ambient === 'number' ? Math.min(1, Math.max(0, v.ambient)) : 0.5, ambientMuted: v.ambientMuted === true };
  } catch { /* private window or old value */ }
  return { muted: false, volume: 0.5, ambient: 0.5, ambientMuted: false };
}

export class MusicPlayer {
  private settings = storedSettings();
  private manifest: MusicManifest = { enabled: true, pending: false, tracks: [] };
  private context: MusicContext = 'tavern';
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voice: Voice | null = null;
  private ambientMaster: GainNode | null = null;
  private ambientVoice: Voice | null = null;
  /** Where each context's music was interrupted, so the tavern tune resumes after a fight. */
  private resume = new Map<string, { id: string; time: number }>();
  private lastPlayed = new Map<string, string>();
  private listeners = new Set<() => void>();
  private snap: MusicSnapshot;
  private started = false;
  /** What the Dungeon Master put on, for the kind of scene it was put on in. It plays instead of the server's choice. */
  private picks: { music: MusicTrack | null; ambient: MusicTrack | null } = { music: null, ambient: null };

  constructor() { this.snap = this.snapshot(); }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => void this.listeners.delete(fn); };
  getSnapshot = () => this.snap;

  private snapshot(): MusicSnapshot {
    return {
      ...this.settings, enabled: this.manifest.enabled, available: this.musicTracks().length > 0, ambientAvailable: this.ambientTracks().length > 0, pending: this.manifest.pending,
      unlocked: !!this.ctx && this.ctx.state === 'running', context: this.context, track: this.voice?.track ?? null, ambientTrack: this.ambientVoice?.track ?? null,
    };
  }
  private emit() { this.snap = this.snapshot(); this.listeners.forEach((fn) => fn()); }

  /** Load the track list and wait for the first click or key press, which browsers require before any sound. */
  start() {
    if (this.started) return;
    this.started = true;
    void this.loadManifest();
    const unlock = () => {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        try {
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = this.musicLevel(this.settings);
          this.master.connect(this.ctx.destination);
          this.ambientMaster = this.ctx.createGain();
          this.ambientMaster.gain.value = this.ambientLevel(this.settings);
          this.ambientMaster.connect(this.ctx.destination);
          this.ctx.onstatechange = () => this.emit();
        } catch { this.ctx = null; return; }
      }
      void this.ctx.resume().then(() => { this.sync(); this.emit(); }).catch(() => {});
    };
    setInterval(() => { if (typeof document === 'undefined' || !document.hidden) void this.refresh(); }, MANIFEST_REFRESH_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.refresh(); });
    window.addEventListener('pointerdown', unlock);
    onMasterChange(() => this.save(this.settings));
    window.addEventListener('keydown', unlock);
  }

  private retry: ReturnType<typeof setTimeout> | undefined;

  /**
   * Ask the server which tracks are allowed right now. The owner can switch a track off in the Innkeeper at any time,
   * so this runs again on a timer, when the tab comes back and at every scene change; sync() then fades out a track
   * that is no longer on the list.
   */
  async refresh() {
    try {
      const res = await fetch('/api/music', { cache: 'no-store' });
      if (res.ok) this.manifest = await res.json() as MusicManifest;
    } catch { /* keep the list we have */ }
    this.sync();
    this.emit();
    // The server may still be downloading tracks after a fresh install.
    clearTimeout(this.retry);
    if (this.manifest.pending) this.retry = setTimeout(() => void this.refresh(), 20_000);
  }
  private loadManifest() { return this.refresh(); }

  private sky: { weather?: Weather | null; night: boolean } = { night: false };

  /** The weather and the hour: the ambient loop follows them, with a slow crossfade. */
  setSky(sky: { weather?: Weather | null; night: boolean }) {
    if (sky.weather === this.sky.weather && sky.night === this.sky.night) return;
    this.sky = sky;
    if (this.context !== 'combat' && this.context !== 'boss') this.syncAmbient();
    this.sync();
  }

  private story: { mood: MusicMood; context: string } | null = null;
  private moodNow(): MusicMood | null { return moodNow(this.context, this.sky.night, this.story); }

  /** The mood the story put on (the Dungeon Master, a camp): it holds for one kind of scene, like a pick. */
  setStoryMood(m: { mood: MusicMood; context: string } | null | undefined) {
    const next = m ? { mood: m.mood, context: m.context } : null;
    if (next?.mood === this.story?.mood && next?.context === this.story?.context) return;
    this.story = next;
    this.sync();
    this.emit();
  }

  setContext(context: MusicContext) {
    if (context === this.context) return;
    this.context = context;
    this.sync();
    this.emit();
    if (this.started) void this.refresh();
  }

  /** Follow the Dungeon Master's picks. A pick only counts in the kind of scene it was made for. */
  setPicks(st: Soundtrack | null | undefined) {
    const track = (p: SoundPick | null | undefined, layer: 'music' | 'ambient'): MusicTrack | null =>
      p && p.src && isMusicContext(p.context) ? { id: p.id, context: p.context, layer, title: p.title, artist: '', license: '', src: p.src } : null;
    const next = { music: track(st?.music, 'music'), ambient: track(st?.ambient, 'ambient') };
    if (next.music?.id === this.picks.music?.id && next.music?.context === this.picks.music?.context
      && next.ambient?.id === this.picks.ambient?.id && next.ambient?.context === this.picks.ambient?.context) return;
    this.picks = next;
    this.sync();
    this.emit();
  }

  /** While the narrator reads, music and ambient sound step back so the voice is easy to follow. */
  private duckers = new Set<string>();
  private get ducked() { return this.duckers.size > 0; }
  private musicLevel(s: Settings) { return (s.muted ? 0 : s.volume) * masterLevel() * (this.ducked ? DUCK : 1); }
  private ambientLevel(s: Settings) { return (s.ambientMuted ? 0 : s.ambient) * masterLevel() * (this.ducked ? DUCK : 1); }

  /** Lower the music while the narrator speaks (or a sting plays), and bring it back afterwards. */
  duck(on: boolean, who = 'narrator', release = 0.6) {
    const was = this.ducked;
    if (on) this.duckers.add(who); else this.duckers.delete(who);
    if (was === this.ducked || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [node, level] of [[this.master, this.musicLevel(this.settings)], [this.ambientMaster, this.ambientLevel(this.settings)]] as const) {
      if (!node) continue;
      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(level, now, this.ducked ? 0.25 : release);
    }
  }

  private lastSting = new Map<Sting, number>();
  private stingPlaying = false;

  /** A short piece for a big moment, over the music, which steps back under it. Nothing happens without one in the library. */
  sting(name: Sting) {
    const ctx = this.ctx;
    const srcs = this.manifest.stings?.[name];
    if (!ctx || !this.master || ctx.state !== 'running' || !this.manifest.enabled || !srcs?.length || this.stingPlaying) return;
    if (this.settings.muted || this.settings.volume <= 0 || masterLevel() <= 0) return;
    const at = performance.now();
    if (at - (this.lastSting.get(name) ?? -1e9) < STING_GAP_MS) return;
    this.lastSting.set(name, at);
    const el = new Audio(srcs[Math.floor(Math.random() * srcs.length)]);
    el.preload = 'auto';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    try { ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination); } catch { return; }
    this.stingPlaying = true;
    const done = () => {
      if (!this.stingPlaying) return;
      this.stingPlaying = false;
      this.duck(false, 'sting', DUCK_RELEASE_STING);
      el.pause(); el.removeAttribute('src'); el.load(); gain.disconnect();
    };
    el.addEventListener('error', done);
    el.addEventListener('ended', done);
    el.play().then(() => {
      const now = ctx.currentTime;
      const length = Math.min(STING_MAX, Number.isFinite(el.duration) && el.duration > 0 ? el.duration : STING_MAX);
      this.duck(true, 'sting');
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(this.settings.volume * masterLevel(), now + 0.05);
      gain.gain.setValueAtTime(this.settings.volume * masterLevel(), now + Math.max(0.1, length - STING_TAIL));
      gain.gain.linearRampToValueAtTime(0, now + length);
      setTimeout(done, length * 1000 + 100);
    }).catch(done);
  }

  setMuted(muted: boolean) { this.save({ ...this.settings, muted }); }
  setAmbientMuted(ambientMuted: boolean) { this.save({ ...this.settings, ambientMuted }); }
  /** Like the music slider: zero mutes and keeps the old level for when the loops come back. */
  setAmbient(ambient: number) { this.save(ambient <= 0 ? { ...this.settings, ambientMuted: true } : { ...this.settings, ambientMuted: false, ambient: Math.min(1, ambient) }); }
  /** Dragging the slider to zero mutes, and keeps the old volume for when the music is turned back on. */
  setVolume(volume: number) { this.save(volume <= 0 ? { ...this.settings, muted: true } : { ...this.settings, muted: false, volume: Math.min(1, volume) }); }

  private save(next: Settings) {
    this.settings = next;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* applies until the page closes */ }
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.musicLevel(next), now, 0.08);
    }
    if (this.ctx && this.ambientMaster) {
      const now = this.ctx.currentTime;
      this.ambientMaster.gain.cancelScheduledValues(now);
      this.ambientMaster.gain.setTargetAtTime(this.ambientLevel(next), now, 0.08);
    }
    this.sync();
    this.emit();
  }

  private musicTracks() { return this.manifest.tracks.filter((t) => t.layer !== 'ambient'); }
  /** A scene's everyday music: mood pieces never stand in for it. */
  private sceneTracks() { return this.musicTracks().filter((t) => !t.mood); }
  private ambientTracks() { return this.manifest.tracks.filter((t) => t.layer === 'ambient'); }

  private candidates(context: MusicContext, mood: MusicMood | null): MusicTrack[] {
    const moody = mood ? this.musicTracks().filter((t) => t.mood === mood) : [];
    if (moody.length) return moody;
    if (this.picks.music?.context === context) return [this.picks.music];
    for (const c of [context, ...MUSIC_FALLBACK[context]]) {
      const found = this.sceneTracks().filter((t) => t.context === c);
      if (found.length) return found;
    }
    return [];
  }

  /** Bring what is playing in line with the context, the track list and the mute setting. */
  private sync() {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    this.syncAmbient();
    const mood = this.moodNow();
    const options = this.settings.muted ? [] : this.candidates(this.context, mood);
    // The mood actually playing: none when the library has no piece for it.
    const playing = options.length && options[0].mood ? mood : null;
    if (this.voice && this.voice.context === this.context && this.voice.mood === playing && options.some((t) => t.id === this.voice!.track.id)) return;
    const fight = this.context === 'combat' || this.context === 'boss';
    const fromFight = !fight && !!this.voice && (this.voice.context === 'combat' || this.voice.context === 'boss');
    const moody = !!playing || !!this.voice?.mood;
    const fade = fight ? FADE_FIGHT : fromFight ? FADE_AFTER_FIGHT : moody ? FADE_MOOD : FADE;
    this.fadeOut(fade);
    if (!options.length) return;
    const saved = this.resume.get(slot(this.context, playing));
    const resumed = !fight && saved ? options.find((t) => t.id === saved.id) : undefined;
    this.play(resumed ?? this.pick(options, playing), resumed ? saved!.time : 0, fade, playing);
  }

  /** The ambient loop belongs to the scene. Fights keep the loop of the scene they started in. */
  private syncAmbient() {
    if (!this.ctx || !this.ambientMaster) return;
    const off = this.settings.ambientMuted || this.settings.ambient <= 0;
    const fight = this.context === 'combat' || this.context === 'boss';
    if (fight && !off) return; // the scene's loop keeps running under the fight
    const picked = this.picks.ambient?.context === this.context ? this.picks.ambient : null;
    const options = off ? [] : picked ? [picked] : ambientFor(this.ambientTracks(), this.context, this.sky);
    const current = this.ambientVoice;
    if (current && options.some((t) => t.id === current.track.id)) return;
    if (current) this.fadeAmbient(current);
    if (!options.length) { this.ambientVoice = null; return; }
    const ctx = this.ctx;
    const track = options[Math.floor(Math.random() * options.length)];
    const el = new Audio(track.src);
    el.loop = true;
    el.preload = 'auto';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    try { ctx.createMediaElementSource(el).connect(gain).connect(this.ambientMaster); } catch { return; }
    const voice: Voice = { track, context: this.context, mood: null, el, gain };
    this.ambientVoice = voice;
    el.addEventListener('error', () => {
      if (this.ambientVoice !== voice) return;
      this.manifest = { ...this.manifest, tracks: this.manifest.tracks.filter((t) => t.id !== track.id) };
      this.drop(voice);
      this.ambientVoice = null;
      this.syncAmbient();
      this.emit();
    });
    el.play().then(() => {
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + FADE * 1.5);
    }).catch(() => {});
  }

  private fadeAmbient(voice: Voice) {
    this.ambientVoice = null;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + FADE);
    setTimeout(() => this.drop(voice), FADE * 1000 + 100);
  }

  private pick(options: MusicTrack[], mood: MusicMood | null): MusicTrack {
    const last = this.lastPlayed.get(slot(this.context, mood));
    const fresh = options.length > 1 ? options.filter((t) => t.id !== last) : options;
    return fresh[Math.floor(Math.random() * fresh.length)];
  }

  private play(track: MusicTrack, at: number, fade: number, mood: MusicMood | null) {
    const ctx = this.ctx!;
    const el = new Audio(track.src);
    el.preload = 'auto';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    try { ctx.createMediaElementSource(el).connect(gain).connect(this.master!); } catch { return; }
    const voice: Voice = { track, context: this.context, mood, el, gain };
    this.voice = voice;
    this.lastPlayed.set(slot(this.context, mood), track.id);
    if (at > 0) el.addEventListener('loadedmetadata', () => { if (at < el.duration - 5) el.currentTime = at; }, { once: true });
    const next = () => {
      if (this.voice !== voice) return;
      this.resume.delete(slot(voice.context, voice.mood));
      this.drop(voice);
      this.voice = null;
      this.sync();
      this.emit();
    };
    el.addEventListener('ended', next);
    // A broken or missing file: forget it and try another one.
    el.addEventListener('error', () => {
      if (this.voice !== voice) return;
      this.manifest = { ...this.manifest, tracks: this.manifest.tracks.filter((t) => t.id !== track.id) };
      next();
    });
    el.play().then(() => {
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + fade);
    }).catch(() => { /* the error handler above, or the browser wants another gesture */ });
  }

  private fadeOut(fade: number) {
    const voice = this.voice;
    if (!voice || !this.ctx) return;
    this.voice = null;
    this.resume.set(slot(voice.context, voice.mood), { id: voice.track.id, time: voice.el.currentTime });
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + fade);
    setTimeout(() => this.drop(voice), fade * 1000 + 100);
  }

  private drop(voice: Voice) {
    voice.el.pause();
    voice.el.removeAttribute('src');
    voice.el.load();
    voice.gain.disconnect();
  }
}

const isMusicContext = (x: string): x is MusicContext => (MUSIC_CONTEXTS as readonly string[]).includes(x);

export const music = new MusicPlayer();

/** Which game moments get a piece of their own over the music. */
const STING_FOR: Partial<Record<SfxEvent, Sting>> = { hit_crit: 'crit', hero_down: 'down', level_up: 'level', victory: 'victory' };
sfx.onMoment((e) => { const s = STING_FOR[e]; if (s) music.sting(s); });
if (typeof window !== 'undefined') window.addEventListener(STING_DOM_EVENT, (e) => { if ((e as CustomEvent).detail === 'reveal') music.sting('reveal'); });

/** Keep the music in step with the game. Call once, near the top of the app. */
export function useMusic(context: MusicContext, soundtrack?: Soundtrack | null, sky?: { weather?: Weather | null; night: boolean }) {
  useEffect(() => { music.setStoryMood(soundtrack?.mood); }, [soundtrack?.mood?.mood, soundtrack?.mood?.context]);
  useEffect(() => { music.start(); }, []);
  useEffect(() => { music.setSky(sky ?? { night: false }); }, [sky?.weather, sky?.night]);
  useEffect(() => { music.setContext(context); }, [context]);
  useEffect(() => { music.setPicks(soundtrack); }, [soundtrack]);
}

const credit = (t: MusicTrack) => `${t.title}${t.artist ? ` · ${t.artist}` : ''}${t.license ? ` · ${t.license}` : ''}`;

/** One line of the sound menu: what it is, a mute button and a volume slider. */
function Row({ label, muted, volume, onMute, onVolume, master, children }: { label: string; muted: boolean; volume: number; onMute: () => void; onVolume: (v: number) => void; master?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <div className={`mix-row${muted ? ' off' : ''}${master ? ' master' : ''}`}>
      <button type="button" className="music-toggle" onClick={onMute} aria-pressed={!muted} title={muted ? t('Turn on: {what}', { what: label }) : t('Turn off: {what}', { what: label })}>{children}</button>
      <span className="mix-label">{label}</span>
      <input type="range" min={0} max={100} step={1} value={muted ? 0 : Math.round(volume * 100)} onChange={(e) => onVolume(Number(e.target.value) / 100)} aria-label={t('{what}: volume', { what: label })} />
    </div>
  );
}

const NoteIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M9 17.5V5.2l10-2v12.1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <ellipse cx="6.5" cy="17.6" rx="2.9" ry="2.3" fill="currentColor" />
    <ellipse cx="16.5" cy="15.4" rx="2.9" ry="2.3" fill="currentColor" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);
const WindIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);
const HornIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);
const VoiceIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M7 4.5h4a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H9.5L6 17.5v-3a3 3 0 0 1-2-2.8v-4.2a3 3 0 0 1 3-3z" fill="currentColor" />
    <path d="M17 7.5a5 5 0 0 1 0 7M19.5 5a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);

const SpeakerIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <path d="M3.5 9h4L13 4.5v15L7.5 15h-4z" fill="currentColor" />
    {!off && <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
    {off && <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
  </svg>
);
const ChatIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M4 5h16v11H10l-4 3.5V16H4z" fill="currentColor" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);

const ClickIcon = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M6 4l11 7.5-5 1.2 3 5.8-2.2 1.1-3-5.9L6 17z" fill="currentColor" />
    {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
  </svg>
);

/** Every sound of the game in one place: music, ambient sound, effects, the narrator and the interface, each with mute and volume. */
export function SoundMixer() {
  const t = useT();
  const m = useSyncExternalStore(music.subscribe, music.getSnapshot);
  const fx = useSyncExternalStore(sfx.subscribe, sfx.getSnapshot);
  const n = useNarratorState();
  const prefs = usePrefs();
  let status = '';
  if (m.enabled) {
    if (!m.available) status = m.pending ? t('The server is still fetching the music…') : t('No music on this server yet.');
    else if (m.muted) status = t('Music is off');
    else if (!m.unlocked) status = t('Music starts with your first click.');
    else if (m.track) status = `${t('Now playing')}: ${credit(m.track)}`;
    else status = t('No music for this scene.');
    if (!m.ambientMuted && m.unlocked && m.ambientTrack) status += ` — ${t('Ambient sound')}: ${credit(m.ambientTrack)}`;
  }
  const master = masterLevel(prefs);
  const setMaster = (v: number) => { setPrefs(v <= 0 ? { masterMuted: true } : { masterMuted: false, master: Math.min(1, v) }); uiSound('click'); };
  return (
    <div className="mixer">
      <Row label={t('Master volume')} muted={prefs.masterMuted} volume={prefs.master} onMute={() => { setPrefs({ masterMuted: !prefs.masterMuted }); uiSound('tab'); }} onVolume={setMaster} master><SpeakerIcon off={master <= 0} /></Row>
      <button type="button" className="mix-more" aria-expanded={prefs.mixerOpen} onClick={() => setPrefs({ mixerOpen: !prefs.mixerOpen })}>
        <span>{t('Each sound')}</span>
        <span className="mix-more-icons" aria-hidden>
          {m.enabled && <NoteIcon off={m.muted} />}
          {m.enabled && m.ambientAvailable && <WindIcon off={m.ambientMuted} />}
          {fx.enabled && <HornIcon off={fx.muted} />}
          {n.manifest.enabled && <VoiceIcon off={n.muted} />}
          <ChatIcon off={!prefs.chatChime} />
          <ClickIcon off={!prefs.sounds} />
        </span>
        <span className="mix-caret" aria-hidden>{prefs.mixerOpen ? '▴' : '▾'}</span>
      </button>
      {prefs.mixerOpen && (
        <div className="mix-channels">
          {m.enabled && <Row label={t('Music')} muted={m.muted} volume={m.volume} onMute={() => music.setMuted(!m.muted)} onVolume={(v) => music.setVolume(v)}><NoteIcon off={m.muted} /></Row>}
          {m.enabled && m.ambientAvailable && <Row label={t('Ambient sound')} muted={m.ambientMuted} volume={m.ambient} onMute={() => music.setAmbientMuted(!m.ambientMuted)} onVolume={(v) => music.setAmbient(v)}><WindIcon off={m.ambientMuted} /></Row>}
          {fx.enabled && <Row label={t('Sound effects')} muted={fx.muted} volume={fx.volume} onMute={() => sfx.setMuted(!fx.muted)} onVolume={(v) => sfx.setVolume(v)}><HornIcon off={fx.muted} /></Row>}
          {n.manifest.enabled && <Row label={t('Narrator')} muted={n.muted} volume={n.volume} onMute={() => narrator.setMuted(!n.muted)} onVolume={(v) => narrator.setVolume(v)}><VoiceIcon off={n.muted} /></Row>}
          <Row label={t('Table talk chime')} muted={!prefs.chatChime} volume={prefs.chatChimeVolume} onMute={() => { const on = !prefs.chatChime; setPrefs({ chatChime: on }); if (on) uiSound('chat'); }} onVolume={(v) => { setPrefs(v <= 0 ? { chatChime: false } : { chatChime: true, chatChimeVolume: v }); }}><ChatIcon off={!prefs.chatChime} /></Row>
          <Row label={t('Interface sounds')} muted={!prefs.sounds} volume={prefs.soundVolume} onMute={() => { setPrefs({ sounds: !prefs.sounds }); uiSound('tab'); }} onVolume={(v) => { setPrefs(v <= 0 ? { sounds: false } : { sounds: true, soundVolume: v }); uiSound('click'); }}><ClickIcon off={!prefs.sounds} /></Row>
          <p className="mix-hint muted small">{t('Each slider is a share of the master volume.')}</p>
        </div>
      )}
      {status && <p className="mix-now muted small" role="status">{status}</p>}
    </div>
  );
}

/** One speaker button in the top bar that opens the sound menu, instead of a row of sliders. */
export function MusicControl() {
  const t = useT();
  const m = useSyncExternalStore(music.subscribe, music.getSnapshot);
  const fx = useSyncExternalStore(sfx.subscribe, sfx.getSnapshot);
  const n = useNarratorState();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // Esc closes the menu first, before anything else listens for it.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); setOpen(false); } };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const prefs = usePrefs();
  const allOff = masterLevel(prefs) <= 0 || !prefs.sounds && !prefs.chatChime && (!m.enabled || m.muted) && (!m.enabled || !m.ambientAvailable || m.ambientMuted) && (!fx.enabled || fx.muted) && (!n.manifest.enabled || n.muted);
  return (
    <span className={`music ${allOff ? 'off' : ''}`} ref={box}>
      <button type="button" className={open ? 'nav-btn icon-only on' : 'nav-btn icon-only'} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} title={t('Sound')} aria-label={t('Sound')}>
        <SpeakerIcon off={allOff} />
      </button>
      {open && <div className="mix-pop" role="dialog" aria-label={t('Sound')}><SoundMixer /></div>}
    </span>
  );
}
