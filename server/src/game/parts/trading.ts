// Shops, prices, haggling, buying and selling.
// Part of the Game class (see ../engine.ts): its methods are installed on Game.prototype there.

import { sameHex } from '../../../../shared/hex';
import { type Disposition, type InvLoc, type ItemDef } from '../../../../shared/types';
import { type LocationState, type NpcState } from '../world';
import { RESTOCK_DAYS, MAX_SHOPS, SHELVES, rollStock, shopKindOf } from '../../data/shops';
import { HAGGLE_DC, SHOP_NAMES, buyPrice, clampMood, haggleMood, sellPrice, type ShopKind, type ShopView } from '../../../../shared/trade';
import { seedStream } from '../../../../shared/start';
import { attitude, guildFactor, shiftStanding } from '../reputation';

import { GameError, ShopState, type Game } from '../engine';

export class TradingPart {
  // ---------------------------------------------------------------- trading
  // Merchants keep real stock and real gold. Players buy and sell through the trade window;
  // the server prices everything, moves the gold and the goods, and writes it to the log.

  /** The settlement a place belongs to: a tavern's town, or the place itself. */
  rootOf(this: Game, loc: LocationState): LocationState {
    return (loc.parentId && this.location(loc.parentId)) || loc;
  }

  /** Thin shelves and light purses outside the towns. */
  shopScale(this: Game, shop: ShopState): number {
    const loc = shop.locationId ? this.location(shop.locationId) : undefined;
    return loc && this.rootOf(loc).kind === 'village' ? 0.6 : 1;
  }

  /** Every town has a general store, a smith and an apothecary; a village has one trader. */
  seedShops(this: Game, root: LocationState) {
    const kinds: ShopKind[] = root.kind === 'town' ? ['general', 'smith', 'alchemist'] : root.kind === 'village' ? ['general'] : [];
    for (const kind of kinds) {
      const id = `shop_${root.id}_${kind}`;
      if (this.s.shops[id] || Object.keys(this.s.shops).length >= MAX_SHOPS) continue;
      this.s.shops[id] = {
        id, name: this.n(SHOP_NAMES[kind]), kind, locationId: root.id, at: null, npcId: null, markup: root.kind === 'village' ? 1.1 : 1,
        stock: [], gold: 0, cycle: -1, mood: 0, moodDay: 0, haggledDay: 0, origin: 'seed',
      };
    }
  }

  /** Refill the shelves when a restock is due, and let yesterday's haggling wear off. */
  refreshShop(this: Game, shop: ShopState) {
    const day = this.day();
    const cycle = Math.floor((day - 1) / RESTOCK_DAYS);
    if (shop.cycle !== cycle) {
      const scale = this.shopScale(shop);
      const fresh = rollStock(shop.kind, seedStream(String(this.s.world?.seed ?? 0), `${shop.id}|${cycle}`), scale);
      const kept = shop.stock.filter((e) => e.keep && e.qty > 0);
      shop.stock = [...kept, ...fresh.filter((f) => !kept.some((k) => k.defId === f.defId))];
      shop.gold = Math.round(SHELVES[shop.kind].purse * scale);
      shop.cycle = cycle;
    }
    if (shop.moodDay !== day) shop.mood = 0;
  }

  /** The merchants the party can trade with where it stands. None in a fight or on the road. */
  shopsHere(this: Game): ShopState[] {
    const s = this.s, w = s.world;
    if (!w || s.phase !== 'explore' || s.travel) return [];
    const place = this.place();
    const root = place ? this.rootOf(place) : null;
    if (root) this.seedShops(root);
    const here = Object.values(s.shops).filter((sh) => {
      if (!sh.locationId) return !place && !!sh.at && sameHex(sh.at, w.party);
      const loc = this.location(sh.locationId);
      return !!root && !!loc && this.rootOf(loc).id === root.id;
    });
    for (const sh of here) this.refreshShop(sh);
    return here;
  }

  shopNpc(this: Game, shop: ShopState): NpcState | undefined {
    return shop.npcId ? this.s.memory.npcs.find((n) => n.id === shop.npcId) : undefined;
  }

  /** What the traders' guild thinks of the party does to the prices in every shop but a peddler's. */
  priceFactor(this: Game, shop: ShopState): number { return shop.kind === 'peddler' ? 1 : guildFactor(this); }

  /** A shop as the price sums see it: its own markup with the guild's opinion counted in. */
  priced(this: Game, shop: ShopState): Pick<ShopView, 'kind' | 'markup' | 'mood'> {
    return { kind: shop.kind, markup: shop.markup * this.priceFactor(shop), mood: shop.mood };
  }

  /** How the keeper of a shop feels about the party, with their faction's opinion counted in. */
  keeperMood(this: Game, shop: ShopState): Disposition {
    const npc = this.shopNpc(shop);
    return npc ? attitude(this, npc) : 'neutral';
  }

