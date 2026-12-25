import { TAU, clamp } from '../render/surface';
import { resolveSkinColor, type SkinId, type SkinSelection } from './skins';

export interface ReticleDrawState {
  nowSec: number;
  /** World units per second, like CameraState. */
  vx: number;
  vy: number;
  speed: number;
  zoom: number;
  /** Above 1 while a slingshot charge is waiting. */
  slingshotBoost: number;
  inInvertedZone: boolean;
}

const HALF_PI = Math.PI / 2;
/** Radius the skins are designed at: tuning.playerBaseScreenRadius. */
const BASE_RADIUS = 14;
/** On-screen speed (px/s) that counts as flat out; the player's trail uses the same. */
const FULL_SPEED = 1400;

const BACKING = '#07090E';
const VOID = '#020306';
const DIM = '#A3ACBA';
const TEXT = '#F2F4F8';
const AMBER = '#F59E0B';
const GOLD = '#FBBF24';
const VIOLET = '#A855F7';

/**
 * Motion carried between frames, one per canvas. Angles are added up instead of computed
 * from the clock: `time * speed` would jump every time the speed changes.
 */
interface Motion {
  lastNow: number;
  lastZoom: number;
  /** Radians. Steady turn, a little faster when moving. */
  spin: number;
  /** Radians. Strongly driven by speed. */
  whirl: number;
  /** 1, or -1 in an inverted zone, easing in between. */
  direction: number;
  heading: number;
  /** 0..1 of FULL_SPEED. */
  pace: number;
  /** 1 = zooming in hard, -1 = out. */
  squeeze: number;
}

const motions = new WeakMap<CanvasRenderingContext2D, Motion>();

function advance(ctx: CanvasRenderingContext2D, state: ReticleDrawState): Motion {
  let m = motions.get(ctx);
  if (!m) {
    m = {
      lastNow: state.nowSec,
      lastZoom: state.zoom,
      spin: 0,
      whirl: 0,
      direction: state.inInvertedZone ? -1 : 1,
      heading: -HALF_PI,
      pace: 0,
      squeeze: 0,
    };
    motions.set(ctx, m);
  }
  const elapsed = state.nowSec - m.lastNow;
  m.lastNow = state.nowSec;
  const zoomed = Math.log(state.zoom / m.lastZoom);
  m.lastZoom = state.zoom;
  // Same frame, or the clock went back.
  if (!(elapsed > 0)) return m;

  const dt = Math.min(elapsed, 0.05);
  const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
  const screenSpeed = state.speed * state.zoom;
  m.pace += (clamp(screenSpeed / FULL_SPEED, 0, 1) - m.pace) * ease(10);
  m.direction += ((state.inInvertedZone ? -1 : 1) - m.direction) * ease(8);
  m.squeeze += (clamp((zoomed / elapsed) * 0.25 || 0, -1, 1) - m.squeeze) * ease(24);
  // Nearly still, the direction is noise: keep the last one.
  if (screenSpeed > 12) {
    const turn = Math.atan2(state.vy, state.vx) - m.heading;
    m.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * ease(14);
  }
  const charged = state.slingshotBoost > 1 ? 1 : 0;
  m.spin += dt * m.direction * (0.6 + 1.2 * m.pace + 0.8 * charged);
  m.whirl += dt * m.direction * (1.6 + 11 * m.pace + 4 * charged);
  return m;
}

/** What every skin draws with. The origin is the player's centre. */
interface Pen {
  ctx: CanvasRenderingContext2D;
  r: number;
  /** Size relative to the in-game radius; multiplies every fixed distance. */
  k: number;
  color: string;
  /** Secondary marks: grey, or violet in an inverted zone. */
  mark: string;
  boosted: boolean;
  inverted: boolean;
  now: number;
  m: Motion;
}

// ---------------------------------------------------------------- Primitives

function stroke(p: Pen, color: string, alpha: number, width: number): void {
  const { ctx } = p;
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width * p.k;
  ctx.stroke();
}

/** Sharp line over a wider, faint one, as in Surface.strokeLit: luminous without blur. */
function strokeLit(p: Pen, width: number, spread = 4): void {
  stroke(p, p.color, 0.16, width + spread);
  stroke(p, p.color, 1, width);
}

function fill(p: Pen, color: string, alpha: number): void {
  p.ctx.fillStyle = color;
  p.ctx.globalAlpha = alpha;
  p.ctx.fill();
}

function circle(p: Pen, r: number, x = 0, y = 0): void {
  p.ctx.beginPath();
  p.ctx.arc(x, y, r, 0, TAU);
}

