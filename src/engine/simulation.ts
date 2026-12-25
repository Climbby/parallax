import type {
  AnchorEffect,
  AnchorPin,
  CameraState,
  DeathReason,
  GameEvent,
  GhostSample,
  LevelDef,
  MicroSwitch,
  SimState,
  TuningConfig,
  Vec2,
  Wall,
  Zone,
} from '../types';
import {
  applyZoomImpulse,
  clamp,
  createCamera,
  pivotFraction,
  screenToWorld,
  stepCamera,
  worldToScreen,
  type Viewport,
  type ZoomPivot,
} from './camera';
import type { FrameInput } from './input';

type Emit = (e: GameEvent) => void;

/** Longest step simulated at once, so a stalled tab doesn't fling the player. */
const MAX_DT = 0.05;

export const DEATH_DELAY = 0.5;
export const ANCHOR_EFFECT_LIFE = 0.45;
export const TRAIL_LIFE = 0.65;
export const DEFAULT_SHATTER_SPEED = 220;
export const DEFAULT_CHASM_MAX_ZOOM = 1.2;

/** Seconds of continuous hold that cost one action. */
const HOLD_ACTION_TIME = 0.35;
/** Seconds a slingshot boost lasts when a continuous zoom spends it. */
const BOOST_WINDOW = 0.35;
const CONTINUOUS_EFFECT_INTERVAL = 0.1;
/** A trackpad scroll that pauses this long starts a new action. */
const WHEEL_IDLE_RESET = 0.35;

const RING_COOLDOWN = 1.6;
const RING_ACTIVE_TIME = 0.6;
const SENTINEL_MARGIN_PX = 8;
const SENTINEL_DECAY = 0.85;
const PORTAL_FILL = 2.2;
const PORTAL_DECAY = 1.8;
const FOG_RATE = 3;
/** The player counts as small enough for a switch up to this many times its radius. */
const SWITCH_SIZE_RATIO = 4;

const TRAIL_INTERVAL = 0.018;
const TRAIL_MAX = 45;
const GHOST_INTERVAL = 0.05;
/** Ten minutes. */
const GHOST_MAX = 12000;
const PARTICLE_MAX = 600;
const SHAKE_DECAY = 7;

const RESOLVE_PASSES = 12;
/** Overlap, as a fraction of the player radius, that still counts as merely touching. */
const CONTACT_SLOP = 1e-4;
const MAX_SUBSTEPS = 4000;
/** Largest log-zoom change per substep, so a growing player can't be pushed past a thin wall. */
const MAX_SUBSTEP_LOG_ZOOM = 0.2;
/** Spike overlap, as a fraction of the player radius, forgiven as a graze. About half a pixel. */
const SPIKE_GRAZE = 0.04;
/** Seconds the player may hang over a chasm while too small. */
const CHASM_GRACE = 0.08;
/** Smoothing only creeps up on the last fraction of a zoom, so being this close counts. */
const CHASM_ZOOM_TOLERANCE = 1.005;
/** Touching the same wall again within this long is one contact, not a new bump. */
const CONTACT_GAP = 0.15;

const CYAN = ['#8ff2ff', '#4cd9f5', '#d8fbff'];
const AMBER = ['#e0a64a', '#ffd48a', '#fff0d0'];
const EMERALD = ['#4cc38a', '#9cf0c6', '#dcfff0'];
const CRIMSON = ['#ef6a6a', '#ff3b4e', '#ffc2c2'];
const SPARKS = ['#f43f5e', '#ffffff', '#ff8fa3'];
const VOID = ['#22d3ee', '#f59e0b', '#64748b', '#e6fbff'];
const CELEBRATION = [...AMBER, ...EMERALD, '#f2f4f8'];

// ---------------------------------------------------------------- Private state

/** Timers behind the zoom controls, for a level or for the overworld. */
interface ZoomControl {
  holdDir: 1 | -1 | 0;
  holdTime: number;
  /** Ignores a button still held from before a restart until it is let go. */
  holdLocked: boolean;
  boost: number;
  boostLeft: number;
  effectWait: number;
  /** Part of the last counted wheel notch not scrolled yet. */
  wheelCredit: number;
  wheelDir: number;
  wheelIdle: number;
}

interface SimPrivate {
  control: ZoomControl;
  trailTimer: number;
  ghostTimer: number;
  /** Wall id to the elapsedTime of its latest contact. */
  contacts: Map<string, number>;
  /** Seconds and world units spent over a chasm while too small; both 0 when safe. */
  chasmTime: number;
  chasmTravel: number;
}

const simPrivate = new WeakMap<SimState, SimPrivate>();
const overworldControls = new WeakMap<CameraState, ZoomControl>();

