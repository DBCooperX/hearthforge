// The painted rest backdrops from the server (see shared/restScenes.ts): which places have one, from /api/ground. A
// screen asks for the picture of its scene and hears when the list changes, for example when a backdrop it waits for
// has just been painted.
import type { RestRefs } from '../../../shared/restScenes';

let refs: RestRefs | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function onRestArt(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Fetch the list again: after the Innkeeper paints, or when the server says a backdrop arrived. */
export function refreshRestArt() {
  loading = fetch('/api/ground', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : {}))
    .then((j: { rests?: RestRefs }) => { refs = j.rests ?? {}; })
    .catch(() => { refs = refs ?? {}; })
    .finally(() => { for (const fn of listeners) fn(); });
}

/** The picture for a rest backdrop subject, once known; null while the list loads or when it is not painted. */
export function restArt(subject: string): string | null {
  if (!refs && !loading && typeof fetch !== 'undefined') refreshRestArt();
  return refs?.[subject] ?? null;
}
