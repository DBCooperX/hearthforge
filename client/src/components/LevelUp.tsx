// The level-up guide. It walks the player through each new level step by step: first what the
// level brings (hit points, proficiency bonus, spell slots, the subclass, class features), then one
// step for each choice (a feat or ability scores, spells, class options), then a summary.
// The server has already applied everything that needs no choice; each choice is checked and
// applied by the server when it is confirmed.
import { useMemo, useState, type ReactNode } from 'react';
import { ABILITIES, SKILLS } from '../../../shared/content';
import { applyFeat, armorClass, castingAbility, classSpellList, spellOptions, weaponAttack, type Sheet } from '../../../shared/build';
import { recommendFeat } from '../../../shared/recommend';
import { ABILITY_HELP, CLASS_GUIDE, FEATS, OPTION_CARDS, SKILL_HELP, STYLES, loc, type Option } from '../../../shared/rules';
import { EPIC_BOON_LEVEL, GROUPS, SRD_CLASSES, SUBCLASS_LEVEL, cantripScale, featuresAt, manaFor, maxSpellLevelFor, optionsFor, profBonusFor, saveProfs } from '../../../shared/classes';
import { CLASSES } from '../../../shared/rules';
import { MAX_LEVEL, SLOT_IDS, XP_THRESHOLDS, abilityMod, type Character, type FeatId, type FeatPick, type ItemDef, type LevelNews, type PendingChoice } from '../../../shared/types';
import { ABILITY_NAMES } from '../../../shared/content';
import { itemDef } from '../../../shared/items';
import { artOfCharacter, heroPortraitUrl } from '../game/heroArt';
import { useLang, useT } from '../i18n';
import { CloseButton } from '../ui/Window';
import type { Connection } from '../net';
import { FeatPicker, OptionDetail, PickRow, Preview, Rich, Section, SpellDetail, featProblem, type Focus } from './Guide';
import { AbilityGlyph, OptionGlyph, SkillGlyph, UiGlyph } from '../ui/Glyph';
import type { Translate } from '../i18n';

/** Whether the level-up guide has something for this hero: news to read or a choice to make. */
export const levelUpWaiting = (c: Character) => c.pending.length > 0 || !!c.levelNews?.length;

/** A character in play, in the shape the stat preview understands. */
function sheetOf(c: Character, items?: Record<string, ItemDef>): Sheet {
  const worn = Object.fromEntries(SLOT_IDS.map((s) => [s, c.equipment[s]?.defId])) as Sheet['equipment'];
  const defs = Object.fromEntries(SLOT_IDS.map((s) => [s, c.equipment[s] ? itemDef(items, c.equipment[s]!.defId) : null]));
  const atk = weaponAttack(c, defs.mainHand);
  const cast = castingAbility(c);
  const hasSpells = c.abilityIds.some((id) => ABILITIES[id]?.spellLevel !== undefined);
  return {
    classId: c.classId, level: c.level, abilities: c.abilities, maxHp: c.maxHp, hp: c.hp, maxMana: c.maxMana, mana: c.mana,
    skills: c.skills, abilityIds: c.abilityIds, feats: c.feats, features: c.features, profBonus: c.profBonus,
    ac: armorClass(c, defs), speed: c.speed,
    initiative: abilityMod(c.abilities.dex) + (c.feats.includes('alert') ? c.profBonus : 0),
    expertise: c.expertise, saves: saveProfs(c), resist: c.resist, equipment: worn, bag: [], gold: 0,
    attack: { name: atk.name, bonus: atk.bonus, damage: atk.damage, type: atk.type },
    spell: hasSpells ? { ability: cast, attack: abilityMod(c.abilities[cast]) + c.profBonus, dc: 8 + c.profBonus + abilityMod(c.abilities[cast]) } : null,
  };
}

interface ChoiceProps { character: Character; choice: PendingChoice; items?: Record<string, ItemDef>; conn: Connection; onLater: () => void; onBack?: () => void; onPicked: (line: string) => void }

