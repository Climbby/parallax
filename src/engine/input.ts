export interface FrameInput {
  /** CSS pixels from the canvas's top-left. */
  mouseX: number;
  mouseY: number;
  mouseInside: boolean;
  lmbHeld: boolean;
  rmbHeld: boolean;
  /** Held past the grace period, so continuous zoom applies. */
  lmbHoldActive: boolean;
  rmbHoldActive: boolean;
  lmbTapCount: number;
  rmbTapCount: number;
  /** Wheel notches since the last frame; positive zooms in. Fractional on trackpads. */
  wheelDeltaSteps: number;
  restartPressed: boolean;
  mutePressed: boolean;
  mapPressed: boolean;
  nextPressed: boolean;
}

/** Seconds a button is held before the tap turns into a continuous zoom. */
export const HOLD_GRACE = 0.11;

/**
 * Seconds a first finger waits for a second one before it counts as zoom in. Fingers never land
 * together, so without this every zoom-out gesture would start with a zoom-in tap.
 */
const TOUCH_SETTLE = 0.06;

const LEFT = 1;
const RIGHT = 2;
const TRACKPAD_PX_PER_STEP = 120;
const PINCH_PX_PER_STEP = 25;
const MAX_STEPS_PER_EVENT = 5;
const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file']);

export class InputController {
  /** Mirror of TuningConfig.trackpadMode; set it whenever the tuning changes. */
  trackpadMode = false;

  private readonly canvas: HTMLCanvasElement;
  private readonly listeners = new AbortController();
  private mouseX: number;
  private mouseY: number;
  private mouseInside = false;
  /** Bitmask of held buttons, as in PointerEvent.buttons. */
  private held = 0;
  /** Fingers on the canvas, in client coordinates, oldest first. */
  private readonly touches = new Map<number, { x: number; y: number }>();
  /** A lone finger that may still turn out to be the first of two. */
  private touchPending = false;
  private touchPendingSince: number | null = null;
  /** Frame time at which each hold was first seen, or null while released. */
  private lmbSince: number | null = null;
  private rmbSince: number | null = null;
  private lmbTaps = 0;
  private rmbTaps = 0;
  private wheelSteps = 0;
  private restart = false;
  private mute = false;
  private map = false;
  private next = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const rect = canvas.getBoundingClientRect();
    this.mouseX = rect.width / 2;
    this.mouseY = rect.height / 2;
    canvas.style.touchAction = 'none';

