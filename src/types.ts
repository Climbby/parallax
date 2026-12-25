/**
 * PARALLAX: shared contract for Engine, Renderer + Audio, and Levels + UI.
 * Types only; nothing here exists at runtime.
 *
 * Conventions
 * - Time is in seconds everywhere: ages, timers, par times, ghost samples.
 * - World space has +x right and +y down, in world units.
 * - `zoom` is CSS pixels per world unit; a larger zoom is closer in.
 *     screenX = (worldX - camera.x) * zoom + viewportWidth / 2   (same for y)
 * - Rectangles (Wall, Zone) use x, y as the TOP-LEFT corner.
 * - Circles (ring, eye, switch, pin, portal) use x, y as the CENTRE and world-unit radii.
 * - The player IS the camera centre: world position (camera.x, camera.y), constant
 *   on-screen radius, so world radius = tuning.playerBaseScreenRadius / camera.zoom.
 * - "Progress" values (charge, holdProgress, fogIntensity, strength, alpha) run 0..1.
 */

export interface Vec2 {
  x: number;
  y: number;
}

// ---------------------------------------------------------------- Camera

export interface CameraState {
  /** World point at the screen centre, which is also the player's position. */
  x: number;
  y: number;
  zoom: number;
  /** Where smoothing is heading. */
  targetX: number;
  targetY: number;
  targetZoom: number;
  /** World units per second. */
  vx: number;
  vy: number;
  /** Magnitude of (vx, vy). Compared with Wall.shatterSpeed. */
  speed: number;
  minZoom: number;
  maxZoom: number;
}

/** The visual fulcrum: a tether from the player to the point a zoom pivots on. */
export interface AnchorEffect {
  worldX: number;
  worldY: number;
  /** CSS pixels from the viewport's top-left, captured when the zoom happened. */
  screenX: number;
  screenY: number;
  /** 1 = zoom in, -1 = zoom out. */
  direction: 1 | -1;
  /** Seconds since it was created. */
  age: number;
  strength: number;
}

export interface TuningConfig {
  /** Zoom multiplier for one tap, e.g. 1.25. */
  tapZoomFactor: number;
  /** Exponential zoom rate per second while held: zoom *= exp(rate * dt). */
  holdZoomRate: number;
  /** Zoom multiplier for one wheel notch. */
  wheelZoomFactor: number;
  /** Exponential follow rate per second towards the camera target; higher is snappier. */
  smoothing: number;
  /** Player radius in CSS pixels, the same at every zoom. */
  playerBaseScreenRadius: number;
  showAnchorTether: boolean;
  showGhost: boolean;
  muted: boolean;
  trackpadMode: boolean;
}

// ---------------------------------------------------------------- Level entities

export interface Wall {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** spike: never blocks, kills on touch. */
  kind: 'solid' | 'crystal' | 'door' | 'spike';
  /** Crystal: minimum camera.speed (world units/s) that breaks it. */
  shatterSpeed?: number;
  /** Door: opens when the switches sharing this lockId are activated. */
  lockId?: string;
  /** Crystal, runtime: shattered, no longer collides. */
  broken?: boolean;
  /** Door, runtime: unlocked, no longer collides. */
  open?: boolean;
  label?: string;
}

export interface SlingshotRing {
  id: string;
  x: number;
  y: number;
  radius: number;
  /** Multiplies the next zoom impulse. */
  boostMultiplier: number;
  /** Seconds until it can charge again; counts down to 0. */
  cooldown: number;
  /** Seconds left of its "just charged" state; counts down to 0. */
  activeTimer: number;
}

/** Viewport stealth: charges whenever its centre is inside the player's screen viewport. */
export interface EyeSentinel {
  id: string;
  x: number;
  y: number;
  radius: number;
  /** Seconds in view needed to go from charge 0 to 1. */
  chargeTime: number;
  charge: number;
  seeing: boolean;
  fired: boolean;
}

/** Matryoshka micro-lock: a tiny switch, often hidden inside a wall. */
export interface MicroSwitch {
  id: string;
  x: number;
  y: number;
  radius: number;
  lockId: string;
  activated: boolean;
  /** Zoom from which it becomes readable; visual hint only. */
  minZoomHint?: number;
}

/** Magnetic zoom pivot: a cursor within pullRadius snaps the pivot to this point. */
export interface AnchorPin {
  id: string;
  x: number;
  y: number;
  radius: number;
  /** World units. */
  pullRadius: number;
}

export interface Zone {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * inverted: zoom directions swap. macro_fog: vision is obscured when zoomed out.
   * chasm: only a player zoomed out far enough spans it; anyone smaller falls in.
   */
  kind: 'inverted' | 'macro_fog' | 'chasm';
  /** macro_fog: the fog shows while camera.zoom is at or below this. */
  fogMaxZoom?: number;
  /** chasm: crossing is safe while camera.zoom is at or below this. Defaults to 1.2. */
  chasmMaxZoom?: number;
}

