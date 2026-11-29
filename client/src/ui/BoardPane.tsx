// Innkeeper → Art → Battle boards: the painted ground and the standing trees, rocks and furniture of every kind of
// place a fight can break out in. Each place has a ground sheet (its textures) and, where something stands on its
// board, a things sheet; both are painted once with the picture service set up under Illustrations and shared by
// every table. A place without them keeps the board painted in the browser.
import { useCallback, useEffect, useState } from 'react';
import type { BoardLibraryView } from '../../../shared/groundLibrary';
import { useT } from '../i18n';
import { INNKEEPER_HEADER, innkeeperSession } from './innkeeperApi';
import { setMoney, usd } from './money';
import { sfx } from './sound';
import { ask } from './Confirm';
import { BOARD_PARTS, BOARD_PLACES, ICON_ERRORS } from './labels';
import { refreshGroundArt } from '../game/groundArt';

type View = BoardLibraryView & { money?: { currency: string; rate: number } };

async function api(body?: Record<string, unknown>): Promise<View> {
  const res = await fetch('/api/icons/boards', {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: { [INNKEEPER_HEADER]: innkeeperSession(), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(out?.error ?? 'failed'));
  setMoney(out.money);
  return out as View;
}

export function BoardPane() {
  const t = useT();
  const [lib, setLib] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<Record<string, string>>({});

  const load = useCallback(() => api().then(setLib).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const busy = (lib?.queued ?? 0) > 0;
  useEffect(() => {
    if (!busy) { refreshGroundArt(); return; }
    const id = setInterval(() => { void load(); }, 4000);
    return () => clearInterval(id);
  }, [busy, load]);

  const run = async (body: Record<string, unknown>) => {
    setError(null);
    try { setLib(await api(body)); sfx('equip'); } catch (e) { setError(e instanceof Error ? e.message : 'failed'); }
  };

  if (!lib) return <div className="settings-body"><p className="muted">{error ? t(ICON_ERRORS.failed) : t('Loading…')}</p></div>;
  const all = lib.places.reduce((n, p) => n + p.parts.length, 0);
  const have = all - lib.missing;
  return (
    <div className="settings-body lib-pane board-pane">
      <p className="muted small">{t('The painted ground of the battle board for every kind of place, and the trees, rocks and furniture that stand on it, painted once with the picture service you set up under Illustrations and shared by every table. A place without them keeps the board painted in the browser.')}</p>
      {!lib.canPaint && <p className="art-note">{t(ICON_ERRORS.no_key)}</p>}
      {error && <p className="art-error" role="alert">{t(ICON_ERRORS[error] ?? ICON_ERRORS.failed)}</p>}
      <div className="lib-starter">
        <div className="lib-starter-bar" aria-hidden><span style={{ width: `${Math.round((have / Math.max(1, all)) * 100)}%` }} /></div>
        <span>{t('{have} of {all} board pictures painted', { have, all })}{busy ? ` · ${t('{n} being painted', { n: lib.queued })}` : ''}</span>
        {lib.canPaint && lib.missing > 0 && !busy && (
          <button type="button" className="primary" onClick={() => {
            void ask(t('Paint the {n} missing battle board pictures for about {price}? It runs in the background; you can keep playing meanwhile.', { n: lib.missing, price: usd(lib.missing * lib.usdPerSheet) })).then((yes) => { if (yes) void run({ do: 'make' }); });
          }}>{t('Paint battle boards')}</button>
        )}
      </div>
      {lib.canPaint && <p className="muted small">{t('{painter} · {price} a picture', { painter: lib.painter, price: usd(lib.usdPerSheet, true) })}</p>}
      <ul className="board-list">
        {lib.places.map((p) => (
          <li key={p.biome} className={p.disabled ? 'off' : ''}>
            <div className="board-head">
              <b>{t(BOARD_PLACES[p.biome] ?? p.biome)}</b>
              <label className="board-on">
                <input type="checkbox" checked={!p.disabled} onChange={(e) => void run({ do: 'enable', biome: p.biome, on: e.target.checked })} />
                {t('In use')}
              </label>
            </div>
            <div className="board-parts">
              {p.parts.map((part) => (
                <figure key={part.part} className="board-part">
                  {part.src ? <img src={part.src} alt="" loading="lazy" draggable={false} /> : <span className="board-empty">{part.painting ? t('Being painted…') : t('Not painted yet')}</span>}
                  <figcaption>
                    {t(BOARD_PARTS[part.part])}
                    {part.error && <span className="art-error small"> · {part.error}</span>}
                    {lib.canPaint && !part.painting && (
                      <button type="button" className="link-button" onClick={() => void run({ do: 'repaint', biome: p.biome, part: part.part, hint: hint[`${p.biome}:${part.part}`] ?? '' })}>
                        {part.src ? t('Paint again') : t('Paint')}
                      </button>
                    )}
                  </figcaption>
                  {lib.canPaint && part.src && !part.painting && (
                    <input type="text" className="board-hint" placeholder={t('Wish (optional)')} aria-label={t('Wish (optional)')} maxLength={200}
                      value={hint[`${p.biome}:${part.part}`] ?? ''} onChange={(e) => setHint({ ...hint, [`${p.biome}:${part.part}`]: e.target.value })} />
                  )}
                </figure>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
