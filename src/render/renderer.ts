import type {
  AnchorEffect,
  AnchorPin,
  CameraState,
  DeathReason,
  EyeSentinel,
  GhostSample,
  HintText,
  LevelDef,
  LevelRecord,
  MicroSwitch,
  Particle,
  Portal,
  SimState,
  SlingshotRing,
  TrailPoint,
  TuningConfig,
  Vec2,
  Wall,
  Zone,
} from '../types';
import { formatActions } from '../i18n';
import { DEFAULT_TUNING } from '../engine/camera';
import { DEFAULT_CHASM_MAX_ZOOM, spansChasm } from '../engine/simulation';
import { SANDBOX_CHAPTER } from '../levels/chapters';
import { levelName } from '../levels/localize';
import { Surface, TAU, clamp, lerp, smoothstep } from './surface';

export interface Viewport {
  width: number;
  height: number;
}

export interface ChapterMeta {
  /** Matches LevelDef.chapter. */
  id: number;
  name: string;
  color: string;
  description: string;
}

const COLOR = {
  text: '#F2F4F8',
  dim: '#A3ACBA',
  faint: '#5B6678',
  cyan: '#22D3EE',
  ice: '#E6FBFF',
  sky: '#38BDF8',
  amber: '#F59E0B',
  gold: '#FBBF24',
  emerald: '#34D399',
  violet: '#A855F7',
  crimson: '#F43F5E',
  doorFill: '#1C1116',
  doorEdge: '#F9734E',
  spikeFill: '#3B0A16',
  voidFill: '#020306',
} as const;

interface Theme {
  bg: string;
  grid: string;
  wall: string;
  wallEdge: string;
  wallTick: string;
}

/** Sandbox, custom levels and any chapter without a theme of its own. */
const NEUTRAL_THEME: Theme = {
  bg: '#080A10',
  grid: '#94A3B8',
  wall: '#161B26',
  wallEdge: '#384354',
  wallTick: '#64748B',
};

/** Keyed by LevelDef.chapter. Tinted obsidian: the mood changes, the contrast doesn't. */
const CHAPTER_THEMES: Record<number, Theme> = {
  1: { bg: '#07090E', grid: '#86B4CE', wall: '#141926', wallEdge: '#334155', wallTick: '#64748B' },
  2: { bg: '#0E070A', grid: '#CE8E9E', wall: '#221218', wallEdge: '#5C2838', wallTick: '#A15A6E' },
  3: { bg: '#060D0B', grid: '#7CC4A8', wall: '#10221C', wallEdge: '#255344', wallTick: '#4C967D' },
  4: { bg: '#0A0712', grid: '#A996DA', wall: '#1B132B', wallEdge: '#4A3370', wallTick: '#8064B4' },
  5: { bg: '#0E0B06', grid: '#CEB07C', wall: '#241C0F', wallEdge: '#5E4722', wallTick: '#A07E45' },
  6: { bg: '#0D060D', grid: '#CA8CCE', wall: '#231124', wallEdge: '#612A63', wallTick: '#A657A9' },
  [SANDBOX_CHAPTER]: NEUTRAL_THEME,
};

const HALF_PI = Math.PI / 2;
/** Seconds an anchor effect stays visible. */
const TETHER_LIFE = 0.45;

/** Stable 0..1 value from an id, so each crystal keeps its own facets. */
function hash(id: string, salt: number): number {
  let h = 2166136261 ^ Math.imul(salt + 1, 374761393);
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** 1.4 -> "1.4", 32.8 -> "33", 4200 -> "4.2k". */
function compact(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return v >= 10 ? String(Math.round(v)) : v.toFixed(1);
}

/**
 * World radius of an overworld node, from the closest pair of levels.
 * Use the same value for hover and entry tests so they match what is drawn.
 */
export function overworldNodeRadius(levels: LevelDef[]): number {
  let closest = Infinity;
  for (let i = 0; i < levels.length; i++) {
    for (let j = i + 1; j < levels.length; j++) {
      const a = levels[i].overworldPos;
      const b = levels[j].overworldPos;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 0 && d < closest) closest = d;
    }
  }
  return Number.isFinite(closest) ? closest * 0.2 : 40;
}

interface ReticleOptions {
  camera: CameraState;
  effects: AnchorEffect[];
  radius: number;
  color: string;
  tickColor: string;
  boost: number;
  /** camera.speed is enough to break a crystal in this level. */
  shattering: boolean;
  nowSec: number;
}

export class Renderer {
  private readonly s: Surface;
  private readonly reducedMotion: MediaQueryList;
  private theme = NEUTRAL_THEME;

  private vignetteKey = '';
  private alarmGradient: CanvasGradient | null = null;

  /** When each door was first seen open; -Infinity if it was already open. */
  private readonly doorOpenedAt = new WeakMap<Wall, number>();
  private readonly doorSeenClosed = new WeakSet<Wall>();
  private readonly eyelids = new WeakMap<EyeSentinel, number>();
  private diedAt: number | null = null;
  private lastNow = 0;
  private dt = 0;

  private nodeRadiusFor: LevelDef[] | null = null;
  private nodeRadius = 40;

  constructor(canvas: HTMLCanvasElement) {
    this.s = new Surface(canvas);
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.resize();
  }

  resize(): Viewport {
    this.s.resize();
    return { width: this.s.width, height: this.s.height };
  }

  // ================================================================ Level

  renderLevel(
    state: SimState,
    tuning: TuningConfig,
    cursorScreen: Vec2,
    mouseInside: boolean,
    nowSec: number,
  ): void {
    const { s } = this;
    const { camera } = state;
    this.tick(nowSec);
    this.theme = CHAPTER_THEMES[state.levelDef.chapter] ?? NEUTRAL_THEME;
    s.begin(camera, this.theme.bg);

    if (state.screenShake > 0.05 && !this.reducedMotion.matches) {
      const amp = Math.min(state.screenShake, 40);
      s.setShake(Math.sin(nowSec * 91.7) * amp, Math.sin(nowSec * 117.3 + 1.7) * amp);
    }

    this.drawGrid(camera);
    for (const zone of state.zones) this.drawZone(zone);
    this.drawPortal(state.portal, camera, tuning.playerBaseScreenRadius);
    this.drawWalls(state.walls, camera.speed, nowSec);
    // Above the walls: locks are buried in them, and the trace has to be followable.
    this.drawWires(state.switches, state.walls, nowSec);
    for (const ring of state.slingshots) this.drawSlingshot(ring, nowSec);
    for (const pin of state.anchors) {
      this.drawPin(pin, state.activeAnchorPin?.id === pin.id, cursorScreen, mouseInside);
    }
    for (const sw of state.switches) this.drawSwitch(sw, nowSec);
    for (const hint of state.hints) this.drawHint(hint, camera.zoom);
    if (tuning.showGhost && state.ghostPlayback) {
      this.drawGhost(state.ghostPlayback, state.elapsedTime, tuning.playerBaseScreenRadius);
    }
    this.drawParticles(state.particles);

    this.updateVignettes();
    if (state.fogIntensity > 0) this.drawFog(state.fogIntensity, tuning.playerBaseScreenRadius, nowSec);

    // Threats, aim and the player stay readable above the fog.
    let maxCharge = 0;
    for (const eye of state.sentinels) {
      this.drawSentinel(eye, nowSec);
      maxCharge = Math.max(maxCharge, eye.charge);
    }
    if (tuning.showAnchorTether) this.drawTethers(state.anchorEffects);

    if (state.dead) {
      this.diedAt ??= nowSec;
      this.drawBrokenReticle(tuning.playerBaseScreenRadius, nowSec - this.diedAt, state.deathReason);
    } else {
      this.diedAt = null;
      this.drawTrail(state.trail, camera);
      let breakSpeed = Infinity;
      for (const w of state.walls) {
        if (w.kind === 'crystal' && !w.broken) breakSpeed = Math.min(breakSpeed, w.shatterSpeed ?? Infinity);
      }
      this.drawReticle({
        camera,
        effects: state.anchorEffects,
        radius: tuning.playerBaseScreenRadius,
        color: state.completed ? COLOR.emerald : COLOR.text,
        tickColor: state.inInvertedZone ? COLOR.violet : COLOR.dim,
        boost: state.slingshotBoost,
        shattering: camera.speed >= breakSpeed,
        nowSec,
      });
      this.drawHold(state.portal, tuning.playerBaseScreenRadius);
    }

    s.setShake(0, 0);
    if (mouseInside && !state.dead) this.drawCursor(cursorScreen, state.inInvertedZone ? COLOR.violet : COLOR.dim);
    if (!state.completed) this.drawPortalPointer(state.portal, camera);
    if (maxCharge > 0.01) this.drawAlarm(clamp(maxCharge, 0, 1), nowSec);
    if (this.diedAt !== null) {
      const peak = this.reducedMotion.matches ? 0.12 : 0.42;
      const flash = peak * Math.exp(-9 * (nowSec - this.diedAt));
      if (flash > 0.004) s.cover(COLOR.crimson, flash);
    }
    s.ctx.globalAlpha = 1;
  }