function createControl(): ZoomControl {
  return {
    holdDir: 0,
    holdTime: 0,
    holdLocked: false,
    boost: 1,
    boostLeft: 0,
    effectWait: 0,
    wheelCredit: 0,
    wheelDir: 0,
    wheelIdle: 0,
  };
}

function privateOf(state: SimState): SimPrivate {
  let data = simPrivate.get(state);
  if (!data) {
    data = { control: createControl(), trailTimer: 0, ghostTimer: 0, contacts: new Map(), chasmTime: 0, chasmTravel: 0 };
    simPrivate.set(state, data);
  }
  return data;
}

// ---------------------------------------------------------------- Creation

export function createSimState(levelDef: LevelDef, ghostPlayback?: GhostSample[] | null): SimState {
  const { start } = levelDef;
  const camera = createCamera(start.x, start.y, start.zoom, levelDef.minZoom, levelDef.maxZoom);
  return {
    levelDef,
    camera,
    walls: levelDef.walls.map((w) => ({ ...w, broken: false, open: false })),
    slingshots: (levelDef.slingshots ?? []).map((s) => ({ ...s, cooldown: 0, activeTimer: 0 })),
    sentinels: (levelDef.sentinels ?? []).map((s) => ({ ...s, charge: 0, seeing: false, fired: false })),
    switches: (levelDef.switches ?? []).map((s) => ({ ...s, activated: false })),
    anchors: (levelDef.anchors ?? []).map((a) => ({ ...a })),
    zones: (levelDef.zones ?? []).map((z) => ({ ...z })),
    portal: { ...levelDef.portal, holdProgress: 0 },
    hints: (levelDef.hints ?? []).map((h) => ({ ...h })),
    particles: [],
    anchorEffects: [],
    trail: [],
    elapsedTime: 0,
    actionCount: 0,
    slingshotBoost: 1,
    dead: false,
    deathTimer: 0,
    deathReason: null,
    completed: false,
    screenShake: 0,
    activeAnchorPin: null,
    inInvertedZone: false,
    fogIntensity: 0,
    ghostPlayback: ghostPlayback ?? null,
    currentGhostRecording: [{ t: 0, x: camera.x, y: camera.y, zoom: camera.zoom }],
  };
}

/** Resets in place, so references to the state held elsewhere stay valid. */
function restart(state: SimState, emit: Emit): void {
  Object.assign(state, createSimState(state.levelDef, state.ghostPlayback));
  simPrivate.delete(state);
  privateOf(state).control.holdLocked = true;
  emit({ type: 'restart' });
}

// ---------------------------------------------------------------- Zoom controls

interface ZoomContext {
  camera: CameraState;
  effects: AnchorEffect[];
  control: ZoomControl;
  viewport: Viewport;
  inverted: boolean;
  pin: Vec2 | null;
  /** Boost waiting for the next zoom; 1 when none. */
  boost: number;
  actions: number;
  emit: Emit;
}

/** Zooms by a log amount in the pressed direction. Null when already at the limit. */
function zoomBy(
  ctx: ZoomContext,
  input: FrameInput,
  pressed: 1 | -1,
  logAmount: number,
): { dir: 1 | -1; pivot: ZoomPivot } | null {
  const dir = ctx.inverted ? (pressed === 1 ? -1 : 1) : pressed;
  const before = ctx.camera.targetZoom;
  const pivot = applyZoomImpulse(
    ctx.camera,
    ctx.viewport,
    input.mouseX,
    input.mouseY,
    Math.exp(dir * logAmount),
    ctx.pin,
  );
  return Math.abs(Math.log(ctx.camera.targetZoom / before)) < 1e-9 ? null : { dir, pivot };
}

function addAnchorEffect(ctx: ZoomContext, dir: 1 | -1, pivot: ZoomPivot, strength: number): void {
  ctx.effects.push({ ...pivot, direction: dir, age: 0, strength });
}

function emitZoom(ctx: ZoomContext, dir: 1 | -1, boosted: boolean): void {
  ctx.emit({
    type: 'zoom_impulse',
    dir,
    zoom: ctx.camera.targetZoom,
    speed: ctx.camera.speed,
    inverted: ctx.inverted,
    boosted,
  });
}

/** One tap or wheel notch. The boost scales the exponent, so it strengthens both directions. */
function zoomImpulse(ctx: ZoomContext, input: FrameInput, pressed: 1 | -1, logFactor: number): void {
  const boosted = ctx.boost !== 1;
  const zoomed = zoomBy(ctx, input, pressed, logFactor * ctx.boost);
  if (!zoomed) return;
  ctx.boost = 1;
  ctx.actions++;
  addAnchorEffect(ctx, zoomed.dir, zoomed.pivot, boosted ? 1 : 0.8);
  emitZoom(ctx, zoomed.dir, boosted);
}

