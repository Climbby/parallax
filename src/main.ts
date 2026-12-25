// Entry point: owns the app mode and the frame loop, and wires the modules together.
// index.html already loads style.css.
import { SoundEngine } from './audio/audio';
import {
  fetchCommunityLevel,
  recordCommunityClear,
  recordCommunityPlay,
  toggleCommunityLike,
  type CommunityLevelSummary,
} from './community/api';
import { CommunityHub } from './community/hub';
import { loadMyLevels, markMyLevelVerified, upsertMyLevel } from './community/myLevels';
import { buildShareUrl, createBlankCustomLevel, decodeLevelFromHash, encodeLevelToHash } from './editor/codec';
import { LevelEditor } from './editor/editor';
import { createCamera, DEFAULT_TUNING, screenToWorld } from './engine/camera';
import { InputController, isTextEntry, type FrameInput } from './engine/input';
import { createSimState, stepOverworld, stepSim } from './engine/simulation';
import { loadRecords, loadTuning, saveRecord, saveTuning } from './engine/storage';
import { langTag, setLang, t, type Lang } from './i18n';
import { getChapters, SANDBOX_CHAPTER } from './levels/chapters';
import { LEVELS } from './levels/levels';
import { localizeLevel } from './levels/localize';
import { overworldNodeRadius, Renderer } from './render/renderer';
import { SkinModal } from './skins/skinModal';
import { loadSkinSelection, SKINS } from './skins/skins';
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
let skinSelection = loadSkinSelection();
// Cleared records can lock a saved skin again. The accent is always free.
if (!SKINS.find((skin) => skin.id === skinSelection.skinId)?.checkUnlock(records, LEVELS).unlocked) {
  skinSelection = { ...skinSelection, skinId: 'aperture' };
}
renderer.setSkin(skinSelection);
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
    onOpenEditor: openFromHud,
    onOpenCommunity: openCommunity,
    onOpenSkins: openSkins,
    onBackToEditor: () => openEditor(),
    onCopyShareLink: () => void copyShareLink(),
    onLanguageChange: changeLanguage,
  },
  hudRoot,
);
// After the HUD, which replaces everything inside its root.
const skinModal = new SkinModal(hudRoot, LEVELS, {
  onChange: (sel) => {
    skinSelection = sel;
    renderer.setSkin(sel);
  },
  onClose: closedSkins,
});
const editor = new LevelEditor(hudRoot, canvas, {
  onTestLevel: (level) => {
    const saved = upsertMyLevel(level, editingLocalId);
    editingLocalId = saved.localId;
    launchCustomLevel(saved.level, true, { localId: saved.localId, code: saved.code });
  },
  onExit: exitEditor,
  onNewLevel: () => {
    saveDraft();
    editingLocalId = undefined;
    editorBaseCode = encodeLevelToHash(createBlankCustomLevel());
  },
});
const hub = new CommunityHub(hudRoot, {
  onPlayCommunityLevel: (item, level) => {
    clearLevelLink();
    playCommunityLevel(item, level);
  },
  onPlayLocalLevel: (saved) => {
    clearLevelLink();
    launchCustomLevel(saved.level, false, { localId: saved.localId, code: saved.code });
  },
  onEditLocalLevel: (saved) => openEditor({ level: saved.level, localId: saved.localId }),
  onNewLevel: () => openEditor({ level: createBlankCustomLevel() }),
  onClose: resumeScreen,
});

document.documentElement.lang = langTag();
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
let activeCustom: CustomRun | null = null;
/** The My Levels entry that holds the editor's draft, once it has one. */
let editingLocalId: string | undefined;
/** The draft as it was opened: an untouched one without an entry is not worth saving. */
let editorBaseCode = '';
/** Grows on every change of screen, so a slow link never takes over from a newer one. */
let screenId = 0;

interface CustomRun {
  level: LevelDef;
  fromEditor: boolean;
  /** Set for one of the player's own levels, with the version being played. */
  localId?: string;
  code?: string;
  community?: CommunityLevelSummary;
}

// ---------------------------------------------------------------- Modes

/** Shared by campaign and custom levels, so it leaves `activeCustom` alone. */
function startLevel(level: LevelDef): void {
  screenId++;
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
  startLevel(localizeLevel(level, isTouchDevice));
}

