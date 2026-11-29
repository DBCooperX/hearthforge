// The painted battle board: for every kind of place a fight can break out in, two pictures painted once for the whole
// server by the picture service. The ground sheet holds the seamless ground textures that place uses (open ground,
// rough ground, a path or floor, water, wall tops), four to a picture. The things sheet holds what stands on the board
// there (trees, boulders, crates, tables), painted upright like the miniatures, on a flat key colour the browser
// takes out. Both sheets live with the server's own icons (subjects "board:<place>:ground" and "board:<place>:things").
import { BIOMES, type Biome } from './battlemap';

export type GroundLayer = 'ground' | 'rough' | 'deck' | 'water' | 'wall';
export type GroundThing = 'tree' | 'rock' | 'prop';
export type BoardPart = 'ground' | 'things';

/** Which textures each kind of place needs, in the order they sit on its sheet (top left, top right, bottom left, bottom right). */
export const BOARD_LAYERS: Record<Biome, GroundLayer[]> = {
  dungeon: ['ground', 'rough', 'wall'],
  cave: ['ground', 'rough', 'water', 'wall'],
  ruin: ['ground', 'rough', 'wall'],
  tavern: ['deck', 'wall'],
  town: ['ground', 'deck', 'wall'],
  road: ['ground', 'rough', 'deck'],
  bridge: ['ground', 'deck', 'water'],
  camp: ['ground', 'rough'],
  plains: ['ground', 'rough'],
  forest: ['ground', 'rough'],
  hills: ['ground', 'rough'],
  mountains: ['ground', 'rough', 'wall'],
  swamp: ['ground', 'rough', 'water'],
};

/** What stands on the board there, one per quarter of the things sheet. A place with nothing standing has no things sheet. */
export const BOARD_THINGS: Record<Biome, GroundThing[]> = {
  dungeon: [],
  cave: ['rock', 'rock', 'rock', 'rock'],
  ruin: ['tree', 'rock', 'rock', 'tree'],
  tavern: ['prop', 'prop', 'prop', 'prop'],
  town: ['prop', 'prop', 'rock', 'prop'],
  road: ['tree', 'tree', 'rock', 'prop'],
  bridge: ['tree', 'tree', 'rock', 'tree'],
  camp: ['tree', 'tree', 'rock', 'prop'],
  plains: ['tree', 'tree', 'rock', 'tree'],
  forest: ['tree', 'tree', 'rock', 'tree'],
  hills: ['rock', 'rock', 'tree', 'rock'],
  mountains: ['rock', 'rock', 'rock', 'rock'],
  swamp: ['tree', 'tree', 'tree', 'tree'],
};

/** The place in words, for the painter and the Innkeeper. */
export const BOARD_PLACE: Record<Biome, string> = {
  dungeon: 'an old dungeon', cave: 'a natural cave', ruin: 'overgrown ruins', tavern: 'the inside of a tavern', town: 'town streets',
  road: 'a country road through woodland', bridge: 'a river crossing with a wooden bridge', camp: 'a camp in a clearing', plains: 'open grassland',
  forest: 'a dark pine forest', hills: 'rocky hills', mountains: 'a mountain pass', swamp: 'a swamp',
};

