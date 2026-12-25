/*
  PARALLAX community levels: a JSON API over D1, plus the game's static files.

  - Everything in a request is untrusted, level codes included. The game's codec rebuilds
    every field when it decodes one, so here a code is only checked for size and shape.
  - There are no accounts. A device proves who it is with a random token it keeps, and only
    the token's SHA-256 is stored. Hashes are never sent back.
  - Times are reported by the client, so records are trust-based. Impossible numbers are refused.
  - Writes are rate limited per IP. Only the IP's SHA-256 is stored, and only until its window ends.
  - A new layout needs the author's own clear, a layout can be listed only once, and the catalog
    is capped, so spam can't grow the database without end.
*/

// ---------------------------------------------------------------- Runtime types

interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: { changes: number };
}

interface D1PreparedStatement {
  bind(...values: (string | number | null)[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  /** Runs in one transaction. */
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

// ---------------------------------------------------------------- API types

export interface CommunityLevelSummary {
  id: string;
  code: string;
  name: string;
  author: string;
  tags: string[];
  plays: number;
  clears: number;
  /** 0 to 1. */
  clearRate: number;
  likes: number;
  wrTime: number | null;
  wrActions: number | null;
  wrHolder: string | null;
  createdAt: number;
  likedByMe: boolean;
  isMine: boolean;
}

export interface LeaderboardEntry {
  playerName: string;
  time: number;
  actions: number;
  updatedAt: number;
}

interface LevelRow {
  id: string;
  code: string;
  name: string;
  author: string;
  tags: string;
  plays: number;
  clears: number;
  likes: number;
  wr_time: number | null;
  wr_actions: number | null;
  wr_holder: string | null;
  created_at: number;
  liked_by_me: number;
  is_mine: number;
}

// ---------------------------------------------------------------- Limits

const MAX_CODE = 32_000;
const MAX_BODY = 64_000;
const MAX_NAME = 48;
const MAX_PLAYER = 24;
const MAX_TAGS = 8;
const MAX_TAG = 24;
const MAX_QUERY = 64;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 30;
const MIN_TIME = 0.3;
const MAX_TIME = 36_000;
const MIN_ACTIONS = 0;
const MAX_ACTIONS = 50_000;
const LEADERBOARD_SIZE = 10;
const ID_LENGTH = 8;
/** No 0/o or 1/l/i, so an id can be read aloud. */
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const ID_PATTERN = /^[a-z0-9]{8}$/;

/** The oldest levels without likes make way once the catalog is this big. */
const MAX_LEVELS = 500;

const MINUTE = 60_000;
/** Per IP, across all levels. */
const RATE_LIMITS = {
  publish: { max: 3, windowMs: 24 * 60 * MINUTE },
  play: { max: 120, windowMs: 10 * MINUTE },
  clear: { max: 60, windowMs: 10 * MINUTE },
  like: { max: 60, windowMs: 10 * MINUTE },
};

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Author-Token',
  'Access-Control-Max-Age': '86400',
};

// ---------------------------------------------------------------- Helpers

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...headers },
  });
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function newId(): string {
  // Rejects the bytes past the last full alphabet, so every character is equally likely.
  const ceiling = 256 - (256 % ID_ALPHABET.length);
  let id = '';
  while (id.length < ID_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(ID_LENGTH * 2))) {
      if (byte < ceiling && id.length < ID_LENGTH) id += ID_ALPHABET[byte % ID_ALPHABET.length];
    }
  }
  return id;
}

/** Same rules as cleanText in the game's codec: no control or direction-override characters. */
function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/\s+/g, ' ')
    .replace(/(?!‍)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .trim();
  return Array.from(text).slice(0, maxLength).join('').trim();
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  const text = cleanText(value, maxLength);
  // The joiner is allowed inside emoji, but a name made only of joiners would be invisible.
  if (!text.replace(/‍/g, '').trim()) throw new HttpError(400, `${field} is required`);
  return text;
}

const isToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 16 && value.length <= 128;

async function requiredTokenHash(value: unknown, field: string): Promise<string> {
  if (!isToken(value)) throw new HttpError(400, `${field} must be 16 to 128 characters`);
  return sha256(value);
}

/** For reads, where a missing or broken token just means "nobody". No stored hash is ''. */
const optionalTokenHash = async (value: string | null): Promise<string> => (isToken(value) ? sha256(value) : '');

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= MIN_TIME && value <= MAX_TIME;

