// The playtest's "hours match the clock" check: does a reply paint evening where it is morning? Talking ABOUT dusk ("eight hours
// until dusk", "before evening") is not painting it, so a sentence that counts down or plans ahead is not judged.
const CUES = /(abend|dämmer|einbruch der dunkelheit|sonnenuntergang|laternen|schliessen die läden|dusk|sunset|evening|closing time|lanterns|twilight)/i;
const AHEAD = /(\bbis\b|\bnoch\b|\bvor dem\b|\bvor der\b|\bstunden?\b|\bin\b.*\bstunden\b|\buntil\b|\bbefore\b|\bhours?\b|\bleft\b|\bwill\b|\bstill\b|\bbleibt|\bbleiben\b|\bbald\b|\bsoon\b|\bnach dem\b|\bafter\b)/i;

/** The sentences of a reply that show evening or closing time as it is now. */
export function eveningCues(text: string): string[] {
  return text.split(/(?<=[.!?:;„“"])\s+/).filter((s) => CUES.test(s) && !AHEAD.test(s)).map((s) => s.trim());
}
