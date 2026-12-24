// Entry point: owns the app mode and the frame loop, and wires the modules together.
// index.html already loads style.css.
import { SoundEngine } from './audio/audio';
import { buildShareUrl, decodeLevelFromHash } from './editor/codec';
import { LevelEditor } from './editor/editor';
import { createCamera, DEFAULT_TUNING, screenToWorld } from './engine/camera';
import { InputController, type FrameInput } from './engine/input';
import { createSimState, stepOverworld, stepSim } from './engine/simulation';
import { loadRecords, loadTuning, saveRecord, saveTuning } from './engine/storage';
import { CHAPTERS, SANDBOX_CHAPTER } from './levels/chapters';
import { LEVELS } from './levels/levels';
import { overworldNodeRadius, Renderer } from './render/renderer';
import type { AnchorEffect, AppMode, GameEvent, LevelDef, SimState, TuningConfig } from './types';
import { HudController } from './ui/hud';

const FINAL_LEVEL_ID = '6-5';
const OVERWORLD_ZOOM = 0.72;
const OVERWORLD_MIN_ZOOM = 0.25;
const OVERWORLD_MAX_ZOOM = 4;
/** Zooming this close onto a node starts entering its level. */
const ENTER_ZOOM = 1.65;
/** Per second. */
const ENTER_RATE = 2.2;
/** How close to a node's centre counts as being on it, in node radii. */
const CENTRED_RADII = 1.15;

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

let tuning: TuningConfig = loadTuning();
let records = loadRecords();

const renderer = new Renderer(canvas);
const sound = new SoundEngine();
const input = new InputController(canvas);
const hud = new HudController(
  {
    onRestart: restartLevel,
    onOpenMap: () => openOverworld(sim.levelDef),
    onNextLevel: nextLevel,
    onToggleMute: toggleMute,
    onTuningChange: applyTuning,
    onResetTuning: () => applyTuning({ ...DEFAULT_TUNING }),
    onSelectLevel: (id) => {
      const level = LEVELS.find((l) => l.id === id);
      if (level) enterLevel(level);
    },
    onOpenEditor: () => openEditor(activeCustom && !activeCustom.fromEditor ? activeCustom.level : undefined),
    onBackToEditor: () => openEditor(),
    onCopyShareLink: () => void copyShareLink(),
  },
  hudRoot,
);
// After the HUD, which replaces everything inside its root.
const editor = new LevelEditor(hudRoot, canvas, {
  onTestLevel: (level) => launchCustomLevel(level, true),
  onExit: exitEditor,
});

input.trackpadMode = tuning.trackpadMode;
hud.syncTuning(tuning);
let viewport = renderer.resize();
window.addEventListener('resize', () => (viewport = renderer.resize()));

// Safe to repeat. The listeners stay because a wheel event alone may not count as a user gesture.
// For touch, only the lift counts as a user gesture.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'wheel'] as const) {
  window.addEventListener(type, () => sound.unlock(), { capture: true, passive: true });
}

const nodeRadius = overworldNodeRadius(LEVELS);

let mode: AppMode = 'playing';
let sim: SimState;
let overworldCamera = createCamera(0, 0, OVERWORLD_ZOOM, OVERWORLD_MIN_ZOOM, OVERWORLD_MAX_ZOOM);
const overworldAnchorEffects: AnchorEffect[] = [];
let enteringLevelId: string | null = null;
let enterProgress = 0;
/** Set by the HUD's restart button, which fires between frames. */
let pendingRestart = false;
/** A button still held from the previous screen must not zoom the next one. */
let holdBlocked = false;
/** Set while playing a level from the editor or a link. Those never touch the records. */
let activeCustom: { level: LevelDef; fromEditor: boolean } | null = null;

// ---------------------------------------------------------------- Modes

/** The first level's control hints name mouse buttons; on touch they name fingers. */
function forDevice(level: LevelDef): LevelDef {
  if (!isTouchDevice || level.id !== '1-1') return level;
  const hints = level.hints?.map((hint) => {
    if (hint.text.startsWith('CLIQUE ESQ')) return { ...hint, text: '1 DEDO · PUXAR (ZOOM IN)' };
    if (hint.text.startsWith('CLIQUE DIR')) return { ...hint, text: '2 DEDOS · EMPURRAR (ZOOM OUT)' };
    return hint;
  });
  return { ...level, hints };
}