/** A slice of a hold or trackpad scroll. Returns the actual direction, or null at the limit. */
function zoomContinuous(
  ctx: ZoomContext,
  input: FrameInput,
  pressed: 1 | -1,
  logAmount: number,
): 1 | -1 | null {
  const c = ctx.control;
  const picksUpBoost = ctx.boost !== 1;
  const boost = picksUpBoost ? ctx.boost : c.boostLeft > 0 ? c.boost : 1;
  const zoomed = zoomBy(ctx, input, pressed, logAmount * boost);
  if (!zoomed) return null;
  if (picksUpBoost) {
    c.boost = ctx.boost;
    c.boostLeft = BOOST_WINDOW;
    ctx.boost = 1;
    emitZoom(ctx, zoomed.dir, true);
  }
  if (c.effectWait <= 0) {
    c.effectWait = CONTINUOUS_EFFECT_INTERVAL;
    addAnchorEffect(ctx, zoomed.dir, zoomed.pivot, boost !== 1 ? 0.8 : 0.45);
  }
  return zoomed.dir;
}

function applyZoomInput(ctx: ZoomContext, input: FrameInput, tuning: TuningConfig, dt: number): void {
  const c = ctx.control;
  c.boostLeft = Math.max(0, c.boostLeft - dt);
  c.effectWait = Math.max(0, c.effectWait - dt);

  const tapLog = Math.log(Math.max(1, tuning.tapZoomFactor));
  for (let i = 0; i < input.lmbTapCount; i++) zoomImpulse(ctx, input, 1, tapLog);
  for (let i = 0; i < input.rmbTapCount; i++) zoomImpulse(ctx, input, -1, tapLog);

  applyHold(ctx, input, tuning, dt);
  applyWheel(ctx, input, tuning, dt);
}

function applyHold(ctx: ZoomContext, input: FrameInput, tuning: TuningConfig, dt: number): void {
  const c = ctx.control;
  const { lmbHoldActive: zoomIn, rmbHoldActive: zoomOut } = input;
  if (!input.lmbHeld && !input.rmbHeld) c.holdLocked = false;

  const pressed = c.holdLocked || zoomIn === zoomOut ? 0 : zoomIn ? 1 : -1;
  if (pressed !== c.holdDir) {
    c.holdDir = pressed;
    c.holdTime = 0;
  }
  if (pressed === 0) return;

  const dir = zoomContinuous(ctx, input, pressed, tuning.holdZoomRate * dt);
  if (dir === null) return;
  c.holdTime += dt;
  if (c.holdTime >= HOLD_ACTION_TIME) {
    c.holdTime -= HOLD_ACTION_TIME;
    ctx.actions++;
    emitZoom(ctx, dir, c.boostLeft > 0);
  }
}

function applyWheel(ctx: ZoomContext, input: FrameInput, tuning: TuningConfig, dt: number): void {
  const c = ctx.control;
  const steps = input.wheelDeltaSteps;
  if (steps === 0) {
    c.wheelIdle += dt;
    if (c.wheelIdle > WHEEL_IDLE_RESET) c.wheelCredit = 0;
    return;
  }
  const pressed = steps > 0 ? 1 : -1;
  const size = Math.abs(steps);
  const notchLog = Math.log(Math.max(1, tuning.wheelZoomFactor));
  c.wheelIdle = 0;
  if (pressed !== c.wheelDir) c.wheelCredit = 0;
  c.wheelDir = pressed;

  if (Number.isInteger(size)) {
    for (let i = 0; i < size; i++) zoomImpulse(ctx, input, pressed, notchLog);
    return;
  }

  // Trackpads send a stream of fractions: each full notch's worth is one action, counted
  // as it begins so that a short flick isn't free.
  const dir = zoomContinuous(ctx, input, pressed, notchLog * size);
  if (dir === null) return;
  const missing = size - c.wheelCredit;
  if (missing <= 1e-6) {
    c.wheelCredit = Math.max(0, -missing);
    return;
  }
  const notches = Math.ceil(missing - 1e-6);
  c.wheelCredit = Math.max(0, notches - missing);
  ctx.actions += notches;
  emitZoom(ctx, dir, c.boostLeft > 0);
}

// ---------------------------------------------------------------- Effects

/** Removes items for which `keep` is false, without replacing the array. */
function retain<T>(items: T[], keep: (item: T) => boolean): void {
  let kept = 0;
  for (const item of items) if (keep(item)) items[kept++] = item;
  items.length = kept;
}

