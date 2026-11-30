// Pictures for skills, feats, spells and class features, from the server's own painted icons
// has installed (see shared/glyphs.ts). Where there is no picture, because the set is not
// installed or another icon pack is in use, the entry shows a small neutral mark. The game uses no emoji.
import type { ReactNode } from 'react';
import { glyphKeys, featureLineKeys } from '../../../shared/glyphs';
import type { AbilityDef } from '../../../shared/types';
import { glyphUrl, useItemArt } from '../game/itemArt';

/** A picture for the first of `keys` that has one, or a neutral mark until it is painted. */
export function Glyph({ keys }: { keys: string[] }) {
  useItemArt();
  const url = glyphUrl(keys);
  return url ? <img className="item-art glyph" src={url} alt="" draggable={false} /> : <span className="glyph-mark" aria-hidden>{'✦'}</span>;
}

/** The same picture inside an SVG map, centred on x, y at `size`. */
export function SvgGlyph({ keys, x, y, size, className }: { keys: string[]; x: number; y: number; size: number; className?: string }) {
  useItemArt();
  const url = glyphUrl(keys);
  return url ? <image className={className} href={url} x={x - size / 2} y={y - size / 2} width={size} height={size} /> : null;
}

/** A spell, or an action of a class (hex and divine smite are both). */
export function AbilityGlyph({ def }: { def: Pick<AbilityDef, 'id' | 'icon' | 'spellLevel' | 'school'> }) {
  return <Glyph keys={glyphKeys('spell', def.id, def.school)}/>;
}

export const SkillGlyph = ({ skill }: { skill: string }) => <Glyph keys={glyphKeys('skill', skill)}/>;
export const FeatureGlyph = ({ id, via }: { id: string; via?: string }) => <Glyph keys={glyphKeys('feature', id, via)}/>;
/** A line of the features list of a character sheet. */
export const LineGlyph = ({ line }: { line: string }) => <Glyph keys={featureLineKeys(line)}/>;

/** A feat, class option or fighting style card. Classes, species, backgrounds and starting kits have one too (kits fall back to their class); where none is painted yet a neutral mark shows. */
export function OptionGlyph({ option }: { option: { id: string; icon?: ReactNode; classId?: string } }) {
  const { id } = option;
  const keys = [`class:${id}`, `species:${id}`, `background:${id}`, `kit:${id}`, `feat:${id}`, `feature:${id}`, `feature:style_${id}`, ...(option.classId ? [`class:${option.classId}`] : [])];
  return <Glyph keys={keys}/>;
}

/** A kind of place (tavern, temple, cave…). */
export const PlaceGlyph = ({ kind }: { kind: string }) => <span className="ui-glyph" aria-hidden><Glyph keys={[`place:${kind}`]}/></span>;
/** A kind of merchant. */
export const ShopGlyph = ({ kind }: { kind: string }) => <span className="ui-glyph" aria-hidden><Glyph keys={[`shop:${kind}`]}/></span>;
/** Rests, gold, level up, inspiration and the marks of a fight, drawn like the hotbar. */
export const UiGlyph = ({ id }: { id: string }) => <span className="ui-glyph" aria-hidden><Glyph keys={[id.includes(':') ? id : `ui:${id}`]}/></span>;