const LAYER_WORDS: Record<Biome, Partial<Record<GroundLayer, string>>> = {
  dungeon: { ground: 'worn grey dungeon flagstones, large irregular slabs with dark joints and grime', rough: 'heaps of broken rubble and fallen masonry on flagstones', wall: 'the top of a thick dungeon wall of dark cut stone blocks, seen from above' },
  cave: { ground: 'a damp brown-grey cave floor of packed earth and flat rock', rough: 'loose rubble and sharp scree on a cave floor', water: 'a dark, still underground pool, shallow, with stones showing through', wall: 'rough dark cave rock, a solid mass of stone seen from above' },
  ruin: { ground: 'old cracked paving stones with moss and grass in the joints', rough: 'fallen stones, rubble and weeds', wall: 'the top of a crumbling old stone wall with moss, seen from above' },
  tavern: { deck: 'a tavern floor of worn wooden floorboards, warm brown, running left to right', wall: 'thick timber beams and a plastered wall top, dark wood, seen from above' },
  town: { ground: 'packed dirt and worn flagstones of a town square', deck: 'a cobbled street of rounded grey cobblestones', wall: 'house roofs seen from above: rows of weathered red-brown roof tiles' },
  road: { ground: 'short summer grass with small wildflowers', rough: 'muddy ground with puddles and cart ruts', deck: 'a dusty dirt road with wheel ruts and pebbles' },
  bridge: { ground: 'riverbank grass with reeds', deck: 'old weathered wooden bridge planks running left to right', water: 'a clear shallow river, greenish blue, with stones on the bed and gentle ripples' },
  camp: { ground: 'trampled grass with patches of bare earth', rough: 'long wild grass and bracken' },
  plains: { ground: 'green meadow grass with small wildflowers', rough: 'tall wild grass gone to seed' },
  forest: { ground: 'a forest floor of moss, pine needles, fallen leaves and patches of dark earth', rough: 'thick undergrowth: ferns, brambles and low brush' },
  hills: { ground: 'dry yellow-green hill grass over stony soil', rough: 'loose scree and gravel with tufts of grass' },
  mountains: { ground: 'grey mountain rock and gravel with thin patches of grass', rough: 'loose scree and broken stones', wall: 'a sheer mass of grey mountain rock seen from above' },
  swamp: { ground: 'boggy dark-green ground with moss and short reeds', rough: 'thick black mud with puddles', water: 'murky green-brown swamp water with duckweed' },
};

const THING_WORDS: Record<Biome, string[]> = {
  dungeon: [],
  cave: ['a large rough cave boulder', 'a cluster of short stalagmites', 'a tall jagged rock', 'a pile of fallen cave rocks'],
  ruin: ['a gnarled old oak tree', 'a broken stone pillar stump', 'a mossy fallen block of masonry', 'a young birch tree'],
  tavern: ['a sturdy wooden tavern table with a tankard and a candle on it', 'a long wooden table with plates and a jug', 'a large oak barrel', 'a stack of two wooden crates'],
  town: ['a market stall with a striped awning', 'a stack of wooden crates', 'a stone well', 'a cart loaded with barrels'],
  road: ['a broad leafy oak tree', 'a slender beech tree', 'a mossy boulder', 'a wooden signpost with a milestone'],
  bridge: ['a broad leafy willow tree', 'a slender alder tree', 'a mossy riverbank boulder', 'a young ash tree'],
  camp: ['a broad leafy oak tree', 'a slender birch tree', 'a mossy boulder', 'a small canvas tent with supply crates'],
  plains: ['a lone wind-bent oak tree', 'a thick hawthorn bush', 'a grey weathered boulder', 'a round leafy shrub'],
  forest: ['a tall dark fir tree', 'a tall spruce tree', 'a large mossy boulder', 'a young pine tree'],
  hills: ['a big grey weathered boulder', 'a split rock with grass', 'a twisted hill juniper tree', 'a pile of stacked stones'],
  mountains: ['a big grey mountain boulder', 'a jagged tall rock', 'a pile of fallen rocks', 'a rock with a patch of snow on top'],
  swamp: ['a dead swamp tree with hanging moss', 'a twisted mangrove-like tree on its roots', 'a rotten tree stump with reeds', 'a gnarled leafless tree'],
};

const PLACES = ['top left', 'top right', 'bottom left', 'bottom right'];
const NO_TEXT = 'No text, no letters, no numbers, no labels, no frame, no border, no grid lines, no watermark, no signature.';

