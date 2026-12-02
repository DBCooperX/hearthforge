import { weaponAttack } from '../../shared/build';
import { Guard } from './ui/Guard';
import { itemDef } from '../../shared/items';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onPortraitLoaded } from './game/heroArt';
import { ABILITIES } from '../../shared/content';
import { sameHex, timeOfDay, type Hex } from '../../shared/hex';
import type { Character } from '../../shared/types';
import { CharacterSheet } from './components/CharacterSheet';
import { ActionBar, ReactionPrompt, TurnBar, type Targeting } from './components/Hud';
import { Inventory } from './components/Inventory';
import { ChatWindow, lastForeignChat } from './components/Chat';
import { Invite, LobbyScreen, PartySetup, Players } from './components/Lobby';
import { FightEndBanner, SurpriseBanner, useFightEnd } from './components/FightEnd';
import { TurnCallout } from './components/TurnCallout';
import { CheckRoll } from './components/CheckRoll';
import { DiceTray } from './components/DiceTray';
import { BattleReady } from './components/BattleReady';
import { SceneBackdrop } from './components/Backdrop';
import { PartyPanel } from './components/PartyPanel';
import { PartyOverview } from './components/PartyOverview';
import { EntityProvider, StoryFeed } from './components/Story';
import { LevelUp, levelUpWaiting } from './components/LevelUp';
import { Journal } from './components/Journal';
import { MobileTabs, type Pane } from './components/MobileTabs';
import { Trade } from './components/Trade';
import { MapOverlay, WorldPanel } from './components/WorldPanel';
import type { ViewOptions } from './game/MapRenderer';
import { heroSees, key, lightLevels, pathTo, provokersOf, reachable, tileAt } from './game/util';
import { tileCost, tileDifficult, tileWalkable } from '../../shared/battlemap';
import { inFootprint } from '../../shared/monsterLook';
import { musicContext } from '../../shared/music';
import { useT } from './i18n';
import { MusicControl, useMusic } from './music';
import { useSfx } from './sfx';
import { useNarrator } from './narrator';
import { playerId, useConnection } from './net';
import { usePrefs } from './ui/prefs';
import { useAccount, type AccountState } from './account';
import type { Profile } from '../../shared/accounts';
import { OUT_OF_CREDIT, fmtAmount, type CreditView } from '../../shared/credits';
import { SignInScreen } from './components/SignIn';
import { sfx as uiSound } from './ui/sound';
import { ProfileWindow } from './ui/Profile';
import { Icon, type IconName } from './ui/icons';
import { NAV_LABELS } from './ui/labels';
import { Settings } from './ui/Settings';
import { Kbd, Window } from './ui/Window';
import { Wordmark } from './ui/Brand';
import { TestBadge, TestToolbox } from './components/TestToolbox';
import { ConfirmHost, ask } from './ui/Confirm';
import { GameMenu, MenuButton, canFullscreen, useEscMenu, useFullscreen, type MenuEntry } from './ui/GameMenu';
import { AdventureWindow } from './components/StyleSetup';

// Loaded when needed, so the first screen comes up quicker (most of all on phones): the battle map with its
// drawing engine, fetched in the background once a table is open, and the Innkeeper's panel, only for the owner.
const loadMapView = () => import('./components/MapView');
const MapView = lazy(() => loadMapView().then((m) => ({ default: m.MapView })));
const Innkeeper = lazy(() => import('./ui/Innkeeper').then((m) => ({ default: m.Innkeeper })));

type Overlay = 'test' | 'trade' | 'inventory' | 'party' | 'sheet' | 'map' | 'journal' | 'levelup' | 'table' | 'menu' | 'settings' | 'adventure' | null;
/** Windows opened from the game menu: Esc and their close button lead back to it. */
const FROM_MENU = new Set<Overlay>(['settings', 'adventure']);
/** The menu on the list of tables and in the table room, before the adventure. */
type Front = 'menu' | 'settings' | null;

const NAV: { id: keyof typeof NAV_LABELS; key: string; icon: IconName }[] = [
  { id: 'sheet', key: 'C', icon: 'character' },
  { id: 'inventory', key: 'I', icon: 'inventory' },
  { id: 'party', key: 'P', icon: 'people' },
  { id: 'journal', key: 'J', icon: 'journal' },
  { id: 'map', key: 'M', icon: 'map' },
];

/** Nothing but the door until the browser is signed in to an account. */
const noTile = () => {};

export function App() {
  const acct = useAccount();
  if (acct.profile === undefined) return <div className="splash tavern" />;
  if (!acct.profile) return <SignInScreen onSession={acct.signIn} />;
  return <><Game acct={acct} profile={acct.profile} /><ConfirmHost /></>;
}