function stepAnchorEffects(effects: AnchorEffect[], dt: number): void {
  retain(effects, (e) => {
    const left = ANCHOR_EFFECT_LIFE - e.age;
    e.age += dt;
    if (e.age >= ANCHOR_EFFECT_LIFE) return false;
    e.strength *= (ANCHOR_EFFECT_LIFE - e.age) / left;
    return true;
  });
}

function stepEffects(state: SimState, dt: number): void {
  stepAnchorEffects(state.anchorEffects, dt);
  retain(state.trail, (p) => (p.age += dt) < TRAIL_LIFE);

  const drag = Math.exp(-2.2 * dt);
  retain(state.particles, (p) => {
    p.life -= dt;
    if (p.life <= 0) return false;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= drag;
    p.vy *= drag;
    p.alpha = p.life / p.maxLife;
    return true;
  });

  state.screenShake *= Math.exp(-SHAKE_DECAY * dt);
  if (state.screenShake < 0.05) state.screenShake = 0;
}

function shake(state: SimState, amount: number): void {
  state.screenShake = Math.max(state.screenShake, amount);
}

interface Burst {
  count: number;
  colors: string[];
  /** CSS pixels per second and CSS pixels: bursts look the same at every zoom. */
  speed: number;
  size: number;
  life: number;
  /** Spawn inside this rectangle and fly out from its centre. */
  area?: { w: number; h: number };
  drift?: Vec2;
  /** Fly towards the centre instead of away from it. */
  inward?: boolean;
}

function spawnBurst(state: SimState, x: number, y: number, burst: Burst): void {
  const { zoom } = state.camera;
  for (let i = 0; i < burst.count; i++) {
    const offX = burst.area ? (Math.random() - 0.5) * burst.area.w : 0;
    const offY = burst.area ? (Math.random() - 0.5) * burst.area.h : 0;
    const angle =
      offX || offY
        ? Math.atan2(offY, offX) + (Math.random() - 0.5) * 1.2
        : ((i + Math.random()) / burst.count) * Math.PI * 2;
    const speed = ((burst.inward ? -1 : 1) * burst.speed * (0.35 + Math.random() * 0.9)) / zoom;
    const life = burst.life * (0.6 + Math.random() * 0.6);
    state.particles.push({
      x: x + offX,
      y: y + offY,
      vx: Math.cos(angle) * speed + (burst.drift?.x ?? 0),
      vy: Math.sin(angle) * speed + (burst.drift?.y ?? 0),
      size: (burst.size * (0.5 + Math.random())) / zoom,
      color: burst.colors[i % burst.colors.length],
      alpha: 1,
      life,
      maxLife: life,
    });
  }
  const excess = state.particles.length - PARTICLE_MAX;
  if (excess > 0) state.particles.splice(0, excess);
}

// ---------------------------------------------------------------- Death

function killPlayer(state: SimState, reason: DeathReason, shakeAmount: number, burst: Burst, emit: Emit): void {
  const { camera } = state;
  state.dead = true;
  state.deathTimer = DEATH_DELAY;
  state.deathReason = reason;
  shake(state, shakeAmount);
  spawnBurst(state, camera.x, camera.y, burst);
  stopCamera(camera);
  emit({ type: 'player_death', reason, x: camera.x, y: camera.y });
}

/** Whether a player at this zoom is big enough to span the chasm. */
export function spansChasm(zone: Zone, zoom: number): boolean {
  return zoom <= (zone.chasmMaxZoom ?? DEFAULT_CHASM_MAX_ZOOM) * CHASM_ZOOM_TOLERANCE;
}

/**
 * Spikes and chasms, checked on every substep so that no dash skips them.
 * `travel` and `dt` are the distance and time since the last check. True when one kills.
 */
function touchHazards(
  state: SimState,
  data: SimPrivate,
  spikes: Wall[],
  tuning: TuningConfig,
  travel: number,
  dt: number,
  emit: Emit,
): boolean {
  const { camera } = state;
  const { x, y } = camera;
  const r = playerRadius(camera, tuning);

  for (const spike of spikes) {
    const hit = overlapWall(x, y, r, spike);
    if (!hit || hit.depth <= r * SPIKE_GRAZE) continue;
    killPlayer(state, 'spike', 12, { count: 44, colors: SPARKS, speed: 760, size: 3.5, life: 0.5 }, emit);
    return true;
  }

  let falling = false;
  let growing = true;
  for (const z of state.zones) {
    if (z.kind !== 'chasm' || !inZone(z, x, y) || spansChasm(z, camera.zoom)) continue;
    falling = true;
    if (!spansChasm(z, camera.targetZoom)) growing = false;
  }
  if (!falling) {
    data.chasmTime = data.chasmTravel = 0;
    return false;
  }
  data.chasmTime += dt;
  data.chasmTravel += travel;
  // A graze of the rim is forgiven, and so is a zoom out that is about to be big enough.
  // Distance counts too, or a fast enough dash would leap the chasm within the grace time.
  if (data.chasmTime < CHASM_GRACE && (growing || data.chasmTravel <= r)) return false;
  const area = { w: r * 14, h: r * 14 };
  killPlayer(state, 'chasm', 10, { count: 40, colors: VOID, speed: 230, size: 4, life: 0.5, area, inward: true }, emit);
  return true;
}

