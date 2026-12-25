/*
  Client for the community levels API. The server is worker/src/index.ts.

  - There are no accounts: a random token kept on this device proves who liked, cleared or
    published a level. Losing it means losing control of the levels published with it.
  - Every function rejects with an ApiError whose message is ready to show to the player.
  - Responses are rebuilt field by field. Names come from strangers: show them as text only.
*/
import { cleanText } from '../editor/codec';
import { t } from '../i18n';

export type SortMode = 'popular' | 'newest' | 'hardest' | 'easiest';

export interface CommunityLevelSummary {
  id: string;
  /** Payload for decodeLevelFromHash. */
  code: string;
  name: string;
  author: string;
  tags: string[];
  plays: number;
  clears: number;
  /** 0 to 1. */
  clearRate: number;
  likes: number;
  /** Seconds. */
  wrTime: number | null;
  wrActions: number | null;
  wrHolder: string | null;
  /** Milliseconds since 1970. */
  createdAt: number;
  likedByMe: boolean;
  isMine: boolean;
}

export interface LeaderboardEntry {
  playerName: string;
  /** Seconds. */
  time: number;
  actions: number;
  /** Milliseconds since 1970. */
  updatedAt: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 when the server was never reached. */
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const SITE_HOST = 'parallax.guessitgame.me';
export const SITE_URL = `https://${SITE_HOST}/`;
export const API_BASE = window.location.hostname === SITE_HOST ? '/api' : `${SITE_URL}api`;

/** The server's own limits. */
export const PLAYER_NAME_LENGTH = 24;
const MAX_CODE_LENGTH = 32_000;

const TIMEOUT_MS = 12_000;
const TOKEN_KEY = 'parallax.playerToken';
const NAME_KEY = 'parallax.playerName';
/** Stored by the server, so it is the same in every language; see playerLabel(). */
const ANONYMOUS = 'Anónimo';

// ---------------------------------------------------------------- Identity

/** Keeps the identity steady for the session when storage is blocked. */
const memory = new Map<string, string>();

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? '';
  } catch {
    return memory.get(key) ?? '';
  }
}

function writeStored(key: string, value: string): void {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // The copy in memory lasts until the page closes.
  }
}

export function getPlayerToken(): string {
  const stored = readStored(TOKEN_KEY);
  if (/^[0-9a-f]{32}$/.test(stored)) return stored;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  writeStored(TOKEN_KEY, token);
  return token;
}

/** Empty until the player picks one. */
export function getPlayerName(): string {
  return cleanText(readStored(NAME_KEY), PLAYER_NAME_LENGTH);
}

export function setPlayerName(name: string): void {
  writeStored(NAME_KEY, cleanText(name, PLAYER_NAME_LENGTH));
}

/** A player's name as shown. */
export const playerLabel = (name: string): string => (name === ANONYMOUS ? t('anonymous') : name);

// ---------------------------------------------------------------- Requests

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function messageFor(status: number): string {
  if (status === 403) return t('errorNotOwner');
  if (status === 404) return t('errorNotFound');
  if (status === 413) return t('errorTooLarge');
  if (status === 429) return t('errorTooMany');
  if (status >= 500) return t('errorServer');
  return t('errorRefused');
}

/** The server's own error codes come first; anything else is described by its status. */
function refusal(status: number, body: unknown, publishing: boolean): string {
  const error = isObject(body) ? body.error : null;
  switch (error) {
    case 'verification_required':
    case 'duplicate_level':
    case 'catalog_full':
      return t(error);
    case 'rate_limited': {
      // Other actions share the code, but only publishing has a daily limit.
      if (!publishing) return messageFor(status);
      const sec = isObject(body) ? numberOrNull(body.retryAfterSec) : null;
      if (sec === null || sec <= 0) return t('rate_limited');
      const minutes = Math.ceil(sec / 60);
      const wait = minutes < 60 ? `${minutes} min` : `${Math.ceil(minutes / 60)}h`;
      return t('rateLimitedWait').replace('{wait}', wait);
    }
    default:
      return messageFor(status);
  }
}

async function request(method: 'GET' | 'POST' | 'DELETE', path: string, body?: Json): Promise<Json> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(API_BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      const refused: unknown = await response.json().catch(() => null);
      const publishing = method === 'POST' && path === '/levels';
      throw new ApiError(refusal(response.status, refused, publishing), response.status);
    }
    // Read as text first: a dropped connection and a page that is not JSON are different errors.
    const text = await response.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!isObject(data)) throw new ApiError(t('errorInvalid'), response.status);
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) throw new ApiError(t('errorTimeout'), 0);
    throw new ApiError(navigator.onLine ? t('errorConnection') : t('errorOffline'), 0);
  } finally {
    window.clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- Responses

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const numberOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function parseSummary(raw: unknown): CommunityLevelSummary | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id || typeof raw.code !== 'string') return null;
  const plays = count(raw.plays);
  const clears = count(raw.clears);
  return {
    id: raw.id,
    code: raw.code,
    name: cleanText(raw.name, 48) || t('untitledLevel'),
    author: cleanText(raw.author, PLAYER_NAME_LENGTH) || ANONYMOUS,
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    plays,
    clears,
    clearRate: plays > 0 ? Math.min(1, clears / plays) : 0,
    likes: count(raw.likes),
    wrTime: numberOrNull(raw.wrTime),
    wrActions: numberOrNull(raw.wrActions),
    wrHolder: cleanText(raw.wrHolder, PLAYER_NAME_LENGTH) || null,
    createdAt: count(raw.createdAt),
    likedByMe: raw.likedByMe === true,
    isMine: raw.isMine === true,
  };
}

