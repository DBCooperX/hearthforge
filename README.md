<p align="center">
  <img src="docs/hearthforge-logo.jpg" alt="Hearthforge: Unlimited Adventures. A self-hosted AI Dungeon Master." width="820">
</p>

<h1 align="center">Hearthforge</h1>

<p align="center"><strong>Dungeons &amp; Dragons 5e at your own hearth, with an AI Dungeon Master.</strong><br>
One Docker container on your own server. You and your friends play in a browser, alone or together, in English or German.</p>

<p align="center">
  <img alt="Version 0.99, final playtest" src="https://img.shields.io/badge/version-0.99%20final%20playtest-b8863b">
  <img alt="Rules: 5e SRD 5.2.1" src="https://img.shields.io/badge/rules-5e%20SRD%205.2.1-6b4a2b">
  <img alt="Languages: English and German" src="https://img.shields.io/badge/language-English%20%7C%20Deutsch-3f5f4a">
  <img alt="Self-hosted with Docker" src="https://img.shields.io/badge/self--hosted-Docker-2f4b63">
</p>

<p align="center">
  <img src="docs/screenshots/story.webp" alt="The story view on a parchment page: a charcoal picture of a courier reading a sealed letter while a stranger watches from the rainy window, Lerroth's spoken words with a framed portrait, three action buttons, and the party, map, merchants and people on the sides" width="900">
</p>
<p align="center"><sub>The story view: a page you read, a hand-drawn picture at the big moments, a framed portrait for whoever speaks, and your party, the map and the people here at your side.</sub></p>

## The idea

Hearthforge is built to feel like a pen-and-paper evening, not a video game with a chat window bolted on. The story comes first: you read, you talk, you decide. Claude is the Dungeon Master. It narrates the world, plays everyone you meet and decides what the monsters do.

**The server owns the dice, the rules and the game state.** The Dungeon Master can describe a sword stroke but can never make it land, and it never speaks or acts for a hero. Players decide what their heroes do.

> **Version 0.99 is the final playtest build before 1.0.** It is played every week by its author's own table, in English and Swiss German. The newest features have not all met the live AI Dungeon Master yet; the [play-test checklist](docs/PLAYTEST.md) lists them, and the Innkeeper can run it for you. See the [changelog](CHANGELOG.md) for everything that changed.

## Playing

**A story you can read.** Narration arrives as scene cards with a place, a time of day and a mood, on a parchment page over a fixed tavern backdrop. Each scene offers a few action buttons, and you can always type anything instead, or speak it. When a named person talks, their painted portrait sits beside their words. At big moments the Dungeon Master has a charcoal-and-paper picture drawn, which is sketched stroke by stroke on the page. People, places, deeds, promises and quests are remembered across the whole adventure and kept in a journal that looks like a book.

**An open world, then a fight.** Travel a hex overworld and zone maps freely; the clock, the weather and the light of the hour run along. A tactical grid appears only when a fight breaks out, on a battle ground made for where you stand: grass and trees in the forest, standing stone walls with torch light and soft darkness in a dungeon. Use the tilted 2.5D view or a flat one. Painted figures turn to face their foes, and each turn plays out at its own pace (Settings, Game, Battle speed) so you can follow every move and every die.

<p align="center">
  <img src="docs/screenshots/dungeon.webp" alt="A dungeon fight in 2.5D: stone walls and pillars, torches on the walls, four heroes on the left, the initiative order on top with unseen foes marked by question marks, and the hotbar below" width="900">
</p>
<p align="center"><sub>A dungeon fight. Walls stand up, torches light the floor, and what your heroes cannot see stays in the dark.</sub></p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/battle.webp" alt="A fight in a forest: two orcs and a giant toad approach four heroes on a tilted battle map"></td>
    <td width="50%"><img src="docs/screenshots/dungeon-de.webp" alt="The dungeon fight with the German interface: Du bist dran, Zug beenden"></td>
  </tr>
  <tr>
    <td align="center"><sub>Forest battle ground, 2.5D view</sub></td>
    <td align="center"><sub>The same fight in German</sub></td>
  </tr>