// ---------------------------------------------------------------- Movement and collision

function playerRadius(camera: CameraState, tuning: TuningConfig): number {
  return tuning.playerBaseScreenRadius / camera.zoom;
}

function blocks(wall: Wall): boolean {
  if (wall.kind === 'crystal') return !wall.broken;
  if (wall.kind === 'door') return !wall.open;
  if (wall.kind === 'spike') return false;
  return true;
}

interface Overlap {
  depth: number;
  /** Unit direction that pushes the player out. */
  nx: number;
  ny: number;
}

/** Circle against rectangle; null when they don't overlap. */
function overlapWall(x: number, y: number, r: number, wall: Wall): Overlap | null {
  const dx = x - clamp(x, wall.x, wall.x + wall.w);
  const dy = y - clamp(y, wall.y, wall.y + wall.h);
  if (dx !== 0 || dy !== 0) {
    const dist = Math.hypot(dx, dy);
    return dist < r ? { depth: r - dist, nx: dx / dist, ny: dy / dist } : null;
  }
  // The centre is inside, which only a bad start position can cause: leave by the nearest side.
  const left = x - wall.x;
  const right = wall.x + wall.w - x;
  const top = y - wall.y;
  const bottom = wall.y + wall.h - y;
  const nearest = Math.min(left, right, top, bottom);
  const depth = nearest + r;
  if (nearest === left) return { depth, nx: -1, ny: 0 };
  if (nearest === right) return { depth, nx: 1, ny: 0 };
  if (nearest === top) return { depth, nx: 0, ny: -1 };
  return { depth, nx: 0, ny: 1 };
}

function shatter(state: SimState, wall: Wall, emit: Emit): void {
  const { vx, vy } = state.camera;
  wall.broken = true;
  shake(state, 9);
  spawnBurst(state, wall.x + wall.w / 2, wall.y + wall.h / 2, {
    count: 24,
    colors: CYAN,
    speed: 420,
    size: 6,
    life: 0.8,
    area: { w: wall.w, h: wall.h },
    drift: { x: vx * 0.25, y: vy * 0.25 },
  });
  emit({ type: 'crystal_shatter', x: wall.x, y: wall.y, w: wall.w, h: wall.h });
}

/** Reports a bump when a contact begins; resting or sliding on the wall stays quiet. */
function touchWall(state: SimState, data: SimPrivate, wall: Wall, hit: Overlap, emit: Emit): void {
  const last = data.contacts.get(wall.id);
  data.contacts.set(wall.id, state.elapsedTime);
  if (last !== undefined && state.elapsedTime - last <= CONTACT_GAP) return;

  const { camera } = state;
  const impact = Math.max(0, -(camera.vx * hit.nx + camera.vy * hit.ny)) * camera.zoom;
  const intensity = clamp(impact / 900, 0.05, 1);
  const crystal = wall.kind === 'crystal';
  shake(state, (crystal ? 1.5 : 0.5) + intensity * 3);
  emit(
    crystal
      ? {
          type: 'wall_bump',
          intensity,
          crystal,
          neededSpeed: wall.shatterSpeed ?? DEFAULT_SHATTER_SPEED,
          actualSpeed: camera.speed,
        }
      : { type: 'wall_bump', intensity, crystal },
  );
}

/** Pushes the player out of every wall. False when there is no room for their size. */
function resolveWalls(
  state: SimState,
  data: SimPrivate,
  walls: Wall[],
  tuning: TuningConfig,
  emit: Emit,
): boolean {
  const { camera } = state;
  const r = playerRadius(camera, tuning);
  for (let pass = 0; ; pass++) {
    // Deepest first, so sliding over the seam between two flush walls never snags.
    let deepest: Overlap | null = null;
    let hitWall: Wall | null = null;
    for (const wall of walls) {
      if (!blocks(wall)) continue;
      const hit = overlapWall(camera.x, camera.y, r, wall);
      if (!hit) continue;
      if (wall.kind === 'crystal' && camera.speed >= (wall.shatterSpeed ?? DEFAULT_SHATTER_SPEED)) {
        shatter(state, wall, emit);
        continue;
      }
      if (!deepest || hit.depth > deepest.depth) {
        deepest = hit;
        hitWall = wall;
      }
    }
    if (!deepest || !hitWall) return true;
    if (pass === RESOLVE_PASSES) return deepest.depth <= r * CONTACT_SLOP;

    touchWall(state, data, hitWall, deepest, emit);
    const pushX = deepest.nx * deepest.depth;
    const pushY = deepest.ny * deepest.depth;
    camera.x += pushX;
    camera.y += pushY;
    camera.targetX += pushX;
    camera.targetY += pushY;
  }
}