function ChoiceStep({ character: c, choice, items, conn, onLater, onBack, onPicked }: ChoiceProps) {
  const t = useT();
  const { lang } = useLang();
  const [feat, setFeat] = useState<FeatPick | undefined>();
  const [spell, setSpell] = useState<string | undefined>();
  const [filter, setFilter] = useState('');
  const [opts, setOpts] = useState<string[]>([]);
  const [focus, setFocus] = useState<Focus>(null);
  const [hover, setHover] = useState<{ feat?: FeatPick; spell?: string } | null>(null);

  const now = useMemo(() => sheetOf(c, items), [c, items]);
  const after = (pick: { feat?: FeatPick; spell?: string } | null) => {
    if (!pick) return null;
    const copy = structuredClone(c);
    if (pick.feat) applyFeat(copy, pick.feat, false);
    if (pick.spell) copy.abilityIds.unshift(pick.spell);
    return sheetOf(copy, items);
  };
  const next = useMemo(() => after(hover ?? (feat ? { feat } : spell ? { spell } : null)), [hover, feat, spell, c]);
  const list = classSpellList(c.classId);
  const spells = choice.kind === 'spell' && list ? spellOptions(c, list, choice.pool) : [];
  const feats = (Object.keys(FEATS) as FeatId[]).filter((f) => (f === 'asi' || !c.feats.includes(f)) && (!FEATS[f].epic || choice.level >= EPIC_BOON_LEVEL));
  const recommended = recommendFeat({ ...c, level: choice.level }, false);
  // Class options: styles and options have cards, expertise and bonus proficiencies pick skills.
  const group = choice.kind === 'option' ? choice.group : '';
  const bySkill = group === 'expertise' || group === 'lore';
  const cards: Option[] = choice.kind !== 'option' || bySkill ? []
    : group === 'style' ? Object.values(STYLES).filter((o) => !c.feats.includes(`style_${o.id}`))
    : optionsFor(c, group).map((o) => OPTION_CARDS[o.id]);
  const skillPicks = choice.kind !== 'option' ? []
    : group === 'expertise' ? c.skills.filter((x) => !c.expertise.includes(x) && (!choice.from || choice.from.includes(x)))
    : group === 'lore' ? Object.keys(SKILLS).filter((x) => !c.skills.includes(x)) : [];
  const want = choice.kind === 'option' ? choice.count : 1;
  const toggle = (x: string) => setOpts((cur) => (cur.includes(x) ? cur.filter((y) => y !== x) : cur.length >= want ? [...cur.slice(1), x] : [...cur, x]));
  const problem = choice.kind === 'feat' ? featProblem(c, feat, false)
    : choice.kind === 'option' ? (opts.length === want ? null : { en: `Choose ${want}`, de: `Wähle ${want}` })
    : spell ? null : { en: 'Choose a spell', de: 'Wähle einen Zauber' };
  const confirm = () => {
    if (problem) return;
    conn.send({ t: 'choose', characterId: c.id, choiceId: choice.id, pick: choice.kind === 'feat' ? { feat: feat! } : choice.kind === 'option' ? { options: opts } : { spell: spell! } });
    onPicked(choice.kind === 'feat' ? featLine(feat!, t)
      : choice.kind === 'option' ? opts.map((o) => (OPTION_CARDS[o] ? t(OPTION_CARDS[o].name) : STYLES[o] ? t(STYLES[o].name) : t(o))).join(', ')
      : t(ABILITIES[spell!].name));
    setFeat(undefined); setSpell(undefined); setOpts([]); setFocus(null); setHover(null);
  };
  const guide = CLASS_GUIDE[c.classId];

  let detail;
  if (focus?.kind === 'option') detail = <OptionDetail option={focus.option} kicker={focus.kicker} />;
  else if (focus?.kind === 'skill') {
    detail = (
      <article className="detail">
        <header><span className="detail-icon"><SkillGlyph skill={focus.id} /></span><div><small className="kicker">{t('Skill')} · {t(ABILITY_NAMES[SKILLS[focus.id]])}</small><h2 className="cap">{t(focus.id)}</h2><p className="summary">{loc(SKILL_HELP[focus.id], lang)}</p></div></header>
      </article>
    );
  } else if (focus?.kind === 'spell') detail = <SpellDetail id={focus.id} sheet={next ?? now} />;
  else if (focus?.kind === 'ability') {
    const rank = guide.priority.indexOf(focus.key);
    detail = (
      <article className="detail">
        <header><div><small className="kicker">{t('Ability')}</small><h2>{t(ABILITY_NAMES[focus.key])}</h2><p className="summary">{loc(ABILITY_HELP[focus.key].text, lang)}</p></div></header>
        <h4>{t('What it is used for')}</h4>
        <p><Rich text={loc(ABILITY_HELP[focus.key].uses, lang)} /></p>
        <h4>{t('For a {class}', { class: t(guide.name) })}</h4>
        <p className="goodfor">{rank === 0 ? t('Your most important ability. Make it as high as you can.') : rank === 1 ? t('Your second most important ability.') : rank >= 4 ? t('Least important for your class. A good place for your lowest score.') : t('Useful, but not a priority.')}</p>
      </article>
    );
  } else {
    detail = (
      <article className="detail intro">
        <header><div><small className="kicker">{t('Level {n}', { n: choice.level })}</small><h2>{choice.kind === 'feat' ? t('A feat, or stronger abilities') : choice.kind === 'option' ? t(GROUPS[group]?.name ?? group) : choice.pool === 'cantrip' ? t('A new cantrip') : t('A new spell')}</h2></div></header>
        <p><Rich text={choice.kind === 'feat'
          ? t('At this level you either raise your ability scores or learn a feat. Raising your main ability is the strongest choice for most heroes; a feat makes you more versatile. Hover an option to see what it changes.')
          : choice.kind === 'option' ? `${loc(GROUPS[group]?.text ?? { en: '', de: '' }, lang)} ${t('Choose {n}.', { n: want })}`
          : t('Your studies pay off: choose one spell to add to those you know. Hover a spell to see its numbers for your hero.')} /></p>
        {c.pending.length > 1 && <p className="muted small">{c.pending.length === 2 ? t('One more choice follows.') : t('{n} more choices follow.', { n: c.pending.length - 1 })}</p>}
      </article>
    );
  }

  return (
    <>
        <div className="creator-body">
          <div className="creator-left">
            {choice.kind === 'feat' ? (
              <Section title={t('Choose one')}>
                <FeatPicker build={c} options={feats} recommended={recommended.id} value={feat} focus={focus}
                  onChange={(p) => { setFeat(p); setHover(null); }}
                  onFocus={(f, p) => { setFocus(f); setHover(p ? { feat: p } : null); }} />
              </Section>
            ) : choice.kind === 'option' ? (
              <Section title={t(GROUPS[group]?.name ?? group)} hint={`${opts.length}/${want}`} done={opts.length === want}>
                {cards.map((o) => (
                  <PickRow key={o.id} mark={want > 1 ? 'check' : 'radio'} icon={<OptionGlyph option={o} />} title={t(o.name)} sub={loc(o.summary, lang)} selected={opts.includes(o.id)}
                    focused={focus?.kind === 'option' && focus.option === o}
                    onClick={() => toggle(o.id)} onFocus={() => setFocus({ kind: 'option', option: o, kicker: t(GROUPS[group]?.name ?? group) })} />
                ))}
                {skillPicks.map((x) => (
                  <PickRow key={x} compact mark="check" icon={<SkillGlyph skill={x} />} title={t(x)} sub={t(ABILITY_NAMES[SKILLS[x]])} selected={opts.includes(x)}
                    focused={focus?.kind === 'skill' && focus.id === x} onClick={() => toggle(x)} onFocus={() => setFocus({ kind: 'skill', id: x })} />
                ))}
              </Section>
            ) : (
              <>
                {spells.length > 12 && (
                  <input className="spell-filter" type="search" value={filter} placeholder={t('Search spells')} onChange={(e) => setFilter(e.target.value)} />
                )}
                {[...new Set(spells.map((s) => ABILITIES[s].spellLevel ?? 0))].map((l) => {
                  const shown = spells.filter((s) => (ABILITIES[s].spellLevel ?? 0) === l && (!filter || t(ABILITIES[s].name).toLowerCase().includes(filter.toLowerCase())));
                  if (!shown.length) return null;
                  return (
                    <Section key={l} title={l === 0 ? t('Cantrips') : t('Spells of level {n}', { n: l })}>
                      {shown.map((s) => (
                        <PickRow key={s} icon={<AbilityGlyph def={ABILITIES[s]} />} title={t(ABILITIES[s].name)} sub={(ABILITIES[s].kind === 'story' ? `${t('Told by the Dungeon Master.')} ` : '') + t(ABILITIES[s].description)} selected={spell === s}
                          focused={focus?.kind === 'spell' && focus.id === s}
                          onClick={() => { setSpell(s); setHover(null); }} onFocus={() => { setFocus({ kind: 'spell', id: s }); setHover(spell === s ? null : { spell: s }); }} onLeave={() => setHover(null)} />
                      ))}
                    </Section>
                  );
                })}
              </>
            )}
          </div>
          <div className="creator-mid">{detail}</div>
          <Preview now={now} next={next} title={c.name} />
        </div>
        <footer className="creator-foot">
          <button type="button" onClick={onLater}>{t('Decide later')}</button>
          {onBack && <button type="button" onClick={onBack}>{t('Back')}</button>}
          <span className="spacer" />
          {problem && (feat || spell || opts.length > 0) && <span className="muted small">{loc(problem, lang)}</span>}
          <button type="button" className="primary" disabled={!!problem} onClick={confirm}>{t('Confirm choice')}</button>
        </footer>
    </>
  );
}

