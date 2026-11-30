// The party overview: everyone at the table on one screen, heroes and companions alike, with what a player
// glances at most during play: hit points, spell points, concentration, conditions and spell effects, what is
// left of class resources, death saves and who is playing whom. The side panel stays the quick view; this is
// the full one (key P), and on a phone it is the same list stacked in one column.
import { CLASS_INFO, ABILITIES } from '../../../shared/content';
import { BEAST_FORMS, shownResources } from '../../../shared/classes';
import type { Character, GameState } from '../../../shared/types';
import { itemDef } from '../../../shared/items';
import { artOfCharacter, companionFace, heroPortraitUrl } from '../game/heroArt';
import { classLabel } from '../game/util';
import { heroStatuses } from '../game/statuses';
import { playerId } from '../net';
import { useLang, useT } from '../i18n';
import { FeatureGlyph, Glyph, UiGlyph } from '../ui/Glyph';
import { Hint } from '../ui/Hint';
import { Window } from '../ui/Window';
import { Bar, STANCE_LABELS, TurnPips, VitalRing } from './PartyPanel';

interface Props {
  state: GameState;
  activeId: string | null;
  onClose: () => void;
  onSheet: (c: Character) => void;
  onCompanion: (c: Character) => void;
}

export function PartyOverview({ state, activeId, onClose, onSheet, onCompanion }: Props) {
  const t = useT();
  const { lang } = useLang();
  const heroes = state.characters;
  const companions = state.companions ?? [];
  const everyone = [...heroes, ...companions];
  const down = everyone.filter((c) => c.dead || c.hp <= 0).length;
  const hp = everyone.filter((c) => !c.dead).reduce((n, c) => n + Math.max(0, c.hp), 0);
  const maxHp = everyone.filter((c) => !c.dead).reduce((n, c) => n + c.maxHp, 0);

  const card = (c: Character, companion: boolean) => {
    const info = c.companion;
    const out = c.hp <= 0 && !c.dead;
    const owner = companion ? undefined : state.players.find((p) => p.id === c.ownerId);
    const mine = !companion && c.ownerId === playerId;
    const statuses = heroStatuses(c, state, t, lang).filter((s) => s.key !== 'conc');
    const conc = c.conc && ABILITIES[c.conc.spell] ? t(ABILITIES[c.conc.spell].name) : null;
    const resources = shownResources(c);
    const weapon = companion && c.equipment.mainHand ? itemDef(state.items, c.equipment.mainHand.defId)?.name ?? null : null;
    const cls = ['po-card', c.id === activeId && 'active', c.dead && 'dead', out && 'down', companion && 'companion'].filter(Boolean).join(' ');
    return (
      <article key={c.id} className={cls}>
        <header className="po-head">
          <div className="portrait" style={companion ? undefined : { borderColor: CLASS_INFO[c.classId].color }}>
            <img className="hero-art" src={companion ? companionFace(c, state.items) : heroPortraitUrl(artOfCharacter(c, state.items))} alt="" />
            <VitalRing c={c} />
          </div>
          <div className="po-who">
            <b title={c.name}>{c.name}</b>
            <span className="po-sub">
              {companion ? `${info?.role ?? ''}` : `${classLabel(c, t)} ${c.level}`}
              {c.heroic && <span className="heroic-spark" title={t('Inspiration: the next failed check is rolled again')}><UiGlyph id="inspiration" /></span>}
            </span>
          </div>
          <span className="po-ac" title={t('Armor Class')}><UiGlyph id="hero" /> {c.ac}</span>
        </header>
        <div className="po-bars">
          <Bar kind="hp" value={Math.max(0, c.hp)} max={c.maxHp} temp={c.tempHp} />
          {c.maxMana > 0 && <Bar kind="mana" value={c.mana} max={c.maxMana} />}
        </div>
        <div className="po-line">
          <TurnPips state={state} c={c} active={c.id === activeId} />
          {c.dead && <span className="chip">{t('fallen')}</span>}
          {out && !c.conditions.includes('stable') && (
            <span className="saves" title={t('Death saves')}>
              {'●'.repeat(c.deathSaves.successes)}{'○'.repeat(3 - c.deathSaves.successes)} <i>{'✖'.repeat(c.deathSaves.failures)}</i>
            </span>
          )}
          {companion && info && !c.dead && <span className={`chip stance ${info.stance}`}>{t(STANCE_LABELS[info.stance])}</span>}
          {companion && <span className="chip weapon" title={t('Weapon in hand')}>{weapon ? t(weapon) : t('unarmed')}</span>}
          {c.form && BEAST_FORMS[c.form] && <span className="chip form"><Glyph keys={[`feature:wild_shape_${c.form}`, 'feature:wild_shape']} /> {t(BEAST_FORMS[c.form].name)}</span>}
          {owner && !mine && <span className={owner.connected ? 'chip owner' : 'chip owner away'} title={owner.connected ? t('Played by {name}', { name: owner.name }) : t('{name} is away. Anyone may play this hero in a fight.', { name: owner.name })}>{owner.name}{!owner.connected && ` · ${t('away')}`}</span>}
          {mine && state.players.length > 1 && <span className="chip owner mine">{t('You')}</span>}
        </div>
        {conc && (
          <div className="po-conc" title={t('Concentrating on {spell}. Taking damage can break it, and casting another concentration spell ends it.', { spell: conc })}>
            <Glyph keys={['condition:concentration']} /> <span>{t('Concentrating on {spell}', { spell: conc })}</span>
          </div>
        )}
        {statuses.length > 0 && (
          <div className="po-status">
            {statuses.map((s) => (
              <Hint key={s.key} text={[s.text, s.ends].filter(Boolean).join(' ')} title={s.name}>
                <span className={`po-effect ${s.tone}`}><Glyph keys={s.glyph} /> {s.name}{s.badge ? ` ${s.badge}` : ''}</span>
              </Hint>
            ))}
          </div>
        )}
        {resources.length > 0 && (
          <div className="uses po-uses">
            {resources.map((r) => <span key={r.def.id} className={r.left ? '' : 'out'} title={`${t(r.def.name)}: ${r.left} / ${r.max}`}><FeatureGlyph id={r.def.id} /> {t(r.def.name)} {r.left}/{r.max}</span>)}
          </div>
        )}
        <footer className="po-foot">
          <button type="button" className="link" onClick={() => (companion ? onCompanion(c) : onSheet(c))}>{companion ? t('What they carry') : t('Character sheet')}</button>
        </footer>
      </article>
    );
  };

  return (
    <Window title={t('Party overview')} icon="people" hotkey="P" size="large" className="party-overview" onClose={onClose}
      subtitle={<span className="po-total">{t('{hp} of {max} hit points', { hp, max: maxHp })}{down > 0 && ` · ${t('{n} down', { n: down })}`}</span>}
      footer={<span className="po-gold" title={t('Party gold')}><UiGlyph id="gold" /> {state.gold} {t('gp')}</span>}>
      <div className="po-grid">{heroes.map((c) => card(c, false))}</div>
      {companions.length > 0 && (
        <>
          <h3 className="po-title">{t('Companions')}</h3>
          <div className="po-grid">{companions.map((c) => card(c, true))}</div>
        </>
      )}
    </Window>
  );
}