function Game({ acct, profile }: { acct: AccountState; profile: Profile }) {
  const t = useT();
  // A painted portrait that finished loading replaces the drawn bust everywhere at once.
  const [, portraitsLoaded] = useState(0);
  useEffect(() => onPortraitLoaded(() => portraitsLoaded((n) => n + 1)), []);
  const conn = useConnection();
  const [showProfile, setShowProfile] = useState(false);
  // Seats this browser had before accounts were moved to the account: say so once.
  useEffect(() => {
    for (const c of acct.claimed) conn.toast(t('Your seat at "{table}" now belongs to your account.', { table: c.title }), true);
  }, [acct.claimed]);
  const { state, send } = conn;
  // The server paces companion and monster turns; it needs to know how fast this player wants them.
  const battleSpeed = usePrefs().battleSpeed;
  const seated = !!state?.room;
  useEffect(() => { if (seated && conn.connected) send({ t: 'battle_speed', speed: battleSpeed }); }, [seated, conn.connected, battleSpeed, send]);
  // At a table a fight can start any moment: fetch the battle map now, while nothing is happening.
  const atTable = !!state;
  useEffect(() => { if (atTable) void loadMapView().catch(() => {}); }, [atTable]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The companion whose gear the inventory shows, instead of the selected hero. */
  const [gearOf, setGearOf] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  useEffect(() => { if (overlay !== 'inventory') setGearOf(null); }, [overlay]);
  const [targeting, setTargeting] = useState<Targeting>(null);
  const [travelTarget, setTravelTarget] = useState<Hex | null>(null);
  /** A move that would provoke opportunity attacks waits for a second click on the same tile. */
  const [risky, setRisky] = useState<{ x: number; y: number; path: { x: number; y: number }[]; ids: string[] } | null>(null);
  /** On a touch screen the first tap on a square or an enemy only plans the move or the blow; a second tap goes. */
  const [planned, setPlanned] = useState<{ x: number; y: number } | null>(null);
  const [hoverTile, setHoverTile] = useState<{ x: number; y: number } | null>(null);
  // The face pointed at in the initiative bar: its figure lights up on the board.
  const [initHover, setInitHover] = useState<string | null>(null);
  /** The owner's panel. It sits above everything, also above the list of tables; ?innkeeper opens it directly. */
  const [innkeeper, setInnkeeper] = useState(() => new URLSearchParams(location.search).has('innkeeper'));
  const closeInnkeeper = useCallback(() => {
    setInnkeeper(false);
    const url = new URL(location.href);
    if (url.searchParams.has('innkeeper')) { url.searchParams.delete('innkeeper'); history.replaceState(null, '', url); }
  }, []);
  const [front, setFront] = useState<Front>(null);
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const pregame = !state || state.phase === 'lobby' || !state.world;
  useEscMenu(front !== null, (open) => setFront(open ? 'menu' : (f) => (f === 'menu' ? null : 'menu')), !pregame || innkeeper || showProfile);
  useEffect(() => { if (!pregame) setFront(null); }, [pregame]);
  /** The entries every menu shares: the player's settings, account, the Innkeeper, credits and fullscreen. */
  const common = (open: (o: 'settings') => void, close: () => void): MenuEntry[][] => [
    [
      { id: 'settings', label: t('Settings'), icon: 'settings', onClick: () => open('settings') },
      { id: 'account', label: t('Your account'), icon: 'character', onClick: () => { close(); setShowProfile(true); } },
      ...(profile.account.role === 'innkeeper' ? [{ id: 'innkeeper', label: t('Innkeeper'), icon: 'innkeeper' as const, note: t('Run this server'), onClick: () => { close(); setInnkeeper(true); } }] : []),
    ],
    [
      ...(canFullscreen() ? [{ id: 'fullscreen', label: fullscreen ? t('Leave fullscreen') : t('Fullscreen'), icon: 'fullscreen' as const, onClick: () => { toggleFullscreen(); close(); } }] : []),
    ],
  ];
  useMusic(musicContext(state), state?.soundtrack, state?.world ? { weather: state.world.weather, night: timeOfDay(state.world.minutes) === 'night' } : undefined);
  useSfx(state);
  useNarrator(state);

  /** The shop shown in the trade window. */
  const [shopId, setShopId] = useState<string | null>(null);
  const shops = state?.shops ?? [];
  const shop = shops.find((s) => s.id === shopId) ?? shops[0] ?? null;
  const openTrade = useCallback((id?: string) => { if (id) setShopId(id); setOverlay('trade'); }, []);
  // When the Dungeon Master shows a merchant's wares, the window opens for everyone. Not on a reload, though.
  const offerSeen = useRef<number | null>(null);
  const offer = state ? state.tradeOffer : undefined;
  useEffect(() => {
    if (offer === undefined) { offerSeen.current = null; return; }
    const seq = offer?.seq ?? 0;
    if (offerSeen.current !== null && offer && seq !== offerSeen.current) openTrade(offer.shopId);
    offerSeen.current = seq;
  }, [offer?.seq, offer === undefined]);
  // The window closes when the party walks away from the merchant or a fight breaks out.
  useEffect(() => { if (!shops.length) setOverlay((o) => (o === 'trade' ? null : o)); }, [shops.length]);

  const [chatOpen, setChatOpen] = useState(false);
  /** The newest message from someone else that this player has had on screen. */
  const [chatSeen, setChatSeen] = useState(0);
  const newestChat = lastForeignChat(conn);
  const chatShown = chatOpen || state?.phase === 'lobby';
  useEffect(() => { if (chatShown || !state) setChatSeen(newestChat); }, [chatShown, newestChat, !state]);
  // A soft chime for a new message from someone else. What was already there when the table opened is not new.
  const chimed = useRef<number | null>(null);
  useEffect(() => {
    if (!state) { chimed.current = null; return; }
    if (chimed.current !== null && newestChat > chimed.current) uiSound('chat');
    chimed.current = newestChat;
  }, [newestChat, !state]);
  const unread = conn.chat.filter((m) => m.from !== playerId && m.id > chatSeen).length;

  const mine = useMemo(() => state?.characters.filter((c) => c.ownerId === playerId) ?? [], [state]);
  /** My heroes, plus those of players who are away: anyone at the table may act for them so a fight never stalls. */
  const playable = useMemo(
    () => state?.characters.filter((c) => c.ownerId === playerId || !state.players.find((p) => p.id === c.ownerId)?.connected) ?? [],
    [state],
  );
  const rawCombat = state?.phase === 'combat' ? state.combat : null;
  // A new fight first shows the story (and the picture the Dungeon Master painted for it) with a
  // "get ready" card; the battle map opens once this player presses To battle.
  const preparing = !!rawCombat?.ready?.waiting.includes(playerId);
  const combat = preparing ? null : rawCombat;
  const [fightEnd, endFight] = useFightEnd(state);
  // After a fight: the story column and the world panel arrive in steps, and the Dungeon Master's
  // first scene after the battle gets an "After the battle" divider.
  const [afterFight, setAfterFight] = useState<{ logId: number; arriving: boolean } | null>(null);
  const fightShown = useRef<number | null>(null);
  useEffect(() => {
    if (fightEnd && fightShown.current !== fightEnd.outcome.seq) {
      fightShown.current = fightEnd.outcome.seq;
      setAfterFight({ logId: fightEnd.frozen.log[fightEnd.frozen.log.length - 1]?.id ?? 0, arriving: false });
    }
    if (!fightEnd && fightShown.current !== null) {
      fightShown.current = null;
      setAfterFight((a) => a && { ...a, arriving: true });
      const timer = window.setTimeout(() => setAfterFight((a) => a && { ...a, arriving: false }), 1800);
      return () => window.clearTimeout(timer);
    }
  }, [fightEnd?.outcome.seq, !fightEnd]);
  useEffect(() => { if (combat) setAfterFight(null); }, [!!combat]);
  // Phones and tablets held upright show one pane at a time (MobileTabs). A fight opens on the battle and
  // its end goes back to the story; a pane that does not exist right now falls back to the main one.
  const fighting = !!combat || !!fightEnd;
  const [pane, setPane] = useState<Pane>('story');
  useEffect(() => setPane(fighting ? 'fight' : 'story'), [fighting]);
  const shownPane: Pane = fighting ? (pane === 'place' ? 'fight' : pane) : pane === 'fight' ? 'story' : pane;
  const logLength = state?.log.length ?? 0;
  const storySeen = useRef(logLength);
  useEffect(() => { if (shownPane === 'story') storySeen.current = logLength; }, [shownPane, logLength]);
  const activeId = combat?.order[combat.turnIndex]?.id ?? null;
  const turnChar = playable.find((c) => c.id === activeId) ?? null;
  const selected = state?.characters.find((c) => c.id === selectedId) ?? null;
  /** The hero the player's clicks and buttons control right now. */
  const actor: Character | null = combat ? turnChar : selected && playable.includes(selected) ? selected : null;

  // Follow the turn order: when one of my heroes is up, select them.
  useEffect(() => {
    if (turnChar) { setSelectedId(turnChar.id); setTargeting(null); }
  }, [turnChar?.id]);

  // Always keep a sensible selection.
  useEffect(() => {
    if (!state || state.phase === 'lobby') return;
    if (!selected) {
      const next = mine.find((c) => c.hp > 0 && !c.dead) ?? mine[0] ?? state.characters[0];
      if (next) setSelectedId(next.id);
    }
  }, [state, selected, mine]);

  // A planned move only holds while nothing else changes.
  useEffect(() => { setRisky(null); setPlanned(null); }, [state?.combat?.turnIndex, state?.combat?.movementLeft, state?.combat?.disengaged, actor?.id, targeting]);

  // A new level opens the level-up guide by itself, once, when nothing else is going on: never in a fight
  // or while a check waits to be rolled. Later the party panel and the character sheet open it.
  const guided = useRef(new Set<string>());
  const newLevel = mine.find((c) => c.levelNews?.length && !guided.current.has(`${c.id}:${c.level}`));
  useEffect(() => {
    if (!newLevel || fighting || overlay || state?.check) return;
    guided.current.add(`${newLevel.id}:${newLevel.level}`);
    setSelectedId(newLevel.id);
    setOverlay('levelup');
  }, [newLevel?.id, newLevel?.level, fighting, overlay, !!state?.check]);

  // Leaving a fight or the map drops whatever was being aimed or planned.
  useEffect(() => { if (!combat) setTargeting(null); else { setTravelTarget(null); setOverlay((o) => (o === 'map' ? null : o)); } }, [!!combat]);

  const targetAbility = targeting?.kind === 'ability' ? ABILITIES[targeting.abilityId] : null;
  const wantsAlly = targeting?.kind === 'item' || targetAbility?.target === 'ally';
  const wantsEnemy = targeting?.kind === 'attack' || targeting?.kind === 'offhand' || targetAbility?.target === 'enemy';

  const pickCharacter = useCallback(
    (c: Character) => {
      if (actor && targeting?.kind === 'ability' && targeting.item && targetAbility?.target === 'ally') {
        send({ t: 'use_item', characterId: actor.id, uid: targeting.item, targetId: c.id });
        setTargeting(null);
      } else if (actor && targeting?.kind === 'ability' && targetAbility?.target === 'ally') {
        send({ t: 'ability', characterId: actor.id, abilityId: targeting.abilityId, targetId: c.id, ...(targeting.level ? { level: targeting.level } : {}) });
        setTargeting(null);
      } else if (actor && targeting?.kind === 'item') {
        send({ t: 'use_item', characterId: actor.id, uid: targeting.uid, targetId: c.id });
        setTargeting(null);
      } else {
        setSelectedId(c.id);
      }
    },
    [actor, targeting, targetAbility, send],
  );

  const onTile = useCallback(
    (x: number, y: number, touch = false) => {
      if (!state || !combat) return;
      const monster = state.monsters.find((m) => m.alive && inFootprint(m, m.tiles, x, y));
      const hero = [...state.characters, ...(state.companions ?? [])].find((c) => !c.dead && c.x === x && c.y === y);
      // A finger has no hover to show the way or the foe first: the first tap plans, the same tap again acts.
      // Picking a hero needs no second tap.
      const again = planned && planned.x === x && planned.y === y;
      if (touch && actor && !again && (monster || !hero)) { setPlanned({ x, y }); return; }
      setPlanned(null);
      if (monster) {
        if (!actor) return conn.toast(t('Wait for your turn'));
        if (targeting?.kind === 'ability' && targeting.item && targetAbility?.target === 'enemy') send({ t: 'use_item', characterId: actor.id, uid: targeting.item, targetId: monster.id });
        else if (targeting?.kind === 'ability' && targetAbility?.target === 'enemy') send({ t: 'ability', characterId: actor.id, abilityId: targeting.abilityId, targetId: monster.id, ...(targeting.level ? { level: targeting.level } : {}) });
        else send({ t: targeting?.kind === 'offhand' ? 'offhand' : 'attack', characterId: actor.id, targetId: monster.id });
        setTargeting(null);
        return;
      }
      if (hero && (wantsAlly || hero.id !== actor?.id) && (wantsAlly || hero.hp > 0)) return pickCharacter(hero);
      if (!actor) return conn.toast(t('Wait for your turn'));
      setTargeting(null);
      tryMove(x, y);
    },
    [state, actor, combat, targeting, targetAbility, wantsAlly, pickCharacter, send, conn, risky, planned],
  );

  /** Move, but stop once first if the way leads out of an enemy's reach. */
  function tryMove(x: number, y: number) {
    if (!state || !combat || !actor) return;
    const path = pathTo(state, actor, combat.movementLeft, x, y);
    const foes = path ? provokersOf(state, actor, path) : [];
    if (foes.length && !(risky && risky.x === x && risky.y === y)) {
      setRisky({ x, y, path: path!, ids: foes.map((m) => m.id) });
      return;
    }
    setRisky(null);
    send({ t: 'move', characterId: actor.id, x, y });
  }

  // Keyboard: i inventory, c sheet, m map, j journal; in a fight WASD moves, Space ends the turn, digits fire action buttons.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') { if (e.key === 'Escape') el.blur(); return; }
      if (!state || state.phase === 'lobby' || innkeeper || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const toggles: Record<string, Overlay> = { i: 'inventory', c: 'sheet', p: 'party', m: 'map', j: 'journal' };
      if (k === 't' && state.shops.length) { setOverlay((o) => (o === 'trade' ? null : 'trade')); e.preventDefault(); return; }
      if (toggles[k] && !(k === 'm' && combat)) { setOverlay((o) => (o === toggles[k] ? null : toggles[k])); e.preventDefault(); return; }
      if (k === 'escape') {
        if (risky) setRisky(null); else if (targeting) setTargeting(null);
        else if (overlay) setOverlay(FROM_MENU.has(overlay) ? 'menu' : null);
        else if (travelTarget) setTravelTarget(null); else setOverlay('menu');
        return;
      }
      if (overlay || !combat) return;
      const dirs: Record<string, [number, number]> = { w: [0, -1], arrowup: [0, -1], s: [0, 1], arrowdown: [0, 1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
      if (dirs[k] && actor && !e.shiftKey) {
        e.preventDefault();
        const nx = actor.x + dirs[k][0], ny = actor.y + dirs[k][1];
        const occupied = state.monsters.some((m) => m.alive && inFootprint(m, m.tiles, nx, ny));
        if (tileWalkable(tileAt(state, nx, ny)) && !occupied) tryMove(nx, ny);
        return;
      }
      if ((k === ' ' || k === 'enter') && actor && !combat.reaction) { e.preventDefault(); send({ t: 'end_turn', characterId: actor.id }); return; }
      if (/^[0-9]$/.test(k)) document.querySelector<HTMLButtonElement>(`.actionbar button[data-hotkey="${k}"]:not([aria-disabled="true"])`)?.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, actor, combat, targeting, overlay, innkeeper, send, risky, travelTarget]);

  // Pointing at a square on your turn: the way there, what it costs, and who would strike as you go.
  const moveAhead = useMemo(() => {
    const at = hoverTile ?? planned;
    if (!at || !state || !combat || !actor || targeting || risky) return null;
    if (state.monsters.some((m) => m.alive && inFootprint(m, m.tiles, at.x, at.y))) return null;
    const path = pathTo(state, actor, combat.movementLeft, at.x, at.y);
    if (!path?.length) return null;
    const steps = path.reduce((n, p) => n + tileCost(tileAt(state, p.x, p.y)), 0);
    return {
      path: new Set(path.map((p) => key(p.x, p.y))), feet: steps * 5, left: Math.max(0, combat.movementLeft - steps) * 5,
      rough: path.some((p) => tileDifficult(tileAt(state, p.x, p.y))), foes: provokersOf(state, actor, path).map((m) => m.name),
    };
  }, [hoverTile, planned, state, combat, actor, targeting, risky]);
  const moveTip = moveAhead && hoverTile ? (
    <>
      <b>{t('{n} ft', { n: moveAhead.feet })}</b>
      <span className="muted">{t('{n} ft left after this', { n: moveAhead.left })}{moveAhead.rough ? ` · ${t('rough ground costs double')}` : ''}</span>
      {moveAhead.foes.length > 0 && <span className="risk">{t('Opportunity attack from {names}', { names: moveAhead.foes.join(', ') })}</span>}
    </>
  ) : null;

  const view: ViewOptions = useMemo(() => {
    const reach = state && combat && turnChar ? reachable(state, turnChar, combat.movementLeft) : new Set<string>();
    const targetIds = new Set<string>();
    if (state && wantsEnemy) for (const m of state.monsters) if (m.alive) targetIds.add(m.id);
    if (state && wantsAlly) for (const c of [...state.characters, ...(state.companions ?? [])]) if (!c.dead) targetIds.add(c.id);
    // In the dark, a monster is a shape until one of the player's heroes (or anyone's, for a spectator) can make it out.
    const unseenIds = new Set<string>();
    if (state && combat && state.light?.ambient !== 'bright') {
      const grid = lightLevels(state);
      const eyes = (mine.length ? mine : state.characters).filter((c) => !c.dead && c.hp > 0);
      for (const m of state.monsters) if (m.alive && !eyes.some((c) => heroSees(state, grid, c, m))) unseenIds.add(m.id);
    }
    const danger = new Set(risky?.path.map((p) => key(p.x, p.y)) ?? []);
    const warnIds = new Set(risky?.ids ?? []);
    const reaction = combat?.reaction ? { heroId: combat.reaction.heroId, monsterId: combat.reaction.monsterId } : null;
    const plannedPath = new Set<string>();
    const foe = planned && state ? state.monsters.some((m) => m.alive && inFootprint(m, m.tiles, planned.x, planned.y)) : false;
    if (planned && !foe && state && combat && actor) for (const p of pathTo(state, actor, combat.movementLeft, planned.x, planned.y) ?? []) plannedPath.add(key(p.x, p.y));
    return { selectedId, activeId, reach, targetIds, myIds: new Set(mine.map((c) => c.id)), unseenIds, danger, warnIds, reaction, planned, plannedPath, hoverPath: moveAhead?.path, hoverRisk: !!moveAhead?.foes.length, highlightId: initHover };
  }, [state, combat, turnChar, selectedId, activeId, wantsEnemy, wantsAlly, mine, risky, planned, actor, moveAhead, initHover]);

  const inn = <>
    {innkeeper && <Suspense fallback={null}><Innkeeper account={profile.account} onClose={closeInnkeeper} /></Suspense>}
    {showProfile && <ProfileWindow profile={profile} onClose={() => setShowProfile(false)} onChanged={() => void acct.refresh()} />}
  </>;
  const me = { account: profile.account, onProfile: () => setShowProfile(true), onSignOut: acct.signOut };
  const closeFront = () => setFront(null);
  const frontLayer = <>
    {front === 'menu' && (
      <GameMenu title={state ? state.table.title : t('Hearthforge')} onClose={closeFront} groups={[
        [{ id: 'resume', label: state ? t('Back to the table') : t('Back to the tables'), icon: 'resume', onClick: closeFront }],
        ...common((o) => setFront(o), closeFront),
        state
          ? [{ id: 'leave', label: t('Leave the table'), icon: 'leave', note: t('Your seat and your heroes stay yours'), onClick: () => { closeFront(); conn.leave(); } }]
          : [{ id: 'signout', label: t('Sign out'), icon: 'leave', onClick: () => { closeFront(); acct.signOut(); } }],
      ]} />
    )}
    {front === 'settings' && <Settings onClose={() => setFront('menu')} />}
  </>;
  const onMenu = () => setFront((f) => (f ? null : 'menu'));
  if (!state) return <><LobbyScreen conn={conn} me={me} onInnkeeper={() => setInnkeeper(true)} onMenu={onMenu} />{frontLayer}{inn}<Toasts conn={conn} /></>;
  if (state.phase === 'lobby' || !state.world) return <><PartySetup state={state} conn={conn} onMenu={onMenu} />{frontLayer}{inn}<Toasts conn={conn} /></>;

  // What pointing at a monster would show the odds of: the spell being aimed, else the weapon.
  const aimWeapon = actor ? weaponAttack(actor, actor.equipment.mainHand ? itemDef(state.items, actor.equipment.mainHand.defId) : null).name : '';
  const aim = !actor || state.odds?.heroId !== actor.id || targeting?.kind === 'offhand' || targeting?.kind === 'item' || (targetAbility && targetAbility.target !== 'enemy') ? null
    : targetAbility ? { abilityId: targetAbility.id, label: t(targetAbility.name) }
    : { abilityId: null, label: t(aimWeapon) };

  let hint: string;
  const plannedFoe = planned && state ? state.monsters.find((m) => m.alive && inFootprint(m, m.tiles, planned.x, planned.y)) : undefined;
  if (planned && !risky) hint = plannedFoe ? t('Tap {name} again to go ahead.', { name: plannedFoe.name })
    : [t('Tap the same square again to move there.'), moveAhead ? t('{n} ft, {m} ft left after this.', { n: moveAhead.feet, m: moveAhead.left }) : '', moveAhead?.foes.length ? t('Opportunity attack from {names}', { names: moveAhead.foes.join(', ') }) : ''].filter(Boolean).join(' ');
  else if (targeting?.kind === 'offhand') hint = t('Off-hand attack: click an enemy next to you. Esc to cancel.');
  else if (targeting?.kind === 'attack') hint = t('Attack: click an enemy. Esc to cancel.');
  else if (targetAbility) hint = `${t(targetAbility.name)}: ${targetAbility.target === 'ally' ? t('click a hero on the map or in the party panel. Esc to cancel.') : t('click an enemy. Esc to cancel.')}`;
  else if (targeting?.kind === 'item') hint = t('Potion: click the hero who should drink it. Esc to cancel.');
  else if (risky && state) hint = t('Leaving the reach of {names} invites an opportunity attack. Click the same square again to go anyway, or Disengage first.', { names: risky.ids.map((id) => state.monsters.find((m) => m.id === id)?.name ?? '?').join(', ') });
  else if (combat && turnChar) hint = `${turnChar.ownerId === playerId ? t("{name}'s turn", { name: turnChar.name }) : t("{name}'s turn. Their player is away, so anyone may act for them.", { name: turnChar.name })}`;
  else if (combat) hint = t('Waiting for {name}…', { name: [...state.characters, ...(state.companions ?? [])].find((c) => c.id === activeId)?.name ?? state.monsters.find((m) => m.id === activeId)?.name ?? t('the Dungeon Master') });
  else hint = '';

  const focus = selected ?? mine[0] ?? state.characters[0];
  const newAdventure = () => { void ask(t('Abandon this adventure and return to the party screen?'), { danger: true, ok: t('New adventure') }).then((yes) => { if (yes) { setOverlay(null); send({ t: 'reset' }); } }); };
  const travel = { world: state.world, state, conn, target: travelTarget, setTarget: setTravelTarget };

  return (
    <EntityProvider state={state}>
      <div className={combat ? 'game fighting battle' : afterFight?.arriving ? 'game explore after-fight' : fightEnd ? 'game battle' : 'game explore'} data-pane={shownPane} data-battle={fighting ? '' : undefined}>
        {!combat && !fightEnd && <SceneBackdrop state={state} />}
        <header className="topbar">
          <Wordmark />
          <button className="link table-name" onClick={() => setOverlay('table')} title={t('Who sits at this table')}>{state.table.title}</button>
          <span className={conn.connected ? 'dot ok' : 'dot'} title={conn.connected ? t('Connected') : t('Reconnecting…')} />
          {state.players.length > 1 && (
            <button className="presence" onClick={() => setOverlay('table')} title={t('Who sits at this table')}>
              {state.players.map((p) => (
                <span key={p.id} className={p.connected ? 'who here' : 'who'} title={p.connected ? t('At the table') : t('Away')}>{p.name}</span>
              ))}
            </button>
          )}
          <TestBadge state={state} onClick={() => setOverlay((o) => (o === 'test' ? null : 'test'))} />
          <span className="spacer" />
          {state.table.maxPlayers > 1 && (
            <button className={unread ? 'link chat-toggle unread' : 'link chat-toggle'} onClick={() => setChatOpen((o) => !o)} title={t('Talk to the other players, out of character')}>
              <span className="ct-icon"><Icon name="table" size={18} /></span><span className="ct-label">{t('Table talk')}</span>{unread > 0 && <span className="badge">{unread}</span>}
            </button>
          )}
          <nav className="nav" aria-label={t('Windows')}>
            {NAV.map((n) => (
              <button key={n.id} type="button" className={overlay === n.id ? 'nav-btn on' : 'nav-btn'} aria-pressed={overlay === n.id} disabled={n.id === 'map' && !!combat}
                title={n.id === 'map' && combat ? t('The map is put away during a fight.') : undefined}
                onClick={() => setOverlay((o) => (o === n.id ? null : n.id))}>
                <Icon name={n.icon} size={18} /><span>{t(NAV_LABELS[n.id])}</span><Kbd>{n.key}</Kbd>
              </button>
            ))}
          </nav>
          <MusicControl />
          <MenuButton on={overlay === 'menu' || FROM_MENU.has(overlay)} onClick={() => setOverlay((o) => (o === 'menu' ? null : 'menu'))} />
        </header>
        <Guard where="party panel"><PartyPanel
          state={state}
          selectedId={selectedId}
          activeId={activeId}
          targeting={!!wantsAlly}
          onPick={pickCharacter}
          onGive={(fromId, from, to) => send({ t: 'give', characterId: fromId, from, toCharacterId: to.id })}
          onSheet={(c) => { setSelectedId(c.id); setOverlay('sheet'); }}
          onLevelUp={(c) => { setSelectedId(c.id); setOverlay('levelup'); }}
          onCompanion={(c) => { setGearOf(c.id); setOverlay('inventory'); }}
        /></Guard>
        {combat || fightEnd ? (
          <>
            {/* One battle map from the first blow to the closing screen: it stays a moment after the
                last blow, under the victory or defeat screen, and still plays that blow. */}
            <main className={combat ? 'stage' : fightEnd!.leaving ? 'stage fight-over leaving' : 'stage fight-over'}>
              <TurnBar state={combat ? state : fightEnd!.frozen} unseen={view.unseenIds} onHover={combat ? setInitHover : undefined} />
              <Suspense fallback={<div className="map" />}>
                <Guard where="battle map"><MapView state={combat ? state : fightEnd!.frozen} view={view} onTile={combat ? onTile : noTile} onMoved={conn.onMoved} aim={combat ? aim : null} onHoverTile={setHoverTile} moveTip={moveTip} /></Guard>
              </Suspense>
              {combat ? (
                <>
                  <SurpriseBanner state={state} />
                  <TurnCallout state={state} actor={actor} />
                  <ReactionPrompt state={state} playable={playable} conn={conn} />
                  <ActionBar state={state} actor={actor} hero={actor ?? (selected && playable.includes(selected) ? selected : null)} targeting={targeting} setTargeting={setTargeting} conn={conn} hint={hint}
                    prompt={!!(planned || targeting || risky)} onCancel={() => { setPlanned(null); setRisky(null); setTargeting(null); }} />
                </>
              ) : (
                <FightEndBanner end={fightEnd!} onContinue={endFight} writing={state.dmBusy} />
              )}
            </main>
            <Guard where="story"><StoryFeed state={state} conn={conn} compact battle={(combat ? state : fightEnd!.frozen).combat} /></Guard>
          </>
        ) : (
          <>
            <main className="stage">
              {state.phase === 'defeat' && (
                <div className="banner defeat">
                  <b>{t('Your party has fallen.')}</b>
                  {state.hostId === playerId
                    ? <button onClick={() => send({ t: 'reset' })}>{t('New adventure')}</button>
                    : <span className="muted">{t('The host can start a new adventure.')}</span>}
                </div>
              )}
              <Guard where="story"><StoryFeed state={state} conn={conn} afterFight={afterFight?.logId} /></Guard>
            </main>
            <Guard where="place map"><WorldPanel {...travel} onExpand={() => setOverlay('map')} onJournal={() => setOverlay('journal')} onTrade={openTrade} /></Guard>
          </>
        )}
        {overlay === 'test' && state.testMode && <TestToolbox state={state} conn={conn} host={state.hostId === playerId} onClose={() => setOverlay(null)} />}
        {overlay === 'trade' && focus && shop && <Trade state={state} shop={shop} character={focus} mine={playable.includes(focus)} conn={conn} onSelect={setSelectedId} onShop={setShopId} onClose={() => setOverlay(null)} />}
        {overlay === 'inventory' && focus && <Inventory state={state} character={(state.companions ?? []).find((c) => c.id === gearOf) ?? focus} conn={conn}
          onSelect={(id) => { if ((state.companions ?? []).some((c) => c.id === id)) setGearOf(id); else { setGearOf(null); setSelectedId(id); } }}
          onClose={() => { setOverlay(null); setGearOf(null); }} />}
        {overlay === 'sheet' && focus && <CharacterSheet state={state} character={focus} onSelect={setSelectedId} onClose={() => setOverlay(null)} mine={focus.ownerId === playerId} onLevelUp={() => setOverlay('levelup')}
          onCast={focus.ownerId === playerId ? (abilityId, targetId, level) => send({ t: 'ability', characterId: focus.id, abilityId, ...(targetId ? { targetId } : {}), ...(level ? { level } : {}) }) : undefined} />}
        {overlay === 'levelup' && focus && focus.ownerId === playerId && levelUpWaiting(focus) && <LevelUp key={focus.id} character={focus} items={state.items} conn={conn} onClose={() => setOverlay(null)} />}
        {overlay === 'party' && <PartyOverview state={state} activeId={activeId} onClose={() => setOverlay(null)}
          onSheet={(c) => { setSelectedId(c.id); setOverlay('sheet'); }} onCompanion={(c) => { setGearOf(c.id); setOverlay('inventory'); }} />}
        {overlay === 'journal' && <Journal state={state} onClose={() => setOverlay(null)} onShowMap={combat ? undefined : (hex) => { setTravelTarget(sameHex(hex, state.world!.party) ? null : hex); setOverlay('map'); }} />}
        {overlay === 'menu' && (
          <GameMenu title={state.table.title} onClose={() => setOverlay(null)} groups={[
            [
              { id: 'resume', label: t('Resume'), icon: 'resume', onClick: () => setOverlay(null) },
              { id: 'adventure', label: t('The adventure'), icon: 'quest', note: state.hostId === playerId ? t('Story style, challenge, content, language') : t('How the host set up the story'), onClick: () => setOverlay('adventure') },
              ...(state.table.maxPlayers > 1 ? [{ id: 'table', label: t('Party and invites'), icon: 'table' as const, onClick: () => setOverlay('table') }] : []),
            ],
            ...common((o) => setOverlay(o), () => setOverlay(null)),
            [
              { id: 'leave', label: t('Leave the table'), icon: 'leave', note: t('Your seat and your heroes stay yours'), onClick: () => { setOverlay(null); conn.leave(); } },
              ...(state.hostId === playerId ? [{ id: 'new', label: t('New adventure'), icon: 'restart' as const, danger: true, note: t('Ends this story for everyone'), onClick: newAdventure }] : []),
            ],
          ]} />
        )}
        {overlay === 'settings' && <Settings onClose={() => setOverlay('menu')} />}
        {overlay === 'adventure' && <AdventureWindow state={state} conn={conn} onClose={() => setOverlay('menu')} />}
        {overlay === 'table' && (
          <Window title={state.table.title} icon="table" size="small" className="table-sheet" onClose={() => setOverlay(null)}>
            <Players state={state} conn={conn} />
            <p className="muted small">{t('A player who is away keeps their seat and their heroes. Until they are back, anyone may play their heroes in a fight, and the Dungeon Master keeps them in the background of the story.')}</p>
            <Invite state={state} conn={conn} />
            <div className="row">
              <button onClick={() => { setOverlay(null); conn.leave(); }} title={t('Your seat and your heroes stay yours. Come back from the list of tables.')}>{t('Back to the tables')}</button>
            </div>
          </Window>
        )}
        {chatOpen && state.table.maxPlayers > 1 && <ChatWindow state={state} conn={conn} onClose={() => setChatOpen(false)} />}
        {overlay === 'map' && !combat && <MapOverlay {...travel} onClose={() => setOverlay(null)} />}
        <MobileTabs pane={shownPane} fighting={fighting} storyNew={logLength > storySeen.current} onPane={setPane} />
        {inn}
        <DiceTray state={state} />
        <CheckRoll state={state} playerId={playerId} send={send} />
        <BattleReady state={state} playerId={playerId} onReady={() => send({ t: 'battle_ready' })} />
        <Toasts conn={conn} />
      </div>
    </EntityProvider>
  );
}

function Toasts({ conn }: { conn: ReturnType<typeof useConnection> }) {
  const t = useT();
  const update = conn.updateReady && (
    <div className="toast update" role="alert">
      {t('Update ready')}
      <button className="primary" onClick={conn.reload}>{t('Reload')}</button>
    </div>
  );
  // Messages about the table itself arrive in English; the game's own are already in the story language.
  return (
    <div className="toasts">
      {update}
      <CreditNote credit={conn.credit} />
      {conn.toasts.map((x) => <div key={x.id} className={x.notice ? 'toast notice' : 'toast'} role={x.notice ? 'alert' : undefined}>{x.notice && <b>{t('The innkeeper says')}</b>}{t(x.text)}</div>)}
    </div>
  );
}

/**
 * The early warning when a player's AI credit runs low, and the clear stop when it is used up. It stays until the
 * player closes it, and comes back when the state changes.
 */
function CreditNote({ credit }: { credit: CreditView | null }) {
  const t = useT();
  const state = credit?.out ? 'out' : credit?.low ? 'low' : null;
  const [closed, setClosed] = useState<string | null>(null);
  if (!credit || !state || closed === state) return null;
  return (
    <div className={`toast credit-note is-${state}`} role="alert">
      <b>{t('AI credit')}</b>
      <span>{state === 'out' ? t(OUT_OF_CREDIT) : t('Your AI credit is running low: {left} left. Ask the innkeeper to top it up before it runs out.', { left: fmtAmount(credit.balance, credit.currency) })}</span>
      <button type="button" className="link" onClick={() => setClosed(state)}>{t('OK')}</button>
    </div>
  );
}