const isActions = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_ACTIONS && value <= MAX_ACTIONS;

const cleanTag = (value: unknown): string => cleanText(value, MAX_TAG).toLowerCase();

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = new Set<string>();
  for (const entry of value) {
    const tag = cleanTag(entry);
    if (tag) tags.add(tag);
    if (tags.size === MAX_TAGS) break;
  }
  return [...tags];
}

function parseTags(raw: string): string[] {
  try {
    return cleanTags(JSON.parse(raw));
  } catch {
    return [];
  }
}

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = value ? Number(value) : NaN;
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.trunc(parsed))) : fallback;
}

/** An empty body is `{}`: some calls need no body. */
async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) throw new HttpError(413, 'Body too large');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'Body too large');
  if (!text.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

// ---------------------------------------------------------------- Rate limiting

/** Counts one request against `key`. Refused requests don't extend the window. */
async function checkRateLimit(
  db: D1Database,
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const now = Date.now();
  // One transaction: expired rows go first, so an old bucket starts again at 1.
  const [, counted] = await db.batch<{ count: number; reset_at: number }>([
    db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(now),
    db
      .prepare(
        `INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?)
         ON CONFLICT (bucket) DO UPDATE SET count = count + 1
         RETURNING count, reset_at`,
      )
      .bind(key, now + windowMs),
  ]);
  const { count, reset_at } = counted.results[0];
  return { allowed: count <= maxRequests, retryAfterSec: Math.max(1, Math.ceil((reset_at - now) / 1000)) };
}

/** The 429 to send, or null if the caller is still within the limit. */
async function rateLimited(env: Env, request: Request, action: keyof typeof RATE_LIMITS): Promise<Response | null> {
  const ipHash = await sha256(request.headers.get('CF-Connecting-IP') ?? 'unknown');
  const { max, windowMs } = RATE_LIMITS[action];
  const { allowed, retryAfterSec } = await checkRateLimit(env.DB, `${action}:${ipHash}`, max, windowMs);
  if (allowed) return null;
  return json({ ok: false, error: 'rate_limited', retryAfterSec }, 429, { 'Retry-After': String(retryAfterSec) });
}

// ---------------------------------------------------------------- Queries

/** Binds the voter hash, then the author hash. */
const SELECT_LEVEL = `
  SELECT id, code, name, author, tags, plays, clears, likes, wr_time, wr_actions, wr_holder, created_at,
    EXISTS (SELECT 1 FROM level_likes WHERE level_id = levels.id AND voter_hash = ?) AS liked_by_me,
    author_token_hash = ? AS is_mine
  FROM levels`;

/** A clear can arrive without its play, so the rate is capped at 1. */
const CLEAR_RATE = 'MIN(1.0, CAST(clears AS REAL) / MAX(plays, 1))';

/** Each one ends in id, which keeps pages stable when everything else ties. */
const SORTS: Record<string, string> = {
  popular: '(likes * 3 + plays) DESC, created_at DESC, id',
  newest: 'created_at DESC, id',
  hardest: `(plays >= 1) DESC, ${CLEAR_RATE} ASC, plays DESC, id`,
  easiest: `(plays >= 1) DESC, ${CLEAR_RATE} DESC, plays DESC, id`,
};

function summary(row: LevelRow): CommunityLevelSummary {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    author: row.author,
    tags: parseTags(row.tags),
    plays: row.plays,
    clears: row.clears,
    clearRate: row.plays > 0 ? Math.min(1, row.clears / row.plays) : 0,
    likes: row.likes,
    wrTime: row.wr_time,
    wrActions: row.wr_actions,
    wrHolder: row.wr_holder,
    createdAt: row.created_at,
    likedByMe: row.liked_by_me === 1,
    isMine: row.is_mine === 1,
  };
}

async function loadLevel(env: Env, id: string, voterHash: string, authorHash: string): Promise<CommunityLevelSummary> {
  const row = await env.DB.prepare(`${SELECT_LEVEL} WHERE id = ?`).bind(voterHash, authorHash, id).first<LevelRow>();
  if (!row) throw new HttpError(404, 'Level not found');
  return summary(row);
}

