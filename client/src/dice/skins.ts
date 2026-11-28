// The looks a die can have. The colours live in dice.css (data-skin); this is the list and the names.
export const DICE_SKINS = ['ivory', 'obsidian', 'emerald', 'ruby', 'sapphire', 'gilded'] as const;
export type DiceSkin = (typeof DICE_SKINS)[number];
export const DICE_SKIN_NAMES: Record<DiceSkin, string> = { ivory: 'Ivory', obsidian: 'Obsidian', emerald: 'Emerald', ruby: 'Ruby', sapphire: 'Sapphire', gilded: 'Gilded' };
export const isSkin = (s: unknown): s is DiceSkin => (DICE_SKINS as readonly string[]).includes(s as string);