/** Dark disc that keeps the shape readable over walls and grid lines. */
function backing(p: Pen, r = p.r): void {
  circle(p, r);
  fill(p, BACKING, 0.55);
}

/** Closed shape whose corners alternate between two radii; equal radii give a polygon. */
function star(p: Pen, corners: number, outer: number, inner: number, rotation: number): void {
  const { ctx } = p;
  ctx.beginPath();
  for (let i = 0; i < corners; i++) {
    const a = rotation + (i / corners) * TAU;
    const radius = i % 2 === 0 ? outer : inner;
    if (i === 0) ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
    else ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
  }
  ctx.closePath();
}

/** Starts a path of spokes running from one radius to another. */
function spokes(p: Pen, count: number, from: number, to: number): void {
  const { ctx } = p;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const c = Math.cos((i / count) * TAU);
    const s = Math.sin((i / count) * TAU);
    ctx.moveTo(c * from, s * from);
    ctx.lineTo(c * to, s * to);
  }
}

// ---------------------------------------------------------------- Skins

function drawAperture(p: Pen): void {
  const { r, k, m } = p;
  backing(p);
  circle(p, r);
  strokeLit(p, 2, 5);
  circle(p, Math.max(1.5, r * 0.14));
  fill(p, p.color, 1);
  // Caliper ticks close on zoom in and spread on zoom out.
  const gap = r + (6 - m.squeeze * (m.squeeze > 0 ? 9 : 5)) * k;
  spokes(p, 4, gap, gap + 6 * k);
  stroke(p, p.mark, 1, 2);
}

function drawDiamond(p: Pen): void {
  const { ctx, r, m } = p;
  const long = r * 1.2;
  const short = r;
  star(p, 4, long, short, m.spin);
  fill(p, BACKING, 0.55);
  // Facets: one pair of opposite faces catches the light.
  ctx.beginPath();
  for (let i = 0; i < 2; i++) {
    const a = m.spin + i * Math.PI;
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * long, Math.sin(a) * long);
    ctx.lineTo(Math.cos(a + HALF_PI) * short, Math.sin(a + HALF_PI) * short);
    ctx.closePath();
  }
  fill(p, p.color, 0.28);
  star(p, 4, long, short, m.spin);
  strokeLit(p, 2);
  star(p, 4, r * 0.62, r * 0.42, -m.spin * 1.7);
  fill(p, BACKING, 1);
  stroke(p, p.inverted ? p.mark : p.color, 1, 1.25);
  circle(p, r * 0.1);
  fill(p, TEXT, 1);
}

function drawIris(p: Pen): void {
  const { ctx, r, m } = p;
  // A quick blink every few seconds.
  const blink = (p.now % 4.3) / 0.18;
  const open = blink < 1 ? Math.abs(blink * 2 - 1) : 1;
  const w = r * 1.32;
  // The control point sits at twice the lid's height.
  const h = r * 1.9 * Math.max(0.08, open);
  const lids = (): void => {
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.quadraticCurveTo(0, -h, w, 0);
    ctx.quadraticCurveTo(0, h, -w, 0);
    ctx.closePath();
  };
  lids();
  fill(p, BACKING, 0.75);

  ctx.save();
  ctx.clip();
  const look = r * 0.36 * Math.min(1, m.pace * 2.5);
  const x = Math.cos(m.heading) * look;
  const y = Math.sin(m.heading) * look * 0.6;
  circle(p, r * 0.58, x, y);
  fill(p, p.color, 0.22);
  stroke(p, p.color, 1, 1.5);
  const pupil = r * (0.24 + 0.14 * m.pace + (p.boosted ? 0.08 : 0) + 0.025 * Math.sin(p.now * 1.6));
  ctx.beginPath();
  // Inverted, the pupil narrows to a slit.
  if (p.inverted) ctx.ellipse(x, y, pupil * 0.45, r * 0.46, 0, 0, TAU);
  else ctx.arc(x, y, pupil, 0, TAU);
  fill(p, p.inverted ? p.mark : p.color, 1);
  ctx.restore();

  lids();
  strokeLit(p, 2);
}

function drawMatryoshka(p: Pen): void {
  const { r, m } = p;
  star(p, 6, r * 1.14, r * 1.14, m.spin * 0.6);
  fill(p, BACKING, 0.6);
  strokeLit(p, 2);
  star(p, 6, r * 0.74, r * 0.74, -m.spin);
  stroke(p, p.inverted ? p.mark : p.color, 0.8, 1.5);
  star(p, 6, r * 0.36, r * 0.36, m.spin * 1.8);
  fill(p, p.color, 1);
}

