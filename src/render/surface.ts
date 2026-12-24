import type { CameraState } from '../types';

/**
 * Drawing primitives that stay exact at any zoom.
 *
 * All transforms happen here in float64, relative to the camera, and every shape is
 * clipped to the viewport before it reaches the canvas. Canvas paths are float32
 * internally, so handing them raw coordinates at zoom 100,000 would make edges jitter.
 */

export const TAU = Math.PI * 2;

/** Off-screen margin, so clipped edges and their strokes are never visible. */
const PAD = 64;
/** Above this radius, only the visible part of a circle is drawn. */
const MAX_ARC_RADIUS = 3000;

const SANS = "Inter, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif";
const MONO = "'JetBrains Mono', 'Cascadia Mono', Consolas, ui-monospace, monospace";
const FONT_PX = 16;

export interface TextStyle {
  color: string;
  alpha?: number;
  weight?: 400 | 500 | 600 | 700;
  mono?: boolean;
  align?: 'left' | 'center' | 'right';
  /** Dark outline that keeps text readable over geometry. */
  outline?: string;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

export class Surface {
  readonly ctx: CanvasRenderingContext2D;
  width = 1;
  height = 1;
  dpr = 1;
  cx = 0.5;
  cy = 0.5;
  zoom = 1;
  private camX = 0;
  private camY = 0;
  private shakeX = 0;
  private shakeY = 0;
  /** Dash length in CSS pixels, tied to world space so dashes don't crawl. */
  private dashPeriod = 12;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
  }

  resize(): void {
    this.width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    this.height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.dpr = clamp(window.devicePixelRatio || 1, 1, 4);
    this.cx = this.width / 2;
    this.cy = this.height / 2;
    const w = Math.round(this.width * this.dpr);
    const h = Math.round(this.height * this.dpr);
    // Assigning a size clears the canvas, so only do it on a real change.
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  begin(camera: CameraState, background: string): void {
    this.camX = camera.x;
    this.camY = camera.y;
    this.zoom = camera.zoom;
    const octave = Math.log2(camera.zoom);
    this.dashPeriod = 9 * 2 ** (octave - Math.floor(octave));
    this.setShake(0, 0);
    const { ctx } = this;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.setLineDash([]);
    this.cover(background, 1);
  }

  setShake(x: number, y: number): void {
    this.shakeX = x;
    this.shakeY = y;
    this.resetTransform();
  }

  private resetTransform(): void {
    const d = this.dpr;
    this.ctx.setTransform(d, 0, 0, d, d * this.shakeX, d * this.shakeY);
  }

  sx(worldX: number): number {
    return (worldX - this.camX) * this.zoom + this.cx;
  }

  sy(worldY: number): number {
    return (worldY - this.camY) * this.zoom + this.cy;
  }

  /** Nearest device-pixel boundary. */
  snap(v: number): number {
    return Math.round(v * this.dpr) / this.dpr;
  }

  /** True when a box around a screen point touches the viewport. */
  visible(x: number, y: number, reach: number): boolean {
    return x + reach > 0 && y + reach > 0 && x - reach < this.width && y - reach < this.height;
  }

  // ---------------------------------------------------------------- Paint

  stroke(color: string, alpha: number, width: number): void {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.lineWidth = width;
    ctx.stroke();
  }

  /** Sharp line over a wider, faint one: reads as luminous without any blur. */
  strokeLit(color: string, alpha: number, width: number, spread = 5): void {
    this.stroke(color, alpha * 0.16, width + spread);
    this.stroke(color, alpha, width);
  }

  fill(color: string, alpha: number, rule: CanvasFillRule = 'nonzero'): void {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.fill(rule);
  }

  /** Fills the whole viewport. */
  cover(color: string | CanvasGradient, alpha: number): void {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.fillRect(-PAD, -PAD, this.width + PAD * 2, this.height + PAD * 2);
  }

  // ---------------------------------------------------------------- Lines

  /**
   * Clips a segment to the viewport and adds it to the current path.
   * Returns how far along the original segment (px) the visible part starts, or -1.
   */
  addLine(x0: number, y0: number, x1: number, y1: number): number {
    const dx = x1 - x0;
    const dy = y1 - y0;
    let t0 = 0;
    let t1 = 1;
    for (let side = 0; side < 4; side++) {
      const p = side === 0 ? -dx : side === 1 ? dx : side === 2 ? -dy : dy;
      const q =
        side === 0
          ? x0 + PAD
          : side === 1
            ? this.width + PAD - x0
            : side === 2
              ? y0 + PAD
              : this.height + PAD - y0;
      if (p === 0) {
        if (q < 0) return -1;
      } else if (p < 0) {
        t0 = Math.max(t0, q / p);
      } else {
        t1 = Math.min(t1, q / p);
      }
    }
    if (t0 > t1) return -1;
    this.ctx.moveTo(x0 + dx * t0, y0 + dy * t0);
    this.ctx.lineTo(x0 + dx * t1, y0 + dy * t1);
    return t0 * Math.hypot(dx, dy);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: string, alpha: number, width: number): void {
    this.ctx.beginPath();
    if (this.addLine(x0, y0, x1, y1) >= 0) this.stroke(color, alpha, width);
  }

  /** Dashes stay put on the world segment while the camera moves. `flow` slides them (px). */
  dashedLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    alpha: number,
    width: number,
    flow = 0,
  ): void {
    const { ctx } = this;
    ctx.beginPath();
    const start = this.addLine(x0, y0, x1, y1);
    if (start < 0) return;
    const period = this.dashPeriod;
    ctx.setLineDash([period * 0.55, period * 0.45]);
    ctx.lineDashOffset = (start - flow) % period;
    this.stroke(color, alpha, width);
    ctx.setLineDash([]);
  }