/** How a picked feat reads in the summary: the ability score increase names its abilities. */
function featLine(p: FeatPick, t: Translate) {
  const name = t(FEATS[p.id].name);
  return p.abilities?.length ? `${name} (${p.abilities.map((k) => `${t(ABILITY_NAMES[k])} +1`).join(', ')})` : name;
}

/** The name of a choice's step in the guide. */
function choiceLabel(p: PendingChoice, t: Translate) {
  return p.kind === 'feat' ? (p.level >= EPIC_BOON_LEVEL ? t('Epic boon') : t('Feat')) : p.kind === 'option' ? t(GROUPS[p.group]?.name ?? p.group)
    : p.pool === 'cantrip' ? t('Cantrip') : t('Spell');
}

interface Props { character: Character; items?: Record<string, ItemDef>; conn: Connection; onClose: () => void }

/** The guide's frame: the steps across the top, then one step at a time. */
export function LevelUp({ character: c, items, conn, onClose }: Props) {
  const t = useT();
  const news = useMemo(() => [...(c.levelNews ?? [])].sort((a, b) => a.level - b.level), [c.levelNews]);
  const [reading, setReading] = useState(news.length > 0);
  // The steps as they were when the guide opened, so a confirmed choice keeps its place and its tick.
  const [plan] = useState(() => c.pending.map((p) => ({ id: p.id, label: choiceLabel(p, t) })));
  const steps = [...plan, ...c.pending.filter((p) => !plan.some((x) => x.id === p.id)).map((p) => ({ id: p.id, label: choiceLabel(p, t) }))];
  const [picked, setPicked] = useState<{ step: string; line: string }[]>([]);
  const choice = c.pending[0];
  const current = reading ? 'news' : choice ? choice.id : 'done';
  const top = news.length ? news[news.length - 1].level : c.level;
  const finish = () => { if (news.length) conn.send({ t: 'level_seen', characterId: c.id, level: top }); onClose(); };
  const all = [...(news.length ? [{ id: 'news', label: t('New at this level') }] : []), ...steps, { id: 'done', label: t('Done') }];
  const index = all.findIndex((s) => s.id === current);

  return (
    <div className="overlay creator-overlay">
      <div className="panel creator levelup">
        <span className="win-corner tl" /><span className="win-corner tr" /><span className="win-corner bl" /><span className="win-corner br" />
        <header className="creator-head">
          <img className="hero-art lvl-face" src={heroPortraitUrl(artOfCharacter(c, items))} alt="" />
          <h1>{t('{name} reaches level {level}', { name: c.name, level: top })}</h1>
          <nav className="steps" aria-label={t('Level up')}>
            {all.map((s, i) => {
              const done = i < index;
              // Only the overview can be gone back to: confirmed choices are already part of the hero.
              const canGo = s.id === 'news' && current !== 'news';
              return (
                <button key={s.id} type="button" className={[s.id === current && 'on', done && 'done'].filter(Boolean).join(' ')} aria-current={s.id === current ? 'step' : undefined}
                  disabled={!canGo && s.id !== current} onClick={() => canGo && setReading(true)}>
                  <i>{done ? '✓' : i + 1}</i>{s.label}
                </button>
              );
            })}
          </nav>
          <CloseButton onClose={onClose} label={t('Decide later')} />
        </header>
        {current === 'news' ? (
          <NewsStep character={c} news={news} items={items} onLater={onClose}
            next={choice ? t('Next: {step}', { step: choiceLabel(choice, t) }) : t('Next')}
            onNext={() => setReading(false)} />
        ) : choice ? (
          <ChoiceStep key={choice.id} character={c} choice={choice} items={items} conn={conn} onLater={onClose}
            onBack={news.length ? () => setReading(true) : undefined}
            onPicked={(line) => setPicked((p) => [...p, { step: choiceLabel(choice, t), line }])} />
        ) : (
          <DoneStep character={c} news={news} picked={picked} items={items} onBack={news.length ? () => setReading(true) : undefined} onFinish={finish} />
        )}
      </div>
    </div>
  );
}