function drawVortex(p: Pen): void {
  const { ctx, r, k, m } = p;
  const outer = r * 1.08;
  backing(p, outer);
  const half = 1.25;
  ctx.beginPath();
  for (let i = 0; i < 2; i++) {
    const a = m.whirl + i * Math.PI;
    const x = Math.cos(a - half) * outer;
    const y = Math.sin(a - half) * outer;
    ctx.moveTo(x, y);
    ctx.arc(0, 0, outer, a - half, a + half);
    // Bulges less than the arc, which leaves a crescent.
    ctx.quadraticCurveTo(Math.cos(a) * r * 1.02, Math.sin(a) * r * 1.02, x, y);
    ctx.closePath();
  }
  stroke(p, p.color, 0.16, 4);
  fill(p, p.color, 1);
  ctx.beginPath();
  for (let i = 0; i < 2; i++) {
    const a = -m.whirl * 0.6 + i * Math.PI;
    ctx.moveTo(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42);
    ctx.arc(0, 0, r * 0.42, a, a + 1.9);
  }
  stroke(p, p.mark, 1, 1.5);
  circle(p, 1.6 * k);
  fill(p, p.color, 1);
}

function drawSingularity(p: Pen): void {
  const { ctx, r, k, m } = p;
  const tilt = -0.3 + 0.08 * Math.sin(p.now * 0.7);
  // Halo: the far side of the disc, its light bent around the core.
  circle(p, r);
  fill(p, VOID, 1);
  strokeLit(p, 2.25);
  circle(p, r * 0.68);
  stroke(p, p.color, 0.55, 1);
  // The near side crosses in front as a thin blade.
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.5, r * 0.17, tilt, 0, TAU);
  stroke(p, VOID, 1, 4);
  fill(p, p.color, 1);

  for (let i = 0; i < 3; i++) {
    const a = m.whirl * (0.5 + i * 0.13) + (i / 3) * TAU;
    const orbit = r + (5 + i * 1.5) * k;
    circle(p, 1.6 * k, Math.cos(a) * orbit, Math.sin(a) * orbit);
    fill(p, p.inverted ? p.mark : TEXT, 1);
  }
}

function drawHorizon(p: Pen): void {
  const { ctx, r, m } = p;
  backing(p, r * 0.9);
  circle(p, r * 0.8);
  stroke(p, p.mark, 0.7, 1);
  // Short diagonal rays under the four long ones.
  for (let layer = 0; layer < 2; layer++) {
    const long = layer === 1;
    const tip = r * (long ? 1.36 : 1.02);
    const waist = r * (long ? 0.34 : 0.4);
    const rotation = m.spin * 0.5 + (long ? 0 : Math.PI / 4);
    star(p, 8, tip, waist, rotation);
    fill(p, BACKING, 1);
    // One side of each ray is solid, as on a printed compass rose.
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = rotation + i * HALF_PI;
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * tip, Math.sin(a) * tip);
      ctx.lineTo(Math.cos(a + Math.PI / 4) * waist, Math.sin(a + Math.PI / 4) * waist);
      ctx.closePath();
    }
    fill(p, p.color, long ? 1 : 0.5);
    star(p, 8, tip, waist, rotation);
    if (long) stroke(p, p.color, 0.14, 4);
    stroke(p, p.color, long ? 1 : 0.7, long ? 1.25 : 1);
  }
}

function drawSpeedster(p: Pen): void {
  const { ctx, r, k, m } = p;
  ctx.save();
  ctx.rotate(m.heading);
  // Slipstream, longer with speed.
  const wake = (3 + 13 * m.pace) * k;
  ctx.beginPath();
  for (let side = -1; side <= 1; side++) {
    const x = side === 0 ? -r * 0.72 : -r * 1.08;
    ctx.moveTo(x, side * r * 0.62);
    ctx.lineTo(x - wake * (side === 0 ? 1 : 0.6), side * r * 0.62);
  }
  stroke(p, p.mark, 0.35 + 0.65 * m.pace, 1.5);

  ctx.beginPath();
  ctx.moveTo(r * 1.34, 0);
  ctx.lineTo(-r * 0.92, r * 0.94);
  ctx.lineTo(-r * 0.44, 0);
  ctx.lineTo(-r * 0.92, -r * 0.94);
  ctx.closePath();
  fill(p, BACKING, 0.75);
  strokeLit(p, 2);
  // The lit half gives the hull a keel.
  ctx.beginPath();
  ctx.moveTo(r * 0.92, 0);
  ctx.lineTo(-r * 0.56, -r * 0.6);
  ctx.lineTo(-r * 0.22, 0);
  ctx.closePath();
  fill(p, p.color, 1);
  ctx.restore();
}

