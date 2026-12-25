import type { GhostSample, LevelRecord, TuningConfig } from '../types';
import { DEFAULT_TUNING } from './camera';

const RECORDS_KEY = 'parallax.records.v1';
const TUNING_KEY = 'parallax.tuning.v1';

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isGhostSample(value: unknown): value is GhostSample {
  return isObject(value) && [value.t, value.x, value.y, value.zoom].every(Number.isFinite);
}

function parseRecord(value: unknown): LevelRecord | null {
  if (!isObject(value)) return null;
  const { bestTime, bestActions, completed, bothPar, ghost } = value;
  if (typeof bestTime !== 'number' || typeof bestActions !== 'number') return null;
  const record: LevelRecord = { bestTime, bestActions, completed: completed === true };
  if (bothPar === true) record.bothPar = true;
  if (Array.isArray(ghost) && ghost.length > 0 && ghost.every(isGhostSample)) record.ghost = ghost;
  return record;
}

/** Seven significant digits is far below a pixel and roughly halves the stored size. */
function compactGhost(ghost: GhostSample[]): GhostSample[] {
  const round = (n: number) => Number(n.toPrecision(7));
  return ghost.map((s) => ({ t: round(s.t), x: round(s.x), y: round(s.y), zoom: round(s.zoom) }));
}

/**
 * Best time and best actions are kept separately; the ghost follows the best time.
 * The dual-par medal stays once earned: separate bests can't prove it, only one run can.
 */
function mergeRecords(old: LevelRecord | undefined, next: LevelRecord): LevelRecord {
  if (!old?.completed) return next;
  if (!next.completed) return old;
  const fastest = next.bestTime <= old.bestTime ? next : old;
  const merged: LevelRecord = {
    bestTime: fastest.bestTime,
    bestActions: Math.min(old.bestActions, next.bestActions),
    completed: true,
    bothPar: Boolean(old.bothPar || next.bothPar),
  };
  if (fastest.ghost) merged.ghost = fastest.ghost;
  return merged;
}

export function loadRecords(): Record<string, LevelRecord> {
  const stored = readJson(RECORDS_KEY);
  const records: Record<string, LevelRecord> = {};
  if (!isObject(stored)) return records;
  for (const [id, value] of Object.entries(stored)) {
    const record = parseRecord(value);
    if (record) records[id] = record;
  }
  return records;
}

/** Merges a run into the stored record, so a worse run never overwrites a better one. */
export function saveRecord(levelId: string, record: LevelRecord): void {
  const records = loadRecords();
  const next = record.ghost ? { ...record, ghost: compactGhost(record.ghost) } : record;
  records[levelId] = mergeRecords(records[levelId], next);
  if (writeJson(RECORDS_KEY, records)) return;

  // Out of space: ghosts are the bulk of it, and progress matters more.
  for (const [id, { ghost: _ghost, ...rest }] of Object.entries(records)) {
    if (id !== levelId) records[id] = rest;
  }
  if (writeJson(RECORDS_KEY, records)) return;
  const { ghost: _ghost, ...rest } = records[levelId];
  records[levelId] = rest;
  writeJson(RECORDS_KEY, records);
}

export function loadTuning(): TuningConfig {
  const stored = readJson(TUNING_KEY);
  if (!isObject(stored)) return { ...DEFAULT_TUNING };
  const d = DEFAULT_TUNING;
  const num = (key: keyof TuningConfig, fallback: number): number => {
    const value = stored[key];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const bool = (key: keyof TuningConfig, fallback: boolean): boolean => {
    const value = stored[key];
    return typeof value === 'boolean' ? value : fallback;
  };
  return {
    tapZoomFactor: num('tapZoomFactor', d.tapZoomFactor),
    holdZoomRate: num('holdZoomRate', d.holdZoomRate),
    wheelZoomFactor: num('wheelZoomFactor', d.wheelZoomFactor),
    smoothing: num('smoothing', d.smoothing),
    playerBaseScreenRadius: num('playerBaseScreenRadius', d.playerBaseScreenRadius),
    showAnchorTether: bool('showAnchorTether', d.showAnchorTether),
    showGhost: bool('showGhost', d.showGhost),
    muted: bool('muted', d.muted),
    trackpadMode: bool('trackpadMode', d.trackpadMode),
  };
}

export function saveTuning(t: TuningConfig): void {
  writeJson(TUNING_KEY, t);
}