/** Shared by campaign and custom levels, so it leaves `activeCustom` alone. */
function startLevel(level: LevelDef): void {
  sim = createSimState(level, activeCustom ? undefined : records[level.id]?.ghost);
  mode = 'playing';
  pendingRestart = false;
  holdBlocked = true;
  hud.hideVictory();
  hud.setMode('playing');
}

/** Drops a shared level from the address, so a reload goes home and the same link works again. */
function clearLevelLink(): void {
  const { hash, search, pathname } = window.location;
  if (hash || search.includes('level=')) window.history.replaceState(null, '', pathname);
}

function leaveCustom(): void {
  activeCustom = null;
  clearLevelLink();
  hud.setCustomMode(false, false);
}

function launchLevel(level: LevelDef): void {
  leaveCustom();
  startLevel(forDevice(level));
}

function launchCustomLevel(level: LevelDef, fromEditor: boolean): void {
  closeEditor();
  activeCustom = { level, fromEditor };
  if (fromEditor) clearLevelLink();
  startLevel(level);
  hud.setCustomMode(true, fromEditor);
}

function enterLevel(level: LevelDef): void {
  sound.playEnterLevel(tuning.muted);
  launchLevel(level);
}

function openOverworld(level: LevelDef): void {
  leaveCustom();
  const { x, y } = level.overworldPos;
  overworldCamera = createCamera(x, y, OVERWORLD_ZOOM, OVERWORLD_MIN_ZOOM, OVERWORLD_MAX_ZOOM);
  overworldAnchorEffects.length = 0;
  enteringLevelId = null;
  enterProgress = 0;
  mode = 'overworld';
  pendingRestart = false;
  holdBlocked = true;
  hud.hideVictory();
  hud.setMode('overworld');
}

function restartLevel(): void {
  hud.hideVictory();
  if (!sim.completed) {
    pendingRestart = true;
    return;
  }
  // A finished run starts fresh, so the ghost is the latest best one.
  startLevel(sim.levelDef);
  sound.handleEvent({ type: 'restart' }, tuning.muted);
}

function nextLevel(): void {
  if (activeCustom?.fromEditor) {
    openEditor();
    return;
  }
  const { levelDef } = sim;
  // By id: the level being played may be a copy made by forDevice().
  const next = LEVELS[LEVELS.findIndex((l) => l.id === levelDef.id) + 1];
  if (activeCustom || levelDef.id === FINAL_LEVEL_ID || levelDef.chapter === SANDBOX_CHAPTER || !next) {
    openOverworld(levelDef);
  } else {
    launchLevel(next);
  }
}

// ---------------------------------------------------------------- Editor

function openEditor(level?: LevelDef): void {
  hud.hideVictory();
  editor.open(level);
  sound.updateContinuous(0, 0, tuning.muted);
}

function closeEditor(): void {
  if (!editor.isOpen()) return;
  editor.close();
  viewport = renderer.resize();
  holdBlocked = true;
}

function exitEditor(): void {
  closeEditor();
  // A playtest, or a finished run whose victory panel is gone, is nothing to go back to.
  if (mode === 'playing' && (activeCustom?.fromEditor || sim.completed)) openOverworld(sim.levelDef);
  else hud.setMode(mode);
}

async function copyShareLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(buildShareUrl(activeCustom?.level ?? editor.getLevel()));
    hud.showShareResult(true);
  } catch {
    hud.showShareResult(false);
  }
}

// ---------------------------------------------------------------- Settings

function applyTuning(next: TuningConfig): void {
  tuning = next;
  saveTuning(tuning);
  input.trackpadMode = tuning.trackpadMode;
  hud.syncTuning(tuning);
}

function toggleMute(): void {
  applyTuning({ ...tuning, muted: !tuning.muted });
}

// ---------------------------------------------------------------- Frames

function onSimEvent(event: GameEvent): void {
  sound.handleEvent(event, tuning.muted);
  if (event.type !== 'level_complete') return;

  const level = sim.levelDef;
  if (!activeCustom) {
    saveRecord(level.id, {
      bestTime: event.time,
      bestActions: event.actions,
      completed: true,
      ghost: sim.currentGhostRecording,
    });
    records = loadRecords();
  }
  hud.showVictory(level, event.time, event.actions, event.parTime, event.parActions, level.id === FINAL_LEVEL_ID);
}

