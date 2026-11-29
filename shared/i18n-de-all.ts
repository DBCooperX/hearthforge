// The big German dictionaries in one module. The server loads it at start (shared/i18n-de-load.ts);
// the browser fetches it only when someone plays in German, so English players never download it.
import { DE } from './i18n-de';
import { DE_SRD } from './i18n-de-srd';
import { DE_CLASSES } from './i18n-de-classes';
import { DE_SPELLS } from './i18n-de-spells';

/** Later entries win: the hand-written dictionary overrides the SRD and class lists. */
export const DE_ALL: Record<string, string> = { ...DE_SRD, ...DE_CLASSES, ...DE_SPELLS, ...DE };