  private tick(nowSec: number): void {
    this.dt = clamp(nowSec - this.lastNow, 0, 0.1);
    this.lastNow = nowSec;
  }

  // ---------------------------------------------------------------- Grid

  /**
   * Three nested octaves, each 4x the last. Alphas are chosen so that when the octaves
   * shift by one, every line already has the brightness of the role it takes over.
   */
  private drawGrid(camera: CameraState): void {
    const { s } = this;
    const { ctx } = s;
    const octave = Math.log2(camera.zoom) / 2;
    const base = Math.floor(octave);
    const f = octave - base;
    // Finest spacing runs from 16 to 64 px.
    const step = 4 ** (2 - base);
    const alphas = [0.07 * f, lerp(0.07, 0.15, f), 0.15];

    const halfW = s.width / 2 / camera.zoom;
    const halfH = s.height / 2 / camera.zoom;
    const i0 = Math.floor((camera.x - halfW) / step);
    const i1 = Math.ceil((camera.x + halfW) / step);
    const j0 = Math.floor((camera.y - halfH) / step);
    const j1 = Math.ceil((camera.y + halfH) / step);

    const width = Math.max(1, Math.round(s.dpr)) / s.dpr;
    const nudge = Math.round(s.dpr) % 2 === 1 ? 0.5 / s.dpr : 0;
    const level = (i: number): number => (i % 4 !== 0 ? 0 : i % 16 !== 0 ? 1 : 2);

    for (let l = 0; l < 3; l++) {
      if (alphas[l] < 0.004) continue;
      const stride = 4 ** l;
      ctx.beginPath();
      for (let i = Math.ceil(i0 / stride) * stride; i <= i1; i += stride) {
        if (level(i) !== l) continue;
        const x = s.snap(s.sx(i * step)) + nudge;
        ctx.moveTo(x, -48);
        ctx.lineTo(x, s.height + 48);
      }
      for (let j = Math.ceil(j0 / stride) * stride; j <= j1; j += stride) {
        if (level(j) !== l) continue;
        const y = s.snap(s.sy(j * step)) + nudge;
        ctx.moveTo(-48, y);
        ctx.lineTo(s.width + 48, y);
      }
      s.stroke(this.theme.grid, alphas[l], width);
    }

    // Registration crosses where the larger lines meet.
    for (let l = 1; l < 3; l++) {
      const alpha = l === 1 ? 0.34 * f : 0.34;
      if (alpha < 0.01) continue;
      ctx.beginPath();
      for (let i = Math.ceil(i0 / 4) * 4; i <= i1; i += 4) {
        for (let j = Math.ceil(j0 / 4) * 4; j <= j1; j += 4) {
          if (Math.min(level(i), level(j)) !== l) continue;
          const x = s.snap(s.sx(i * step)) + nudge;
          const y = s.snap(s.sy(j * step)) + nudge;
          ctx.moveTo(x - 4, y);
          ctx.lineTo(x + 4, y);
          ctx.moveTo(x, y - 4);
          ctx.lineTo(x, y + 4);
        }
      }
      s.stroke(this.theme.grid, alpha, width);
    }
  }

  // ---------------------------------------------------------------- Zones

  private drawZone(zone: Zone): void {
    const { s } = this;
    const { ctx } = s;
    const x0 = Math.max(s.sx(zone.x), -48);
    const y0 = Math.max(s.sy(zone.y), -48);
    const x1 = Math.min(s.sx(zone.x + zone.w), s.width + 48);
    const y1 = Math.min(s.sy(zone.y + zone.h), s.height + 48);
    if (x1 <= x0 || y1 <= y0) return;

    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    if (zone.kind === 'macro_fog') {
      s.fill('#030407', 0.5);
      s.dashedWorldRect(zone.x, zone.y, zone.w, zone.h, COLOR.faint, 0.8, 1.25);
      return;
    }
    if (zone.kind === 'chasm') {
      this.drawChasm(zone, x0, y0, x1, y1);
      return;
    }

    s.fill(COLOR.violet, 0.045);
    this.hatch(x0, y0, x1, y1, COLOR.violet, 0.12);
    s.dashedWorldRect(zone.x, zone.y, zone.w, zone.h, COLOR.violet, 0.9, 1.5);

    // Two opposed arrows in the zone's corner: directions swap in here.
    const g = clamp(Math.min(zone.w, zone.h) * s.zoom * 0.06, 0, 13);
    if (g < 4) return;
    const gx = s.sx(zone.x) + g * 2.4;
    const gy = s.sy(zone.y) + g * 2.4;
    if (!s.visible(gx, gy, g * 2)) return;
    ctx.beginPath();
    for (const dir of [1, -1]) {
      const y = gy - dir * g * 0.45;
      ctx.moveTo(gx - g * dir, y);
      ctx.lineTo(gx + g * dir, y);
      ctx.lineTo(gx + g * 0.45 * dir, y - g * 0.55 * dir);
    }
    s.stroke(COLOR.violet, 1, 1.75);
  }

