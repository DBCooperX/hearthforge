// The part of the day a scene shows (dusk, a busy market) against the clock. See DAY_BANDS in shared/hex.ts.
const h = (hours: number, minutes = 0, day = 0) => day * 1440 + hours * 60 + minutes;

export interface BandCase { id: string; note: string; band: string; at: number; ok: boolean }

export const BAND_CASES: BandCase[] = [
  { id: 'band-closing-at-1505', note: 'the reported case: dusk at 15:05', band: 'dusk', at: h(15, 5), ok: false },
  { id: 'band-evening-at-1505', note: 'evening at 15:05', band: 'evening', at: h(15, 5), ok: false },
  { id: 'band-afternoon-at-1505', note: 'afternoon at 15:05 is right', band: 'afternoon', at: h(15, 5), ok: true },
  { id: 'band-midday-at-1505', note: 'midday just past its end', band: 'midday', at: h(15, 5), ok: false },
  { id: 'band-dusk-at-1800', note: 'early dusk at 18:00 is allowed', band: 'dusk', at: h(18), ok: true },
  { id: 'band-afternoon-at-1830', note: 'a late afternoon scene at 18:30', band: 'afternoon', at: h(18, 30), ok: true },
  { id: 'band-afternoon-at-1930', note: 'afternoon is over at 19:30', band: 'afternoon', at: h(19, 30), ok: false },
  { id: 'band-night-at-2300', note: 'night before midnight', band: 'night', at: h(23), ok: true },
  { id: 'band-night-at-0200', note: 'night wraps over midnight', band: 'night', at: h(2), ok: true },
  { id: 'band-evening-at-0200', note: 'evening at two in the morning', band: 'evening', at: h(2), ok: false },
  { id: 'band-dawn-at-0500', note: 'dawn', band: 'dawn', at: h(5), ok: true },
  { id: 'band-morning-at-0500', note: 'morning not yet at 05:00', band: 'morning', at: h(5), ok: false },
  { id: 'band-morning-at-1020', note: 'the 10:20 of the live game', band: 'morning', at: h(10, 20), ok: true },
  { id: 'band-midday-at-1020', note: 'midday may start at ten', band: 'midday', at: h(10, 20), ok: true },
  { id: 'band-morning-at-1200', note: 'morning ends at noon', band: 'morning', at: h(12), ok: false },
  { id: 'band-later-day', note: 'day 3 counts like any day', band: 'dusk', at: h(15, 5, 2), ok: false },
  { id: 'band-later-day-night', note: 'day 5 at night', band: 'night', at: h(1, 0, 4), ok: true },
  { id: 'band-unknown-word', note: 'a word that is no band is not judged', band: 'twilight', at: h(15), ok: true },
];

export interface CueCase { id: string; note: string; at: number; has: string[]; hasNot?: string[] }

export const CUE_CASES: CueCase[] = [
  { id: 'cue-1505', note: 'the reported hour: busy shops, no closing time', at: h(15, 5), has: ['afternoon', 'busy', 'no evening, closing-time or sunset cues'], hasNot: ['lanterns'] },
  { id: 'cue-0600', note: 'dawn: shops shut', at: h(6), has: ['dawn', 'shops still shut'] },
  { id: 'cue-0900', note: 'morning', at: h(9), has: ['morning', 'markets filling'] },
  { id: 'cue-1200', note: 'midday', at: h(12), has: ['midday'] },
  { id: 'cue-1730', note: 'late afternoon counts the hours to dusk', at: h(17, 30), has: ['late afternoon', 'dusk in about 2 hours'] },
  { id: 'cue-1945', note: 'dusk and evening', at: h(19, 45), has: ['lanterns', 'packed up'] },
  { id: 'cue-2200', note: 'night', at: h(22), has: ['night', 'streets empty'] },
  { id: 'cue-0300', note: 'deep night, small hours', at: h(3), has: ['night', 'dark'] },
  { id: 'cue-later-day', note: 'a later day looks the same', at: h(15, 5, 6), has: ['afternoon', 'busy'] },
];