</table>

**Heroes you build or borrow.** Sixteen premade heroes, or a guided creator with all twelve SRD classes, nine species, backgrounds, skills and gear. Levels 1 to 20 with a step-by-step level-up guide, subclasses, feats and every class feature on its own counter. Give a hero traits and a picture of your own. Keep favourites in *My heroes* and bring a fresh copy to any table. Companions (people who join the party) travel with you and fight by stance; the server plays their turns.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/character-sheet.webp" alt="The character sheet of Zarek, a tiefling wizard, with abilities, skills and class features"></td>
    <td width="50%"><img src="docs/screenshots/character-sheet-de.webp" alt="The same character sheet in German"></td>
  </tr>
  <tr>
    <td align="center"><sub>Character sheet</sub></td>
    <td align="center"><sub>Charakterbogen (German)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/inventory.webp" alt="The inventory with a paper-doll of Brann the dwarf fighter and a backpack grid"></td>
    <td><img src="docs/screenshots/journal.webp" alt="The journal as an open book on the People page, with a painted portrait of Lerroth the courier"></td>
  </tr>
  <tr>
    <td align="center"><sub>Inventory with paper-doll</sub></td>
    <td align="center"><sub>Journal: the people you have met</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/table-room.webp" alt="The table room: the party of four, the hero cards to choose from, the invite link and table talk, and the adventure options"></td>
    <td><img src="docs/screenshots/lobby.webp" alt="The lobby with the home logo, three tables with their players and a Who is here list"></td>
  </tr>
  <tr>
    <td align="center"><sub>Table room: heroes, adventure, invite link</sub></td>
    <td align="center"><sub>Lobby: tables, seats and who is here</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/story-de.webp" alt="The story view in German"></td>
    <td><img src="docs/screenshots/map.webp" alt="The map of the Emberfall Vale on parchment"></td>
  </tr>
  <tr>
    <td align="center"><sub>Story view in German (the story language is a table setting)</sub></td>
    <td align="center"><sub>Place map; a hex map of the region sits beside it</sub></td>
  </tr>
</table>

**On a phone or tablet.** The layouts are made for small screens, with the battle board first and the story, party and place one tap away.

<p align="center">
  <img src="docs/screenshots/phone-battle.webp" alt="The battle view on a phone: the board fills the screen with Actions and End turn below and Fight, Story, Party tabs at the bottom" width="300">
  &nbsp;&nbsp;
  <img src="docs/screenshots/phone-story.webp" alt="The story view on a phone: party strip on top, the charcoal picture and the narration, action buttons and the text box" width="300">
</p>

## The look

Everything you see is made on your own server with your own keys, in one house style: charcoal sketches for the story, oil-painted portraits for people, painted figures for the battle map, a painted battle ground, and a painted icon set for the interface. Nothing is downloaded from anyone else. The pictures below were generated with Hearthforge itself (Google Gemini).

<p align="center">
  <img src="docs/gallery/scene-tavern.webp" alt="A charcoal sketch of a tavern: the innkeeper hands a sealed parcel to a bearded dwarf in chain mail while a ragged man looks on" width="31%">
  <img src="docs/gallery/scene-letter.webp" alt="A charcoal sketch of an elven archer reading a sealed letter by candlelight while a stranger watches from the rainy window" width="31%">
  <img src="docs/gallery/scene-vault.webp" alt="A charcoal sketch of an elven archer pressing a rose seal on a vault door beside an old woman and a bound prisoner" width="31%">
</p>
<p align="center"><sub>Story pictures: a charcoal sketch at the big moments, drawn stroke by stroke on the page.</sub></p>

<p align="center">
  <img src="docs/gallery/portraits.webp" alt="Eight painted portraits: an elven archer, a red-bearded dwarf, a tiefling mage, a bald innkeeper, an old fisherman, a scarred spearman, a halfling cook and a dragonborn with a bowl" width="860">