    const { signal } = this.listeners;
    const release = () => this.releaseButtons();
    canvas.addEventListener('pointerdown', this.onPointerDown, { signal });
    canvas.addEventListener('pointermove', this.onPointerMove, { signal });
    canvas.addEventListener('pointerup', this.onPointerUp, { signal });
    canvas.addEventListener('pointercancel', this.onPointerLost, { signal });
    canvas.addEventListener('lostpointercapture', this.onPointerLost, { signal });
    // A finger "leaves" on every lift, possibly before the frame that reads its tap.
    canvas.addEventListener(
      'pointerleave',
      (e) => {
        if (e.pointerType !== 'touch') this.mouseInside = false;
      },
      { signal },
    );
    // Stops mobile browsers from scrolling or rubber-banding the page under a gesture.
    const block = (e: Event) => e.preventDefault();
    canvas.addEventListener('touchstart', block, { signal, passive: false });
    canvas.addEventListener('touchmove', block, { signal, passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    canvas.addEventListener('wheel', this.onWheel, { signal, passive: false });
    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('blur', release, { signal });
  }

  /** Call once per frame. Any steadily increasing clock in seconds works. */
  consumeFrameInput(nowSec: number): FrameInput {
    if (this.touchPending) {
      this.touchPendingSince ??= nowSec;
      if (nowSec - this.touchPendingSince >= TOUCH_SETTLE) {
        this.touchPending = false;
        this.setButtons(LEFT);
      }
    }
    const lmbHeld = (this.held & LEFT) !== 0;
    const rmbHeld = (this.held & RIGHT) !== 0;
    this.lmbSince = lmbHeld ? (this.lmbSince ?? nowSec) : null;
    this.rmbSince = rmbHeld ? (this.rmbSince ?? nowSec) : null;

    const input: FrameInput = {
      mouseX: this.mouseX,
      mouseY: this.mouseY,
      mouseInside: this.mouseInside,
      lmbHeld,
      rmbHeld,
      lmbHoldActive: this.lmbSince !== null && nowSec - this.lmbSince > HOLD_GRACE,
      rmbHoldActive: this.rmbSince !== null && nowSec - this.rmbSince > HOLD_GRACE,
      lmbTapCount: this.lmbTaps,
      rmbTapCount: this.rmbTaps,
      wheelDeltaSteps: this.wheelSteps,
      restartPressed: this.restart,
      mutePressed: this.mute,
      mapPressed: this.map,
      nextPressed: this.next,
    };
    this.lmbTaps = 0;
    this.rmbTaps = 0;
    this.wheelSteps = 0;
    this.restart = false;
    this.mute = false;
    this.map = false;
    this.next = false;
    return input;
  }

  destroy(): void {
    this.listeners.abort();
    this.releaseButtons();
  }

  private releaseButtons(): void {
    this.touches.clear();
    this.touchPending = false;
    this.held = 0;
    this.lmbSince = null;
    this.rmbSince = null;
  }

  private trackMouse(e: Pick<MouseEvent, 'clientX' | 'clientY'>): void {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseX = e.clientX - rect.left;
    this.mouseY = e.clientY - rect.top;
    this.mouseInside =
      this.mouseX >= 0 && this.mouseY >= 0 && this.mouseX <= rect.width && this.mouseY <= rect.height;
  }

  private setButtons(buttons: number): void {
    const next = buttons & (LEFT | RIGHT);
    const pressed = next & ~this.held;
    if (pressed & LEFT) {
      this.lmbTaps++;
      this.lmbSince = null;
    }
    if (pressed & RIGHT) {
      this.rmbTaps++;
      this.rmbSince = null;
    }
    this.held = next;
  }

  /** Aims at the lone finger, or halfway between the first two. */
  private trackTouches(): void {
    const [a, b = a] = this.touches.values();
    if (!a || !b) return;
    this.trackMouse({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
  }

  /** One finger zooms in, two zoom out; third and later fingers change nothing. */
  private touchDown(e: PointerEvent): void {
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size > 2) return;
    this.trackTouches();
    this.touchPending = this.touches.size === 1;
    this.touchPendingSince = null;
    if (this.touches.size === 2) this.setButtons(RIGHT);
  }

  private touchEnd(e: PointerEvent, cancelled: boolean): void {
    if (!this.touches.delete(e.pointerId)) return;
    // A finger that lifts while still pending was a quick tap.
    if (this.touchPending && !cancelled) this.lmbTaps++;
    this.touchPending = false;
    // The finger left over from a two-finger gesture stays idle instead of zooming back in.
    if (this.touches.size < 2) this.setButtons(0);
    else this.trackTouches();
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') this.touchEnd(e, false);
    else this.onPointerMove(e);
  };

  private readonly onPointerLost = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') this.touchEnd(e, true);
    else this.releaseButtons();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return this.touchDown(e);
    if (!e.isPrimary) return;
    this.trackMouse(e);
    this.setButtons(e.buttons);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the blur and cancel handlers still release it.
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (!this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.trackTouches();
      return;
    }
    if (!e.isPrimary) return;
    this.trackMouse(e);
    // While one button is down the browser reports a second one as a move, so presses are
    // accepted here too, but not from a drag that started outside the canvas.
    this.setButtons(this.held === 0 ? 0 : e.buttons);
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.trackMouse(e);
    const steps = clampSteps(this.wheelEventSteps(e));
    if (steps !== 0) this.wheelSteps += steps;
  };

  private wheelEventSteps(e: WheelEvent): number {
    if (e.deltaY === 0) return 0;
    if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return -e.deltaY / 3;
    if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return -Math.sign(e.deltaY);

    const size = Math.abs(e.deltaY);
    if (e.ctrlKey && size < 50) return -e.deltaY / PINCH_PX_PER_STEP;
    if (this.trackpadMode) return -e.deltaY / TRACKPAD_PX_PER_STEP;
    if (size < 50) return -e.deltaY / 100;
    // deltaY per notch varies with display scaling; the legacy value is always 120.
    const legacy = Math.abs((e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0);
    const notches = legacy > 0 && legacy % 120 === 0 ? legacy / 120 : Math.max(1, Math.round(size / 100));
    return -Math.sign(e.deltaY) * notches;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    // composedPath sees into shadow DOM, where the report widget keeps its text box.
    const target = e.composedPath()[0];
    if (isTextEntry(target)) return;

    switch (e.code) {
      case 'KeyR':
        this.restart = true;
        break;
      case 'KeyM':
        this.mute = true;
        break;
      case 'Escape':
        this.map = true;
        break;
      case 'Tab':
      case 'Space':
      case 'Enter':
      case 'NumpadEnter':
        // A focused control keeps these keys for itself.
        if (isControl(target)) return;
        e.preventDefault();
        if (e.code === 'Tab') this.map = true;
        else this.next = true;
        break;
    }
  };
}

function clampSteps(steps: number): number {
  return Math.max(-MAX_STEPS_PER_EVENT, Math.min(MAX_STEPS_PER_EVENT, steps));
}

export function isTextEntry(target: EventTarget | undefined): boolean {
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function isControl(target: EventTarget | undefined): boolean {
  return target instanceof Element && target.closest('button, a[href], input, summary, [tabindex]') !== null;
}