function requireSummary(raw: unknown): CommunityLevelSummary {
  const level = parseSummary(raw);
  if (!level) throw new ApiError(t('errorInvalid'), 200);
  return level;
}

function parseScore(raw: unknown): LeaderboardEntry | null {
  if (!isObject(raw)) return null;
  const time = numberOrNull(raw.time);
  if (time === null) return null;
  return {
    playerName: cleanText(raw.playerName, PLAYER_NAME_LENGTH) || ANONYMOUS,
    time,
    actions: count(raw.actions),
    updatedAt: count(raw.updatedAt),
  };
}

const present = <T>(v: T | null): v is T => v !== null;
const levelPath = (id: string, action = ''): string => `/levels/${encodeURIComponent(id)}${action}`;

/** The server reads these from the query, to fill in likedByMe and isMine. */
function identityParams(): URLSearchParams {
  const token = getPlayerToken();
  return new URLSearchParams({ voterToken: token, authorToken: token });
}

// ---------------------------------------------------------------- Endpoints

export async function fetchCommunityLevels(opts: {
  sort: SortMode;
  q?: string;
  tag?: string;
  limit?: number;
  offset?: number;
}): Promise<{ levels: CommunityLevelSummary[]; total: number }> {
  const params = identityParams();
  params.set('sort', opts.sort);
  if (opts.q?.trim()) params.set('q', opts.q.trim());
  if (opts.tag) params.set('tag', opts.tag);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset) params.set('offset', String(opts.offset));
  const data = await request('GET', `/levels?${params}`);
  if (!Array.isArray(data.levels)) throw new ApiError(t('errorInvalid'), 200);
  return { levels: data.levels.map(parseSummary).filter(present), total: count(data.total) };
}

export async function fetchCommunityLevel(
  id: string,
): Promise<{ level: CommunityLevelSummary; leaderboard: LeaderboardEntry[] }> {
  const data = await request('GET', `${levelPath(id)}?${identityParams()}`);
  const scores = Array.isArray(data.leaderboard) ? data.leaderboard : [];
  return { level: requireSummary(data.level), leaderboard: scores.map(parseScore).filter(present) };
}

/**
 * With an `id` this device published, updates that level; otherwise creates one.
 * Always keep the returned id: it is a new one when the old level no longer exists.
 */
export async function publishCommunityLevel(payload: {
  id?: string;
  code: string;
  name: string;
  author: string;
  tags: string[];
  clearTime?: number;
  clearActions?: number;
}): Promise<{ id: string; level: CommunityLevelSummary }> {
  if (payload.code.length > MAX_CODE_LENGTH) throw new ApiError(messageFor(413), 413);
  const data = await request('POST', '/levels', { ...payload, authorToken: getPlayerToken() });
  const level = requireSummary(data.level);
  return { id: level.id, level };
}

export async function unpublishCommunityLevel(id: string): Promise<void> {
  await request('DELETE', levelPath(id), { authorToken: getPlayerToken() });
}

export async function recordCommunityPlay(id: string): Promise<void> {
  await request('POST', levelPath(id, '/play'));
}

export async function recordCommunityClear(
  id: string,
  time: number,
  actions: number,
): Promise<{
  isNewWr: boolean;
  wrTime: number | null;
  wrActions: number | null;
  wrHolder: string | null;
  clears: number;
  plays: number;
}> {
  const data = await request('POST', levelPath(id, '/clear'), {
    playerToken: getPlayerToken(),
    playerName: getPlayerName() || ANONYMOUS,
    time,
    actions,
  });
  return {
    isNewWr: data.isNewWr === true,
    wrTime: numberOrNull(data.wrTime),
    wrActions: numberOrNull(data.wrActions),
    wrHolder: cleanText(data.wrHolder, PLAYER_NAME_LENGTH) || null,
    clears: count(data.clears),
    plays: count(data.plays),
  };
}

export async function toggleCommunityLike(id: string): Promise<{ liked: boolean; likes: number }> {
  const data = await request('POST', levelPath(id, '/like'), { voterToken: getPlayerToken() });
  return { liked: data.liked === true, likes: count(data.likes) };
}