/**
 * Steps the camera, then replays the motion in substeps shorter than half the player's
 * radius, so nothing is skipped or tunnelled through however fast the zoom is.
 * False when a hazard killed the player on the way.
 */
function movePlayer(
  state: SimState,
  data: SimPrivate,
  tuning: TuningConfig,
  dt: number,
  emit: Emit,
): boolean {
  const { camera } = state;
  const { x: x0, y: y0, zoom: z0 } = camera;
  stepCamera(camera, dt, tuning.smoothing);
  const { x: x1, y: y1, zoom: z1 } = camera;

  const logRange = Math.log(z1 / z0);
  const distance = Math.hypot(x1 - x0, y1 - y0);
  const zoomAt = (u: number) => (u === 1 ? z1 : z0 * Math.exp(logRange * u));
  const fractionAt = (u: number) => (u === 1 ? 1 : pivotFraction(z0, z1, zoomAt(u), u));

  // Wall pushes can't exceed the distance travelled plus the radius, hence the margin.
  const reach = distance * 2 + (3 * tuning.playerBaseScreenRadius) / Math.min(z0, z1);
  const near = state.walls.filter(
    (w) => x0 > w.x - reach && x0 < w.x + w.w + reach && y0 > w.y - reach && y0 < w.y + w.h + reach,
  );
  const walls = near.filter(blocks);
  const spikes = near.filter((w) => w.kind === 'spike');

  camera.x = x0;
  camera.y = y0;
  camera.zoom = z0;
  let canRevert = resolveWalls(state, data, walls, tuning, emit);
  if (touchHazards(state, data, spikes, tuning, 0, 0, emit)) return false;
  touchPickups(state, tuning, emit);

  let u = 0;
  let f = 0;
  let du = 1;
  for (let i = 0; i < MAX_SUBSTEPS && u < 1; i++) {
    du = Math.min(1 - u, du * 2);
    let nextU = u + du;
    let nextF = fractionAt(nextU);
    // The smaller radius of the substep belongs to whichever end is zoomed in further.
    while (
      Math.abs(logRange) * du > MAX_SUBSTEP_LOG_ZOOM ||
      (nextF - f) * distance >
      (0.5 * tuning.playerBaseScreenRadius) / Math.max(zoomAt(u), zoomAt(nextU))
    ) {
      du /= 2;
      nextU = u + du;
      nextF = fractionAt(nextU);
    }

    const { x, y, zoom, targetX, targetY } = camera;
    const stepX = (x1 - x0) * (nextF - f);
    const stepY = (y1 - y0) * (nextF - f);
    camera.x += stepX;
    camera.y += stepY;
    camera.zoom = zoomAt(nextU);
    let fits = resolveWalls(state, data, walls, tuning, emit);
    if (!fits && canRevert && camera.zoom >= zoom) {
      // Too big for the gap, but shrinking: wait at its mouth and slip in once small enough.
      camera.x = x;
      camera.y = y;
      camera.targetX = targetX - stepX;
      camera.targetY = targetY - stepY;
      fits = true;
    } else if (!fits && canRevert) {
      // Zooming out made the player too big for the gap: stop at the last size that fits.
      camera.x = camera.targetX = x;
      camera.y = camera.targetY = y;
      camera.zoom = camera.targetZoom = zoom;
      return !touchHazards(state, data, spikes, tuning, 0, dt * (1 - u), emit);
    }
    canRevert = fits;
    // After the walls had their say, so a spike behind a thin wall can't reach through it.
    const travel = Math.hypot(camera.x - x, camera.y - y);
    if (touchHazards(state, data, spikes, tuning, travel, dt * du, emit)) return false;
    u = nextU;
    f = nextF;
    touchPickups(state, tuning, emit);
  }
  return true;
}

function touchPickups(state: SimState, tuning: TuningConfig, emit: Emit): void {
  const { camera } = state;
  const r = playerRadius(camera, tuning);

  for (const ring of state.slingshots) {
    if (ring.cooldown > 0 || Math.hypot(camera.x - ring.x, camera.y - ring.y) > ring.radius + r) continue;
    state.slingshotBoost = ring.boostMultiplier;
    ring.cooldown = RING_COOLDOWN;
    ring.activeTimer = RING_ACTIVE_TIME;
    spawnBurst(state, ring.x, ring.y, { count: 18, colors: AMBER, speed: 260, size: 4, life: 0.6 });
    emit({ type: 'slingshot_charge', x: ring.x, y: ring.y });
  }

  for (const sw of state.switches) {
    if (!sw.activated && reachesSwitch(state, sw, r, tuning)) activateSwitch(state, sw, emit);
  }
}