/** What changed between two levels of a class, read from the SRD tables. */
function levelChanges(c: Pick<Character, 'classId'>, level: number) {
  const table = SRD_CLASSES[c.classId].table;
  const row = table[level - 1], before = table[Math.max(0, level - 2)];
  const slots = row?.slots ?? [], old = before?.slots ?? [];
  return {
    prof: profBonusFor(level) > profBonusFor(level - 1) ? profBonusFor(level) : null,
    mana: manaFor(c.classId, level) - manaFor(c.classId, level - 1),
    slots: slots.some((n, i) => n !== (old[i] ?? 0)) ? { now: slots, before: old } : null,
    topSpell: maxSpellLevelFor(c.classId, level) > maxSpellLevelFor(c.classId, level - 1) ? maxSpellLevelFor(c.classId, level) : null,
    cantrips: (row?.cantrips ?? 0) > 0 && cantripScale(level) > cantripScale(level - 1),
    subclass: level === SUBCLASS_LEVEL ? CLASSES[c.classId].subclass : null,
    features: featuresAt(c.classId, level),
  };
}

function NewsCard({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: string; children?: ReactNode }) {
  return (
    <article className="lvl-card">
      <span className="lvl-icon">{icon}</span>
      <div>
        <h4>{title}{badge && <small className="lvl-badge">{badge}</small>}</h4>
        {children}
      </div>
    </article>
  );
}

