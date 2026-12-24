import type { CameraState, TuningConfig, Vec2 } from '../types';

export const DEFAULT_TUNING: TuningConfig = {
  tapZoomFactor: 1.32,
  holdZoomRate: 1.65,
  wheelZoomFactor: 1.24,
  smoothing: 14,
  playerBaseScreenRadius: 14,
  showAnchorTether: true,
  showGhost: true,
  muted: false,
  trackpadMode: false,
};

/** CSS pixels. */
export interface Viewport {
  width: number;
  height: number;
}

export interface ZoomPivot {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

/** How fast reported velocity falls once the camera slows, per second. It rises instantly. */
const VELOCITY_RELEASE_RATE = 12;
/** Below this log-zoom distance the zoom counts as settled. */
const ZOOM_SETTLED = 1e-5;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function createCamera(
  x: number,
  y: number,
  zoom: number,
  minZoom: number,
  maxZoom: number,
): CameraState {
  const z = clamp(zoom, minZoom, maxZoom);
  return {
    x,
    y,
    zoom: z,
    targetX: x,
    targetY: y,
    targetZoom: z,
    vx: 0,
    vy: 0,
    speed: 0,
    minZoom,
    maxZoom,
  };
}

export function screenToWorld(camera: CameraState, viewport: Viewport, sx: number, sy: number): Vec2 {
  return {
    x: camera.x + (sx - viewport.width / 2) / camera.zoom,
    y: camera.y + (sy - viewport.height / 2) / camera.zoom,
  };
}

export function worldToScreen(camera: CameraState, viewport: Viewport, wx: number, wy: number): Vec2 {
  return {
    x: (wx - camera.x) * camera.zoom + viewport.width / 2,
    y: (wy - camera.y) * camera.zoom + viewport.height / 2,
  };
}

/**
 * Retargets the camera so the pivot keeps its place on screen. Zooming in pulls the
 * centre towards the pivot, zooming out pushes it away.
 *
 * The pivot is read from the visible pose, while the factor multiplies `targetZoom`, so
 * quick taps add up instead of being swallowed by the smoothing. At a zoom limit the
 * camera target is left alone.
 */
export function applyZoomImpulse(
  camera: CameraState,
  viewport: Viewport,
  pivotScreenX: number,
  pivotScreenY: number,
  factor: number,
  snapWorldPivot?: Vec2 | null,
): ZoomPivot {
  const world = snapWorldPivot ?? screenToWorld(camera, viewport, pivotScreenX, pivotScreenY);
  const screen = snapWorldPivot
    ? worldToScreen(camera, viewport, snapWorldPivot.x, snapWorldPivot.y)
    : { x: pivotScreenX, y: pivotScreenY };

  const z1 = clamp(camera.targetZoom * factor, camera.minZoom, camera.maxZoom);
  if (z1 !== camera.targetZoom) {
    camera.targetZoom = z1;
    camera.targetX = world.x - (screen.x - viewport.width / 2) / z1;
    camera.targetY = world.y - (screen.y - viewport.height / 2) / z1;
  }
  return { worldX: world.x, worldY: world.y, screenX: screen.x, screenY: screen.y };
}

/**
 * How far along a zoom from `z0` to `z1` the position is once the zoom reaches `z`.
 * A fixed pivot makes position linear in 1/zoom, so using this for x and y keeps the
 * pivot pixel-locked throughout. Returns `fallback` when the two zooms are the same.
 */
export function pivotFraction(z0: number, z1: number, z: number, fallback: number): number {
  if (Math.abs(Math.log(z1 / z0)) < ZOOM_SETTLED) return fallback;
  return clamp((1 / z - 1 / z0) / (1 / z1 - 1 / z0), 0, 1);
}

export function stepCamera(camera: CameraState, dt: number, smoothing: number): void {
  if (!(dt > 0)) return;
  const alpha = 1 - Math.exp(-smoothing * dt);
  const { x: x0, y: y0, zoom: z0, targetZoom: z1 } = camera;

  const logGap = Math.log(z1 / z0);
  camera.zoom = Math.abs(logGap) < ZOOM_SETTLED ? z1 : z0 * Math.exp(logGap * alpha);

  const f = pivotFraction(z0, z1, camera.zoom, alpha);
  camera.x = x0 + (camera.targetX - x0) * f;
  camera.y = y0 + (camera.targetY - y0) * f;

  // Instant attack, soft release: a fast zoom counts at full speed on its first frame and
  // stays credited for a moment, so hitting a crystal just after the peak still breaks it.
  const rawX = (camera.x - x0) / dt;
  const rawY = (camera.y - y0) / dt;
  const blend =
    Math.hypot(rawX, rawY) >= camera.speed ? 1 : 1 - Math.exp(-VELOCITY_RELEASE_RATE * dt);
  camera.vx += (rawX - camera.vx) * blend;
  camera.vy += (rawY - camera.vy) * blend;
  camera.speed = Math.hypot(camera.vx, camera.vy);
}