/** Overlapping isn't enough while huge: be small, or have the centre on the switch itself. */
function reachesSwitch(state: SimState, sw: MicroSwitch, r: number, tuning: TuningConfig): boolean {
  const dist = Math.hypot(state.camera.x - sw.x, state.camera.y - sw.y);
  if (dist > sw.radius + r) return false;
  // Never ask for a smaller player than the level's zoom range allows.
  const smallest = tuning.playerBaseScreenRadius / state.camera.maxZoom;
  return dist <= sw.radius || r <= Math.max(sw.radius * SWITCH_SIZE_RATIO, smallest * 1.25);
}

function activateSwitch(state: SimState, sw: MicroSwitch, emit: Emit): void {
  sw.activated = true;
  shake(state, 2.5);
  spawnBurst(state, sw.x, sw.y, { count: 16, colors: EMERALD, speed: 220, size: 4, life: 0.6 });
  if (state.switches.every((s) => s.lockId !== sw.lockId || s.activated)) {
    for (const wall of state.walls) {
      if (wall.kind !== 'door' || wall.lockId !== sw.lockId || wall.open) continue;
      wall.open = true;
      shake(state, 4);
      spawnBurst(state, wall.x + wall.w / 2, wall.y + wall.h / 2, {
        count: 20,
        colors: EMERALD,
        speed: 180,
        size: 5,
        life: 0.8,
        area: { w: wall.w, h: wall.h },
      });
    }
  }
  emit({ type: 'switch_activate', x: sw.x, y: sw.y, lockId: sw.lockId });
}

// ---------------------------------------------------------------- Level rules

function inZone(z: Zone, x: number, y: number): boolean {
  return x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h;
}

function updateZones(state: SimState, dt: number): void {
  const { x, y, zoom } = state.camera;
  let inverted = false;
  let fogged = false;
  for (const z of state.zones) {
    if (!inZone(z, x, y)) continue;
    if (z.kind === 'inverted') inverted = true;
    else if (z.kind === 'macro_fog' && zoom <= (z.fogMaxZoom ?? Infinity)) fogged = true;
  }
  state.inInvertedZone = inverted;
  state.fogIntensity = clamp(state.fogIntensity + (fogged ? dt : -dt) * FOG_RATE, 0, 1);
}

function findAnchorPin(state: SimState, input: FrameInput, viewport: Viewport): AnchorPin | null {
  if (!input.mouseInside) return null;
  const cursor = screenToWorld(state.camera, viewport, input.mouseX, input.mouseY);
  let nearest: AnchorPin | null = null;
  let nearestDist = Infinity;
  for (const pin of state.anchors) {
    const dist = Math.hypot(cursor.x - pin.x, cursor.y - pin.y);
    if (dist <= pin.pullRadius && dist < nearestDist) {
      nearest = pin;
      nearestDist = dist;
    }
  }
  return nearest;
}

function stopCamera(camera: CameraState): void {
  camera.vx = 0;
  camera.vy = 0;
  camera.speed = 0;
}

/** True when a sentinel fires, which kills the player. */
function updateSentinels(state: SimState, viewport: Viewport, dt: number, emit: Emit): boolean {
  const { camera } = state;
  let highest = -1;
  let killed = false;
  for (const eye of state.sentinels) {
    // The margin is inside the screen edge: an eye must be properly in view to see you.
    const s = worldToScreen(camera, viewport, eye.x, eye.y);
    eye.seeing =
      s.x >= SENTINEL_MARGIN_PX &&
      s.y >= SENTINEL_MARGIN_PX &&
      s.x <= viewport.width - SENTINEL_MARGIN_PX &&
      s.y <= viewport.height - SENTINEL_MARGIN_PX;
    if (!eye.seeing) {
      eye.charge = Math.max(0, eye.charge - dt * SENTINEL_DECAY);
      continue;
    }
    eye.charge = Math.min(1, eye.charge + dt / Math.max(eye.chargeTime, 1e-3));
    highest = Math.max(highest, eye.charge);
    if (eye.charge >= 1) {
      eye.fired = true;
      killed = true;
    }
  }
  if (highest >= 0) emit({ type: 'sentinel_see', charge: highest });
  if (!killed) return false;

  killPlayer(state, 'sentinel', 14, { count: 36, colors: CRIMSON, speed: 480, size: 6, life: 0.7 }, emit);
  return true;
}