  shopView(this: Game, shop: ShopState): ShopView {
    const npc = this.shopNpc(shop);
    const day = this.day();
    return {
      id: shop.id, name: shop.name, kind: shop.kind, merchant: npc?.name ?? null, disposition: this.keeperMood(shop), factor: this.priceFactor(shop),
      stock: shop.stock.filter((e) => e.qty > 0 && this.def(e.defId)).map(({ defId, qty }) => ({ defId, qty })),
      purse: shop.gold, markup: shop.markup * this.priceFactor(shop), mood: shop.mood, haggled: shop.haggledDay === day,
      restockIn: (shop.cycle + 1) * RESTOCK_DAYS + 1 - day,
    };
  }

  /** The shop a player wants to trade with, if it is here and its keeper is willing. */
  tradingShop(this: Game, shopId: string): ShopState {
    const shop = this.shopsHere().find((sh) => sh.id === shopId);
    if (!shop) throw new GameError(this.t`That merchant is not here`);
    if (this.keeperMood(shop) === 'hostile') throw new GameError(this.t`${this.shopNpc(shop)!.name} will not trade with you`);
    return shop;
  }

  countOf(this: Game, def: ItemDef, qty: number) { return `${qty > 1 ? `${qty}× ` : ''}${this.n(def.name)}`; }

  /** A hero buys from a merchant with the party's gold. */
  buy(this: Game, playerId: string, characterId: string, shopId: string, defId: string, qtyRaw: number) {
    const c = this.actor(playerId, characterId, false);
    const shop = this.tradingShop(shopId);
    const entry = shop.stock.find((e) => e.defId === defId && e.qty > 0);
    const def = entry && this.def(entry.defId);
    if (!entry || !def) throw new GameError(this.t`That is sold out`);
    const qty = Math.max(1, Math.min(entry.qty, def.stackable ? 20 : 1, Math.round(qtyRaw) || 1));
    const price = buyPrice(def, this.priced(shop)) * qty;
    if (this.s.gold < price) throw new GameError(this.t`The party only has ${this.s.gold} gp`);
    if (!this.hasRoomFor(c, def)) throw new GameError(this.t`${c.name}'s bag is full`);
    this.addToBag(c, def.id, qty);
    this.s.gold -= price;
    shop.gold += price;
    entry.qty -= qty;
    if (entry.qty <= 0) shop.stock.splice(shop.stock.indexOf(entry), 1);
    this.s.stats.trades++;
    // Spending money in guild shops earns a little goodwill, but only up to a point.
    if (price >= 50 && shop.kind !== 'peddler' && (this.s.factions.find((f) => f.id === 'guild')?.standing ?? 0) < 30) shiftStanding(this, 'guild', 1, this.t`steady custom`);
    this.log('system', this.t`${c.name} buys ${this.countOf(def, qty)} at ${shop.name} for ${price} gp.`, { event: { type: 'shop' } });
    return { item: def.name, quantity: qty, price, gold: this.s.gold };
  }

  /** A hero sells something to a merchant. The gold goes to the party. */
  sell(this: Game, playerId: string, characterId: string, shopId: string, from: InvLoc, qtyRaw: number) {
    const c = this.actor(playerId, characterId, false);
    const shop = this.tradingShop(shopId);
    if (!this.validLoc(from)) throw new GameError(this.t`Bad inventory slot`);
    const item = this.getLoc(c, from);
    if (!item) throw new GameError(this.t`Nothing there`);
    const def = this.def(item.defId);
    if (def.story?.quest) throw new GameError(this.t`${this.n(def.name)} is a quest item and stays with the party`);
    const each = sellPrice(def, this.priced(shop));
    if (each <= 0) throw new GameError(this.t`Nobody here will pay for ${this.n(def.name)}`);
    if (shop.gold < each) throw new GameError(this.t`The merchant cannot afford that right now`);
    const qty = Math.max(1, Math.min(item.qty, Math.floor(shop.gold / each), Math.round(qtyRaw) || 1));
    const total = each * qty;
    item.qty -= qty;
    if (item.qty <= 0) this.setLoc(c, from, null);
    c.ac = this.computeAc(c);
    this.s.gold += total;
    shop.gold -= total;
    const shelf = shop.stock.find((e) => e.defId === def.id);
    if (shelf) shelf.qty += qty; else shop.stock.push({ defId: def.id, qty });
    this.log('system', this.t`${c.name} sells ${this.countOf(def, qty)} at ${shop.name} for ${total} gp.`, { event: { type: 'shop' } });
    this.s.stats.trades++;
    return { item: def.name, quantity: qty, price: total, gold: this.s.gold };
  }

