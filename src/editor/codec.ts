import { t } from '../i18n';
import { DEFAULT_CHASM_MAX_ZOOM } from '../engine/simulation';
import { SANDBOX_CHAPTER } from '../levels/chapters';
import { LEVELS } from '../levels/levels';
import type { HintText, LevelDef, Wall, Zone } from '../types';

/*
  Shareable levels: LevelDef <-> `#level=<base64url of compact JSON>`.

  - Links are untrusted input: decoding rebuilds every field and never copies one through.
  - Entity ids are not stored, they are numbered again, so they are always unique.
  - The level id comes from the content. A shared level can therefore never write over a
    campaign record, and two different layouts never share a ghost.
*/

type WallDef = LevelDef['walls'][number];
type SlingshotDef = NonNullable<LevelDef['slingshots']>[number];
type SentinelDef = NonNullable<LevelDef['sentinels']>[number];
type SwitchDef = NonNullable<LevelDef['switches']>[number];
type AnchorDef = NonNullable<LevelDef['anchors']>[number];

/** Bounds shared by the decoder and the editor's fields. */
export const LIMITS = {
  coord: 1e6,
  /** Smallest width, height or radius, in world units. */
  size: 1e-4,
  zoomMin: 0.02,
  zoomMax: 4096,
  shatterMin: 1,
  shatterMax: 1e5,
  chargeMin: 0.1,
  chargeMax: 60,
  boostMin: 1,
  boostMax: 10,
  chasmMin: 0.2,
  chasmMax: 20,
  nameLength: 40,
  lockLength: 16,
  textLength: 120,
  /** Per list. */
  entities: 1500,
  /** Characters accepted in a link. */
  payload: 400_000,
} as const;

const VERSION = 1;
const WEB_URL = 'https://parallax.guessitgame.me/';
/** Where the game's own address makes a good link. */
const SHARE_HOSTS = ['parallax.guessitgame.me', 'climbby.github.io'];
const WALL_KINDS: Wall['kind'][] = ['solid', 'crystal', 'door', 'spike'];
const ZONE_KINDS: Zone['kind'][] = ['inverted', 'macro_fog', 'chasm'];
/** These end up inside level codes, so they never change with the language; see levelText(). */
const DEFAULT_NAME = 'Nível sem nome';
const DEFAULT_SUBTITLE = 'Nível da comunidade';
const DEFAULT_PAR_ACTIONS = 30;
const DEFAULT_PAR_TIME = 60;

// ---------------------------------------------------------------- Values

/** Six decimals: still exact on the snap grid deep inside a micro-chamber. */
const round = (v: number): number => Math.round(v * 1e6) / 1e6 || 0;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Null unless it is a finite number, so callers can reject the whole entity. */
function within(v: unknown, lo: number, hi: number): number | null {
  return isFiniteNumber(v) ? round(Math.min(hi, Math.max(lo, v))) : null;
}

const coord = (v: unknown): number | null => within(v, -LIMITS.coord, LIMITS.coord);
const size = (v: unknown): number | null => (isFiniteNumber(v) && v > 0 ? within(v, LIMITS.size, LIMITS.coord) : null);
const zoom = (v: unknown): number | null =>
  isFiniteNumber(v) && v > 0 ? within(v, LIMITS.zoomMin, LIMITS.zoomMax) : null;