async function requireLevel(env: Env, id: string): Promise<void> {
  const row = await env.DB.prepare('SELECT 1 AS found FROM levels WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'Level not found');
}

/** Best time and best actions are independent, as in the game's own records. */
function upsertScore(
  env: Env,
  id: string,
  playerHash: string,
  playerName: string,
  time: number,
  actions: number,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO level_scores (level_id, player_hash, player_name, best_time, best_actions, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (level_id, player_hash) DO UPDATE SET
       player_name = excluded.player_name,
       best_time = MIN(best_time, excluded.best_time),
       best_actions = MIN(best_actions, excluded.best_actions),
       updated_at = excluded.updated_at`,
  ).bind(id, playerHash, playerName, time, actions, Date.now());
}

/** The condition is in the UPDATE, so two clears at once can't overwrite the faster one. */
function improveRecord(env: Env, id: string, holder: string, time: number, actions: number): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE levels SET wr_time = ?, wr_actions = ?, wr_holder = ?
     WHERE id = ? AND (wr_time IS NULL OR wr_time > ?)`,
  ).bind(time, actions, holder, id, time);
}

// ---------------------------------------------------------------- Endpoints

async function listLevels(env: Env, params: URLSearchParams): Promise<Response> {
  const sort = params.get('sort') ?? 'popular';
  const order = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.popular;
  const limit = intParam(params.get('limit'), DEFAULT_LIMIT, 1, MAX_LIMIT);
  const offset = intParam(params.get('offset'), 0, 0, 1_000_000);

  const conditions: string[] = [];
  const filters: string[] = [];
  const q = cleanText(params.get('q'), MAX_QUERY);
  if (q) {
    // instr and not LIKE, so % and _ are ordinary characters. SQLite's lower() is ASCII only,
    // so the text is also tried as typed, for accented capitals.
    const matches = (column: string) => `instr(lower(${column}), lower(?)) > 0 OR instr(${column}, ?) > 0`;
    conditions.push(`(${matches('name')} OR ${matches('author')})`);
    filters.push(q, q, q, q);
  }
  const tag = cleanTag(params.get('tag'));
  if (tag) {
    conditions.push('EXISTS (SELECT 1 FROM json_each(levels.tags) WHERE value = ?)');
    filters.push(tag);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [voterHash, authorHash] = await Promise.all([
    optionalTokenHash(params.get('voterToken')),
    optionalTokenHash(params.get('authorToken')),
  ]);
  const [rows, count] = await Promise.all([
    env.DB.prepare(`${SELECT_LEVEL} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .bind(voterHash, authorHash, ...filters, limit, offset)
      .all<LevelRow>(),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM levels ${where}`)
      .bind(...filters)
      .first<{ total: number }>(),
  ]);
  return json({ levels: rows.results.map(summary), total: count?.total ?? 0 });
}

async function getLevel(env: Env, id: string, params: URLSearchParams): Promise<Response> {
  const [voterHash, authorHash] = await Promise.all([
    optionalTokenHash(params.get('voterToken')),
    optionalTokenHash(params.get('authorToken')),
  ]);
  const level = await loadLevel(env, id, voterHash, authorHash);
  const scores = await env.DB.prepare(
    `SELECT player_name AS playerName, best_time AS time, best_actions AS actions, updated_at AS updatedAt
     FROM level_scores WHERE level_id = ? ORDER BY best_time ASC, updated_at ASC LIMIT ?`,
  )
    .bind(id, LEADERBOARD_SIZE)
    .all<LeaderboardEntry>();
  return json({ level, leaderboard: scores.results });
}

/** 409 when a level other than `ownId` already has this exact code. */
async function refuseDuplicate(env: Env, code: string, ownId: string): Promise<void> {
  const row = await env.DB.prepare('SELECT 1 AS found FROM levels WHERE code = ? AND id != ?').bind(code, ownId).first();
  if (row) throw new HttpError(409, 'duplicate_level');
}

/** 507 when the catalog is full and too few levels are without likes to make room. */
async function refuseFullCatalog(env: Env): Promise<void> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS total, COUNT(CASE WHEN likes = 0 THEN 1 END) AS unliked FROM levels')
    .first<{ total: number; unliked: number }>();
  if (row && row.total - row.unliked >= MAX_LEVELS) throw new HttpError(507, 'catalog_full');
}

async function publishLevel(env: Env, request: Request): Promise<Response> {
  const body = await readBody(request);
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code) throw new HttpError(400, 'code is required');
  if (code.length > MAX_CODE) throw new HttpError(400, `code must be at most ${MAX_CODE} characters`);
  const name = requiredText(body.name, 'name', MAX_NAME);
  const author = requiredText(body.author, 'author', MAX_PLAYER);
  const authorHash = await requiredTokenHash(body.authorToken, 'authorToken');
  const tags = JSON.stringify(cleanTags(body.tags));
  const clear =
    isTime(body.clearTime) && isActions(body.clearActions)
      ? { time: body.clearTime, actions: body.clearActions }
      : null;
  const now = Date.now();

  const existing =
    typeof body.id === 'string' && ID_PATTERN.test(body.id)
      ? await env.DB.prepare('SELECT id, code FROM levels WHERE id = ? AND author_token_hash = ?')
          .bind(body.id, authorHash)
          .first<{ id: string; code: string }>()
      : null;

  // Renaming or retagging keeps the layout, so only a new layout has to be checked.
  if (existing?.code !== code) {
    if (!clear) throw new HttpError(400, 'verification_required');
    await refuseDuplicate(env, code, existing?.id ?? '');
  }
  if (!existing) await refuseFullCatalog(env);

  // Charged last, so a refused publish doesn't use up one of the day's few.
  const refused = await rateLimited(env, request, 'publish');
  if (refused) return refused;

  const authorClear = (id: string): D1PreparedStatement[] =>
    clear
      ? [
          upsertScore(env, id, authorHash, author, clear.time, clear.actions),
          improveRecord(env, id, author, clear.time, clear.actions),
        ]
      : [];

  let id: string;
  if (existing) {
    id = existing.id;
    const update = env.DB.prepare(
      'UPDATE levels SET code = ?, name = ?, author = ?, tags = ?, updated_at = ? WHERE id = ?',
    ).bind(code, name, author, tags, now, id);
    if (existing.code === code) {
      await env.DB.batch([update, ...authorClear(id)]);
    } else {
      // Records set on the old layout mean nothing on the new one.
      await env.DB.batch([
        update,
        env.DB.prepare('UPDATE levels SET wr_time = NULL, wr_actions = NULL, wr_holder = NULL WHERE id = ?').bind(id),
        env.DB.prepare('DELETE FROM level_scores WHERE level_id = ?').bind(id),
        ...authorClear(id),
      ]);
    }
  } else {
    id = newId();
    // One transaction. The same conditions are on every statement, so two publishes at once
    // can't pass the cap or list a layout twice, and a refused one deletes nothing.
    const victims = `SELECT id FROM levels
      WHERE likes = 0 AND NOT EXISTS (SELECT 1 FROM levels WHERE code = ?)
      ORDER BY created_at, id
      LIMIT MAX(0, (SELECT COUNT(*) FROM levels) - ?)`;
    const prune = [
      `DELETE FROM level_likes WHERE level_id IN (${victims})`,
      `DELETE FROM level_scores WHERE level_id IN (${victims})`,
      `DELETE FROM levels WHERE id IN (${victims})`,
    ].map((sql) => env.DB.prepare(sql).bind(code, MAX_LEVELS - 1));
    const results = await env.DB.batch([
      ...prune,
      env.DB.prepare(
        `INSERT INTO levels (id, code, name, author, author_token_hash, tags, plays, clears, likes,
           created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM levels WHERE code = ?) AND (SELECT COUNT(*) FROM levels) < ?`,
      ).bind(id, code, name, author, authorHash, tags, now, now, code, MAX_LEVELS),
      ...authorClear(id),
    ]);
    if (results[prune.length].meta.changes === 0) {
      // Another publish got there between the checks and the insert.
      await env.DB.prepare('DELETE FROM level_scores WHERE level_id = ?').bind(id).run();
      await refuseDuplicate(env, code, '');
      throw new HttpError(507, 'catalog_full');
    }
  }
  return json({ ok: true, id, level: await loadLevel(env, id, '', authorHash) }, existing ? 200 : 201);
}