function drawMinimalist(p: Pen): void {
  const { ctx, r, k, m } = p;
  const half = r * 0.96 - m.squeeze * 2.5 * k;
  const arm = r * 0.46;
  ctx.beginPath();
  ctx.rect(-half, -half, half * 2, half * 2);
  fill(p, BACKING, 0.45);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const x = i % 2 === 0 ? -1 : 1;
    const y = i < 2 ? -1 : 1;
    ctx.moveTo(x * half, y * (half - arm));
    ctx.lineTo(x * half, y * half);
    ctx.lineTo(x * (half - arm), y * half);
  }
  stroke(p, p.color, 1, 2);
  spokes(p, 4, r * 0.2, r * 0.62);
  stroke(p, p.inverted ? p.mark : p.color, 0.9, 1);
}

function drawPerfectionist(p: Pen): void {
  const { ctx, r, k, m } = p;
  const turn = m.spin * 0.5 - HALF_PI;
  // Halo of eight dashes, turning the other way. A charge puts its own ring there.
  if (!p.boosted) {
    const halo = r + 7 * k;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = -m.spin * 0.8 + (i / 8) * TAU;
      ctx.moveTo(Math.cos(a) * halo, Math.sin(a) * halo);
      ctx.arc(0, 0, halo, a, a + (i % 2 === 0 ? 0.5 : 0.14));
    }
    stroke(p, p.inverted ? p.mark : p.color, 0.9, 1.5);
  }
  star(p, 16, r * 1.2, r * 0.8, turn);
  fill(p, BACKING, 0.75);
  strokeLit(p, 1.75, 3);
  // Two crossed squares make the octagram inside the crown.
  for (let i = 0; i < 2; i++) {
    star(p, 4, r * 0.62, r * 0.62, turn + (i * Math.PI) / 4);
    fill(p, p.color, 1);
  }
  circle(p, r * 0.24);
  fill(p, BACKING, 1);
}

const DRAW: Record<SkinId, (p: Pen) => void> = {
  aperture: drawAperture,
  diamond: drawDiamond,
  iris: drawIris,
  matryoshka: drawMatryoshka,
  vortex: drawVortex,
  singularity: drawSingularity,
  horizon: drawHorizon,
  speedster: drawSpeedster,
  minimalist: drawMinimalist,
  perfectionist: drawPerfectionist,
};

// ---------------------------------------------------------------- State marks

/** Same rings for every skin, so a waiting charge always reads the same. */
function drawBoost(p: Pen): void {
  const { r, k } = p;
  const beat = 0.5 + 0.5 * Math.sin(p.now * 9);
  circle(p, r + 7 * k);
  stroke(p, AMBER, 0.18, 9);
  circle(p, r + 6 * k);
  stroke(p, AMBER, 1, 2);
  circle(p, r + (11 + beat * 2) * k);
  stroke(p, GOLD, 0.55, 1);
}

/** Four carets pointing inwards: a shape, so it still shows on a violet skin. */
function drawInverted(p: Pen): void {
  const { ctx, r, k } = p;
  const tip = r + 9.5 * k;
  const wing = 3 * k;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const c = Math.cos(Math.PI / 4 + i * HALF_PI);
    const s = Math.sin(Math.PI / 4 + i * HALF_PI);
    ctx.moveTo(c * (tip + wing) - s * wing, s * (tip + wing) + c * wing);
    ctx.lineTo(c * tip, s * tip);
    ctx.lineTo(c * (tip + wing) + s * wing, s * (tip + wing) - c * wing);
  }
  stroke(p, VIOLET, 1, 1.5);
}

/**
 * Draws the player at (cx, cy) in the context's current units, including the slingshot and
 * inverted-zone marks. Call it once per frame per canvas: the animation lives on the context.
 */
export function drawReticleSkin(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  sel: SkinSelection,
  state: ReticleDrawState,
): void {
  const boosted = state.slingshotBoost > 1;
  const pen: Pen = {
    ctx,
    r,
    k: r / BASE_RADIUS,
    color: boosted ? GOLD : resolveSkinColor(sel),
    mark: state.inInvertedZone ? VIOLET : DIM,
    boosted,
    inverted: state.inInvertedZone,
    now: state.nowSec,
    m: advance(ctx, state),
  };
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 4;
  ctx.setLineDash([]);
  if (boosted) drawBoost(pen);
  DRAW[sel.skinId](pen);
  if (pen.inverted) drawInverted(pen);
  ctx.restore();
}