</p>
<p align="center"><sub>Portraits for heroes and for every named person you meet.</sub></p>

<p align="center">
  <img src="docs/gallery/figures.webp" alt="Painted battle figures on a dark ground: an orc with an axe, a giant toad, a ranger, a cleric, a rogue, a dragonborn knight and a white dragon" width="860">
</p>
<p align="center"><sub>Battle figures: heroes painted from their portraits, monsters once per kind for the whole server. Figures turn to face their foes.</sub></p>

<p align="center">
  <img src="docs/gallery/icons.webp" alt="A grid of 68 painted icons: spells, class features, weapons, armour, places, conditions and items" width="860">
</p>
<p align="center"><sub>The painted icon set for spells, features, items and places.</sub></p>

## Features

| | |
| --- | --- |
| **Dungeon Master** | Picks its Claude model by the moment: a small, fast one for background work, a mid-sized one for everyday narration and monster turns, the strongest for key moments such as the opening, bosses and level-ups. All configurable. Prompt caching and per-player credit keep the bill visible and low. A check after every reply compares the story with the sheet, the clock and the facts it already told. Without an API key a scripted fallback runs travel, fights and rests, but it cannot improvise. |
| **Rules** | The 5e SRD 5.2.1: 339 spells, 341 monsters (Challenge 0 to 30, with multiattack, breath weapons, conditions and legendary actions), 239 magic items, initiative, reactions, concentration, death saves, cover, darkness and light. Hover any rules word in the story for a card. [Where it simplifies](docs/PLAYING.md#rules-and-house-rules). |
| **People and quests** | Every named person has a voice, a quirk and a want, and keeps their facts straight from scene to scene; the dead stay dead. Quests come with a catch and a stake, so they are rarely plain jobs. Heroic Inspiration rewards playing a hero's flaws. |
| **Atmosphere** | Weather and the light of the hour, music that follows the mood, campfire rest scenes with a watch order, a recap after a long break, handouts, and 3D dice that land on the server's number. |
| **Pictures** | Optional and capped by money. Hero and people portraits, painted battle figures, a painted battle ground and charcoal scene pictures, made with Google Gemini, FLUX or OpenAI on your own account. |
| **Sound** | Sounds, music and icons made for your server with your own keys and chosen by the Dungeon Master from your own library. Speak your actions (your browser does the listening) and hear the story read aloud by a free local voice (Piper) or by ElevenLabs, with a different voice for each person. |
| **Together or alone** | Accounts with a Player or Innkeeper role, invite links, ready check, table talk and whispers, in-character versus out-of-character. Solo tables are private. |
| **Campaign books** | Hand the Dungeon Master a published adventure (PDF, text or Markdown) and it runs the book. |
| **Languages** | English and German, per player. The table picks the story language. German follows the official SRD terms, with Swiss spelling. |
| **The Innkeeper** | The owner's panel in the browser: updates, settings, accounts, costs and credits, backups, logs and a live playtest, without a terminal. |
| **Local first** | One container, SQLite saves that survive updates, fonts bundled, nothing loaded from the internet by the browser. |

## Install on Proxmox

On the Proxmox host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/DBCooperX/hearthforge/main/scripts/proxmox-install.sh)"
```

The script creates an unprivileged Debian 12 LXC named `hearthforge` (nesting and keyctl on, for Docker), installs Docker, clones this repository to `/opt/hearthforge`, asks for your Anthropic API key, writes `.env` and starts the containers. At the end it prints the address to open and the first password for the [Innkeeper](docs/INNKEEPER.md). From then on you should not need a terminal: updates, restarts, the API key and every setting live in the Innkeeper.

Run the same command again to update an older install. Defaults are 2 cores, 2 GB RAM, 8 GB disk, DHCP on `vmbr0`, the next free container id and your `local-lvm` or `local-zfs` storage. Override them with variables:

```bash
CTID=120 STORAGE=tank MEMORY=4096 IP=192.168.1.50/24 GATEWAY=192.168.1.1 \
  bash -c "$(curl -fsSL https://raw.githubusercontent.com/DBCooperX/hearthforge/main/scripts/proxmox-install.sh)"