async function deleteLevel(env: Env, id: string, request: Request): Promise<Response> {
  const token = request.headers.get('X-Author-Token') ?? (await readBody(request)).authorToken;
  const authorHash = await requiredTokenHash(token, 'authorToken');
  await requireLevel(env, id);
  const owned = await env.DB.prepare('SELECT 1 AS found FROM levels WHERE id = ? AND author_token_hash = ?')
    .bind(id, authorHash)
    .first();
  if (!owned) throw new HttpError(403, 'Only the author can delete this level');
  await env.DB.batch(
    [
      'DELETE FROM level_likes WHERE level_id = ?',
      'DELETE FROM level_scores WHERE level_id = ?',
      'DELETE FROM levels WHERE id = ?',
    ].map((sql) => env.DB.prepare(sql).bind(id)),
  );
  return json({ ok: true });
}

async function recordPlay(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare('UPDATE levels SET plays = plays + 1 WHERE id = ? RETURNING plays')
    .bind(id)
    .first<{ plays: number }>();
  if (!row) throw new HttpError(404, 'Level not found');
  return json({ ok: true, plays: row.plays });
}

async function recordClear(env: Env, id: string, request: Request): Promise<Response> {
  const body = await readBody(request);
  const playerHash = await requiredTokenHash(body.playerToken, 'playerToken');
  const playerName = requiredText(body.playerName, 'playerName', MAX_PLAYER);
  const { time, actions } = body;
  if (!isTime(time)) throw new HttpError(400, `time must be ${MIN_TIME} to ${MAX_TIME} seconds`);
  if (!isActions(actions)) throw new HttpError(400, `actions must be a whole number from ${MIN_ACTIONS} to ${MAX_ACTIONS}`);
  await requireLevel(env, id);

  const [, , record] = await env.DB.batch([
    env.DB.prepare('UPDATE levels SET clears = clears + 1 WHERE id = ?').bind(id),
    // Best time and best actions are independent, as in the game's own records.
    upsertScore(env, id, playerHash, playerName, time, actions),
    improveRecord(env, id, playerName, time, actions),
  ]);

  const level = await loadLevel(env, id, '', '');
  return json({
    ok: true,
    isNewWr: record.meta.changes > 0,
    wrTime: level.wrTime,
    wrActions: level.wrActions,
    wrHolder: level.wrHolder,
    clears: level.clears,
    plays: level.plays,
  });
}