/** Drops control and direction-override characters, trims, and caps the length. */
export function cleanText(v: unknown, maxLength: number, keepLines = false): string {
  if (typeof v !== 'string') return '';
  const text = v
    .replace(/\r\n?/g, '\n')
    // Invisible characters, except line breaks and the joiner inside emoji.
    .replace(/(?![\n\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\n/g, keepLines ? '\n' : ' ')
    .trim();
  // By code point, so an emoji is never cut in half.
  return Array.from(text).slice(0, maxLength).join('').trim();
}

/** Omits trailing defaults, which keeps links short. */
function trimmed(values: (number | string | undefined)[]): (number | string)[] {
  let end = values.length;
  while (end > 0 && (values[end - 1] === undefined || values[end - 1] === '' || values[end - 1] === 0)) end--;
  return values.slice(0, end).map((v) => (typeof v === 'number' ? round(v) : (v ?? 0)));
}

/** Parses a list, dropping broken entries. Null when it is not a list at all. */
function list<T>(raw: unknown, parse: (entry: unknown[], index: number) => T | null): T[] | null {
  if (!Array.isArray(raw)) return null;
  const items: T[] = [];
  for (const entry of raw.slice(0, LIMITS.entities)) {
    const item = Array.isArray(entry) ? parse(entry, items.length + 1) : null;
    if (item) items.push(item);
  }
  return items;
}

function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) + i;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

// ---------------------------------------------------------------- Bytes

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 4096) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Accepts `#level=x`, `?level=x`, a full URL holding either, or `x` alone. */
function extractPayload(input: string): string | null {
  const text = input.trim();
  const match = /(?:^|[#?&])level=([^&#\s]*)/.exec(text);
  let payload = match ? match[1] : text.replace(/^[#?]/, '');
  try {
    payload = decodeURIComponent(payload);
  } catch {
    return null;
  }
  payload = payload.replace(/=+$/, '');
  return /^[A-Za-z0-9_-]+$/.test(payload) ? payload : null;
}

// ---------------------------------------------------------------- Compact form

function pack(level: LevelDef): Record<string, unknown> {
  const { start, portal } = level;
  const data: Record<string, unknown> = {
    v: VERSION,
    n: level.name,
    u: level.subtitle === DEFAULT_SUBTITLE ? undefined : level.subtitle,
    z: [round(level.minZoom), round(level.maxZoom)],
    s: [round(start.x), round(start.y), round(start.zoom)],
    p: [portal.x, portal.y, portal.radius, portal.targetZoomMin, portal.targetZoomMax].map(round),
    r:
      level.parActions === DEFAULT_PAR_ACTIONS && level.parTime === DEFAULT_PAR_TIME
        ? undefined
        : [round(level.parActions), round(level.parTime)],
    w: level.walls.map((w) =>
      trimmed([
        WALL_KINDS.indexOf(w.kind),
        w.x,
        w.y,
        w.w,
        w.h,
        w.kind === 'crystal' ? w.shatterSpeed : w.kind === 'door' ? w.lockId : undefined,
        w.label,
      ]),
    ),
  };
  const add = <T>(key: string, items: T[] | undefined, row: (item: T) => (number | string | undefined)[]): void => {
    if (items?.length) data[key] = items.map((item) => trimmed(row(item)));
  };
  add('g', level.slingshots, (i) => [i.x, i.y, i.radius, i.boostMultiplier]);
  add('e', level.sentinels, (i) => [i.x, i.y, i.radius, i.chargeTime]);
  add('k', level.switches, (i) => [i.x, i.y, i.radius, i.lockId, i.minZoomHint]);
  add('a', level.anchors, (i) => [i.x, i.y, i.radius, i.pullRadius]);
  add('o', level.zones, (i) => [
    ZONE_KINDS.indexOf(i.kind),
    i.x,
    i.y,
    i.w,
    i.h,
    i.kind === 'chasm' ? (i.chasmMaxZoom ?? DEFAULT_CHASM_MAX_ZOOM) : i.fogMaxZoom,
  ]);
  add('h', level.hints, (i) => [i.x, i.y, i.text, i.size, i.minZoom, i.maxZoom]);
  return data;
}

function unpackWall(e: unknown[], n: number): WallDef | null {
  const kind = WALL_KINDS[e[0] as number];
  const x = coord(e[1]);
  const y = coord(e[2]);
  const w = size(e[3]);
  const h = size(e[4]);
  if (!kind || x === null || y === null || w === null || h === null) return null;
  const wall: WallDef = { id: `parede-${n}`, x, y, w, h, kind };
  if (kind === 'crystal') wall.shatterSpeed = within(e[5], LIMITS.shatterMin, LIMITS.shatterMax) ?? 220;
  if (kind === 'door') wall.lockId = cleanText(e[5], LIMITS.lockLength) || 'a';
  const label = cleanText(e[6], LIMITS.textLength);
  if (label) wall.label = label;
  return wall;
}

function unpackSlingshot(e: unknown[], n: number): SlingshotDef | null {
  const x = coord(e[0]);
  const y = coord(e[1]);
  const radius = size(e[2]);
  if (x === null || y === null || radius === null) return null;
  const boostMultiplier = within(e[3], LIMITS.boostMin, LIMITS.boostMax) ?? 2;
  return { id: `fisga-${n}`, x, y, radius, boostMultiplier };
}

function unpackSentinel(e: unknown[], n: number): SentinelDef | null {
  const x = coord(e[0]);
  const y = coord(e[1]);
  const radius = size(e[2]);
  if (x === null || y === null || radius === null) return null;
  return { id: `olho-${n}`, x, y, radius, chargeTime: within(e[3], LIMITS.chargeMin, LIMITS.chargeMax) ?? 3 };
}

function unpackSwitch(e: unknown[], n: number): SwitchDef | null {
  const x = coord(e[0]);
  const y = coord(e[1]);
  const radius = size(e[2]);
  if (x === null || y === null || radius === null) return null;
  const item: SwitchDef = { id: `fecho-${n}`, x, y, radius, lockId: cleanText(e[3], LIMITS.lockLength) || 'a' };
  const hint = zoom(e[4]);
  if (hint !== null) item.minZoomHint = hint;
  return item;
}

function unpackAnchor(e: unknown[], n: number): AnchorDef | null {
  const x = coord(e[0]);
  const y = coord(e[1]);
  const radius = size(e[2]);
  if (x === null || y === null || radius === null) return null;
  return { id: `ancora-${n}`, x, y, radius, pullRadius: size(e[3]) ?? round(radius * 9) };
}

function unpackZone(e: unknown[], n: number): Zone | null {
  const kind = ZONE_KINDS[e[0] as number];
  const x = coord(e[1]);
  const y = coord(e[2]);
  const w = size(e[3]);
  const h = size(e[4]);
  if (!kind || x === null || y === null || w === null || h === null) return null;
  const zone: Zone = { id: `zona-${n}`, x, y, w, h, kind };
  const fog = kind === 'macro_fog' ? zoom(e[5]) : null;
  if (fog !== null) zone.fogMaxZoom = fog;
  if (kind === 'chasm') {
    zone.chasmMaxZoom = within(e[5], LIMITS.chasmMin, LIMITS.chasmMax) ?? DEFAULT_CHASM_MAX_ZOOM;
  }
  return zone;
}

function unpackHint(e: unknown[]): HintText | null {
  const x = coord(e[0]);
  const y = coord(e[1]);
  const text = cleanText(e[2], LIMITS.textLength, true);
  if (x === null || y === null || !text) return null;
  const hint: HintText = { x, y, text };
  const height = size(e[3]);
  const min = zoom(e[4]);
  const max = zoom(e[5]);
  if (height !== null) hint.size = height;
  if (min !== null) hint.minZoom = min;
  if (max !== null) hint.maxZoom = max;
  return hint;
}

function unpack(raw: unknown): LevelDef | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const d = raw as Record<string, unknown>;
  if (d.v !== VERSION || !Array.isArray(d.z) || !Array.isArray(d.s) || !Array.isArray(d.p)) return null;

  const zoomA = zoom(d.z[0]);
  const zoomB = zoom(d.z[1]);
  const startX = coord(d.s[0]);
  const startY = coord(d.s[1]);
  const startZoom = zoom(d.s[2]);
  const portalX = coord(d.p[0]);
  const portalY = coord(d.p[1]);
  const radius = size(d.p[2]);
  const bandA = zoom(d.p[3]);
  const bandB = zoom(d.p[4]);
  const walls = list(d.w, unpackWall);
  if (zoomA === null || zoomB === null || startX === null || startY === null || startZoom === null) return null;
  if (portalX === null || portalY === null || radius === null || bandA === null || bandB === null) return null;
  if (!walls) return null;

  let targetZoomMin = Math.min(bandA, bandB);
  let targetZoomMax = Math.max(bandA, bandB);
  if (targetZoomMin === targetZoomMax) {
    // No player could hold one exact zoom, so open the band a little on both sides.
    targetZoomMin = round(Math.max(LIMITS.zoomMin, targetZoomMin / 1.2));
    targetZoomMax = round(Math.min(LIMITS.zoomMax, targetZoomMax * 1.2));
  }
  const par = Array.isArray(d.r) ? d.r : [];
  const level: LevelDef = {
    id: '',
    // Outside the campaign: finishing it goes back to the map instead of to a "next" level.
    chapter: SANDBOX_CHAPTER,
    indexInChapter: 1,
    name: cleanText(d.n, LIMITS.nameLength) || DEFAULT_NAME,
    subtitle: cleanText(d.u, LIMITS.textLength) || DEFAULT_SUBTITLE,
    start: { x: startX, y: startY, zoom: startZoom },
    // The range always reaches the start and the portal, or the level could not be finished.
    minZoom: Math.min(zoomA, zoomB, startZoom, targetZoomMin),
    maxZoom: Math.max(zoomA, zoomB, startZoom, targetZoomMax),
    parActions: Math.round(within(par[0], 1, 9999) ?? DEFAULT_PAR_ACTIONS),
    parTime: within(par[1], 1, 3600) ?? DEFAULT_PAR_TIME,
    walls,
    slingshots: list(d.g, unpackSlingshot) ?? [],
    sentinels: list(d.e, unpackSentinel) ?? [],
    switches: list(d.k, unpackSwitch) ?? [],
    anchors: list(d.a, unpackAnchor) ?? [],
    zones: list(d.o, unpackZone) ?? [],
    portal: { x: portalX, y: portalY, radius, targetZoomMin, targetZoomMax },
    hints: list(d.h, unpackHint) ?? [],
    // The sandbox's node, so leaving for the map lands on something.
    overworldPos: { ...(LEVELS.find((l) => l.chapter === SANDBOX_CHAPTER)?.overworldPos ?? { x: 0, y: 0 }) },
  };
  level.id = `custom-${hash(JSON.stringify({ ...pack(level), n: '', u: '' }))}`;
  return level;
}

// ---------------------------------------------------------------- Public

/** The payload only; put `#level=` in front of it, or use buildShareUrl. */
export function encodeLevelToHash(level: LevelDef): string {
  return toBase64Url(JSON.stringify(pack(level)));
}

export function decodeLevelFromHash(hashOrString: string): LevelDef | null {
  if (typeof hashOrString !== 'string' || hashOrString.length > LIMITS.payload) return null;
  const payload = extractPayload(hashOrString);
  if (!payload) return null;
  try {
    return unpack(JSON.parse(fromBase64Url(payload)));
  } catch {
    return null;
  }
}

/** A level's name or subtitle as shown: defaults in the current language, the author's words as they are. */
export function levelText(text: string): string {
  if (text === DEFAULT_NAME) return t('untitledLevel');
  if (text === DEFAULT_SUBTITLE) return t('communityLevel');
  return text;
}

/** A clean copy of any level, exactly as someone opening its link would get it. */
export function normalizeLevel(level: LevelDef): LevelDef {
  return unpack(pack(level)) ?? createBlankCustomLevel();
}

export function createBlankCustomLevel(): LevelDef {
  // Everything sits on the 16-unit grid the editor snaps to at zoom 1.
  const T = 32;
  const W = 1280;
  const H = 640;
  const blank = unpack({
    v: VERSION,
    n: t('blankLevelName'),
    z: [0.5, 80],
    s: [160, 320, 1],
    p: [1088, 320, 64, 0.8, 1.6],
    w: [
      [0, -T, -T, W + 2 * T, T],
      [0, -T, H, W + 2 * T, T],
      [0, -T, 0, T, H],
      [0, W, 0, T, H],
    ],
  });
  if (!blank) throw new Error('The blank level is invalid');
  return blank;
}

export function buildShareUrl(level: LevelDef): string {
  // Elsewhere (the desktop app, an itch.io embed, a local server) the page's own address is no
  // good to share, so links point at the web version.
  const { hostname, origin, pathname } = window.location;
  const base = SHARE_HOSTS.includes(hostname) ? origin + pathname : WEB_URL;
  return base + '#level=' + encodeLevelToHash(level);
}