/** The prompt for a place's ground sheet: up to four seamless textures in a 2 by 2 grid. */
export function groundSheetPrompt(biome: Biome, hint = ''): string {
  const layers = BOARD_LAYERS[biome];
  const list = layers.map((l, i) => `${PLACES[i]}: ${LAYER_WORDS[biome][l]}`).join('; ');
  const extra = hint ? ` Make it look like this: ${hint}.` : '';
  return [
    `Painted ground textures for a fantasy tabletop battle map of ${BOARD_PLACE[biome]}, in the same look as Hearthforge's painted hero portraits and miniatures: oil brushwork over a fine ink underdrawing, rich but muted natural colours, soft even light.`,
    `The picture is split into a 2 by 2 grid of four equal square swatches that touch each other, each one filling its quarter completely from edge to edge. ${list}.${layers.length < 4 ? ' Fill the remaining quarters with more of the first texture.' : ''}${extra}`,
    'Every swatch is seen straight from above, flat and evenly lit, with no perspective, no horizon, no shadows of things outside it and nothing big in the middle, so it can repeat as a seamless tile. The detail is small: a swatch spans about four squares of a battle grid, so a paving slab, a plank or a tuft of grass is a fraction of the swatch.',
    NO_TEXT,
  ].join('\n\n');
}

/** The prompt for a place's things sheet: four upright things on a flat key colour, like the miniatures. */
export function thingsSheetPrompt(biome: Biome, hint = ''): string {
  const words = THING_WORDS[biome];
  const list = words.map((w, i) => `${PLACES[i]}: ${w}`).join('; ');
  const extra = hint ? ` Make it look like this: ${hint}.` : '';
  return [
    'Four painted scenery pieces for a fantasy tabletop battle map, in the same painterly look as Hearthforge\'s painted miniatures: oil brushwork over a fine ink underdrawing, rich but muted colours, warm key light from the upper left, a crisp clean silhouette with a thin dark outline.',
    `Each piece stands upright, whole from top to bottom with nothing cut off, seen from the front and slightly from above, as a player looks down at a model on the table. Arranged in a 2 by 2 grid of four equal squares with wide empty gaps between them, each piece entirely inside its own quarter: ${list}.${extra}`,
    'No ground under them, no grass patch, no base, no cast shadow.',
    `Background: one perfectly flat, uniform pure magenta (#FF00FF) colour filling the whole image edge to edge, no gradient, no texture, no vignette. Do not use that magenta anywhere on the pieces. ${NO_TEXT}`,
  ].join('\n\n');
}

/** The icon-library subject for a part of a place's board. */
export const boardSubject = (biome: Biome, part: BoardPart) => `board:${biome}:${part}`;
export function parseBoardSubject(id: string): { biome: Biome; part: BoardPart } | null {
  const m = /^board:([a-z]+):(ground|things)$/.exec(id);
  return m && (BIOMES as readonly string[]).includes(m[1]) ? { biome: m[1] as Biome, part: m[2] as BoardPart } : null;
}
/** Every board subject there is: a ground sheet for each place, a things sheet where something stands. */
export const BOARD_SUBJECTS: string[] = BIOMES.flatMap((b) => [boardSubject(b, 'ground'), ...(BOARD_THINGS[b].length ? [boardSubject(b, 'things')] : [])]);

export interface BoardPicture { src: string; rect: { x: number; y: number; w: number; h: number } }
/** What the browser gets: per place, the textures and standing things that have been painted. */
export interface BoardSet { layers?: Partial<Record<GroundLayer, BoardPicture>>; things?: Partial<Record<GroundThing, BoardPicture[]>> }

/** One place as the Innkeeper sees it. */
export interface BoardView {
  biome: Biome;
  place: string;
  parts: { part: BoardPart; src?: string; painting: boolean; error?: string }[];
  disabled?: boolean;
}
export interface BoardLibraryView { canPaint: boolean; painter: string; usdPerSheet: number; places: BoardView[]; missing: number; queued: number }