async function toggleLike(env: Env, id: string, request: Request): Promise<Response> {
  const voterHash = await requiredTokenHash((await readBody(request)).voterToken, 'voterToken');
  await requireLevel(env, id);

  const removed = await env.DB.prepare('DELETE FROM level_likes WHERE level_id = ? AND voter_hash = ?')
    .bind(id, voterHash)
    .run();
  const liked = removed.meta.changes === 0;
  if (liked) {
    await env.DB.prepare('INSERT OR IGNORE INTO level_likes (level_id, voter_hash, created_at) VALUES (?, ?, ?)')
      .bind(id, voterHash, Date.now())
      .run();
  }
  // Counted again and not adjusted by one, so the total can't drift.
  const row = await env.DB.prepare(
    'UPDATE levels SET likes = (SELECT COUNT(*) FROM level_likes WHERE level_id = levels.id) WHERE id = ? RETURNING likes',
  )
    .bind(id)
    .first<{ likes: number }>();
  if (!row) throw new HttpError(404, 'Level not found');
  return json({ ok: true, liked, likes: row.likes });
}

// ---------------------------------------------------------------- Routing

function methodNotAllowed(allow: string): Response {
  return json({ ok: false, error: 'Method not allowed' }, 405, { Allow: `${allow}, OPTIONS` });
}

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const { method } = request;
  const [resource, id, action, ...rest] = url.pathname.replace(/\/+$/, '').split('/').slice(2);

  if (resource === 'health' && id === undefined) {
    return method === 'GET' ? json({ ok: true, service: 'parallax-community' }) : methodNotAllowed('GET');
  }
  if (resource !== 'levels' || rest.length > 0) throw new HttpError(404, 'Not found');

  if (id === undefined) {
    if (method === 'GET') return listLevels(env, url.searchParams);
    if (method === 'POST') return publishLevel(env, request);
    return methodNotAllowed('GET, POST');
  }
  if (!ID_PATTERN.test(id)) throw new HttpError(404, 'Level not found');

  if (action === undefined) {
    if (method === 'GET') return getLevel(env, id, url.searchParams);
    if (method === 'DELETE') return deleteLevel(env, id, request);
    return methodNotAllowed('GET, DELETE');
  }
  if (action !== 'play' && action !== 'clear' && action !== 'like') throw new HttpError(404, 'Not found');
  if (method !== 'POST') return methodNotAllowed('POST');
  const refused = await rateLimited(env, request, action);
  if (refused) return refused;
  if (action === 'play') return recordPlay(env, id);
  if (action === 'clear') return recordClear(env, id, request);
  return toggleLike(env, id, request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      return await route(request, env, url);
    } catch (error) {
      if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status);
      console.error(error);
      return json({ ok: false, error: 'Internal error' }, 500);
    }
  },
};
