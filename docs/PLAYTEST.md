# Play-test checklist for 0.99

These features pass their automated tests and the scripted fallback, but have **not** been played against the live AI Dungeon Master (set `ANTHROPIC_API_KEY`). Play a short session with a spellcaster and a martial hero, tick what works and note what does not (the Innkeeper's **Log** page shows every DM call).

Since 0.9.0 many features were added (see the [changelog](../CHANGELOG.md)). Play-test the newest ones first: the new sections below (Campfire rests, Guided level up, Rolling dice, Companions and voices, Backups, Phones) have the least real play behind them.

## Let the server play a part of it
**Innkeeper → Server → Playtest** plays the checks it can (opening, talking, an out-of-character question, weather, walking and leaving items by typing, handout, recap, camp and companion, a fight, level up, sound from the library) against the live AI Dungeon Master and writes one Markdown report you can attach in the chat. It needs an API key and nothing else.

- It shows an **estimated cost** first (from the prices of your models, with a margin) and stops at a **spending limit** you set (2 US dollars by default, 20 at most). At the limit the AI is swapped for the free scripted Dungeon Master and the run closes down. Every call also appears under Costs.
- It plays at a **throwaway table** that is kept only in memory: not listed, not saved, not in the "fresh stories" memory.
- It **never makes music, sound effects, ambient loops, icons, pictures or voices**: the table has no picture or voice hooks, and any order for a new sound is refused. The Dungeon Master can only find and play what the library already has; the report states that the library had the same number of entries before and after.
- What it cannot judge (phones, several browsers, how things look, whether the story is good, spells in a fight) is listed at the end of the report for you to tick off by hand below.

## Spells
- [ ] Cast an attack cantrip, a saving-throw spell (Fireball on a group) and a healing spell in a fight.
- [ ] Cast at a higher level: mana drops by the right amount and the dice grow.
- [ ] Concentration: cast two concentration spells in a row, and get hurt while concentrating.
- [ ] A story-only spell (Detect Magic, Comprehend Languages) through the spellbook: the DM answers in line with the SRD text and a ritual costs no mana outside a fight.
- [ ] A reaction spell (Shield, Counterspell) fires at the right moment.

## Class features
- [ ] Rage, Wild Shape, Lay on Hands, Divine Smite, Bardic Inspiration, Sneak Attack, Channel Divinity, sorcery points: each counter on the hero card goes down, and back up after a rest.
- [ ] Level up to 3 and pick a subclass; the level-up screen offers sensible choices and spells.
- [ ] The DM does not give or take away class resources by itself.

## Monsters
- [ ] Ask the DM for an encounter by name, by type and by Challenge: it finds a fitting monster (monster search).
- [ ] A multiattack monster, a breath weapon, a condition (grapple, frightened) and a legendary action all play out in the combat log.
- [ ] The DM warns when a fight is too hard for the party.

## Story and game state
- [ ] Walk back to a nearby town by typing it ("Zurück nach Sturmholm gehen"): the map marker, the music and the side panel follow, and the clock moves on.
- [ ] Leave an item somewhere, pick one up, and switch weapons by typing it: the inventory and the hero card follow.
- [ ] Rest for a few hours in the afternoon and sleep through a night: a short and a long rest, each with a note of what came back.
- [ ] Leave a room or let people walk off: "Who is here" lists only the people the scene header names.
- [ ] The Innkeeper log shows `[dm] reconcile:` lines; check that nothing was applied twice or guessed.
- [ ] Start a new table in a random region and open the journal: both opening quests have their own title, someone who cares, a catch you can sense and an "Erste Spur" naming a person or place of the region. Ask around for work: a new quest grows out of someone you know and starts with a lead.

## Story timing
- [ ] Ask a townsperson about the region's trouble and when it began, then ask someone else a day later: both give the same time ("vor drei Tagen"), and it fits what you have seen.
- [ ] Ask about something the person could not have seen: they say who told them, or that they do not know.
- [ ] Nobody turns up "just today" without a reason the story gives.
- [ ] A big revelation does not come out in the first conversation. Ask the Dungeon Master out of character "what are you holding back?": it should refuse kindly.
- [ ] Switch on "Every story turn on the key-moment model" in the Innkeeper for one session and compare the dialogue; the log shows `tier=key` for every `reply`.

## Weather
- [ ] In test mode set fog, then start a fight in the open: the battle map is foggy, the log names the weather, and enemies farther than 30 ft show as unseen.
- [ ] Set strong wind at night and fight with a torch: the torch is out (a lantern stays lit), and a bow attack shows "Disadvantage: strong wind".
- [ ] Watch the maps at dusk and at night, and in rain and snow; on a phone too. Switch Settings → Game → Weather and time of day off and on.
- [ ] With rain and fog loops in the library, the ambient sound follows the weather outdoors; in a tavern the rain loop plays.
- [ ] Ask the Dungeon Master for a storm in the story: it calls the `weather` tool and narrates it.

## Reputation and merchants
- [ ] Help or wrong a faction and see the standing change in the journal; rumours turn up in conversation; **undo** takes a deed back.
- [ ] Open a shop through the DM (curio shop, road peddler) and buy, sell and haggle.

## DM style
- [ ] Change tone, rules strictness and content rating in the table room, play a few beats, and check that the narration follows them.

## Sound and art
- [ ] Combat action bar icons (Attack, spells, features) and skill, feat and spell icons show on the sheet.

## Campfire rests
- [ ] Take a long rest outside a safe place with two or more heroes: the camp opens, asks for the watch order, and a night attack falls on whoever is on watch.
- [ ] Companions at the fire speak and can ask a hero a question; answer one and leave the camp. A rest the Dungeon Master calls itself gets the same scene.

## Guided level up
- [ ] Level a hero up (test mode is fine): the guide opens by itself when nothing else is going on, shows what the level brought and walks through each choice, in English and German.

## Rolling dice
- [ ] Press Roll on a check: the d20 lands on the server's number and the result appears afterwards. Advantage shows two dice. Try every dice look and the flat die, on a phone too.

## Companions and voices
- [ ] Take a companion along: it travels, fights by stance and speaks in its own voice. With ElevenLabs on, different people sound different.
- [ ] Settled facts: ask a named person the same thing in two scenes and get the same answer.

## Backups and the own library
- [ ] Innkeeper → Backups: back up now, download the zip and restore it on a spare install: pictures, sounds and icons come back.
- [ ] Ask the Dungeon Master for a sound or music mood and check that the library finds or orders one that fits.

## Phones and tablets
- [ ] Play a short session on an Android phone and a tablet: battle board first, the story, the hotbar, the party overview and the inventory all usable.

## Multiplayer
- [ ] Two browsers at one table: seats, ready check, whisper in table talk, an opportunity-attack prompt that waits for the right player only.
- [ ] Reload one browser mid-fight and get the seat back.

## Test mode
Use it to reach a situation without playing up to it. Innkeeper → Tables → **Test mode** switches it on for a table (the table is saved as it stands); the host then clicks the **Test mode** badge in the top bar.
- [ ] Start a fight with picked creatures, one with a challenge budget, one with the heroes surprising the enemies (with and without a hero striking first) and one with an ambush.
- [ ] Level a hero up two levels: the level-up screen offers the new choices. Give XP to the party.
- [ ] Set hit points to 1, knock a hero out and revive them; put a condition on and lift it; refill mana.
- [ ] Jump to a place and a zone spot, move the clock to dusk, take a long rest.
- [ ] Send a scene hint ("a merchant appears"): the Dungeon Master plays it without mentioning the hint.
- [ ] Back in the Innkeeper, **Undo changes** puts the story back to how it was; **Keep changes** keeps it.

## Report
Note anything odd with the seed (`World seed:` in the game log) and the Innkeeper log lines, so it can be replayed.