  /** A void with its rim lit by whether the player spans it. Takes its visible box; the path is set. */
  private drawChasm(zone: Zone, x0: number, y0: number, x1: number, y1: number): void {
    const { s } = this;
    const { ctx } = s;
    const maxZoom = zone.chasmMaxZoom ?? DEFAULT_CHASM_MAX_ZOOM;
    const safe = spansChasm(zone, s.zoom);
    s.fill(COLOR.voidFill, 1);
    this.hatch(x0, y0, x1, y1, safe ? COLOR.cyan : COLOR.amber, safe ? 0.32 : 0.36);

    const rim = safe ? COLOR.emerald : COLOR.crimson;
    ctx.beginPath();
    s.addWorldRect(zone.x, zone.y, zone.w, zone.h);
    s.strokeLit(rim, 1, 2, 8);

    // The gauge sits at the zone's centre, or as near as the screen allows.
    const left = Math.max(x0, 0);
    const right = Math.min(x1, s.width);
    const top = Math.max(y0, 0);
    const bottom = Math.min(y1, s.height);
    const room = Math.min(right - left, bottom - top);
    const label = `≤ ${Number(maxZoom.toFixed(2))}×`;
    const labelWidth = s.textWidth(label, 13, { weight: 700, mono: true });
    if (right - left < labelWidth + 12 || bottom - top < 24) return;

    // Two rings: the size you are, and the dashed size you have to reach.
    const you = DEFAULT_TUNING.playerBaseScreenRadius;
    const need = (you * s.zoom) / maxZoom;
    const outer = Math.max(you, need);
    const showRings = need > 3 && room > outer * 2 + 56;
    const padX = Math.max(labelWidth / 2 + 6, showRings ? outer + 8 : 0);
    const padY = showRings ? outer + 28 : 12;
    const inside = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : clamp(v, lo, hi));
    const x = inside(s.sx(zone.x + zone.w / 2), left + padX, right - padX);
    const y = inside(s.sy(zone.y + zone.h / 2), top + padY, bottom - padY);
    if (showRings) {
      s.fillCircle(x, y, outer + 4, COLOR.voidFill, 0.85);
      s.circle(x, y, you, COLOR.text, 0.75, 1.25);
      s.dashedCircle(x, y, need, rim, 1, 1.75);
      // Scale bar as wide as the size to reach.
      const bar = y + outer + 9;
      ctx.beginPath();
      s.addLine(x - need, bar, x + need, bar);
      s.addLine(x - need, bar - 3, x - need, bar + 3);
      s.addLine(x + need, bar - 3, x + need, bar + 3);
      s.stroke(rim, 1, 1.25);
    }
    s.text(label, x, showRings ? y + outer + 21 : y, 13, {
      color: rim,
      weight: 700,
      mono: true,
      outline: COLOR.voidFill,
    });
  }

  /** Diagonals on a power-of-two world step; the in-between ones fade in as you zoom. */
  private hatch(x0: number, y0: number, x1: number, y1: number, color: string, alpha: number): void {
    const { s } = this;
    const { ctx } = s;
    const octave = Math.log2(s.zoom);
    const f = octave - Math.floor(octave);
    const gap = 12 * 2 ** f;
    // Screen position of the world diagonal x + y = 0.
    const origin = s.sx(0) + s.sy(0);
    const n0 = Math.ceil((x0 + y0 - origin) / gap);
    const n1 = Math.floor((x1 + y1 - origin) / gap);
    for (let odd = 0; odd < 2; odd++) {
      ctx.beginPath();
      for (let n = n0; n <= n1; n++) {
        if (Math.abs(n % 2) !== odd) continue;
        const c = origin + n * gap;
        const left = Math.max(x0, c - y1);
        const right = Math.min(x1, c - y0);
        ctx.moveTo(left, c - left);
        ctx.lineTo(right, c - right);
      }
      s.stroke(color, odd ? alpha * f : alpha, 1);
    }
  }

  // ---------------------------------------------------------------- Wires

  private drawWires(switches: MicroSwitch[], walls: Wall[], nowSec: number): void {
    const { s } = this;
    for (const sw of switches) {
      for (const door of walls) {
        if (door.kind !== 'door' || door.lockId !== sw.lockId) continue;
        const x0 = s.sx(sw.x);
        const y0 = s.sy(sw.y);
        const x1 = s.sx(door.x + door.w / 2);
        const y1 = s.sy(door.y + door.h / 2);
        // One right-angle bend, longer run first, like a circuit trace.
        const horizontal = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
        const mx = horizontal ? x1 : x0;
        const my = horizontal ? y0 : y1;
        if (sw.activated) {
          s.ctx.beginPath();
          s.addLine(x0, y0, mx, my);
          s.addLine(mx, my, x1, y1);
          s.strokeLit(COLOR.emerald, 0.85, 1.5);
        } else {
          const flow = nowSec * 10;
          s.dashedLine(x0, y0, mx, my, COLOR.amber, 0.42, 1, flow);
          s.dashedLine(mx, my, x1, y1, COLOR.amber, 0.42, 1, flow);
        }
      }
    }
  }

  // ---------------------------------------------------------------- Walls

  private drawWalls(walls: Wall[], speed: number, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;

    // Stroke first, then fill on top: touching walls merge into one outline.
    ctx.beginPath();
    for (const wall of walls) {
      if (wall.kind === 'solid') s.addWorldRect(wall.x, wall.y, wall.w, wall.h);
    }
    s.stroke(this.theme.wallEdge, 1, 3);
    s.fill(this.theme.wall, 1);

    ctx.beginPath();
    for (const wall of walls) {
      if (wall.kind === 'solid') this.addCornerTicks(wall);
    }
    s.stroke(this.theme.wallTick, 0.6, 1);

    for (const wall of walls) {
      if (wall.kind === 'door') this.drawDoor(wall, nowSec);
      else if (wall.kind === 'spike') this.drawSpike(wall);
      else if (wall.kind === 'crystal' && !wall.broken) this.drawCrystal(wall, speed);
      if (wall.label && !wall.broken) this.drawWallLabel(wall, wall.label);
    }
  }

  private addCornerTicks(wall: Wall): void {
    const { s } = this;
    if (Math.min(wall.w, wall.h) * s.zoom < 32) return;
    const x0 = s.sx(wall.x);
    const y0 = s.sy(wall.y);
    const x1 = s.sx(wall.x + wall.w);
    const y1 = s.sy(wall.y + wall.h);
    for (let corner = 0; corner < 4; corner++) {
      const dx = corner % 2 === 0 ? 1 : -1;
      const dy = corner < 2 ? 1 : -1;
      const x = s.snap(dx > 0 ? x0 : x1) + dx * 6.5;
      const y = s.snap(dy > 0 ? y0 : y1) + dy * 6.5;
      if (!s.visible(x, y, 10)) continue;
      s.ctx.moveTo(x + dx * 6, y);
      s.ctx.lineTo(x, y);
      s.ctx.lineTo(x, y + dy * 6);
    }
  }

  private drawWallLabel(wall: Wall, label: string): void {
    const { s } = this;
    const x = s.sx(wall.x + wall.w / 2);
    if (wall.kind === 'solid') {
      const px = Math.min(14, wall.h * s.zoom * 0.4);
      if (px < 9 || label.length * px * 0.6 > wall.w * s.zoom) return;
      s.text(label, x, s.sy(wall.y + wall.h / 2), px, { color: COLOR.dim });
    } else if (Math.max(wall.w, wall.h) * s.zoom > 60) {
      // Crystals and doors carry their own markings, so the label sits above them.
      s.text(label, x, s.sy(wall.y) - 14, 12, { color: COLOR.dim, outline: this.theme.bg });
    }
  }

  private drawCrystal(wall: Wall, speed: number): void {
    const { s } = this;
    const { ctx } = s;
    ctx.beginPath();
    if (!s.addWorldRect(wall.x, wall.y, wall.w, wall.h)) return;
    s.fill('#0B1B24', 1);

    const need = wall.shatterSpeed ?? 0;
    const breakable = speed >= need;
    const wide = wall.w >= wall.h;
    const long = wide ? wall.w : wall.h;
    const short = wide ? wall.h : wall.w;

    if (short * s.zoom > 5) {
      // Triangle strip across the slab, with the joints shifted by a per-wall hash.
      const cells = clamp(Math.round((long / short) * 1.3), 2, 16);
      const strip: number[] = [];
      const push = (t: number, side: number): void => {
        strip.push(s.sx(wall.x + (wide ? t : side) * wall.w), s.sy(wall.y + (wide ? side : t) * wall.h));
      };
      push(0, 0);
      push(0, 1);
      for (let i = 1; i < cells; i++) push((i + (hash(wall.id, i) - 0.5) * 0.7) / cells, i % 2 === 1 ? 0 : 1);
      push(1, cells % 2 === 1 ? 0 : 1);
      push(1, cells % 2 === 1 ? 1 : 0);

      const points = strip.length / 2;
      for (let i = 0; i + 2 < points; i++) {
        ctx.beginPath();
        s.addPolygon(strip.slice(i * 2, i * 2 + 6));
        s.fill(COLOR.cyan, 0.05 + 0.2 * hash(wall.id, i + 40));
      }
      ctx.beginPath();
      for (let i = 1; i + 2 < points; i++) {
        s.addLine(strip[i * 2], strip[i * 2 + 1], strip[i * 2 + 2], strip[i * 2 + 3]);
      }
      s.stroke(COLOR.ice, 0.42, 1);
    }

    ctx.beginPath();
    s.addWorldRect(wall.x, wall.y, wall.w, wall.h);
    s.strokeLit(breakable ? COLOR.ice : COLOR.cyan, 1, 1.5);

    if (need > 0 && long * s.zoom > 60) this.drawSpeedBadge(wall, need, breakable);
  }

  /** Tooth tips sit exactly on the collision edge, so what looks sharp is what kills. */
  private drawSpike(wall: Wall): void {
    const { s } = this;
    const { ctx } = s;
    const x0 = s.sx(wall.x);
    const y0 = s.sy(wall.y);
    const w = wall.w * s.zoom;
    const h = wall.h * s.zoom;
    const depth = Math.min(9, Math.min(w, h) * 0.32);

    ctx.beginPath();
    // Too thin for teeth: a solid bright line still reads as lethal.
    if (depth < 1.5) {
      if (s.addWorldRect(wall.x, wall.y, wall.w, wall.h)) s.fill(COLOR.crimson, 1);
      return;
    }
    const inset = depth / s.zoom;
    if (!s.addWorldRect(wall.x + inset, wall.y + inset, wall.w - inset * 2, wall.h - inset * 2)) {
      // The body can be off screen while a row of teeth is still on it.
      if (!s.visible(x0 + w / 2, y0 + h / 2, Math.max(w, h) / 2 + 4)) return;
    }
    s.fill(COLOR.spikeFill, 1);

    // Row by row: rows overlap at the corners, and in one path they would cut holes there.
    for (const side of [0, 1]) {
      const out = side === 0 ? -depth : depth;
      ctx.beginPath();
      this.addTeeth(x0, w, s.width, y0 + side * h - out, out, s.height, wall.w, false);
      s.fill(COLOR.crimson, 1);
      ctx.beginPath();
      this.addTeeth(y0, h, s.height, x0 + side * w - out, out, s.width, wall.h, true);
      s.fill(COLOR.crimson, 1);
    }
  }

  /**
   * One row of teeth along a side: `from` and `length` run along it, `base` and `depth` across.
   * The count doubles as you zoom in, so teeth split in place instead of crawling.
   */
  private addTeeth(
    from: number,
    length: number,
    alongSize: number,
    base: number,
    depth: number,
    acrossSize: number,
    worldLength: number,
    vertical: boolean,
  ): void {
    if (Math.max(base, base + depth) < -8 || Math.min(base, base + depth) > acrossSize + 8) return;
    const { ctx } = this.s;
    const coarse = Math.max(1, Math.round(worldLength / 16));
    const count = Math.max(1, Math.round(coarse * 2 ** Math.floor(Math.log2(length / coarse / 9))));
    const pitch = length / count;
    const first = clamp(Math.floor((-8 - from) / pitch), 0, count);
    const last = clamp(Math.ceil((alongSize + 8 - from) / pitch), 0, count);
    for (let i = first; i < last; i++) {
      const a = from + i * pitch;
      if (vertical) {
        ctx.moveTo(base, a);
        ctx.lineTo(base + depth, a + pitch / 2);
        ctx.lineTo(base, a + pitch);
      } else {
        ctx.moveTo(a, base);
        ctx.lineTo(a + pitch / 2, base + depth);
        ctx.lineTo(a + pitch, base);
      }
      ctx.closePath();
    }
  }

  private drawSpeedBadge(wall: Wall, need: number, breakable: boolean): void {
    const { s } = this;
    const { ctx } = s;
    // Centre of the part that is on screen, so it stays readable up close.
    const x0 = Math.max(s.sx(wall.x), 0);
    const x1 = Math.min(s.sx(wall.x + wall.w), s.width);
    const y0 = Math.max(s.sy(wall.y), 0);
    const y1 = Math.min(s.sy(wall.y + wall.h), s.height);
    if (x1 <= x0 || y1 <= y0) return;
    const y = (y0 + y1) / 2;
    const label = String(Math.round(need));
    const width = s.textWidth(label, 12, { weight: 700, mono: true }) + 25;
    const left = s.snap((x0 + x1) / 2 - width / 2);
    const ink = breakable ? this.theme.bg : COLOR.ice;
    ctx.beginPath();
    ctx.rect(left, s.snap(y - 10), width, 20);
    s.fill(breakable ? COLOR.ice : this.theme.bg, 1);
    s.stroke(COLOR.cyan, 0.9, 1);
    // Speed bolt, drawn as a path so it never turns into a colour emoji.
    const bx = left + 11;
    ctx.beginPath();
    ctx.moveTo(bx + 1.5, y - 6);
    ctx.lineTo(bx - 3.5, y + 1);
    ctx.lineTo(bx - 0.3, y + 1);
    ctx.lineTo(bx - 1.5, y + 6);
    ctx.lineTo(bx + 3.5, y - 1);
    ctx.lineTo(bx + 0.3, y - 1);
    ctx.closePath();
    s.fill(ink, 1);
    s.text(label, left + 18, y + 0.5, 12, { color: ink, weight: 700, mono: true, align: 'left' });
  }

  private drawDoor(wall: Wall, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    let openness = 0;
    if (wall.open) {
      let at = this.doorOpenedAt.get(wall);
      if (at === undefined) {
        at = this.doorSeenClosed.has(wall) ? nowSec : -Infinity;
        this.doorOpenedAt.set(wall, at);
      }
      openness = smoothstep(0, 0.3, nowSec - at);
    } else {
      this.doorSeenClosed.add(wall);
      this.doorOpenedAt.delete(wall);
    }

    const x0 = s.sx(wall.x);
    const y0 = s.sy(wall.y);
    const x1 = s.sx(wall.x + wall.w);
    const y1 = s.sy(wall.y + wall.h);
    if (x1 < -4 || y1 < -4 || x0 > s.width + 4 || y0 > s.height + 4) return;
    const wide = wall.w >= wall.h;

    if (openness > 0) {
      const a = 0.45 * openness;
      if (wide) {
        s.dashedLine(x0, y0, x1, y0, COLOR.emerald, a, 1);
        s.dashedLine(x0, y1, x1, y1, COLOR.emerald, a, 1);
      } else {
        s.dashedLine(x0, y0, x0, y1, COLOR.emerald, a, 1);
        s.dashedLine(x1, y0, x1, y1, COLOR.emerald, a, 1);
      }
    }
    const closed = 1 - openness;
    if (closed <= 0) return;

    ctx.beginPath();
    s.addWorldRect(wall.x, wall.y, wall.w, wall.h);
    s.fill(COLOR.doorFill, closed);

    const long = wide ? wall.w : wall.h;
    const short = wide ? wall.h : wall.w;
    const bars = clamp(Math.round((long / short) * 2), 3, 28);
    if ((long * s.zoom) / bars > 4) {
      ctx.beginPath();
      for (let i = 1; i < bars; i++) {
        const t = i / bars;
        if (wide) s.addLine(lerp(x0, x1, t), y0, lerp(x0, x1, t), y1);
        else s.addLine(x0, lerp(y0, y1, t), x1, lerp(y0, y1, t));
      }
      s.stroke(COLOR.crimson, 0.6 * closed, 1.5);
    }
    ctx.beginPath();
    s.addWorldRect(wall.x, wall.y, wall.w, wall.h);
    s.strokeLit(COLOR.doorEdge, closed, 1.5);

    // Lock plate in the middle, where the circuit wire lands.
    const lock = Math.min(12, short * s.zoom * 0.32);
    if (lock > 3) {
      ctx.beginPath();
      s.addRegular((x0 + x1) / 2, (y0 + y1) / 2, lock, 4, 0);
      s.fill(this.theme.bg, closed);
      s.stroke(COLOR.amber, closed, 1.5);
    }
  }

  // ---------------------------------------------------------------- Slingshots, pins, switches

  private drawSlingshot(ring: SlingshotRing, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(ring.x);
    const y = s.sy(ring.y);
    const r = Math.max(5, ring.radius * s.zoom);
    if (!s.visible(x, y, r * 1.2 + 10)) return;
    const charged = ring.activeTimer > 0;
    const alpha = charged ? 1 : ring.cooldown > 0 ? 0.28 : 0.95;
    const pulse = ring.cooldown > 0 ? 0 : 0.5 + 0.5 * Math.sin(nowSec * 4);

    if (charged) s.fillCircle(x, y, r, COLOR.amber, 0.16);
    ctx.beginPath();
    if (s.addCircle(x, y, r)) s.strokeLit(COLOR.amber, alpha, 2);
    s.circle(x, y, r * (0.74 + 0.05 * pulse), COLOR.gold, alpha * 0.7, 1);

    if (r < 12 || r > 3000) return;
    const size = clamp(r * 0.13, 3, 18);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = nowSec * 0.9 + (i / 4) * TAU;
      // Chevrons chase each other around the ring.
      s.addChevron(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, size, a + HALF_PI);
    }
    s.stroke(COLOR.gold, alpha, 1.75);
    if (r > 30) {
      s.text(`${compact(ring.boostMultiplier)}×`, x, y, clamp(r * 0.22, 10, 18), {
        color: COLOR.gold,
        alpha,
        weight: 700,
        mono: true,
      });
    }
  }

  private drawPin(pin: AnchorPin, active: boolean, cursor: Vec2, mouseInside: boolean): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(pin.x);
    const y = s.sy(pin.y);
    const r = clamp(pin.radius * s.zoom, 4, 28);
    s.dashedCircle(x, y, pin.pullRadius * s.zoom, COLOR.sky, active ? 0.9 : 0.32, active ? 1.5 : 1);
    if (active && mouseInside) s.line(x, y, cursor.x, cursor.y, COLOR.sky, 0.9, 1.5);
    if (!s.visible(x, y, r * 2 + 8)) return;

    s.fillCircle(x, y, r, this.theme.bg, 1);
    ctx.beginPath();
    s.addCircle(x, y, r);
    for (let i = 0; i < 4; i++) {
      const c = Math.cos(i * HALF_PI);
      const d = Math.sin(i * HALF_PI);
      ctx.moveTo(x + c * r * 0.45, y + d * r * 0.45);
      ctx.lineTo(x + c * r * 1.7, y + d * r * 1.7);
    }
    if (active) s.strokeLit(COLOR.sky, 1, 2);
    else s.stroke(COLOR.sky, 0.85, 1.5);
    s.fillCircle(x, y, Math.max(1.25, r * 0.16), active ? COLOR.text : COLOR.sky, 1);
  }

  private drawSwitch(sw: MicroSwitch, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(sw.x);
    const y = s.sy(sw.y);
    const r = sw.radius * s.zoom;
    if (!s.visible(x, y, Math.max(r, 16) + 8)) return;
    const color = sw.activated ? COLOR.emerald : COLOR.gold;
    const detail = smoothstep(9, 24, r);

    if (detail < 1) {
      const size = Math.max(4, r);
      const beat = (nowSec * 0.8) % 1;
      if (!sw.activated) {
        ctx.beginPath();
        s.addRegular(x, y, size + 2 + beat * 9, 4, 0);
        s.stroke(color, (1 - beat) * 0.7 * (1 - detail), 1);
      }
      ctx.beginPath();
      s.addRegular(x, y, size, 4, 0);
      s.fill(this.theme.bg, 1 - detail);
      s.stroke(color, 1 - detail, 1.5);
      ctx.beginPath();
      s.addRegular(x, y, size * 0.45, 4, 0);
      s.fill(color, 1 - detail);
    }
    if (detail <= 0) return;

    // Close up: a milled lock with a keyhole.
    s.fillCircle(x, y, r, this.theme.bg, detail);
    ctx.beginPath();
    if (s.addCircle(x, y, r)) s.strokeLit(color, detail, 2);
    if (r > 3000) return;
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      const inner = i % 6 === 0 ? 0.8 : 0.88;
      ctx.moveTo(x + Math.cos(a) * r * inner, y + Math.sin(a) * r * inner);
      ctx.lineTo(x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94);
    }
    s.stroke(color, 0.55 * detail, 1);
    ctx.beginPath();
    s.addRegular(x, y, r * 0.68, 6, sw.activated ? Math.PI / 6 : 0);
    s.fill(color, 0.1 * detail);
    s.stroke(color, 0.9 * detail, 1.5);
    ctx.beginPath();
    ctx.arc(x, y - r * 0.12, r * 0.17, Math.PI * 0.68, Math.PI * 2.32);
    ctx.lineTo(x + r * 0.17, y + r * 0.34);
    ctx.lineTo(x - r * 0.17, y + r * 0.34);
    ctx.closePath();
    s.fill(color, detail);
  }

  // ---------------------------------------------------------------- Portal

  /**
   * The band rings are the size the player would be at each end of the target zoom, so
   * the goal reads directly: the reticle has to fit between them.
   */
  private drawPortal(portal: Portal, camera: CameraState, playerRadius: number): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(portal.x);
    const y = s.sy(portal.y);
    const r = Math.max(6, portal.radius * s.zoom);
    const outer = (playerRadius * s.zoom) / portal.targetZoomMin;
    const inner = (playerRadius * s.zoom) / portal.targetZoomMax;
    if (!s.visible(x, y, Math.max(r, outer) + 30)) return;

    const inBand = camera.zoom >= portal.targetZoomMin && camera.zoom <= portal.targetZoomMax;
    const inside = Math.hypot(camera.x - portal.x, camera.y - portal.y) <= portal.radius;
    const color = inBand ? COLOR.emerald : COLOR.gold;

    s.fillCircle(x, y, r, color, inside && inBand ? 0.12 : 0.05);
    ctx.beginPath();
    if (s.addCircle(x, y, r)) s.strokeLit(color, 1, 2, 7);
    if (r > 14) s.circle(x, y, r * 0.93, color, 0.35, 1);

    // Cardinal notches turn the portal ring into a sight.
    if (r > 10) {
      ctx.beginPath();
      const notch = clamp(r * 0.12, 4, 22);
      for (let i = 0; i < 4; i++) {
        const c = Math.cos(i * HALF_PI);
        const d = Math.sin(i * HALF_PI);
        s.addLine(x + c * (r - notch), y + d * (r - notch), x + c * (r + notch), y + d * (r + notch));
      }
      s.stroke(color, 0.9, 1.5);
    }

    if (outer > 2.5) {
      if (outer < 3000) {
        ctx.beginPath();
        ctx.arc(x, y, outer, 0, TAU);
        ctx.moveTo(x + inner, y);
        ctx.arc(x, y, inner, 0, TAU);
        s.fill(color, inBand ? 0.2 : 0.1, 'evenodd');
      }
      s.dashedCircle(x, y, outer, color, 0.85, 1.25);
      s.dashedCircle(x, y, inner, color, 0.85, 1.25);
    }

    if (inBand) return;
    // Outside the band: which way to zoom, and by how much.
    const zoomIn = camera.zoom < portal.targetZoomMin;
    const factor = zoomIn ? portal.targetZoomMin / camera.zoom : camera.zoom / portal.targetZoomMax;
    const reach = Math.max(playerRadius, Math.min(r, Math.min(s.width, s.height) * 0.3)) + 16;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * HALF_PI;
      s.addChevron(x + Math.cos(a) * reach, y + Math.sin(a) * reach, 5, zoomIn ? a : a + Math.PI);
    }
    s.stroke(color, 0.95, 1.75);
    s.text(`${zoomIn ? '+' : '−'} ${compact(factor)}×`, x, y + reach + 14, 13, {
      color,
      weight: 700,
      mono: true,
      outline: this.theme.bg,
    });
  }

  /** Two arcs close from the top and meet at the bottom when the lock completes. */
  private drawHold(portal: Portal, playerRadius: number): void {
    if (portal.holdProgress <= 0) return;
    const { s } = this;
    const p = clamp(portal.holdProgress, 0, 1);
    const r = playerRadius + 18 - 4 * p;
    s.circle(s.cx, s.cy, r, COLOR.emerald, 0.25, 1);
    s.ctx.beginPath();
    s.ctx.arc(s.cx, s.cy, r, -HALF_PI - Math.PI * p, -HALF_PI + Math.PI * p);
    s.strokeLit(COLOR.emerald, 1, 3.5);
  }

  private drawPortalPointer(portal: Portal, camera: CameraState): void {
    const { s } = this;
    const x = s.sx(portal.x);
    const y = s.sy(portal.y);
    if (s.visible(x, y, portal.radius * s.zoom)) return;
    const dx = x - s.cx;
    const dy = y - s.cy;
    // Inset from the edges enough to clear the HUD rows.
    const mx = Math.max(20, s.width / 2 - 36);
    const my = Math.max(20, s.height / 2 - 84);
    const k = Math.min(dx === 0 ? Infinity : mx / Math.abs(dx), dy === 0 ? Infinity : my / Math.abs(dy));
    const px = s.cx + dx * k;
    const py = s.cy + dy * k;
    const angle = Math.atan2(dy, dx);
    s.ctx.beginPath();
    s.addChevron(px, py, 9, angle);
    s.addChevron(px - Math.cos(angle) * 8, py - Math.sin(angle) * 8, 9, angle);
    s.stroke(COLOR.gold, 1, 2);
    const distance = compact(Math.hypot(portal.x - camera.x, portal.y - camera.y));
    s.text(distance, px - Math.cos(angle) * 42, py - Math.sin(angle) * 30, 13, {
      color: COLOR.gold,
      weight: 700,
      mono: true,
      outline: this.theme.bg,
    });
  }

  // ---------------------------------------------------------------- Sentinels

  private drawSentinel(eye: EyeSentinel, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(eye.x);
    const y = s.sy(eye.y);
    const charge = clamp(eye.charge, 0, 1);

    const before = this.eyelids.get(eye) ?? 0;
    const lid = before + ((eye.seeing || eye.fired ? 1 : 0) - before) * (1 - Math.exp(-this.dt * 26));
    this.eyelids.set(eye, lid);

    const dx = s.cx - x;
    const dy = s.cy - y;
    const dist = Math.hypot(dx, dy);

    if (charge > 0.01) {
      // Two sight lines close in on the player as the lock completes.
      const spread = (1 - charge) * 0.22;
      const angle = Math.atan2(dy, dx);
      ctx.beginPath();
      for (const side of [-1, 1]) {
        const a = angle + side * spread;
        s.addLine(x, y, x + Math.cos(a) * dist, y + Math.sin(a) * dist);
      }
      s.stroke(COLOR.crimson, 0.25 + 0.45 * charge, 1);
      ctx.beginPath();
      if (s.addLine(x, y, s.cx, s.cy) >= 0) {
        s.strokeLit(COLOR.crimson, charge * charge, 1 + charge * 1.5, 6 * charge);
      }
    }

    const r = clamp(eye.radius * s.zoom, 7, 6000);
    if (!s.visible(x, y, r * 1.5)) return;

    const h = r * 0.95 * lid;
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.quadraticCurveTo(x, y - h * 1.35, x + r, y);
    ctx.quadraticCurveTo(x, y + h * 1.35, x - r, y);
    ctx.closePath();
    s.fill('#1A0A10', 1);
    // Almost shut, the corners are needles: round joins stop them spiking outwards.
    ctx.lineJoin = 'round';
    s.strokeLit(COLOR.crimson, 0.6 + 0.4 * lid, 2);
    ctx.lineJoin = 'miter';

    if (lid < 0.6) {
      // Closed: lashes hang from the slit.
      ctx.beginPath();
      for (let i = -2; i <= 2; i++) {
        const lx = x + i * r * 0.36;
        ctx.moveTo(lx, y + r * 0.08);
        ctx.lineTo(lx + i * r * 0.05, y + r * (0.32 - Math.abs(i) * 0.05));
      }
      s.stroke(COLOR.crimson, 0.6 * (1 - lid / 0.6), 1.5);
    }
    if (lid > 0.15) {
      const look = dist > 0 ? Math.min(1, dist / (r * 2)) / dist : 0;
      const px = x + dx * look * r * 0.3;
      const py = y + dy * look * r * 0.14;
      const iris = Math.min(r * 0.36, h * 0.58);
      s.circle(px, py, iris, COLOR.crimson, lid, 1.5);
      s.fillCircle(px, py, iris, COLOR.crimson, 0.22 * lid);
      s.fillCircle(px, py, iris * lerp(0.62, 0.3, charge), charge > 0.95 ? COLOR.text : COLOR.crimson, lid);
    }
    if (charge > 0.01 && r < 3000) {
      const orbit = r * 1.22 + 3;
      s.circle(x, y, orbit, COLOR.crimson, 0.2, 1);
      ctx.beginPath();
      ctx.arc(x, y, orbit, -HALF_PI, -HALF_PI + TAU * charge);
      s.stroke(COLOR.crimson, 1, charge > 0.7 ? 2.5 + Math.sin(nowSec * 40) * 0.75 : 2.5);
    }
  }

  /** The alarm gradient depends only on the viewport size; its strength comes from globalAlpha. */
  private updateVignettes(): void {
    const { s } = this;
    const key = `${s.width}x${s.height}`;
    if (key === this.vignetteKey) return;
    this.vignetteKey = key;
    const corner = Math.hypot(s.cx, s.cy);

    const alarm = s.ctx.createRadialGradient(s.cx, s.cy, corner * 0.62, s.cx, s.cy, corner);
    alarm.addColorStop(0, 'rgba(244,63,94,0)');
    alarm.addColorStop(1, 'rgba(244,63,94,0.38)');
    this.alarmGradient = alarm;
  }

  /** An opaque shroud whose aperture closes on the player, leaving a small ring to see by. */
  private drawFog(intensity: number, playerRadius: number, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    const corner = Math.hypot(s.cx, s.cy);
    const closed = Math.max(playerRadius * 4, Math.min(s.cx, s.cy) * 0.32);
    const ring = lerp(corner * 1.15, closed, smoothstep(0, 1, intensity));
    const shroud = ctx.createRadialGradient(s.cx, s.cy, ring * 0.6, s.cx, s.cy, ring * 1.12);
    shroud.addColorStop(0, 'rgba(3,4,7,0)');
    shroud.addColorStop(0.7, 'rgba(3,4,7,0.8)');
    shroud.addColorStop(1, 'rgba(3,4,7,1)');
    s.cover(shroud, 1);
    // A hard lens edge, so it reads as a closing aperture instead of haze.
    s.circle(s.cx, s.cy, ring, COLOR.dim, 0.5 * intensity, 1);

    // Static: short ticks scattered around the aperture, reshuffled a few times a second.
    const frame = this.reducedMotion.matches ? 0 : Math.floor(nowSec * 9) % 64;
    ctx.beginPath();
    for (let i = 0; i < 64; i++) {
      const a = ((i + hash('fog-angle', i + frame * 64)) / 64) * TAU;
      const from = ring * (1.06 + 1.1 * hash('fog-reach', i + frame * 64) ** 2);
      const length = 3 + 7 * hash('fog-length', i + frame * 64);
      ctx.moveTo(s.cx + Math.cos(a) * from, s.cy + Math.sin(a) * from);
      ctx.lineTo(s.cx + Math.cos(a) * (from + length), s.cy + Math.sin(a) * (from + length));
    }
    s.stroke(COLOR.faint, 0.45 * intensity, 1);
  }

  private drawAlarm(charge: number, nowSec: number): void {
    const { s } = this;
    const { ctx } = s;
    const pulse = this.reducedMotion.matches ? 1 : 0.75 + 0.25 * Math.sin(nowSec * 12);
    if (this.alarmGradient) s.cover(this.alarmGradient, charge * pulse);
    // The frame grows out of the corners and closes when the shot fires.
    const w = (s.width / 2) * charge;
    const h = (s.height / 2) * charge;
    ctx.beginPath();
    for (const dx of [1, -1]) {
      for (const dy of [1, -1]) {
        const x = dx > 0 ? 1.5 : s.width - 1.5;
        const y = dy > 0 ? 1.5 : s.height - 1.5;
        ctx.moveTo(x + dx * w, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * h);
      }
    }
    s.stroke(COLOR.crimson, 0.6 + 0.4 * pulse, 3);
  }

  // ---------------------------------------------------------------- Hints, ghost, particles

  private drawHint(hint: HintText, zoom: number): void {
    const { s } = this;
    const octave = Math.log2(zoom);
    let alpha = 1;
    // Fully visible inside the range, gone half an octave outside it.
    if (hint.minZoom) alpha *= smoothstep(-0.5, 0, octave - Math.log2(hint.minZoom));
    if (hint.maxZoom) alpha *= smoothstep(-0.5, 0, Math.log2(hint.maxZoom) - octave);
    const px = hint.size === undefined ? 16 : hint.size * zoom;
    alpha *= smoothstep(5, 9, px) * (1 - smoothstep(s.height * 0.5, s.height, px));
    if (alpha < 0.01) return;
    const lines = hint.text.split('\n');
    const x = s.sx(hint.x);
    const top = s.sy(hint.y) - ((lines.length - 1) * px * 1.3) / 2;
    lines.forEach((line, i) =>
      s.text(line, x, top + i * px * 1.3, px, { color: COLOR.text, alpha: alpha * 0.92, outline: this.theme.bg }),
    );
  }

  private drawGhost(samples: GhostSample[], time: number, playerRadius: number): void {
    if (samples.length === 0) return;
    const { s } = this;
    const fade = 1 - smoothstep(0, 0.6, time - samples[samples.length - 1].t);
    if (fade <= 0) return;

    let lo = 0;
    let hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].t <= time) lo = mid;
      else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const t = b.t > a.t ? clamp((time - a.t) / (b.t - a.t), 0, 1) : 1;
    const x = s.sx(lerp(a.x, b.x, t));
    const y = s.sy(lerp(a.y, b.y, t));
    // Zoom is exponential, so interpolate it in log space.
    const ghostZoom = Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), t));
    const r = clamp((playerRadius * s.zoom) / ghostZoom, 4, playerRadius * 8);
    s.fillCircle(x, y, r, COLOR.sky, 0.08 * fade);
    s.circle(x, y, r, '#CFF3FF', 0.5 * fade, 1.5);
    s.fillCircle(x, y, 2, '#CFF3FF', 0.7 * fade);
  }

  private drawParticles(particles: Particle[]): void {
    const { s } = this;
    const { ctx } = s;
    for (const p of particles) {
      const x = s.sx(p.x);
      const y = s.sy(p.y);
      const size = clamp(p.size * s.zoom, 1.5, 40);
      if (!s.visible(x, y, size)) continue;
      ctx.globalAlpha = clamp(p.alpha, 0, 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
  }

  // ---------------------------------------------------------------- Player

  private drawTethers(effects: AnchorEffect[]): void {
    const { s } = this;
    let newest: AnchorEffect | null = null;
    for (const e of effects) if (!newest || e.age < newest.age) newest = e;
    for (const e of effects) {
      const t = e.age / TETHER_LIFE;
      if (t >= 1) continue;
      // The engine fades strength to 0 over the effect's life.
      const alpha = clamp(e.strength, 0, 1);
      const color = e.direction === 1 ? COLOR.sky : COLOR.amber;
      const x = s.sx(e.worldX);
      const y = s.sy(e.worldY);
      const ease = 1 - (1 - t) * (1 - t);
      // In: the ring closes on the pivot. Out: it opens away from it.
      s.circle(x, y, e.direction === 1 ? lerp(30, 5, ease) : lerp(5, 30, ease), color, alpha, 1.5);
      if (e !== newest) continue;
      s.ctx.beginPath();
      if (s.addLine(x, y, s.cx, s.cy) >= 0) s.strokeLit(color, alpha * 0.8, 1.25);
      s.fillCircle(x, y, 2.5, color, alpha);
    }
  }

  private drawTrail(trail: TrailPoint[], camera: CameraState): void {
    const { s } = this;
    const n = trail.length;
    if (n < 2) return;
    const pace = clamp((camera.speed * s.zoom) / 1400, 0, 1);
    const { ctx } = s;
    for (let i = 1; i < n; i++) {
      const t = i / (n - 1);
      const a = trail[i - 1];
      const b = trail[i];
      s.line(
        s.sx(a.x),
        s.sy(a.y),
        s.sx(b.x),
        s.sy(b.y),
        pace > 0.6 ? COLOR.ice : COLOR.sky,
        t * t * (0.2 + 0.6 * pace),
        0.75 + t * (1.25 + 3 * pace),
      );
    }
    ctx.globalAlpha = 1;
  }

  private drawReticle(o: ReticleOptions): void {
    const { s } = this;
    const { ctx } = s;
    const { cx, cy } = s;
    const r = o.radius;

    if (o.boost > 1) {
      const beat = 0.5 + 0.5 * Math.sin(o.nowSec * 9);
      s.circle(cx, cy, r + 7, COLOR.amber, 0.18, 9);
      s.circle(cx, cy, r + 4, COLOR.amber, 1, 2);
      s.circle(cx, cy, r + 11 + beat * 2, COLOR.gold, 0.55, 1);
    }
    if (o.shattering) {
      const heading = Math.atan2(o.camera.vy, o.camera.vx);
      s.circle(cx, cy, r + 18, COLOR.cyan, 0.4, 1);
      ctx.beginPath();
      ctx.arc(cx, cy, r + 18, heading - 0.75, heading + 0.75);
      s.strokeLit(COLOR.ice, 1, 2.5);
    }

    s.fillCircle(cx, cy, r, this.theme.bg, 0.55);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    s.strokeLit(o.boost > 1 ? COLOR.gold : o.color, 1, 2);
    s.fillCircle(cx, cy, Math.max(1.5, r * 0.14), o.color, 1);

    // Caliper ticks: squeeze on zoom in, spread on zoom out, then settle.
    let newest = Infinity;
    let kick = 0;
    for (const e of o.effects) {
      if (e.age >= newest) continue;
      newest = e.age;
      kick = e.direction * Math.exp(-e.age * 8);
    }
    const pending = clamp(Math.log2(o.camera.targetZoom / o.camera.zoom) || 0, -1, 1);
    const squeeze = clamp(pending * 0.5 + kick, -1, 1);
    const gap = 6 - squeeze * (squeeze > 0 ? 9 : 11);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const c = Math.cos(i * HALF_PI);
      const d = Math.sin(i * HALF_PI);
      ctx.moveTo(cx + c * (r + gap), cy + d * (r + gap));
      ctx.lineTo(cx + c * (r + gap + 6), cy + d * (r + gap + 6));
    }
    s.stroke(o.tickColor, 1, 2);
  }

  private drawBrokenReticle(radius: number, since: number, reason: DeathReason | null): void {
    const { s } = this;
    if (reason === 'chasm') {
      // Falls away instead of breaking apart.
      const fall = smoothstep(0, 0.42, since);
      if (fall >= 1) return;
      s.circle(s.cx, s.cy, radius * (1 - fall), COLOR.text, 1 - fall * 0.6, 2);
      s.circle(s.cx, s.cy, radius * (1 - fall) ** 2, COLOR.crimson, 1 - fall, 1.5);
      return;
    }
    const drift = 1 - Math.exp(-since * 7);
    const alpha = 1 - smoothstep(0.25, 0.8, since);
    s.circle(s.cx, s.cy, radius + drift * 90, COLOR.crimson, (1 - drift) * 0.9, 2);
    if (alpha <= 0) return;
    s.ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * HALF_PI;
      const x = s.cx + Math.cos(a) * drift * radius * 1.6;
      const y = s.cy + Math.sin(a) * drift * radius * 1.6;
      const from = a - 0.6 + drift * 0.8;
      s.ctx.moveTo(x + Math.cos(from) * radius, y + Math.sin(from) * radius);
      s.ctx.arc(x, y, radius, from, from + 1.2);
    }
    s.stroke(COLOR.crimson, alpha, 2);
  }

  /** Marks the zoom pivot under the pointer. */
  private drawCursor(cursor: Vec2, color: string): void {
    const { s } = this;
    s.ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const c = Math.cos(Math.PI / 4 + i * HALF_PI);
      const d = Math.sin(Math.PI / 4 + i * HALF_PI);
      s.ctx.moveTo(cursor.x + c * 13, cursor.y + d * 13);
      s.ctx.lineTo(cursor.x + c * 18, cursor.y + d * 18);
    }
    s.stroke(color, 0.8, 1.25);
  }

  // ================================================================ Overworld

  renderOverworld(
    camera: CameraState,
    levels: LevelDef[],
    chapters: ChapterMeta[],
    records: Record<string, LevelRecord>,
    hoveredLevelId: string | null,
    enteringLevelId: string | null,
    enterProgress: number,
    anchorEffects: AnchorEffect[],
    tuning: TuningConfig,
    cursorScreen: Vec2,
    nowSec: number,
  ): void {
    const { s } = this;
    this.tick(nowSec);
    this.diedAt = null;
    this.theme = CHAPTER_THEMES[1];
    s.begin(camera, this.theme.bg);
    this.drawGrid(camera);

    if (this.nodeRadiusFor !== levels) {
      this.nodeRadiusFor = levels;
      this.nodeRadius = overworldNodeRadius(levels);
    }
    const r = Math.max(6, this.nodeRadius * s.zoom);
    const colorOf = (chapter: number): string => chapters.find((c) => c.id === chapter)?.color ?? COLOR.sky;

    for (let i = 1; i < levels.length; i++) {
      // The sandbox stands apart from the campaign trail.
      if (levels[i].chapter === SANDBOX_CHAPTER) continue;
      const done = records[levels[i - 1].id]?.completed === true;
      this.drawPath(levels[i - 1], levels[i], r, done, colorOf(levels[i].chapter));
    }
    for (const chapter of chapters) {
      // The sandbox is a single node that already carries its own name.
      if (chapter.id !== SANDBOX_CHAPTER) this.drawChapterHeader(chapter, levels, r);
    }

    // The focused node goes last so its label sits on top.
    const focusId = enteringLevelId ?? hoveredLevelId;
    let focused: LevelDef | null = null;
    for (const level of levels) {
      if (level.id === focusId) focused = level;
      else this.drawNode(level, records[level.id], colorOf(level.chapter), r, false, 0);
    }
    if (focused) {
      const progress = focused.id === enteringLevelId ? clamp(enterProgress, 0, 1) : 0;
      this.drawNode(focused, records[focused.id], colorOf(focused.chapter), r, true, progress);
    }

    if (tuning.showAnchorTether) this.drawTethers(anchorEffects);
    this.drawReticle({
      camera,
      effects: anchorEffects,
      radius: tuning.playerBaseScreenRadius,
      color: COLOR.text,
      tickColor: COLOR.dim,
      boost: 1,
      shattering: false,
      nowSec,
    });
    this.drawCursor(cursorScreen, COLOR.dim);
    s.ctx.globalAlpha = 1;
  }

  private drawPath(from: LevelDef, to: LevelDef, r: number, done: boolean, color: string): void {
    const { s } = this;
    const x0 = s.sx(from.overworldPos.x);
    const y0 = s.sy(from.overworldPos.y);
    const x1 = s.sx(to.overworldPos.x);
    const y1 = s.sy(to.overworldPos.y);
    const length = Math.hypot(x1 - x0, y1 - y0);
    const inset = r * 1.35;
    if (length <= inset * 2) return;
    const ux = ((x1 - x0) / length) * inset;
    const uy = ((y1 - y0) / length) * inset;
    if (done) {
      s.ctx.beginPath();
      if (s.addLine(x0 + ux, y0 + uy, x1 - ux, y1 - uy) >= 0) s.strokeLit(color, 0.9, 1.75);
    } else {
      s.dashedLine(x0 + ux, y0 + uy, x1 - ux, y1 - uy, color, 0.45, 1.25);
    }
  }

  private drawChapterHeader(chapter: ChapterMeta, levels: LevelDef[], r: number): void {
    const { s } = this;
    let left = Infinity;
    let top = Infinity;
    for (const level of levels) {
      if (level.chapter !== chapter.id) continue;
      left = Math.min(left, level.overworldPos.x);
      top = Math.min(top, level.overworldPos.y);
    }
    if (left === Infinity) return;
    const px = Math.min(40, r * 0.95);
    const alpha = smoothstep(6, 11, px) * (1 - smoothstep(s.height * 0.3, s.height * 0.6, r));
    if (alpha <= 0) return;
    const x = s.sx(left) - r;
    const small = clamp(px * 0.45, 12, 16);
    const showDescription = px >= 22;
    const y = s.sy(top) - r * 1.9 - (showDescription ? small * 1.6 : 0) - px * 0.5;
    s.text(chapter.name, x, y, px, { color: chapter.color, alpha, weight: 700, align: 'left', outline: this.theme.bg });
    if (showDescription) {
      s.text(chapter.description, x, y + px * 0.5 + small * 0.95, small, {
        color: COLOR.dim,
        alpha,
        align: 'left',
        outline: this.theme.bg,
      });
    }
  }

  private drawNode(
    level: LevelDef,
    record: LevelRecord | undefined,
    color: string,
    baseRadius: number,
    focused: boolean,
    progress: number,
  ): void {
    const { s } = this;
    const { ctx } = s;
    const x = s.sx(level.overworldPos.x);
    const y = s.sy(level.overworldPos.y);
    const r = focused ? Math.max(baseRadius * 1.12, 16) : baseRadius;
    if (!s.visible(x, y, r * 1.5 + 140)) return;
    const done = record?.completed === true;
    const shortSide = Math.min(s.width, s.height);
    // Details give way to the ring once the node fills the screen.
    const detail = 1 - smoothstep(shortSide * 0.45, shortSide * 0.9, r);

    s.fillCircle(x, y, r, this.theme.bg, 1);
    ctx.beginPath();
    if (s.addCircle(x, y, r)) {
      if (focused) s.strokeLit(color, 1, 2.5, 8);
      else s.stroke(color, done ? 1 : 0.7, 1.5);
    }
    if (r < 3000) {
      // Chapter shape: square, pentagon, hexagon and so on.
      ctx.beginPath();
      s.addRegular(x, y, r * 0.76, 3 + clamp(level.chapter, 1, 7), -HALF_PI);
      s.fill(color, done ? 1 : focused ? 0.2 : 0.09);
      if (!done) s.stroke(color, 0.8, 1.25);
    }

    if (done) {
      const k = Math.min(r, 90) * 0.3;
      ctx.beginPath();
      ctx.moveTo(x - k, y + k * 0.05);
      ctx.lineTo(x - k * 0.25, y + k * 0.75);
      ctx.lineTo(x + k, y - k * 0.7);
      s.stroke(this.theme.bg, detail, clamp(k * 0.32, 1.5, 7));
    } else if (r > 11 && level.chapter !== SANDBOX_CHAPTER) {
      s.text(String(level.indexInChapter), x, y + r * 0.03, clamp(r * 0.62, 9, 64), {
        color: COLOR.text,
        alpha: detail,
        weight: 700,
        mono: true,
      });
    }

    if (focused) {
      const ring = r + 8;
      s.dashedCircle(x, y, ring, color, 0.6, 1.5);
      if (progress > 0) {
        // Once the node outgrows the screen, keep the fill where it can be seen.
        ctx.beginPath();
        ctx.arc(x, y, Math.min(ring, shortSide * 0.42), -HALF_PI, -HALF_PI + TAU * progress);
        s.strokeLit(COLOR.text, 1, 4);
      }
    }

    let labelY = y + r + (focused ? 24 : 16);
    if (done && record && r > 9) {
      // Par time, par actions, then the star for both in a single run.
      const size = clamp(r * 0.13, 3, 6);
      const gap = size * 2.9;
      const pips: [boolean, string][] = [
        [record.bestTime <= level.parTime, COLOR.cyan],
        [record.bestActions <= level.parActions, COLOR.emerald],
      ];
      pips.forEach(([met, pipColor], i) => {
        ctx.beginPath();
        s.addRegular(x + (i - 1) * gap, labelY - 2, size, 4, 0);
        if (met) s.fill(pipColor, 1);
        else s.stroke(COLOR.faint, 1, 1.25);
      });
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -HALF_PI + (i * Math.PI) / 5;
        const reach = size * (i % 2 === 0 ? 1.45 : 0.62);
        ctx.lineTo(x + gap + Math.cos(a) * reach, labelY - 2 + Math.sin(a) * reach);
      }
      ctx.closePath();
      if (record.bothPar) s.fill(COLOR.gold, 1);
      else s.stroke(COLOR.faint, 1, 1.25);
      labelY += 17;
    }
    if (!focused && r < 22) return;
    const sandbox = level.chapter === SANDBOX_CHAPTER;
    s.text(sandbox ? levelName(level) : `${level.chapter}-${level.indexInChapter}  ${levelName(level)}`, x, labelY, focused ? 15 : 13, {
      color: focused ? COLOR.text : COLOR.dim,
      alpha: detail,
      weight: 600,
      outline: this.theme.bg,
    });
    if (focused && done && record) {
      s.text(`${record.bestTime.toFixed(2)} s   ${formatActions(record.bestActions)}`, x, labelY + 20, 13, {
        color: COLOR.dim,
        alpha: detail,
        mono: true,
        outline: this.theme.bg,
      });
    }
  }
}