function launchCustomLevel(
  level: LevelDef,
  fromEditor: boolean,
  source: Pick<CustomRun, 'localId' | 'code' | 'community'> = {},
): void {
  closeEditor();
  hub.close();
  skinModal.close();
  activeCustom = { ...source, level, fromEditor };
  if (fromEditor) clearLevelLink();
  startLevel(level);
  hud.setCustomMode(true, fromEditor);
}

function enterLevel(level: LevelDef): void {
  sound.playEnterLevel(tuning.muted);
  launchLevel(level);
}

function openOverworld(level: LevelDef): void {
  screenId++;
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
  // Another go at a community level counts as another play, so its clear rate stays honest.
  if (activeCustom?.community) recordCommunityPlay(activeCustom.community.id).catch(() => {});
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
  // By id: the level being played may be a copy made by localizeLevel().
  const next = LEVELS[LEVELS.findIndex((l) => l.id === levelDef.id) + 1];
  if (activeCustom || levelDef.id === FINAL_LEVEL_ID || levelDef.chapter === SANDBOX_CHAPTER || !next) {
    openOverworld(levelDef);
  } else {
    launchLevel(next);
  }
}

// ---------------------------------------------------------------- Editor

function openEditor(source?: { level: LevelDef; localId?: string }): void {
  screenId++;
  hud.hideVictory();
  hub.close();
  if (source) editingLocalId = source.localId;
  // Deleted in the hub since: saving under its id would bring it back.
  else if (!loadMyLevels().some((saved) => saved.localId === editingLocalId)) editingLocalId = undefined;
  editor.open(source?.level);
  editorBaseCode = encodeLevelToHash(editor.getLevel());
  sound.updateContinuous(0, 0, tuning.muted);
}

/** The HUD's Editor buttons: a level from a link or the hub is opened, anything else resumes the draft. */
function openFromHud(): void {
  if (!activeCustom || activeCustom.fromEditor) return openEditor();
  const { level, localId } = activeCustom;
  // The entry may have been edited or deleted since this run started.
  const saved = loadMyLevels().find((entry) => entry.localId === localId);
  openEditor(saved ? { level: saved.level, localId: saved.localId } : { level });
}

/** Keeps the editor's draft in My Levels, so leaving never loses work. */
function saveDraft(): void {
  const level = editor.getLevel();
  if (!editingLocalId && encodeLevelToHash(level) === editorBaseCode) return;
  editingLocalId = upsertMyLevel(level, editingLocalId).localId;
}

function closeEditor(): void {
  if (!editor.isOpen()) return;
  editor.close();
  // After closing, which commits a field still being typed in.
  saveDraft();
  viewport = renderer.resize();
  holdBlocked = true;
}

function exitEditor(): void {
  closeEditor();
  resumeScreen();
}