  /** One Persuasion check a day at each shop. A good one lowers the prices, a bad one raises them. */
  haggle(this: Game, playerId: string, characterId: string, shopId: string) {
    const c = this.actor(playerId, characterId, false);
    const shop = this.tradingShop(shopId);
    const day = this.day();
    if (shop.haggledDay === day) throw new GameError(this.t`You have already haggled here today`);
    const dc = HAGGLE_DC[this.keeperMood(shop)];
    const check = this.skillCheck(c.id, 'cha', 'persuasion', dc);
    const result = haggleMood(check.total, dc);
    shop.haggledDay = day;
    if (result === 2) this.s.stats.haggled++;
    if (result !== 0) { shop.mood = result; shop.moodDay = day; }
    this.log('system', result === 2 ? this.t`${c.name} drives a hard bargain at ${shop.name}: much better prices for the rest of the day.`
      : result === 1 ? this.t`${c.name} talks the prices down at ${shop.name} for the rest of the day.`
      : result === -1 ? this.t`${c.name} oversteps at ${shop.name}, and the prices go up for the rest of the day.`
      : this.t`${c.name} haggles at ${shop.name}, but the prices stay as they are.`);
    return { ...check, mood: shop.mood };
  }

  /**
   * The Dungeon Master shows the players a merchant's wares. An existing shop here is reused
   * (by id, name, merchant or kind); otherwise a new one is set up where the party stands.
   */
  openShop(this: Game, input: { merchant?: string; shop?: string; kind?: string; prices?: string; stock?: string; discount?: number }) {
    this.needExplore();
    const s = this.s;
    const here = this.shopsHere();
    const ref = (input.shop ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const merchant = (input.merchant ?? '').trim().slice(0, 60);
    const kind = shopKindOf(input.kind ?? '');
    const known = merchant ? s.memory.npcs.find((n) => n.name.toLowerCase() === merchant.toLowerCase() || n.id === merchant) : undefined;
    const key = ref.toLowerCase();
    let shop = (key ? here.find((sh) => sh.id.toLowerCase() === key || sh.name.toLowerCase() === key) : undefined)
      ?? (known ? here.find((sh) => sh.npcId === known.id) : undefined)
      // A town's nameless smithy becomes this smith's forge instead of gaining a rival next door.
      ?? (kind ? here.find((sh) => sh.kind === kind && sh.origin === 'seed' && !sh.npcId) : undefined)
      ?? (!key && !merchant && !kind && here.length === 1 ? here[0] : undefined);
    const created = !shop;
    const place = this.place();
    if (!shop) {
      if (Object.keys(s.shops).length >= MAX_SHOPS) throw new GameError('This table already has as many shops as it can hold. Reopen an existing one.');
      const k: ShopKind = kind ?? (place ? 'general' : 'peddler');
      const name = ref || this.n(SHOP_NAMES[k]);
      const village = !!place && this.rootOf(place).kind === 'village';
      shop = {
        id: this.uniqueId('shop', ref || merchant || k, (id) => !!s.shops[id]), name, kind: k, locationId: place?.id ?? null, at: place ? null : { ...this.world.party },
        npcId: null, markup: place ? (village ? 1.1 : 1) : 1.15, stock: [], gold: 0, cycle: -1, mood: 0, moodDay: 0, haggledDay: 0, origin: 'dm',
      };
      s.shops[shop.id] = shop;
      this.refreshShop(shop);
    } else if (ref && key !== shop.id.toLowerCase()) {
      shop.name = ref;
    }
    if (merchant) shop.npcId = this.rememberNpc({ name: merchant, locationId: place?.id ?? '' }).id;
    const prices = (input.prices ?? '').trim().toLowerCase();
    if (prices === 'cheap') shop.markup = 0.9;
    else if (prices === 'steep') shop.markup = 1.25;
    else if (prices === 'fair') shop.markup = 1;
    const unknown: string[] = [];
    for (const want of (input.stock ?? '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8)) {
      const def = this.findItemDef(want);
      if (!def || def.story?.quest) { unknown.push(want); continue; }
      const shelf = shop.stock.find((e) => e.defId === def.id);
      if (shelf) { shelf.keep = true; shelf.qty = Math.max(1, shelf.qty); } else shop.stock.push({ defId: def.id, qty: 1, keep: true });
    }
    const discount = Number(input.discount);
    if (Number.isFinite(discount) && Math.round(discount / 10) !== 0) { shop.mood = clampMood(discount / 10); shop.moodDay = this.day(); }
    s.tradeOffer = { shopId: shop.id, seq: (s.tradeOffer?.seq ?? 0) + 1 };
    const view = this.shopView(shop);
    return {
      shop_id: shop.id, name: shop.name, kind: shop.kind, created, merchant: view.merchant, party_gold: s.gold, merchant_gold: shop.gold,
      for_sale: view.stock.map((e) => `${this.def(e.defId).name}${e.qty > 1 ? ` ×${e.qty}` : ''}: ${buyPrice(this.def(e.defId), this.priced(shop))} gp`),
      ...(unknown.length ? { unknown_items: unknown } : {}),
      note: 'The trade window is now open on the players\' screens. They buy, sell and haggle there themselves and the server moves the gold and the goods, so do not call change_gold, give_item or take_item for what is traded in the window. Have the merchant show the wares in a sentence or two; quote only prices from this list.',
    };
  }
}