/** The first step: everything the new levels bring, level by level. */
function NewsStep({ character: c, news, items, next, onNext, onLater }: { character: Character; news: LevelNews[]; items?: Record<string, ItemDef>; next: string; onNext: () => void; onLater: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const cls = CLASSES[c.classId];
  const now = useMemo(() => sheetOf(c, items), [c, items]);
  // The hero as they were before these levels, for the preview: hit points, mana and proficiency.
  const before = useMemo(() => {
    const from = news[0].level - 1;
    const prof = profBonusFor(from);
    const hp = news.reduce((sum, n) => sum + n.hp, 0);
    return { ...now, level: from, maxHp: now.maxHp - hp, maxMana: Math.max(0, now.maxMana - (manaFor(c.classId, c.level) - manaFor(c.classId, from))), profBonus: prof,
      spell: now.spell ? { ...now.spell, attack: now.spell.attack - now.profBonus + prof, dc: now.spell.dc - now.profBonus + prof } : null };
  }, [now, news, c.classId, c.level]);
  const ahead = c.level < MAX_LEVEL ? featuresAt(c.classId, c.level + 1).filter((f) => f.levels[0] === c.level + 1) : [];

  return (
    <>
      <div className="lvl-body">
        <div className="lvl-main">
          {news.map((n) => {
            const ch = levelChanges(c, n.level);
            const choices = c.pending.filter((p) => p.level === n.level);
            return (
              <section key={n.level} className="lvl-level">
                <h3>{t('Level {n}', { n: n.level })}</h3>
                <div className="lvl-stats">
                  <span className="lvl-stat"><UiGlyph id="hp" /><b>+{n.hp}</b> {t('Hit points')}</span>
                  <span className="lvl-stat"><UiGlyph id="dice" /><b>+1</b> {t('Hit die (d{n})', { n: cls.hitDie })}</span>
                  {ch.prof && <span className="lvl-stat"><UiGlyph id="level_up" />{t('Proficiency bonus')} <b>+{ch.prof}</b></span>}
                  {ch.mana > 0 && <span className="lvl-stat"><UiGlyph id="sparks" /><b>+{ch.mana}</b> {t('Mana')}</span>}
                </div>
                {ch.slots && (
                  <div className="lvl-slots">
                    <h5>{t('Spell slots')}</h5>
                    <table>
                      <thead><tr>{ch.slots.now.map((x, i) => (x || ch.slots!.before[i] ? <th key={i}>{t('Grade {n}', { n: i + 1 })}</th> : null))}</tr></thead>
                      <tbody><tr>{ch.slots.now.map((x, i) => (x || ch.slots!.before[i] ? <td key={i} className={x > (ch.slots!.before[i] ?? 0) ? 'up' : ''}>{x}{x > (ch.slots!.before[i] ?? 0) && <i>+{x - (ch.slots!.before[i] ?? 0)}</i>}</td> : null))}</tr></tbody>
                    </table>
                    <p className="muted small">{t('Spells are paid for with mana here: every spell slot adds its worth to your mana.')}</p>
                  </div>
                )}
                {ch.topSpell && (
                  <NewsCard icon={<UiGlyph id="book" />} title={t('Spells of grade {n} are within reach', { n: ch.topSpell })}>
                    <p>{t('You can now learn and cast spells of grade {n}.', { n: ch.topSpell })}</p>
                  </NewsCard>
                )}
                {ch.cantrips && (
                  <NewsCard icon={<UiGlyph id="sparks" />} title={t('Stronger cantrips')}>
                    <p>{t('Your damaging cantrips now roll {n} dice.', { n: cantripScale(n.level) })}</p>
                  </NewsCard>
                )}
                {ch.subclass && (
                  <NewsCard icon={<UiGlyph id="crown" />} title={t(ch.subclass.name)} badge={t('Subclass')}>
                    <p>{loc(ch.subclass.text, lang)}</p>
                  </NewsCard>
                )}
                {ch.features.map((f) => {
                  const again = f.levels[0] !== n.level;
                  const text = loc(f.text, lang);
                  return (
                    <NewsCard key={f.id} icon={<UiGlyph id="star" />} title={t(f.name)} badge={again ? t('Improves') : f.sub ? t('Subclass feature') : t('New feature')}>
                      {text && <p><Rich text={text} /></p>}
                      {f.by === 'story' && <p className="muted small">{t('The Dungeon Master brings this into the story.')}</p>}
                    </NewsCard>
                  );
                })}
                {n.learned.filter((id) => ABILITIES[id]).map((id) => (
                  <NewsCard key={id} icon={<AbilityGlyph def={ABILITIES[id]} />} title={t(ABILITIES[id].name)} badge={t('Learned')}>
                    <p>{t(ABILITIES[id].description)}</p>
                  </NewsCard>
                ))}
                {choices.length > 0 && (
                  <div className="lvl-choices">
                    <h5>{t('Your choices')}</h5>
                    <ul>{choices.map((p) => <li key={p.id}><UiGlyph id="quill" /> {choiceLabel(p, t)}{p.kind === 'option' && p.count > 1 ? ` (${t('Choose {n}.', { n: p.count })})` : ''}</li>)}</ul>
                  </div>
                )}
              </section>
            );
          })}
          {ahead.length > 0 && (
            <p className="lvl-ahead muted">
              <UiGlyph id="flag" /> {t('At level {n} ({xp} XP): {features}', { n: c.level + 1, xp: XP_THRESHOLDS[c.level].toLocaleString(lang === 'de' ? 'de-CH' : 'en'), features: ahead.map((f) => t(f.name)).join(', ') })}
            </p>
          )}
        </div>
        <Preview now={before} next={now} title={c.name} tag={t('new')} />
      </div>
      <footer className="creator-foot">
        <button type="button" onClick={onLater}>{t('Decide later')}</button>
        <span className="spacer" />
        <button type="button" className="primary" onClick={onNext}>{next}</button>
      </footer>
    </>
  );
}

/** The last step: what the hero chose, and the button that closes the guide. */
function DoneStep({ character: c, news, picked, items, onBack, onFinish }: { character: Character; news: LevelNews[]; picked: { step: string; line: string }[]; items?: Record<string, ItemDef>; onBack?: () => void; onFinish: () => void }) {
  const t = useT();
  const now = useMemo(() => sheetOf(c, items), [c, items]);
  const hp = news.reduce((sum, n) => sum + n.hp, 0);
  return (
    <>
      <div className="lvl-body">
        <div className="lvl-main">
          <section className="lvl-level lvl-done">
            <h3>{t('{name} is ready for what comes next', { name: c.name })}</h3>
            <ul className="lvl-summary">
              {hp > 0 && <li><UiGlyph id="hp" /> {t('Maximum hit points {from} to {to}', { from: c.maxHp - hp, to: c.maxHp })}</li>}
              {picked.map((p, i) => <li key={i}><UiGlyph id="quill" /> <b>{p.step}:</b> {p.line}</li>)}
            </ul>
            <p className="muted small">{t('Everything is saved on your hero. You find it again on the character sheet.')}</p>
          </section>
        </div>
        <Preview now={now} next={null} title={c.name} />
      </div>
      <footer className="creator-foot">
        {onBack && <button type="button" onClick={onBack}>{t('Back')}</button>}
        <span className="spacer" />
        <button type="button" className="primary" onClick={onFinish}>{t('Finish')}</button>
      </footer>
    </>
  );
}