function updatePortal(state: SimState, dt: number, emit: Emit): void {
  const { camera, portal, levelDef } = state;
  const aligned =
    Math.hypot(camera.x - portal.x, camera.y - portal.y) <= portal.radius &&
    camera.zoom >= portal.targetZoomMin &&
    camera.zoom <= portal.targetZoomMax;
  const before = portal.holdProgress;
  portal.holdProgress = clamp(before + dt * (aligned ? PORTAL_FILL : -PORTAL_DECAY), 0, 1);
  if (portal.holdProgress !== before) emit({ type: 'portal_progress', progress: portal.holdProgress });
  if (portal.holdProgress < 1) return;

  state.completed = true;
  // The ghost ends exactly on the finish, ready for whoever saves it on level_complete.
  state.currentGhostRecording.push({ t: state.elapsedTime, x: camera.x, y: camera.y, zoom: camera.zoom });
  shake(state, 5);
  spawnBurst(state, portal.x, portal.y, { count: 60, colors: CELEBRATION, speed: 520, size: 6, life: 1.2 });
  stopCamera(camera);
  const parTime = state.elapsedTime <= levelDef.parTime;
  const parActions = state.actionCount <= levelDef.parActions;
  emit({
    type: 'level_complete',
    time: state.elapsedTime,
    actions: state.actionCount,
    parTime,
    parActions,
    bothPar: parTime && parActions,
  });
}

function recordPath(state: SimState, data: SimPrivate, dt: number): void {
  const { x, y, zoom } = state.camera;

  data.trailTimer += dt;
  if (data.trailTimer >= TRAIL_INTERVAL) {
    data.trailTimer %= TRAIL_INTERVAL;
    state.trail.push({ x, y, zoom, age: 0 });
    if (state.trail.length > TRAIL_MAX) state.trail.shift();
  }

  if (state.completed) return;
  data.ghostTimer += dt;
  if (data.ghostTimer < GHOST_INTERVAL) return;
  data.ghostTimer %= GHOST_INTERVAL;
  if (state.currentGhostRecording.length < GHOST_MAX) {
    state.currentGhostRecording.push({ t: state.elapsedTime, x, y, zoom });
  }
}

// ---------------------------------------------------------------- Steps

export function stepSim(
  state: SimState,
  input: FrameInput,
  tuning: TuningConfig,
  dt: number,
  viewport: Viewport,
  emit: Emit,
): void {
  const step = clamp(dt, 0, MAX_DT);
  if (input.restartPressed) {
    restart(state, emit);
    return;
  }

  stepEffects(state, step);
  if (state.completed) return;
  if (state.dead) {
    state.deathTimer = Math.max(0, state.deathTimer - step);
    if (state.deathTimer === 0) restart(state, emit);
    return;
  }
  if (step === 0) return;

  const data = privateOf(state);
  state.elapsedTime += step;
  for (const ring of state.slingshots) {
    ring.cooldown = Math.max(0, ring.cooldown - step);
    ring.activeTimer = Math.max(0, ring.activeTimer - step);
  }

  updateZones(state, step);
  state.activeAnchorPin = findAnchorPin(state, input, viewport);

  const ctx: ZoomContext = {
    camera: state.camera,
    effects: state.anchorEffects,
    control: data.control,
    viewport,
    inverted: state.inInvertedZone,
    pin: state.activeAnchorPin,
    boost: state.slingshotBoost,
    actions: 0,
    emit,
  };
  applyZoomInput(ctx, input, tuning, step);
  state.slingshotBoost = ctx.boost;
  state.actionCount += ctx.actions;

  const alive = movePlayer(state, data, tuning, step, emit) && !updateSentinels(state, viewport, step, emit);
  if (alive) updatePortal(state, step, emit);
  recordPath(state, data, step);
}

/** The level zoom-walk without walls or rules, for the overworld map. */
export function stepOverworld(
  camera: CameraState,
  anchorEffects: AnchorEffect[],
  input: FrameInput,
  tuning: TuningConfig,
  dt: number,
  viewport: Viewport,
  emit: Emit,
): void {
  const step = clamp(dt, 0, MAX_DT);
  if (step === 0) return;
  let control = overworldControls.get(camera);
  if (!control) {
    control = createControl();
    overworldControls.set(camera, control);
  }
  stepAnchorEffects(anchorEffects, step);
  applyZoomInput(
    {
      camera,
      effects: anchorEffects,
      control,
      viewport,
      inverted: false,
      pin: null,
      boost: 1,
      actions: 0,
      emit,
    },
    input,
    tuning,
    step,
  );
  stepCamera(camera, step, tuning.smoothing);
}