  // ---------------------------------------------------------------- Rectangles

  /** Adds a world rectangle, snapped to device pixels. False when it is off-screen. */
  addWorldRect(x: number, y: number, w: number, h: number): boolean {
    const x0 = this.sx(x);
    const y0 = this.sy(y);
    const x1 = this.sx(x + w);
    const y1 = this.sy(y + h);
    if (x1 < -4 || y1 < -4 || x0 > this.width + 4 || y0 > this.height + 4) return false;
    const left = this.snap(clamp(x0, -PAD, this.width + PAD));
    const top = this.snap(clamp(y0, -PAD, this.height + PAD));
    const right = this.snap(clamp(x1, -PAD, this.width + PAD));
    const bottom = this.snap(clamp(y1, -PAD, this.height + PAD));
    // Never let a wall vanish when it is thinner than a pixel.
    this.ctx.rect(left, top, Math.max(right - left, 1), Math.max(bottom - top, 1));
    return true;
  }

  dashedWorldRect(x: number, y: number, w: number, h: number, color: string, alpha: number, width: number): void {
    const x0 = this.sx(x);
    const y0 = this.sy(y);
    const x1 = this.sx(x + w);
    const y1 = this.sy(y + h);
    this.dashedLine(x0, y0, x1, y0, color, alpha, width);
    this.dashedLine(x0, y1, x1, y1, color, alpha, width);
    this.dashedLine(x0, y0, x0, y1, color, alpha, width);
    this.dashedLine(x1, y0, x1, y1, color, alpha, width);
  }

  // ---------------------------------------------------------------- Polygons

  /** Adds a closed polygon from flat [x, y, x, y, ...] screen points, clipped when it is huge. */
  addPolygon(points: number[]): void {
    let pts = points;
    if (pts.some((v) => v < -4000 || v > 8000)) {
      for (let side = 0; side < 4 && pts.length > 0; side++) pts = this.clipSide(pts, side);
    }
    if (pts.length < 6) return;
    const { ctx } = this;
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
  }

  /** One Sutherland-Hodgman pass; sides are left, right, top, bottom. */
  private clipSide(pts: number[], side: number): number[] {
    const axis = side < 2 ? 0 : 1;
    const sign = side % 2 === 0 ? 1 : -1;
    const limit = side % 2 === 0 ? -PAD : (axis === 0 ? this.width : this.height) + PAD;
    const out: number[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const a = (pts[i + axis] - limit) * sign;
      const b = (pts[j + axis] - limit) * sign;
      if (a >= 0) out.push(pts[i], pts[i + 1]);
      if (a >= 0 !== b >= 0) {
        const t = a / (a - b);
        out.push(lerp(pts[i], pts[j], t), lerp(pts[i + 1], pts[j + 1], t));
      }
    }
    return out;
  }

