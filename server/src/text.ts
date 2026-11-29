// Text that comes from the AI or a player, made safe to keep: one line, no control characters, capped.

/** `v` as one tidy line of at most `max` characters: control characters and runs of white space become one space. */
export const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
