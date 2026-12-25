/*
  Every level made on this device, kept in localStorage.

  Only the share code is stored; the level is decoded from it on load. That keeps the store
  small and means a damaged entry can never reach the game.
*/
import { decodeLevelFromHash, encodeLevelToHash, LIMITS, normalizeLevel } from '../editor/codec';
import { t } from '../i18n';
import type { LevelDef } from '../types';

export interface SavedLocalLevel {
  localId: string;
  level: LevelDef;
  code: string;
  tags: string[];
  /** Milliseconds since 1970; changes only when the level itself does. */
  updatedAt: number;
  /** This exact version was finished by its author. */
  verified: boolean;
  /** Seconds. */
  verifyTime?: number;
  verifyActions?: number;
  publishedId?: string;
  publishedAt?: number;
}

const KEY = 'parallax.myLevels.v1';

/** Holds the list when it could not be written, so nothing is lost while the page is open. */
let unsaved: SavedLocalLevel[] | null = null;

// ---------------------------------------------------------------- Storage

const optionalNumber = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function parseEntry(raw: unknown): SavedLocalLevel | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.localId !== 'string' || !e.localId || typeof e.code !== 'string') return null;
  const level = decodeLevelFromHash(e.code);
  if (!level) return null;
  const saved: SavedLocalLevel = {
    localId: e.localId,
    level,
    code: e.code,
    tags: detectLevelTags(level),
    updatedAt: optionalNumber(e.updatedAt) ?? 0,
    verified: e.verified === true,
  };
  if (saved.verified) {
    saved.verifyTime = optionalNumber(e.verifyTime);
    saved.verifyActions = optionalNumber(e.verifyActions);
  }
  if (typeof e.publishedId === 'string' && e.publishedId) {
    saved.publishedId = e.publishedId;
    saved.publishedAt = optionalNumber(e.publishedAt);
  }
  return saved;
}

function read(): SavedLocalLevel[] {
  if (unsaved) return unsaved.map((s) => ({ ...s }));
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.map(parseEntry).filter((s): s is SavedLocalLevel => s !== null) : [];
  } catch {
    return [];
  }
}

function write(levels: SavedLocalLevel[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(levels.map(({ level: _level, tags: _tags, ...rest }) => rest)));
    unsaved = null;
  } catch {
    unsaved = levels;
  }
}

/** False when storage is full or blocked: the latest changes then last only until the page closes. */
export function areMyLevelsStored(): boolean {
  return unsaved === null;
}

function newLocalId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Applies a change to one entry and saves. Null when there is no such entry. */
function change(localId: string, apply: (saved: SavedLocalLevel) => void): SavedLocalLevel | null {
  const levels = read();
  const saved = levels.find((s) => s.localId === localId);
  if (!saved) return null;
  apply(saved);
  write(levels);
  return saved;
}

// ---------------------------------------------------------------- Public

export function detectLevelTags(level: LevelDef): string[] {
  const hasZone = (kind: string): boolean => level.zones?.some((z) => z.kind === kind) ?? false;
  const tags: [string, boolean][] = [
    ['crystal', level.walls.some((w) => w.kind === 'crystal')],
    ['sentinel', !!level.sentinels?.length],
    // Locks hidden at another scale, and the doors they open.
    ['matryoshka', !!level.switches?.length || level.walls.some((w) => w.kind === 'door')],
    ['anchor', !!level.anchors?.length],
    ['inverted', hasZone('inverted')],
    ['fog', hasZone('macro_fog')],
    ['spike', level.walls.some((w) => w.kind === 'spike')],
    ['chasm', hasZone('chasm')],
  ];
  return tags.filter(([, found]) => found).map(([tag]) => tag);
}

/** Newest first. */
export function loadMyLevels(): SavedLocalLevel[] {
  return read().sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Saves a level: over the entry with `localId`, or as a new one without it.
 * Any change, the name included, means it must be verified again. Saving it unchanged
 * alters nothing.
 */
export function upsertMyLevel(level: LevelDef, localId?: string): SavedLocalLevel {
  const clean = normalizeLevel(level);
  const code = encodeLevelToHash(clean);
  const levels = read();
  let saved = levels.find((s) => s.localId === localId);
  if (saved?.code === code) return saved;

  const content = { level: clean, code, tags: detectLevelTags(clean), updatedAt: Date.now(), verified: false };
  if (saved) {
    Object.assign(saved, content);
    delete saved.verifyTime;
    delete saved.verifyActions;
  } else {
    saved = { localId: localId || newLocalId(), ...content };
    levels.push(saved);
  }
  write(levels);
  return saved;
}

/** Call only when the version saved under `localId` is the one that was just finished. */
export function markMyLevelVerified(localId: string, time: number, actions: number): SavedLocalLevel | null {
  return change(localId, (saved) => {
    // A slower run later on doesn't replace the time it would be published with.
    if (saved.verified && saved.verifyTime !== undefined && saved.verifyTime <= time) return;
    saved.verified = true;
    saved.verifyTime = time;
    saved.verifyActions = actions;
  });
}

export function markMyLevelPublished(localId: string, publishedId: string): SavedLocalLevel | null {
  return change(localId, (saved) => {
    saved.publishedId = publishedId;
    saved.publishedAt = Date.now();
  });
}

export function clearMyLevelPublished(localId: string): void {
  change(localId, (saved) => {
    delete saved.publishedId;
    delete saved.publishedAt;
  });
}

/** The copy is a new, unpublished level that has to be verified on its own. */
export function duplicateMyLevel(localId: string): SavedLocalLevel | null {
  const source = read().find((s) => s.localId === localId);
  if (!source) return null;
  const suffix = t('copySuffix');
  const base = Array.from(source.level.name)
    .slice(0, LIMITS.nameLength - suffix.length)
    .join('')
    .trimEnd();
  return upsertMyLevel({ ...source.level, name: base + suffix });
}

export function deleteMyLevel(localId: string): void {
  write(read().filter((s) => s.localId !== localId));
}