/** Goal: the player must be inside it AND within the target zoom band. */
export interface Portal {
  x: number;
  y: number;
  radius: number;
  targetZoomMin: number;
  targetZoomMax: number;
  /** The level completes at 1. */
  holdProgress: number;
}

/** Diegetic world-space text that fades in within its zoom range. */
export interface HintText {
  x: number;
  y: number;
  text: string;
  minZoom?: number;
  maxZoom?: number;
  /** Text height in world units. */
  size?: number;
}

// ---------------------------------------------------------------- Level definition

/** Static level data. The engine copies it into SimState and never mutates it. */
export interface LevelDef {
  id: string;
  /** 1-based. */
  chapter: number;
  /** 1-based. */
  indexInChapter: number;
  name: string;
  subtitle: string;
  start: { x: number; y: number; zoom: number };
  minZoom: number;
  maxZoom: number;
  parActions: number;
  /** Seconds. */
  parTime: number;
  walls: Omit<Wall, 'broken' | 'open'>[];
  slingshots?: Omit<SlingshotRing, 'cooldown' | 'activeTimer'>[];
  sentinels?: Omit<EyeSentinel, 'charge' | 'seeing' | 'fired'>[];
  switches?: Omit<MicroSwitch, 'activated'>[];
  anchors?: AnchorPin[];
  zones?: Zone[];
  portal: Omit<Portal, 'holdProgress'>;
  hints?: HintText[];
  /** Position of this level's node on the overworld map. */
  overworldPos: Vec2;
}

// ---------------------------------------------------------------- Effects and records

export interface Particle {
  x: number;
  y: number;
  /** World units per second. */
  vx: number;
  vy: number;
  /** World units. */
  size: number;
  color: string;
  alpha: number;
  /** Seconds left; counts down from maxLife to 0. */
  life: number;
  maxLife: number;
}

/** One point of the player's recent path, oldest first. */
export interface TrailPoint {
  x: number;
  y: number;
  zoom: number;
  /** Seconds since it was recorded. */
  age: number;
}

export interface GhostSample {
  /** Seconds since the level started. */
  t: number;
  x: number;
  y: number;
  zoom: number;
}

export interface LevelRecord {
  /** Seconds. */
  bestTime: number;
  bestActions: number;
  completed: boolean;
  /** Both pars were met in the same single run. */
  bothPar?: boolean;
  /** Path of the bestTime run. */
  ghost?: GhostSample[];
}

// ---------------------------------------------------------------- Events

export type DeathReason = 'sentinel' | 'hazard' | 'spike' | 'chasm';

/** Hooks for audio and one-shot visuals. */
export type GameEvent =
  | { type: 'zoom_impulse'; dir: 1 | -1; zoom: number; speed: number; inverted: boolean; boosted: boolean }
  | { type: 'wall_bump'; intensity: number; crystal: boolean; neededSpeed?: number; actualSpeed?: number }
  | { type: 'crystal_shatter'; x: number; y: number; w: number; h: number }
  | { type: 'slingshot_charge'; x: number; y: number }
  | { type: 'switch_activate'; x: number; y: number; lockId: string }
  | { type: 'sentinel_see'; charge: number }
  | { type: 'player_death'; reason: DeathReason; x: number; y: number }
  | { type: 'portal_progress'; progress: number }
  | {
      type: 'level_complete';
      time: number;
      actions: number;
      parTime: boolean;
      parActions: boolean;
      /** Both of the above, in this one run. */
      bothPar: boolean;
    }
  | { type: 'restart' };

// ---------------------------------------------------------------- Runtime state

/** Everything about the active level. Only the engine writes to it; others read. */
export interface SimState {
  levelDef: LevelDef;
  camera: CameraState;

  walls: Wall[];
  slingshots: SlingshotRing[];
  sentinels: EyeSentinel[];
  switches: MicroSwitch[];
  anchors: AnchorPin[];
  zones: Zone[];
  portal: Portal;
  hints: HintText[];

  particles: Particle[];
  anchorEffects: AnchorEffect[];
  trail: TrailPoint[];

  /** Seconds since the level started. */
  elapsedTime: number;
  /** Zoom actions used, compared with levelDef.parActions. */
  actionCount: number;
  /** Multiplier waiting for the next zoom impulse; 1 = no boost. */
  slingshotBoost: number;

  dead: boolean;
  /** Seconds until the automatic restart; counts down to 0. */
  deathTimer: number;
  /** null while alive. */
  deathReason: DeathReason | null;
  completed: boolean;

  /** Current shake amplitude in CSS pixels; the engine decays it to 0. */
  screenShake: number;
  /** Pin the zoom pivot is snapped to, if any. */
  activeAnchorPin: AnchorPin | null;
  inInvertedZone: boolean;
  fogIntensity: number;

  /** Best run to replay, or null when there is none. */
  ghostPlayback: GhostSample[] | null;
  currentGhostRecording: GhostSample[];
}

export type AppMode = 'overworld' | 'playing';
