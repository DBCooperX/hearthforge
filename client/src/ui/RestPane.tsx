// Innkeeper → Art → Rest scenes: the painted backdrop behind every rest, per kind of place, by day and by night under
// the open sky, once for an inn room, a dungeon or a cave. Each is painted the first time a table rests in such a place
// (paid by that table) or here by hand, and shared by every table. A place without one keeps the scene drawn in the browser.
import { useCallback, useEffect, useState } from 'react';
import type { RestLibraryView } from '../../../shared/restScenes';
import { useT } from '../i18n';
import { INNKEEPER_HEADER, innkeeperSession } from './innkeeperApi';
import { setMoney, usd } from './money';
import { sfx } from './sound';
import { ask } from './Confirm';
import { BOARD_PLACES, ICON_ERRORS, REST_LIGHTS } from './labels';
import { refreshRestArt } from '../game/restArt';

type View = RestLibraryView & { money?: { currency: string; rate: number } };

async function api(body?: Record<string, unknown>): Promise<View> {
  const res = await fetch('/api/icons/rests', {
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

export function RestPane() {
  const t = useT();
  const [lib, setLib] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<Record<string, string>>({});

  const load = useCallback(() => api().then(setLib).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const busy = (lib?.queued ?? 0) > 0;
  useEffect(() => {
    if (!busy) { refreshRestArt(); return; }
    const id = setInterval(() => { void load(); }, 4000);
    return () => clearInterval(id);
  }, [busy, load]);

  const run = async (body: Record<string, unknown>) => {
    setError(null);
    try { setLib(await api(body)); sfx('equip'); } catch (e) { setError(e instanceof Error ? e.message : 'failed'); }
  };

  if (!lib) return <div className="settings-body"><p className="muted">{error ? t(ICON_ERRORS.failed) : t('Loading…')}</p></div>;
  const all = lib.scenes.length, have = all - lib.missing;
  return (
    <div className="settings-body lib-pane board-pane rest-pane">
      <p className="muted small">{t('The painted place behind every rest: the campfire in the open, by day and by night, and the hearth of a room at the inn. Each is painted the first time a table rests in such a place, paid by that table, and then shared by every table. The heroes and companions stand round the fire as their painted figures. A place without a picture keeps the scene drawn in the browser.')}</p>
      {!lib.canPaint && <p className="art-note">{t(ICON_ERRORS.no_key)}</p>}
      {error && <p className="art-error" role="alert">{t(ICON_ERRORS[error] ?? ICON_ERRORS.failed)}</p>}
      <div className="lib-starter">
        <div className="lib-starter-bar" aria-hidden><span style={{ width: `${Math.round((have / Math.max(1, all)) * 100)}%` }} /></div>
        <span>{t('{have} of {all} rest scenes painted', { have, all })}{busy ? ` · ${t('{n} being painted', { n: lib.queued })}` : ''}</span>
        {lib.canPaint && lib.missing > 0 && !busy && (
          <button type="button" className="primary" onClick={() => {
            void ask(t('Paint the {n} missing rest scenes for about {price}? It runs in the background; you can keep playing meanwhile.', { n: lib.missing, price: usd(lib.missing * lib.usdPerSheet) })).then((yes) => { if (yes) void run({ do: 'make' }); });
          }}>{t('Paint rest scenes')}</button>
        )}
      </div>
      {lib.canPaint && <p className="muted small">{t('{painter} · {price} a picture', { painter: lib.painter, price: usd(lib.usdPerSheet, true) })}</p>}
      <ul className="board-list rest-list">
        {lib.scenes.map((s) => (
          <li key={s.subject} className={s.disabled ? 'off' : ''}>
            <div className="board-head">
              <b>{t(BOARD_PLACES[s.place] ?? s.place)}{s.place === 'tavern' ? '' : ` · ${t(s.indoor ? REST_LIGHTS.indoor : REST_LIGHTS[s.light])}`}</b>
              {s.src && (
                <label className="board-on">
                  <input type="checkbox" checked={!s.disabled} onChange={(e) => void run({ do: 'enable', subject: s.subject, on: e.target.checked })} />
                  {t('In use')}
                </label>
              )}
            </div>
            <figure className="board-part">
              {s.src ? <img src={s.src} alt="" loading="lazy" draggable={false} /> : <span className="board-empty">{s.painting ? t('Being painted…') : t('Not painted yet')}</span>}
              <figcaption>
                {s.error && <span className="art-error small">{s.error} · </span>}
                {lib.canPaint && !s.painting && (
                  <button type="button" className="link-button" onClick={() => void run({ do: 'repaint', subject: s.subject, hint: hint[s.subject] ?? '' })}>
                    {s.src ? t('Paint again') : t('Paint')}
                  </button>
                )}
              </figcaption>
              {lib.canPaint && s.src && !s.painting && (
                <input type="text" className="board-hint" placeholder={t('Wish (optional)')} aria-label={t('Wish (optional)')} maxLength={200}
                  value={hint[s.subject] ?? ''} onChange={(e) => setHint({ ...hint, [s.subject]: e.target.value })} />
              )}
            </figure>
          </li>
        ))}
      </ul>
    </div>
  );
}
