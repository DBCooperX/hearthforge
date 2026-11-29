# Notes for Claude

- See `docs/DEVELOPMENT.md` for layout and commands (`npm test`, `npm run typecheck`).
- **Code that reads prose** (speaker detection, names, times, language, how someone left, voices): before changing it, list at least 10 variations of the text (German and English, names inside quotes, third persons, nameless people, possessives), add them to the tricky-text bank in `server/test/prose-bank/`, then build. See "Code that reads prose" in `docs/DEVELOPMENT.md`.
- Prompts to the Dungeon Master and the reconcile check cannot be tested without a model; the live playtest (Innkeeper → Server → Playtest) is the last check for those.
