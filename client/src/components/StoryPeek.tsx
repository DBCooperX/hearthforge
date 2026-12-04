// A strip at the foot of a screen laid over the story (a handout, a picture shown large): when the story moves on behind
// it, for example because another player acted, the newest line of the Dungeon Master shows here, with a way back. So
// nobody misses what happens while looking at something. The rest scene shows the whole story itself (Campfire.tsx).
import { useEffect, useRef, useState } from 'react';
import type { LogEntry } from '../../../shared/types';
import { useT } from '../i18n';

let log: LogEntry[] = [];
const listeners = new Set<() => void>();

/** Called with every new state from the server. */
export function noteStoryLog(next: LogEntry[]) {
  if (next === log) return;
  log = next;
  for (const fn of listeners) fn();
}

/** The newest story line written after the screen opened, or null. */
export function storySince(entries: LogEntry[], since: number): LogEntry | null {
  for (let i = entries.length - 1; i >= 0 && entries[i].id > since; i--) if (entries[i].kind === 'dm' && entries[i].text.trim()) return entries[i];
  return null;
}

export function StoryPeek({ onBack }: { onBack: () => void }) {
  const t = useT();
  const since = useRef(log[log.length - 1]?.id ?? 0);
  const [, bump] = useState(0);
  useEffect(() => { const fn = () => bump((n) => n + 1); listeners.add(fn); return () => { listeners.delete(fn); }; }, []);
  const line = storySince(log, since.current);
  if (!line) return null;
  const text = line.text.replace(/[*_#>]/g, '').replace(/\s+/g, ' ').trim();
  return (
    <div className="story-peek" role="status" onClick={(e) => e.stopPropagation()}>
      <span><b>{t('The story moves on')}</b> {text.length > 180 ? `${text.slice(0, 180)}…` : text}</span>
      <button type="button" className="primary" onClick={onBack}>{t('Back to the story')}</button>
    </div>
  );
}