/** Back to what was on screen before the editor or the hub. */
function resumeScreen(): void {
  holdBlocked = true;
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

// ---------------------------------------------------------------- Skins

function openSkins(): void {
  screenId++;
  closeEditor();
  hub.close();
  hud.hideVictory();
  skinModal.open(records, skinSelection);
  sound.updateContinuous(0, 0, tuning.muted);
}

function closedSkins(): void {
  holdBlocked = true;
  // A finished run lost its victory panel on the way in, so it can't be left on screen.
  if (mode !== 'playing' || !sim.completed) return;
  if (activeCustom?.fromEditor) openEditor();
  else openOverworld(sim.levelDef);
}

// ---------------------------------------------------------------- Community

function openCommunity(): void {
  screenId++;
  closeEditor();
  hud.hideVictory();
  sound.updateContinuous(0, 0, tuning.muted);
  hub.open();
}

function playCommunityLevel(item: CommunityLevelSummary, level: LevelDef): void {
  recordCommunityPlay(item.id).catch(() => {});
  launchCustomLevel(level, false, { community: item });
}

/** Adds the like and record controls to the victory panel, then sends the clear. */
function finishCommunityRun(run: CustomRun, item: CommunityLevelSummary, time: number, actions: number): void {
  const finished = sim;
  let record = { isNewWr: false, wrTime: item.wrTime, wrHolder: item.wrHolder };
  let liking = false;
  const show = (): void => {
    if (sim !== finished || activeCustom !== run || !sim.completed) return;
    hud.setCommunityVictory({
      ...record,
      id: item.id,
      liked: item.likedByMe,
      likes: item.likes,
      onToggleLike: () => void toggleLike(),
      onBackToCommunity: openCommunity,
    });
  };
  const toggleLike = async (): Promise<void> => {
    if (liking) return;
    liking = true;
    try {
      const { liked, likes } = await toggleCommunityLike(item.id);
      item.likedByMe = liked;
      item.likes = likes;
      show();
    } catch (error) {
      hud.showNotice(error instanceof Error ? error.message : t('errorLike'));
    } finally {
      liking = false;
    }
  };
  show();
  recordCommunityClear(item.id, time, actions)
    .then((result) => {
      record = result;
      Object.assign(item, { wrTime: result.wrTime, wrHolder: result.wrHolder });
      show();
    })
    .catch(() => {});
}

const communityIdIn = (hash: string): string | null => /^#c=([a-z0-9]{8})$/.exec(hash)?.[1] ?? null;

async function openCommunityLink(id: string): Promise<void> {
  const request = ++screenId;
  try {
    const { level: item } = await fetchCommunityLevel(id);
    if (request !== screenId) return;
    const level = decodeLevelFromHash(item.code);
    if (!level) {
      hud.showNotice(t('errorBrokenLevel'));
      return;
    }
    playCommunityLevel(item, level);
    // Kept in the address, so a reload opens the same level.
    window.history.replaceState(null, '', `${window.location.pathname}#c=${id}`);
  } catch (error) {
    if (request === screenId) hud.showNotice(error instanceof Error ? error.message : t('errorOpenLevel'));
  }
}

// ---------------------------------------------------------------- Settings

function applyTuning(next: TuningConfig): void {
  tuning = next;
  saveTuning(tuning);
  input.trackpadMode = tuning.trackpadMode;
  hud.syncTuning(tuning);
}

function changeLanguage(lang: Lang): void {
  setLang(lang);
  document.documentElement.lang = langTag();
  // Swapped in place, so the run goes on.
  if (mode === 'playing' && !activeCustom) {
    sim.levelDef = localizeLevel(sim.levelDef, isTouchDevice);
    sim.hints = (sim.levelDef.hints ?? []).map((hint) => ({ ...hint }));
  }
  hud.refreshLanguage();
  skinModal.refreshLanguage();
  hub.refreshLanguage();
  editor.refreshLanguage();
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
      bothPar: event.bothPar,
      ghost: sim.currentGhostRecording,
    });
    records = loadRecords();
  }
  hud.showVictory(level, event.time, event.actions, event.parTime, event.parActions, level.id === FINAL_LEVEL_ID, event.bothPar);

  const run = activeCustom;
  if (!run) return;
  // Only the version that is saved now counts: the draft may have changed since this one started.
  if (run.localId && loadMyLevels().some((saved) => saved.localId === run.localId && saved.code === run.code)) {
    markMyLevelVerified(run.localId, event.time, event.actions);
  }
  if (run.community) finishCommunityRun(run, run.community, event.time, event.actions);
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
    getChapters(),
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
  if (editor.isOpen() || hub.isOpen() || skinModal.isOpen()) {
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

window.addEventListener('hashchange', () => {
  const id = communityIdIn(window.location.hash);
  if (id) void openCommunityLink(id);
  else openLevelLink(window.location.hash);
});
/** F toggles fullscreen. The editor uses the same key to fit the view. */
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyF' || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (editor.isOpen() || hub.isOpen() || skinModal.isOpen()) return;
  // The path, not the target: the problem report types inside a shadow root.
  const target = e.composedPath()[0];
  if (isTextEntry(target ?? null)) return;
  if (target !== document.body && target !== canvas && !hudRoot.contains(target as Node)) return;
  e.preventDefault();
  hud.toggleFullscreen();
});
window.addEventListener('pagehide', () => {
  if (editor.isOpen()) saveDraft();
});

// Read before the first screen, which may clear the address.
const communityLink = communityIdIn(window.location.hash);

// A shared link wins. Otherwise a new player starts inside the first level, everyone else on the map.
if (openLevelLink(window.location.hash || window.location.search)) {
  // Already playing it.
} else if (!records['1-1']?.completed) {
  launchLevel(LEVELS[0]);
} else {
  const campaign = LEVELS.filter((l) => l.chapter !== SANDBOX_CHAPTER);
  openOverworld(campaign.find((l) => !records[l.id]?.completed) ?? campaign[campaign.length - 1]);
}
if (communityLink) void openCommunityLink(communityLink);
requestAnimationFrame(tick);