  addRegular(x: number, y: number, r: number, sides: number, rotation: number): void {
    const { ctx } = this;
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i / sides) * TAU;
      if (i === 0) ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      else ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
  }

  /** Adds an open V whose tip points along `angle`. */
  addChevron(x: number, y: number, size: number, angle: number): void {
    const c = Math.cos(angle) * size;
    const s = Math.sin(angle) * size;
    const { ctx } = this;
    ctx.moveTo(x - c * 0.5 - s, y - s * 0.5 + c);
    ctx.lineTo(x + c * 0.5, y + s * 0.5);
    ctx.lineTo(x - c * 0.5 + s, y - s * 0.5 - c);
  }

  // ---------------------------------------------------------------- Circles

  /** Adds a circle outline. False when no part of the outline is on screen. */
  addCircle(x: number, y: number, r: number): boolean {
    const { ctx } = this;
    if (!this.visible(x, y, r + 8)) return false;
    if (r <= MAX_ARC_RADIUS) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, TAU);
      return true;
    }
    return this.addVisibleArc(x, y, r) !== null;
  }

  /** The on-screen slice of a very large circle, as points computed in float64. */
  private addVisibleArc(x: number, y: number, r: number): { from: number; to: number } | null {
    const reach = Math.hypot(this.width, this.height) / 2 + PAD;
    const dx = this.cx - x;
    const dy = this.cy - y;
    if (Math.abs(Math.hypot(dx, dy) - r) > reach) return null;
    const middle = Math.atan2(dy, dx);
    const span = Math.min(Math.PI, 2.2 * Math.asin(Math.min(1, reach / r)));
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const a = middle - span + (2 * span * i) / steps;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) this.ctx.moveTo(px, py);
      else this.ctx.lineTo(px, py);
    }
    return { from: middle - span, to: middle + span };
  }

  fillCircle(x: number, y: number, r: number, color: string, alpha: number): void {
    if (!this.visible(x, y, r)) return;
    const { ctx } = this;
    if (r <= MAX_ARC_RADIUS) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      this.fill(color, alpha);
      return;
    }
    const reach = Math.hypot(this.width, this.height) / 2 + PAD;
    const dist = Math.hypot(this.cx - x, this.cy - y);
    if (r - dist > reach) {
      this.cover(color, alpha);
      return;
    }
    ctx.beginPath();
    const arc = this.addVisibleArc(x, y, r);
    if (!arc) return;
    const inner = Math.max(0, r - reach * 4);
    ctx.lineTo(x + Math.cos(arc.to) * inner, y + Math.sin(arc.to) * inner);
    ctx.lineTo(x + Math.cos(arc.from) * inner, y + Math.sin(arc.from) * inner);
    ctx.closePath();
    this.fill(color, alpha);
  }

  circle(x: number, y: number, r: number, color: string, alpha: number, width: number): void {
    this.ctx.beginPath();
    if (this.addCircle(x, y, r)) this.stroke(color, alpha, width);
  }

  /** The dash count doubles as the circle grows, so dashes keep their size and never crawl. */
  dashedCircle(x: number, y: number, r: number, color: string, alpha: number, width: number): void {
    const { ctx } = this;
    if (r < 2 || !this.visible(x, y, r + 8)) return;
    const length = TAU * r;
    const period = length / 2 ** Math.max(2, Math.floor(Math.log2(length / 9)));
    ctx.beginPath();
    let from = 0;
    if (r <= MAX_ARC_RADIUS) {
      ctx.arc(x, y, r, 0, TAU);
    } else {
      const arc = this.addVisibleArc(x, y, r);
      if (!arc) return;
      from = arc.from;
    }
    ctx.setLineDash([period * 0.55, period * 0.45]);
    ctx.lineDashOffset = (from * r) % period;
    this.stroke(color, alpha, width);
    ctx.setLineDash([]);
  }

  // ---------------------------------------------------------------- Text

  /**
   * Text of any pixel height, vertically centred on y. It scales a fixed font through the
   * transform, so the size can change every frame without re-parsing a font string.
   */
  text(value: string, x: number, y: number, px: number, style: TextStyle): void {
    const alpha = clamp(style.alpha ?? 1, 0, 1);
    const reach = value.length * px * 0.7 + px;
    if (alpha < 0.01 || !this.visible(x, y, reach)) return;
    const { ctx } = this;
    const scale = px / FONT_PX;
    const d = this.dpr;
    this.setFont(style);
    ctx.textAlign = style.align ?? 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha;
    ctx.setTransform(d * scale, 0, 0, d * scale, d * (x + this.shakeX), d * (y + this.shakeY));
    if (style.outline) {
      ctx.strokeStyle = style.outline;
      ctx.lineWidth = 5 / scale;
      ctx.lineJoin = 'round';
      ctx.strokeText(value, 0, 0);
      ctx.lineJoin = 'miter';
    }
    ctx.fillStyle = style.color;
    ctx.fillText(value, 0, 0);
    this.resetTransform();
  }

  textWidth(value: string, px: number, style: Pick<TextStyle, 'weight' | 'mono'>): number {
    this.setFont(style);
    return (this.ctx.measureText(value).width * px) / FONT_PX;
  }

  private setFont(style: Pick<TextStyle, 'weight' | 'mono'>): void {
    this.ctx.font = `${style.weight ?? 500} ${FONT_PX}px ${style.mono ? MONO : SANS}`;
  }
}