function playFrame(frame: FrameInput, dt: number, nowSec: number): void {
  if (frame.mapPressed) {
    if (activeCustom?.fromEditor) openEditor();
    else openOverworld(sim.levelDef);
    return;
  }
  if (frame.nextPressed && sim.completed) {
    nextLevel();
    return;
  }

  let restartPressed = frame.restartPressed || pendingRestart;
  pendingRestart = false;
  if (restartPressed) {
    hud.hideVictory();
    if (sim.completed) {
      restartLevel();
      restartPressed = false;
    }
  }

  stepSim(sim, { ...frame, restartPressed }, tuning, dt, viewport, onSimEvent);

  const over = sim.completed || sim.dead;
  const charge = over ? 0 : sim.sentinels.reduce((max, eye) => Math.max(max, eye.charge), 0);
  sound.updateContinuous(charge, over ? 0 : sim.portal.holdProgress, tuning.muted);
  hud.updatePlaying(sim, records[sim.levelDef.id], tuning);
  renderer.renderLevel(sim, tuning, { x: frame.mouseX, y: frame.mouseY }, frame.mouseInside, nowSec);
}

/** The level whose node is nearest to the point, if within `radius` of it. */
function levelAt(x: number, y: number, radius: number): LevelDef | null {
  let found: LevelDef | null = null;
  let best = radius;
  for (const level of LEVELS) {
    const distance = Math.hypot(x - level.overworldPos.x, y - level.overworldPos.y);
    if (distance <= best) {
      found = level;
      best = distance;
    }
  }
  return found;
}

function overworldFrame(frame: FrameInput, dt: number, nowSec: number): void {
  stepOverworld(overworldCamera, overworldAnchorEffects, frame, tuning, dt, viewport, (event) =>
    sound.handleEvent(event, tuning.muted),
  );
  sound.updateContinuous(0, 0, tuning.muted);

  const cursor = screenToWorld(overworldCamera, viewport, frame.mouseX, frame.mouseY);
  const hovered = frame.mouseInside ? levelAt(cursor.x, cursor.y, nodeRadius) : null;
  const centred = levelAt(overworldCamera.x, overworldCamera.y, nodeRadius * CENTRED_RADII);

  const chosen = hovered ?? centred;
  if (frame.nextPressed && chosen) {
    enterLevel(chosen);
    return;
  }

  const target = centred && overworldCamera.zoom >= ENTER_ZOOM ? centred : null;
  if (target) {
    if (target.id !== enteringLevelId) {
      enteringLevelId = target.id;
      enterProgress = 0;
    }
    enterProgress += dt * ENTER_RATE;
    if (enterProgress >= 1) {
      enterLevel(target);
      return;
    }
  } else {
    enteringLevelId = null;
    enterProgress = 0;
  }

  hud.updateOverworld(LEVELS, records, chosen);
  renderer.renderOverworld(
    overworldCamera,
    LEVELS,
    CHAPTERS,
    records,
    chosen?.id ?? null,
    enteringLevelId,
    enterProgress,
    overworldAnchorEffects,
    tuning,
    { x: frame.mouseX, y: frame.mouseY },
    nowSec,
  );
}

let last = performance.now();

function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
  last = now;
  const nowSec = now / 1000;

  // Consumed even while editing, so nothing is left queued for the game.
  let frame = input.consumeFrameInput(nowSec);
  if (editor.isOpen()) {
    sound.updateContinuous(0, 0, tuning.muted);
    editor.render(nowSec);
    requestAnimationFrame(tick);
    return;
  }
  if (holdBlocked) {
    if (!frame.lmbHeld && !frame.rmbHeld) holdBlocked = false;
    else frame = { ...frame, lmbHoldActive: false, rmbHoldActive: false };
  }
  if (frame.mutePressed) toggleMute();

  if (mode === 'playing') playFrame(frame, dt, nowSec);
  else overworldFrame(frame, dt, nowSec);

  requestAnimationFrame(tick);
}

/** Plays the level held by the address, if there is a valid one. */
function openLevelLink(link: string): boolean {
  const level = decodeLevelFromHash(link);
  if (level) launchCustomLevel(level, false);
  return level !== null;
}

window.addEventListener('hashchange', () => openLevelLink(window.location.hash));

// A shared link wins. Otherwise a new player starts inside the first level, everyone else on the map.
if (openLevelLink(window.location.hash || window.location.search)) {
  // Already playing it.
} else if (!records['1-1']?.completed) {
  launchLevel(LEVELS[0]);
} else {
  const campaign = LEVELS.filter((l) => l.chapter !== SANDBOX_CHAPTER);
  openOverworld(campaign.find((l) => !records[l.id]?.completed) ?? campaign[campaign.length - 1]);
}
requestAnimationFrame(tick);
