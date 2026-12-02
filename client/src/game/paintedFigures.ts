// Painted battle figures from the server (/pictures/<id>), with their key-colour background taken out and cropped to
// the figure, ready for the battle map. Until one has loaded, and if it fails, the drawn figure stands in.
import { keyOut, likelyKey } from './chromaKey';

/** The tallest a figure is kept at: plenty for the closest zoom, small enough to stay quick. */
const MAX = 512;
const ID = /^[a-f0-9]{18}$/;

const figures = new Map<string, HTMLCanvasElement | 'loading' | 'failed'>();
const facings = new Map<string, number>();

/**
 * Which way a painted figure looks: 1 right, -1 left, 0 straight at the viewer (or not clear). Read from the cut-out:
 * the head end of a creature carries its weight forward, so the top third leans to the side it faces. Only a clear
 * lean counts, so a hero painted facing the viewer is never mirrored.
 */
export function facingOf(fig: HTMLCanvasElement): number {
  const w = fig.width, h = fig.height;
  if (w < 8 || h < 8) return 0;
  const g = fig.getContext('2d', { willReadFrequently: true });
  if (!g) return 0;
  const a = g.getImageData(0, 0, w, h).data;
  let sx = 0, n = 0, tx = 0, tn = 0, top = -1, bottom = -1;
  for (let y = 0; y < h && top < 0; y++) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 128) { top = y; break; }
  for (let y = h - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 128) { bottom = y; break; }
  if (top < 0 || bottom <= top) return 0;
  const cut = top + (bottom - top) * 0.35;
  for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) {
    if (a[(y * w + x) * 4 + 3] <= 128) continue;
    sx += x; n++;
    if (y < cut) { tx += x; tn++; }
  }
  if (!n || !tn) return 0;
  const lean = (tx / tn - sx / n) / w;
  return lean > 0.04 ? 1 : lean < -0.04 ? -1 : 0;
}

/** The way the painted figure for a picture id looks once it has loaded (see facingOf); 0 until then. */
export function figureFacing(id: string | null | undefined): number {
  return id ? facings.get(id) ?? 0 : 0;
}
const listeners = new Set<() => void>();

/** Called whenever a painted figure is ready, so the battle map can swap it in. */
export function onFigureLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Cut the figure out of a loaded picture. */
export function cutOut(img: CanvasImageSource & { naturalWidth?: number; naturalHeight?: number; width: number; height: number }): HTMLCanvasElement | null {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!iw || !ih) return null;
  const k = Math.min(1, MAX / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h);
  const box = keyOut(data.data, w, h, likelyKey(data.data, w, h));
  if (!box) return null;
  g.putImageData(data, 0, 0);
  const out = document.createElement('canvas');
  out.width = box.w; out.height = box.h;
  out.getContext('2d')!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out;
}

/** The figure for a picture id, once it is ready; null while it loads or when there is none. */
export function paintedFigure(id: string | null | undefined): HTMLCanvasElement | null {
  if (!id) return null;
  const got = figures.get(id);
  if (got instanceof HTMLCanvasElement) return got;
  if (!got && ID.test(id) && typeof Image !== 'undefined') {
    figures.set(id, 'loading');
    const img = new Image();
    img.onload = () => {
      let cut: HTMLCanvasElement | null = null;
      try { cut = cutOut(img); } catch { /* unreadable */ }
      figures.set(id, cut ?? 'failed');
      if (cut) { try { facings.set(id, facingOf(cut)); } catch { /* unreadable */ } }
      if (cut) for (const fn of listeners) fn();
    };
    img.onerror = () => { figures.set(id, 'failed'); };
    img.src = `/pictures/${id}`;
  }
  return null;
}