```

| Variable | Default | |
| --- | --- | --- |
| `CTID` | next free id | Container id |
| `HOSTNAME_CT` | `hearthforge` | Container name, also how a re-run finds it |
| `STORAGE` | auto | Storage for the root disk |
| `TEMPLATE_STORAGE` | `local` | Storage holding container templates |
| `BRIDGE`, `IP`, `GATEWAY` | `vmbr0`, `dhcp`, none | Networking |
| `CORES`, `MEMORY`, `SWAP`, `DISK` | `2`, `2048`, `512`, `8` | Resources (MB and GB) |
| `PORT` | `3000` | Port Hearthforge is published on |
| `ANTHROPIC_API_KEY` | prompt | Set it to skip the prompt |
| `HTTPS` | prompt | `local` (a certificate from Caddy's own authority, the default), a domain name for Let's Encrypt, or `off` |
| `BRANCH` | `main` | Git branch to install |

Read [`scripts/proxmox-install.sh`](scripts/proxmox-install.sh) first if you like; it is short.

### Anywhere else with Docker

Any Debian 12 or Ubuntu machine with Docker works (an LXC needs nesting and keyctl; a VM needs nothing special):

```bash
git clone https://github.com/DBCooperX/hearthforge.git /opt/hearthforge
cd /opt/hearthforge
cp .env.example .env     # add your ANTHROPIC_API_KEY, or add it later in the Innkeeper
docker compose up -d --build
```

Open `http://<address>:3000` and sign in as `innkeeper` with the first password the server writes to its log (`docker compose logs`) and to `/data/innkeeper-first-password.txt`. Friends use the same address and sign in with accounts or invite links the Innkeeper makes. Saved games live in the `hearthforge-data` Docker volume and are kept across updates.

### Updating

Open the Innkeeper, go to **Server** and press **Update now**, or switch on automatic updates. By hand, re-run the installer or run `git pull && docker compose up -d --build` in `/opt/hearthforge`.

### Safety

Hearthforge is built for a home network. Keep it on your LAN, behind a VPN or behind an authenticating reverse proxy, and switch on [HTTPS](docs/PICTURES-AND-VOICE.md#https) (also needed for the microphone). Passwords are stored as scrypt hashes, and repeated wrong passwords slow down per address and per account.

## Documentation

| | |
| --- | --- |
| [Playing Hearthforge](docs/PLAYING.md) | Tables, turns and reactions, how an adventure starts, campaign books, controls, rules and house rules |
| [The Innkeeper](docs/INNKEEPER.md) | Accounts, tables, costs and credits, updates, backups, resetting a password |
| [Configuration](docs/CONFIGURATION.md) | Every setting and `.env` variable, with defaults |
| [Story pictures, voice and HTTPS](docs/PICTURES-AND-VOICE.md) | Setting up pictures, the narrator, speech input and certificates |
| [Sounds, music and icons](docs/ART-AND-MUSIC.md) | The server's own sound library and painted icons, backups, and what they cost |
| [German terms](docs/GERMAN.md) | The glossary behind the German interface |
| [Development](docs/DEVELOPMENT.md) | Running from source, tests, code layout |
| [Changelog](CHANGELOG.md) · [Play-test checklist](docs/PLAYTEST.md) | What changed and what still needs real play |

## Credits and licenses

See [CREDITS.md](CREDITS.md) for the full list. In short: the rules content is from the D&D System Reference Document (CC BY 4.0), the figures, tiles and sprites drawn in code are original (CC0), the logo and the tavern pictures are the project owner's own, sounds, music and icons are made for your server with your own keys, and the fonts are under the SIL Open Font License. Hearthforge bundles and hosts no third-party art or audio.

This work includes material from the System Reference Document 5.1 and 5.2.1 by Wizards of the Coast LLC, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode). Hearthforge is not affiliated with, endorsed, sponsored, or specifically approved by Wizards of the Coast LLC.
