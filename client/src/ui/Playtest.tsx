// The Innkeeper's Playtest page: plays the checks of docs/PLAYTEST.md against the live AI Dungeon Master at a throwaway
// table, shows what it will cost before it starts, counts what it costs while it runs, and hands over one report file.
import { useCallback, useEffect, useState } from 'react';
import { PLAYTEST_STEPS, type PlaytestPlan, type PlaytestResult, type PlaytestRunView } from '../../../shared/admin';
import { useLang, useT } from '../i18n';
import { inn, innDownload } from './innkeeperApi';
import { PLAYTEST_RESULTS, PLAYTEST_STATES } from './labels';
import { setMoney, usd } from './money';

interface Props { fail: (err: unknown) => void; say: (text: string) => void }

const DONE: PlaytestResult[] = ['pass', 'review', 'warn', 'fail', 'skipped'];

export function PlaytestPane({ fail, say }: Props) {
  const t = useT();
  const { lang } = useLang();
  const [plan, setPlan] = useState<PlaytestPlan | null>(null);
  const [picked, setPicked] = useState<string[]>(() => PLAYTEST_STEPS.map((s) => s.id));
  const [language, setLanguage] = useState<'en' | 'de'>(lang === 'de' ? 'de' : 'en');
  const [cap, setCap] = useState('2');
  const [cheap, setCheap] = useState(false);
  const [busy, setBusy] = useState(false);
  
  const load = useCallback(() => inn<PlaytestPlan>('/playtest').then((p) => { setMoney(p.money); setPlan(p); }).catch(fail), [fail]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);

  if (!plan) return <p className="muted">{t('Loading…')}</p>;
  const run = plan.run;
  const running = run?.state === 'running';
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const chosen = PLAYTEST_STEPS.filter((s) => s.required || picked.includes(s.id));
  const models = plan.models;
  const estimate = chosen.reduce((n, s) => n + (plan.estimates[s.id] ?? 0), 0) + plan.baseline;
  const capNum = Math.min(plan.capMax, Math.max(0.1, Number(cap.replace(',', '.')) || 0));
  const over = estimate > capNum;

  const act = async (body: Record<string, unknown>, done?: string) => {
    setBusy(true);
    try { const p = await inn<PlaytestPlan>('/playtest', { body }); setMoney(p.money); setPlan(p); if (done) say(done); } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const start = () => act({ do: 'start', steps: chosen.map((s) => s.id), language, cap: capNum, cheap });

  return (
    <div className="inn-stack">
      <p className="muted small">{t('Plays the checks from the play-test list against the real Dungeon Master, at a table made just for this that nobody can see and that is gone afterwards. The result is one report file you can send on. It never makes music, sounds, loops, icons, pictures or voices: it only uses what the library already has.')}</p>
      {plan.dm === 'scripted' && <div className="inn-note is-warn"><span>{t('No API key is in use, so there is no live Dungeon Master to test.')}</span></div>}

      {running && run && <RunView run={run} onStop={() => void act({ do: 'stop' })} busy={busy} />}

      {!running && (
        <>
          {run && <RunView run={run} done />}
          <section className="inn-form pt-form">
            <h3>{t('New playtest')}</h3>
            <div className="inn-row">
              <label>{t('Story language')}
                <select value={language} onChange={(e) => setLanguage(e.target.value === 'de' ? 'de' : 'en')}>
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                </select>
              </label>
              <label>{t('Spending limit (US dollars)')}
                <input type="text" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} size={6} />
              </label>
            </div>
            <label className="inn-check"><input type="checkbox" checked={cheap} onChange={(e) => setCheap(e.target.checked)} />{t('Use the standard model for key moments too (cheaper, but less like real play)')}</label>
            <ul className="pt-steps">
              {PLAYTEST_STEPS.map((s) => (
                <li key={s.id}>
                  <label className="inn-check">
                    <input type="checkbox" disabled={s.required} checked={s.required || picked.includes(s.id)} onChange={() => toggle(s.id)} />
                    <span><b>{t(s.title)}</b> <small className="muted">{(plan.estimates[s.id] ?? 0) > 0 ? `~${usd(plan.estimates[s.id], true)}` : t('free')}</small><br /><small className="muted">{t(s.blurb)}</small></span>
                  </label>
                </li>
              ))}
            </ul>
            <div className={`inn-note ${over ? 'is-warn' : 'is-good'}`}>
              <span>
                {t('Estimated cost: about {cost}, with a limit of {cap}.', { cost: usd(estimate, true), cap: usd(capNum, true) })}{' '}
                {t('Models: {models}', { models: cheap ? `${models.background} · ${models.standard}` : [models.background, models.standard, models.key].filter((m, i, a) => a.indexOf(m) === i).join(' · ') })}
                {over && <> {t('The limit is below the estimate, so the run will probably stop early.')}</>}
              </span>
            </div>
            <p className="muted small">{t('The estimate is made from the list prices and carries a margin. At the limit the Dungeon Master is swapped for the free scripted one and the run closes down. What it spends also shows under Costs.')}</p>
            <div className="inn-row">
              <button type="button" className="primary" disabled={busy || plan.dm === 'scripted'} onClick={() => void start()}>{t('Start the playtest')}</button>
            </div>
          </section>
        </>
      )}

      <section>
        <h3>{t('Reports')}</h3>
        {plan.reports.length === 0 ? <p className="muted">{t('No report yet.')}</p> : (
          <table className="inn-table">
            <thead><tr><th>{t('Made')}</th><th>{t('Language')}</th><th className="num">{t('Cost')}</th><th className="num">{t('Warnings')}</th><th className="num">{t('Failed')}</th><th /></tr></thead>
            <tbody>
              {plan.reports.map((r) => (
                <tr key={r.name}>
                  <td>{new Date(r.at).toLocaleString(lang)}</td>
                  <td>{r.language === 'de' ? 'Deutsch' : 'English'}</td>
                  <td className="num">{usd(r.spent, true)}</td>
                  <td className="num">{r.warns}</td>
                  <td className="num">{r.fails}</td>
                  <td className="inn-actions">
                    <button type="button" className="primary" onClick={() => innDownload(`/playtest/report?name=${encodeURIComponent(r.name)}`).catch(fail)}>{t('Download')}</button>
                    <button type="button" className="link danger" disabled={busy} onClick={() => void act({ do: 'remove', name: r.name })}>{t('Delete')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">{t('Send the file to Claude in the chat to go through the results together.')}</p>
      </section>
    </div>
  );
}

function RunView({ run, onStop, busy, done }: { run: PlaytestRunView; onStop?: () => void; busy?: boolean; done?: boolean }) {
  const t = useT();
  const share = Math.min(100, Math.round((run.spent / run.cap) * 100));
  const finished = run.steps.filter((s) => DONE.includes(s.state)).length;
  return (
    <section className="pt-run">
      <h3>{done ? t('Last run') : t('Running')}: {t(PLAYTEST_STATES[run.state])}</h3>
      <div className="pt-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label={t('Spent of the limit')}>
        <span style={{ width: `${share}%` }} className={share >= 90 ? 'is-hot' : ''} />
      </div>
      <p className="small">{t('Spent {spent} of {cap} (estimate {estimate}). {done} of {total} steps done.', { spent: usd(run.spent, true), cap: usd(run.cap, true), estimate: usd(run.estimate, true), done: finished, total: run.steps.length })}</p>
      <ol className="pt-progress">
        {run.steps.map((s) => {
          const def = PLAYTEST_STEPS.find((d) => d.id === s.id)!;
          return (
            <li key={s.id} className={`is-${s.state}`}>
              <span className="pt-state">{t(PLAYTEST_RESULTS[s.state])}</span>
              <span>{t(def.title)}</span>
              <small className="muted">{DONE.includes(s.state) && s.state !== 'skipped' ? `${usd(s.cost, true)} · ${s.seconds} s` : ''}</small>
            </li>
          );
        })}
      </ol>
      {onStop && <div className="inn-row"><button type="button" disabled={busy} onClick={onStop}>{t('Stop the run')}</button></div>}
    </section>
  );
}

