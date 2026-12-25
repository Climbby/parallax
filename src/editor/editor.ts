import './editor.css';
import {
  applyZoomImpulse,
  clamp,
  createCamera,
  DEFAULT_TUNING,
  screenToWorld,
  stepCamera,
  worldToScreen,
  type Viewport,
} from '../engine/camera';
import { createSimState, DEFAULT_CHASM_MAX_ZOOM, DEFAULT_SHATTER_SPEED } from '../engine/simulation';
import { langTag, relabel, setLabel, t, type StringKey } from '../i18n';
import { Renderer } from '../render/renderer';
import type { AnchorPin, CameraState, HintText, LevelDef, SimState, Vec2, Zone } from '../types';
import { buildShareUrl, cleanText, createBlankCustomLevel, LIMITS, normalizeLevel } from './codec';

export interface EditorCallbacks {
  onTestLevel: (level: LevelDef) => void;
  onExit: () => void;
  /** Runs before the editor's own "New" replaces the draft. */
  onNewLevel?: () => void;
}

// ---------------------------------------------------------------- Types

type ListKey = 'slingshots' | 'sentinels' | 'switches' | 'anchors' | 'zones' | 'hints';
type Draft = LevelDef & Required<Pick<LevelDef, ListKey>>;

type Entity =
  | { kind: 'wall'; item: LevelDef['walls'][number] }
  | { kind: 'zone'; item: Zone }
  | { kind: 'slingshot'; item: Draft['slingshots'][number] }
  | { kind: 'sentinel'; item: Draft['sentinels'][number] }
  | { kind: 'switch'; item: Draft['switches'][number] }
  | { kind: 'anchor'; item: AnchorPin }
  | { kind: 'hint'; item: HintText }
  | { kind: 'start'; item: LevelDef['start'] }
  | { kind: 'portal'; item: LevelDef['portal'] };

type RectEntity = Extract<Entity, { kind: 'wall' | 'zone' }>;
type PointEntity = Exclude<Entity, RectEntity>;

export type EditorTool =
  | 'select'
  | 'solid'
  | 'crystal'
  | 'door'
  | 'spike'
  | 'switch'
  | 'slingshot'
  | 'sentinel'
  | 'anchor'
  | 'inverted'
  | 'macro_fog'
  | 'chasm'
  | 'start'
  | 'portal';

type RectTool = 'solid' | 'crystal' | 'door' | 'spike' | 'inverted' | 'macro_fog' | 'chasm';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Handle {
  at: Vec2;
  corner: Vec2;
  opposite: Vec2;
  cursor: string;
}

/** `from` restores the entity on cancel. */
type Gesture =
  | { type: 'pan' }
  | { type: 'pinch'; mid: Vec2; distance: number }
  | { type: 'move'; entity: Entity; from: Vec2; grab: Vec2; down: Vec2; moved: boolean }
  /** `offset` runs from the pointer to the dragged corner, in screen pixels. */
  | { type: 'resize'; entity: RectEntity; from: Box; fixed: Vec2; offset: Vec2; down: Vec2; moved: boolean }
  | { type: 'draw'; entity: RectEntity; fixed: Vec2; down: Vec2; moved: boolean }
  /** A point entity that follows the pointer until it is released; `from` is null for a new one. */
  | { type: 'place'; entity: PointEntity; from: Vec2 | null };

interface ToolSpec {
  id: EditorTool;
  label: StringKey;
  /** Shown in the tooltip. */
  key: string;
  code: string;
  color: string;
  icon: string;
}

interface NumberField {
  label: string;
  get: () => number;
  set: (value: number) => void;
  min: number;
  max: number;
  step: number;
}

interface TextField {
  label: string;
  text: true;
  maxLength: number;
  get: () => string;
  set: (value: string) => void;
}

interface Inspector {
  title: string;
  fields: (NumberField | TextField)[];
  action?: { label: string; run: () => void };
  removable: boolean;
}

// ---------------------------------------------------------------- Constants

const COLOR = {
  bg: '#07090E',
  text: '#F2F4F8',
  dim: '#A3ACBA',
  cyan: '#22D3EE',
} as const;

const TOOLS: ToolSpec[] = [
  { id: 'select', label: 'select', key: 'V', code: 'KeyV', color: COLOR.text, icon: 'M4 3l13 6-5.5 2.3L9 17z' },
  { id: 'solid', label: 'wall', key: '1', code: 'Digit1', color: '#94A3B8', icon: 'M3 5.5h14v9H3zM6 10.5v-2h2M14 9.5v2h-2' },
  { id: 'crystal', label: 'crystal', key: '2', code: 'Digit2', color: '#22D3EE', icon: 'M3 5.5h14v9H3zM3 14.5l4.5-9 4.5 9 5-9' },
  { id: 'door', label: 'door', key: '3', code: 'Digit3', color: '#F9734E', icon: 'M3 5.5h14v9H3zM6.5 5.5v9M10 5.5v9M13.5 5.5v9' },
  { id: 'spike', label: 'spike', key: 'S', code: 'KeyS', color: '#FB3B5C', icon: 'M3 15h14M3 15l2.33-9 2.33 9L10 6l2.33 9 2.34-9L17 15' },
  { id: 'switch', label: 'lock', key: '4', code: 'Digit4', color: '#FBBF24', icon: 'M10 2.5l7.5 7.5-7.5 7.5L2.5 10zM10 7l3 3-3 3-3-3z' },
  { id: 'slingshot', label: 'slingshot', key: '5', code: 'Digit5', color: '#F59E0B', icon: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14M8.5 7l3 3-3 3' },
  { id: 'sentinel', label: 'eye', key: '6', code: 'Digit6', color: '#F43F5E', icon: 'M2 10q8-10 16 0-8 10-16 0zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4' },
  { id: 'anchor', label: 'anchor', key: '7', code: 'Digit7', color: '#38BDF8', icon: 'M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8M10 2v6M10 12v6M2 10h6M12 10h6' },
  { id: 'inverted', label: 'inverted', key: '8', code: 'Digit8', color: '#A855F7', icon: 'M3 7.5h13l-3.5-4M17 12.5H4l3.5 4' },
  { id: 'macro_fog', label: 'fog', key: '9', code: 'Digit9', color: '#8391A7', icon: 'M3 5.5h14M3 10h3M8.5 10h8.5M3 14.5h9M14.5 14.5H17' },
  { id: 'chasm', label: 'chasm', key: 'C', code: 'KeyC', color: '#818CF8', icon: 'M2 6h5l1.5 11M18 6h-5l-1.5 11M7 6q3-3 6 0' },
  { id: 'start', label: 'start', key: '0', code: 'Digit0', color: COLOR.text, icon: 'M10 5.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10 1v3M10 16v3M1 10h3M16 10h3M10 9v2' },
  { id: 'portal', label: 'portal', key: 'P', code: 'KeyP', color: '#34D399', icon: 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7' },
];

const ICON = {
  grid: 'M3 7h14M3 13h14M7 3v14M13 3v14',
  fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
  undo: 'M7 4L3 8l4 4M3 8h9a4.5 4.5 0 0 1 0 9H8',
  redo: 'M13 4l4 4-4 4M17 8H8a4.5 4.5 0 0 0 0 9h4',
} as const;

const PLAYER_RADIUS = DEFAULT_TUNING.playerBaseScreenRadius;

/** CSS pixels. */
const DRAG_THRESHOLD = 4;
const HANDLE_OFFSET = 6;
const HANDLE_REACH = 10;
const HANDLE_REACH_TOUCH = 20;
const HIT_REACH = 10;
const HIT_REACH_TOUCH = 18;
/** Same clearance the tuning drawer keeps from the report button. */
const REPORT_CLEARANCE = 84;

const HISTORY_MAX = 120;
const TOAST_MS = 2200;

/** Two significant digits. */
const nice = (v: number): number => Number(v.toPrecision(2));
/** Drops float noise, at the precision links are stored in. */
const tidy = (v: number): number => Math.round(v * 1e6) / 1e6 || 0;
const limitZoom = (v: number): number => clamp(v, LIMITS.zoomMin, LIMITS.zoomMax);
const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function isRectTool(tool: EditorTool): tool is RectTool {
  return (
    tool === 'solid' ||
    tool === 'crystal' ||
    tool === 'door' ||
    tool === 'spike' ||
    tool === 'inverted' ||
    tool === 'macro_fog' ||
    tool === 'chasm'
  );
}

function isRect(entity: Entity): entity is RectEntity {
  return entity.kind === 'wall' || entity.kind === 'zone';
}

function toDraft(level: LevelDef): Draft {
  const copy = normalizeLevel(level);
  return {
    ...copy,
    slingshots: copy.slingshots ?? [],
    sentinels: copy.sentinels ?? [],
    switches: copy.switches ?? [],
    anchors: copy.anchors ?? [],
    zones: copy.zones ?? [],
    hints: copy.hints ?? [],
  };
}

/** The list an entity lives in; null for the start and the portal, which always exist. */
function listOf(level: Draft, entity: Entity): unknown[] | null {
  switch (entity.kind) {
    case 'wall':
      return level.walls;
    case 'zone':
      return level.zones;
    case 'slingshot':
      return level.slingshots;
    case 'sentinel':
      return level.sentinels;
    case 'switch':
      return level.switches;
    case 'anchor':
      return level.anchors;
    case 'hint':
      return level.hints;
    default:
      return null;
  }
}

function newId(prefix: string, list: { id: string }[]): string {
  const used = new Set(list.map((item) => item.id));
  let n = list.length + 1;
  while (used.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

// ---------------------------------------------------------------- DOM helpers

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  node.append(...children);
  return node;
}

function icon(path: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ped-icon');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

function button(className: string, label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  if (title) node.title = title;
  node.addEventListener('click', onClick);
  return node;
}

function tile(path: string, label: StringKey, key: string, onClick: () => void): HTMLButtonElement {
  const node = button('ped-tile', '', onClick);
  node.dataset.shortcut = key;
  setLabel(node, label, 'title', 'aria-label');
  node.append(icon(path));
  return node;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Missing on plain http, or refused: fall back to a selection copy.
  }
  const area = el('textarea', 'ped-offscreen');
  area.value = text;
  document.body.append(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

// ---------------------------------------------------------------- Editor

/**
 * Builds a level on the game's own canvas.
 *
 * The host owns the frame loop: while isOpen(), call render() instead of the game's frame.
 * "Test" and "Exit" only fire their callback; the host calls close(), and open() without
 * arguments then resumes the same draft, view and undo history.
 *
 * A transparent stage covers the canvas and takes the pointer, so the game's own input
 * never sees a click made here.
 */
export class LevelEditor {
  private readonly renderer: Renderer;
  private readonly root = el('div', 'ped');
  private readonly stage = el('div', 'ped-stage');
  private readonly top = el('div', 'ped-top');
  private readonly nameInput = el('input', 'ped-name');
  private readonly inspector = el('div', 'ped-inspector');
  private readonly toolbar = el('div', 'ped-tools');
  private readonly toolButtons = new Map<EditorTool, HTMLButtonElement>();
  private readonly snapButton: HTMLButtonElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly zoomLabel = el('span', 'ped-zoom');
  private readonly toast = el('div', 'ped-toast');
  private toastTimer = 0;
  /** Each writes one current value back into its inspector input. */
  private refreshFields: (() => void)[] = [];

  /** Window listeners; only alive while open. */
  private listeners: AbortController | null = null;

  private level: Draft = toDraft(createBlankCustomLevel());
  /** The draft as the renderer wants it; null when it has to be rebuilt. */
  private sim: SimState | null = null;
  private camera: CameraState = createCamera(0, 0, 1, LIMITS.zoomMin, LIMITS.zoomMax);
  /** The camera has been framed for this level. */
  private hasView = false;
  private viewport: Viewport = { width: 1, height: 1 };
  private lastRender: number | null = null;

  private tool: EditorTool = 'select';
  private selected: Entity | null = null;
  private hovered: Entity | null = null;
  private snap = true;
  /** Reused for the next door or lock, so pairs match without typing. */
  private lastLock = 'a';
  private history: string[] = [];
  private historyAt = 0;

  private gesture: Gesture | null = null;
  private pointer: Vec2 = { x: 0, y: 0 };
  /** A mouse or pen is over the stage; fingers never hover. */
  private pointerInside = false;
  private readonly touches = new Map<number, Vec2>();
  private spaceHeld = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: EditorCallbacks,
  ) {
    this.renderer = new Renderer(canvas);
    this.snapButton = tile(ICON.grid, 'snap', 'G', () => this.toggleSnap());
    this.undoButton = tile(ICON.undo, 'undo', 'Ctrl+Z', () => this.undo(-1));
    this.redoButton = tile(ICON.redo, 'redo', 'Ctrl+Y', () => this.undo(1));
    this.redoButton.classList.add('ped-wide-only');
    this.buildDom();
    this.bindStage();
    this.resetHistory();
    this.setTool('select');
    container.append(this.root);
  }

  // ================================================================ Public

  /** With a level: edits a copy of it. Without one: resumes the current draft. */
  open(initialLevel?: LevelDef): void {
    if (initialLevel) {
      this.cancelGesture();
      this.level = toDraft(initialLevel);
      this.hasView = false;
      this.resetHistory();
      this.setTool('select');
    }
    if (!this.listeners) {
      this.listeners = new AbortController();
      const { signal } = this.listeners;
      window.addEventListener('keydown', this.onKeyDown, { signal, capture: true });
      window.addEventListener('keyup', this.onKeyUp, { signal, capture: true });
      window.addEventListener('blur', () => this.releasePointers(), { signal });
      window.addEventListener('resize', () => (this.viewport = this.renderer.resize()), { signal });
    }
    this.root.hidden = false;
    this.container.classList.add('ped-open');
    this.viewport = this.renderer.resize();
    this.lastRender = null;
    this.syncPanels();
    if (!this.hasView) this.fitView();
  }

  close(): void {
    if (!this.isOpen()) return;
    // Commits a field that is still being typed in.
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
    this.releasePointers();
    this.listeners?.abort();
    this.listeners = null;
    this.hovered = null;
    this.pointerInside = false;
    this.hideToast();
    this.root.hidden = true;
    this.container.classList.remove('ped-open');
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  /** A clean copy, identical to what the share link opens. */
  getLevel(): LevelDef {
    return this.cloneLevel();
  }

  /** Call after setLang(), open or closed. */
  refreshLanguage(): void {
    this.root.lang = langTag();
    relabel(this.root);
    this.hideToast();
    // Never opened yet: the blank draft still has its default name.
    if (!this.hasView) {
      this.level = toDraft(createBlankCustomLevel());
      this.resetHistory();
    }
    this.syncPanels();
  }

  destroy(): void {
    this.close();
    this.root.remove();
  }

  /** Call once per frame while open. Any steadily increasing clock in seconds works. */
  render(nowSec: number): void {
    if (!this.isOpen()) return;
    const dt = this.lastRender === null ? 0 : clamp(nowSec - this.lastRender, 0, 0.05);
    this.lastRender = nowSec;
    stepCamera(this.camera, dt, DEFAULT_TUNING.smoothing);
    // The world slides under a still pointer while zooming, so keep the drag glued to it.
    if (this.gesture) this.updateGesture();

    this.drawLevel(nowSec);
    this.drawOverlay();

    const { zoom } = this.camera;
    const label = `${zoom >= 100 ? Math.round(zoom) : zoom >= 10 ? zoom.toFixed(1) : zoom.toFixed(2)}×`;
    if (this.zoomLabel.textContent !== label) this.zoomLabel.textContent = label;
  }

  // ================================================================ Panels

  private buildDom(): void {
    const { root, nameInput } = this;
    root.hidden = true;
    root.lang = langTag();
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    // After a mouse click, give the keyboard back to the canvas: Space must pan, not click again.
    root.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target.closest('button') : null;
      if (target && e.detail > 0) target.blur();
    });

    nameInput.type = 'text';
    nameInput.maxLength = LIMITS.nameLength;
    setLabel(nameInput, 'levelName', 'placeholder', 'aria-label');
    nameInput.spellcheck = false;
    nameInput.autocomplete = 'off';
    nameInput.addEventListener('input', () => (this.level.name = nameInput.value));
    nameInput.addEventListener('change', () => this.checkpoint());
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') nameInput.blur();
    });

    const actions = el(
      'div',
      'ped-actions',
      '',
      setLabel(button('btn ped-btn', '', () => this.newLevel()), 'newLevel'),
      setLabel(button('btn ped-btn', '', () => void this.share()), 'shareLink'),
      setLabel(
        button('btn btn-primary ped-btn', '', () => this.callbacks.onTestLevel(this.cloneLevel())),
        'test',
      ),
      setLabel(button('btn ped-btn', '', () => this.callbacks.onExit()), 'exit'),
    );
    this.top.append(el('div', 'ped-bar', '', nameInput, actions), this.inspector);

    this.toolbar.setAttribute('role', 'toolbar');
    setLabel(this.toolbar, 'tools', 'aria-label');
    for (const spec of TOOLS) {
      const node = button('ped-tool', '', () => this.setTool(spec.id));
      node.dataset.shortcut = spec.key;
      setLabel(node, spec.label, 'title');
      node.style.setProperty('--tool', spec.color);
      node.append(icon(spec.icon), setLabel(el('span', ''), spec.label));
      this.toolButtons.set(spec.id, node);
      this.toolbar.append(node);
    }

    const fit = tile(ICON.fit, 'fit', 'F', () => this.fitView());
    fit.append(this.zoomLabel);
    const view = el('div', 'ped-view', '', this.snapButton, fit, this.undoButton, this.redoButton);

    this.toast.setAttribute('role', 'status');
    this.toast.hidden = true;
    root.append(this.stage, this.top, this.toolbar, view, this.toast);
  }

  private syncPanels(): void {
    this.nameInput.value = this.level.name;
    this.snapButton.setAttribute('aria-pressed', String(this.snap));
    this.syncHistoryButtons();
    this.buildInspector();
  }

  private showToast(message: string, link = ''): void {
    window.clearTimeout(this.toastTimer);
    this.toast.replaceChildren(el('span', '', message));
    this.toast.hidden = false;
    if (!link) {
      this.toastTimer = window.setTimeout(() => this.hideToast(), TOAST_MS);
      return;
    }
    // Stays up, already selected, until the user is done with it.
    const field = el('input', 'ped-link');
    field.readOnly = true;
    field.value = link;
    field.setAttribute('aria-label', t('levelLink'));
    field.addEventListener('blur', () => this.hideToast());
    this.toast.append(field);
    field.focus();
    field.select();
  }

  private hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toast.hidden = true;
  }

  private describe(entity: Entity | null): Inspector {
    const { level } = this;
    const zoomField = (label: string, get: () => number, set: (v: number) => void): NumberField => ({
      label,
      get,
      set,
      min: LIMITS.zoomMin,
      max: LIMITS.zoomMax,
      step: 0.1,
    });
    const radiusField = (item: { radius: number }): NumberField => ({
      label: t('radius'),
      get: () => item.radius,
      set: (v) => (item.radius = v),
      min: LIMITS.size,
      max: 1e5,
      step: 1,
    });
    const lockField = (item: { lockId?: string }): TextField => ({
      label: t('lockCode'),
      text: true,
      maxLength: LIMITS.lockLength,
      get: () => item.lockId ?? '',
      set: (v) => (item.lockId = this.lastLock = v || 'a'),
    });

    if (!entity) {
      return {
        title: t('level'),
        removable: false,
        fields: [
          zoomField(t('minZoom'), () => level.minZoom, (v) => (level.minZoom = v)),
          zoomField(t('maxZoom'), () => level.maxZoom, (v) => (level.maxZoom = v)),
        ],
      };
    }

    switch (entity.kind) {
      case 'wall': {
        const { item } = entity;
        if (item.kind === 'solid') return { title: t('wall'), removable: true, fields: [] };
        if (item.kind === 'spike') return { title: t('spike'), removable: true, fields: [] };
        if (item.kind === 'door') return { title: t('door'), removable: true, fields: [lockField(item)] };
        return {
          title: t('crystal'),
          removable: true,
          fields: [
            {
              label: t('shatterSpeed'),
              get: () => item.shatterSpeed ?? DEFAULT_SHATTER_SPEED,
              set: (v: number) => (item.shatterSpeed = v),
              min: LIMITS.shatterMin,
              max: LIMITS.shatterMax,
              step: 10,
            },
          ],
        };
      }
      case 'zone': {
        const { item } = entity;
        if (item.kind === 'inverted') return { title: t('invertedZone'), removable: true, fields: [] };
        if (item.kind === 'chasm') {
          return {
            title: t('chasm'),
            removable: true,
            fields: [
              {
                label: t('chasmMaxZoom'),
                get: () => item.chasmMaxZoom ?? DEFAULT_CHASM_MAX_ZOOM,
                set: (v: number) => (item.chasmMaxZoom = v),
                min: LIMITS.chasmMin,
                max: LIMITS.chasmMax,
                step: 0.1,
              },
            ],
          };
        }
        return {
          title: t('fog'),
          removable: true,
          fields: [zoomField(t('fogUntil'), () => item.fogMaxZoom ?? LIMITS.zoomMax, (v) => (item.fogMaxZoom = v))],
        };
      }
      case 'switch':
        return { title: t('lock'), removable: true, fields: [lockField(entity.item), radiusField(entity.item)] };
      case 'slingshot': {
        const { item } = entity;
        return {
          title: t('slingshot'),
          removable: true,
          fields: [
            {
              label: t('boost'),
              get: () => item.boostMultiplier,
              set: (v: number) => (item.boostMultiplier = v),
              min: LIMITS.boostMin,
              max: LIMITS.boostMax,
              step: 0.5,
            },
            radiusField(item),
          ],
        };
      }
      case 'sentinel': {
        const { item } = entity;
        return {
          title: t('eye'),
          removable: true,
          fields: [
            {
              label: t('chargeTime'),
              get: () => item.chargeTime,
              set: (v: number) => (item.chargeTime = v),
              min: LIMITS.chargeMin,
              max: LIMITS.chargeMax,
              step: 0.5,
            },
            radiusField(item),
          ],
        };
      }
      case 'anchor': {
        const { item } = entity;
        return {
          title: t('anchor'),
          removable: true,
          fields: [
            {
              label: t('range'),
              get: () => item.pullRadius,
              set: (v: number) => (item.pullRadius = v),
              min: LIMITS.size,
              max: 1e5,
              step: 5,
            },
            radiusField(item),
          ],
        };
      }
      case 'hint': {
        const { item } = entity;
        return {
          title: t('text'),
          removable: true,
          fields: [
            {
              label: t('message'),
              text: true,
              maxLength: LIMITS.textLength,
              get: () => item.text,
              set: (v: string) => (item.text = v || item.text),
            },
          ],
        };
      }
      case 'start': {
        const { item } = entity;
        return {
          title: t('start'),
          removable: false,
          fields: [zoomField(t('zoom'), () => item.zoom, (v) => (item.zoom = v))],
          action: { label: t('useCurrentZoom'), run: () => (item.zoom = limitZoom(nice(this.camera.targetZoom))) },
        };
      }
      case 'portal': {
        const { item } = entity;
        // Moving one end past the other pushes it along, so the band is never empty.
        const setMin = (v: number): void => {
          item.targetZoomMin = v;
          if (item.targetZoomMax <= v) item.targetZoomMax = limitZoom(tidy(v * 2));
        };
        const setMax = (v: number): void => {
          item.targetZoomMax = v;
          if (item.targetZoomMin >= v) item.targetZoomMin = limitZoom(tidy(v / 2));
        };
        return {
          title: t('portal'),
          removable: false,
          fields: [
            zoomField(t('minZoom'), () => item.targetZoomMin, setMin),
            zoomField(t('maxZoom'), () => item.targetZoomMax, setMax),
            radiusField(item),
          ],
          action: {
            label: t('useCurrentZoom'),
            run: () => {
              const zoom = this.camera.targetZoom;
              item.targetZoomMin = limitZoom(nice(zoom / 1.4));
              item.targetZoomMax = limitZoom(nice(zoom * 1.4));
            },
          },
        };
      }
    }
  }

  private buildInspector(): void {
    const spec = this.describe(this.selected);
    this.refreshFields = [];
    const nodes: Node[] = [el('span', 'ped-title', spec.title)];

    for (const field of spec.fields) {
      const input = el('input', 'ped-pill-input');
      const show = (): void => {
        input.value = 'text' in field ? field.get() : String(tidy(field.get()));
        // As wide as its value, so short numbers don't leave an empty box.
        input.style.width = `${clamp(input.value.length + 1, 4, 22)}ch`;
      };
      if ('text' in field) {
        input.type = 'text';
        input.maxLength = field.maxLength;
        input.spellcheck = false;
      } else {
        input.type = 'number';
        input.inputMode = 'decimal';
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
      }
      input.autocomplete = 'off';
      input.addEventListener('change', () => {
        if ('text' in field) field.set(cleanText(input.value, field.maxLength));
        else if (Number.isFinite(input.valueAsNumber)) {
          field.set(tidy(clamp(input.valueAsNumber, field.min, field.max)));
        }
        this.changed();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') show();
        if (e.key === 'Enter' || e.key === 'Escape') input.blur();
      });
      show();
      this.refreshFields.push(show);
      nodes.push(el('label', 'ped-pill', '', el('span', 'ped-pill-label', field.label), input));
    }

    const { action } = spec;
    if (action) {
      const run = (): void => {
        action.run();
        this.changed();
      };
      nodes.push(button('ped-pill ped-pill-button', action.label, run));
    }
    if (spec.removable) {
      nodes.push(button('ped-pill ped-pill-button ped-danger', t('delete'), () => this.removeSelected(), `${t('delete')} (Del)`));
    }
    this.inspector.replaceChildren(...nodes);
    this.inspector.scrollLeft = 0;
  }

  // ================================================================ Editing

  private cloneLevel(): LevelDef {
    return normalizeLevel(this.level);
  }

  private setTool(tool: EditorTool): void {
    this.cancelGesture();
    this.tool = tool;
    for (const [id, node] of this.toolButtons) node.setAttribute('aria-pressed', String(id === tool));
    // On phones the bar scrolls; keep the active tool in it.
    if (this.isOpen()) this.toolButtons.get(tool)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.hovered = null;
    if (tool === 'start') this.select({ kind: 'start', item: this.level.start });
    else if (tool === 'portal') this.select({ kind: 'portal', item: this.level.portal });
    else if (tool !== 'select') this.select(null);
    this.updateCursor();
  }

  private select(entity: Entity | null): void {
    if (entity?.item === this.selected?.item) return;
    this.selected = entity;
    this.buildInspector();
  }

  private toggleSnap(): void {
    this.snap = !this.snap;
    this.snapButton.setAttribute('aria-pressed', String(this.snap));
  }

  private newLevel(): void {
    this.cancelGesture();
    this.callbacks.onNewLevel?.();
    this.level = toDraft(createBlankCustomLevel());
    // The old draft is kept in My Levels, so undo must not bring it back as a second copy.
    this.resetHistory();
    this.setTool('select');
    this.changed();
    this.syncPanels();
    this.fitView();
  }

  private async share(): Promise<void> {
    const url = buildShareUrl(this.cloneLevel());
    const copied = await copyText(url);
    if (!this.isOpen()) return;
    if (copied) this.showToast(t('linkCopied'));
    else this.showToast(t('copyThisLink'), url);
  }

  private add(entity: Entity): void {
    const list = listOf(this.level, entity);
    this.sim = null;
    if (!list || list.length >= LIMITS.entities) {
      this.showToast(t('levelFull'));
      return;
    }
    list.push(entity.item);
    this.select(entity);
    this.changed();
  }

  private removeSelected(): void {
    this.cancelGesture();
    const entity = this.selected;
    const list = entity && listOf(this.level, entity);
    if (!entity || !list) return;
    const index = list.indexOf(entity.item);
    if (index >= 0) list.splice(index, 1);
    this.hovered = null;
    this.select(null);
    this.changed();
  }

  /** Call after every finished edit. */
  private changed(): void {
    const { level } = this;
    // The zoom range always reaches the start and the portal, or nobody could finish.
    const { minZoom, maxZoom, start, portal } = level;
    level.minZoom = Math.min(minZoom, maxZoom, start.zoom, portal.targetZoomMin);
    level.maxZoom = Math.max(minZoom, maxZoom, start.zoom, portal.targetZoomMax);
    this.sim = null;
    this.checkpoint();
    for (const refresh of this.refreshFields) refresh();
  }

  // ---------------------------------------------------------------- History

  private resetHistory(): void {
    this.selected = null;
    this.sim = null;
    this.history = [JSON.stringify(this.level)];
    this.historyAt = 0;
    this.syncHistoryButtons();
  }

  private checkpoint(): void {
    const snapshot = JSON.stringify(this.level);
    if (snapshot === this.history[this.historyAt]) return;
    this.history.length = this.historyAt + 1;
    this.history.push(snapshot);
    if (this.history.length > HISTORY_MAX) this.history.shift();
    this.historyAt = this.history.length - 1;
    this.syncHistoryButtons();
  }

  private undo(step: 1 | -1): void {
    this.cancelGesture();
    const snapshot = this.history[this.historyAt + step];
    if (snapshot === undefined) return;
    this.historyAt += step;
    this.level = JSON.parse(snapshot) as Draft;
    this.sim = null;
    this.selected = null;
    // Selects the restored start or portal again when that is the active tool.
    this.setTool(this.tool);
    this.syncPanels();
  }

  private syncHistoryButtons(): void {
    this.undoButton.disabled = this.historyAt === 0;
    this.redoButton.disabled = this.historyAt >= this.history.length - 1;
  }

  // ================================================================ Geometry

  private toWorld(p: Vec2): Vec2 {
    return screenToWorld(this.camera, this.viewport, p.x, p.y);
  }

  private toScreen(x: number, y: number): Vec2 {
    return worldToScreen(this.camera, this.viewport, x, y);
  }

  /** A power of 4, so it lines up with the drawn grid, and always 8 to 32 px on screen. */
  private gridStep(): number {
    return 4 ** (2 - Math.round(Math.log2(this.camera.zoom) / 2));
  }

  /** Snapped to the grid, or to a pixel or less when snapping is off. */
  private settle(p: Vec2): Vec2 {
    const step = this.snap ? this.gridStep() : 10 ** Math.floor(-Math.log10(this.camera.zoom));
    const axis = (v: number): number => tidy(clamp(Math.round(v / step) * step, -LIMITS.coord, LIMITS.coord));
    return { x: axis(p.x), y: axis(p.y) };
  }

  /** Rectangle between a fixed corner and a dragged one, never flat. */
  private spanBox(fixed: Vec2, moving: Vec2): Box {
    const least = Math.max(this.snap ? this.gridStep() : 2 / this.camera.zoom, LIMITS.size);
    const w = tidy(Math.max(Math.abs(moving.x - fixed.x), least));
    const h = tidy(Math.max(Math.abs(moving.y - fixed.y), least));
    return {
      x: moving.x < fixed.x ? tidy(fixed.x - w) : fixed.x,
      y: moving.y < fixed.y ? tidy(fixed.y - h) : fixed.y,
      w,
      h,
    };
  }

  private entities(): Entity[] {
    const { level } = this;
    return [
      ...level.walls.map((item): Entity => ({ kind: 'wall', item })),
      ...level.zones.map((item): Entity => ({ kind: 'zone', item })),
      ...level.slingshots.map((item): Entity => ({ kind: 'slingshot', item })),
      ...level.sentinels.map((item): Entity => ({ kind: 'sentinel', item })),
      ...level.switches.map((item): Entity => ({ kind: 'switch', item })),
      ...level.anchors.map((item): Entity => ({ kind: 'anchor', item })),
      ...level.hints.map((item): Entity => ({ kind: 'hint', item })),
      { kind: 'start', item: level.start },
      { kind: 'portal', item: level.portal },
    ];
  }

  /** Half the size of a point entity, in screen pixels. Everything but text is round. */
  private halfSize(entity: PointEntity): Vec2 {
    const { zoom } = this.camera;
    if (entity.kind === 'hint') {
      const { text, size } = entity.item;
      const px = size === undefined ? 16 : size * zoom;
      const lines = text.split('\n');
      const longest = Math.max(...lines.map((line) => line.length));
      return { x: longest * px * 0.32, y: lines.length * px * 0.65 };
    }
    const r = entity.kind === 'start' ? PLAYER_RADIUS / entity.item.zoom : entity.item.radius;
    return { x: r * zoom, y: r * zoom };
  }

  /**
   * The smallest entity under the point wins, with zones last. Nested micro-chambers stay
   * reachable that way, whatever they sit inside.
   */
  private pick(p: Vec2, reach: number): Entity | null {
    const { zoom } = this.camera;
    let found: Entity | null = null;
    let best = Infinity;
    for (const entity of this.entities()) {
      const at = this.toScreen(entity.item.x, entity.item.y);
      let area: number;
      if (isRect(entity)) {
        const w = entity.item.w * zoom;
        const h = entity.item.h * zoom;
        // Thin walls get a little extra, so they can still be grabbed.
        const px = Math.max(0, (reach - w) / 2);
        const py = Math.max(0, (reach - h) / 2);
        if (p.x < at.x - px || p.y < at.y - py || p.x > at.x + w + px || p.y > at.y + h + py) continue;
        area = w * h * (entity.kind === 'zone' ? 1e12 : 1);
      } else {
        const half = this.halfSize(entity);
        const hit =
          entity.kind === 'hint'
            ? Math.abs(p.x - at.x) <= half.x && Math.abs(p.y - at.y) <= half.y
            : distance(p, at) <= Math.max(half.x, reach);
        if (!hit) continue;
        area = 4 * half.x * half.y;
      }
      if (area < best) {
        best = area;
        found = entity;
      }
    }
    return found;
  }

  /** Corner handles sit just outside the box, so they never cover a small wall. */
  private handlesOf(box: Box): Handle[] {
    const x1 = box.x + box.w;
    const y1 = box.y + box.h;
    return [0, 1, 2, 3].map((i) => {
      const right = i % 2 === 1;
      const bottom = i > 1;
      const corner = { x: right ? x1 : box.x, y: bottom ? y1 : box.y };
      const at = this.toScreen(corner.x, corner.y);
      at.x += right ? HANDLE_OFFSET : -HANDLE_OFFSET;
      at.y += bottom ? HANDLE_OFFSET : -HANDLE_OFFSET;
      return {
        at,
        corner,
        opposite: { x: right ? box.x : x1, y: bottom ? box.y : y1 },
        cursor: right === bottom ? 'nwse-resize' : 'nesw-resize',
      };
    });
  }

  private pickHandle(p: Vec2, reach: number): Handle | null {
    if (this.tool !== 'select' || !this.selected || !isRect(this.selected)) return null;
    let found: Handle | null = null;
    let best = reach;
    for (const handle of this.handlesOf(this.selected.item)) {
      const d = distance(p, handle.at);
      if (d > best) continue;
      best = d;
      found = handle;
    }
    return found;
  }

  // ---------------------------------------------------------------- New entities

  private createRect(tool: RectTool, at: Vec2): RectEntity {
    const { level } = this;
    if (tool === 'inverted' || tool === 'macro_fog' || tool === 'chasm') {
      const item: Zone = { id: newId('zona', level.zones), ...at, w: 0, h: 0, kind: tool };
      // The fog is up at the current zoom and lifts a little closer in.
      if (tool === 'macro_fog') item.fogMaxZoom = limitZoom(nice(this.camera.zoom * 1.5));
      if (tool === 'chasm') item.chasmMaxZoom = DEFAULT_CHASM_MAX_ZOOM;
      return { kind: 'zone', item };
    }
    const item: LevelDef['walls'][number] = { id: newId('parede', level.walls), ...at, w: 0, h: 0, kind: tool };
    if (tool === 'crystal') item.shatterSpeed = DEFAULT_SHATTER_SPEED;
    if (tool === 'door') item.lockId = this.lastLock;
    return { kind: 'wall', item };
  }

  /** New entities look the same size at any zoom, so they fit the scale being built at. */
  private createPoint(tool: 'switch' | 'slingshot' | 'sentinel' | 'anchor', at: Vec2): PointEntity {
    const { level } = this;
    const size = (px: number): number => Math.max(LIMITS.size, tidy(nice(px / this.camera.zoom)));
    switch (tool) {
      case 'switch': {
        const id = newId('fecho', level.switches);
        return { kind: 'switch', item: { id, ...at, radius: size(12), lockId: this.lastLock } };
      }
      case 'slingshot': {
        const id = newId('fisga', level.slingshots);
        return { kind: 'slingshot', item: { id, ...at, radius: size(45), boostMultiplier: 2 } };
      }
      case 'sentinel': {
        const id = newId('olho', level.sentinels);
        return { kind: 'sentinel', item: { id, ...at, radius: size(34), chargeTime: 3 } };
      }
      case 'anchor': {
        const id = newId('ancora', level.anchors);
        return { kind: 'anchor', item: { id, ...at, radius: size(10), pullRadius: size(90) } };
      }
    }
  }

  // ================================================================ Pointer

  private bindStage(): void {
    const { stage } = this;
    stage.addEventListener('pointerdown', this.onPointerDown);
    stage.addEventListener('pointermove', this.onPointerMove);
    stage.addEventListener('pointerup', this.onPointerUp);
    stage.addEventListener('pointercancel', this.onPointerLost);
    stage.addEventListener('lostpointercapture', this.onPointerLost);
    stage.addEventListener('pointerleave', () => {
      this.pointerInside = false;
      this.hovered = null;
    });
    stage.addEventListener('wheel', this.onWheel, { passive: false });
    // Stops middle-click autoscroll, text selection and touch scrolling.
    const block = (e: Event): void => e.preventDefault();
    stage.addEventListener('mousedown', block);
    stage.addEventListener('touchstart', block, { passive: false });
    stage.addEventListener('touchmove', block, { passive: false });
  }

  private localPoint(e: MouseEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    // Commits a field being typed in, and hands Delete back to the canvas.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const p = this.localPoint(e);
    try {
      this.stage.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; its cancel event cleans up.
    }

    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, p);
      if (this.touches.size > 1) {
        // A second finger turns whatever the first one started into navigation.
        if (this.touches.size === 2) {
          this.cancelGesture();
          const [a, b] = this.touches.values();
          this.gesture = { type: 'pinch', mid: midpoint(a, b), distance: Math.max(1, distance(a, b)) };
        }
        return;
      }
    } else if (!e.isPrimary) return;
    if (this.gesture) return;

    this.pointer = p;
    if (e.button === 1 || e.button === 2 || this.spaceHeld) this.gesture = { type: 'pan' };
    else if (e.button === 0) this.startTool(p, e.pointerType === 'touch');
    this.updateCursor();
  };

  private startTool(p: Vec2, touch: boolean): void {
    const { tool } = this;
    if (tool === 'select') {
      this.startSelect(p, touch);
      return;
    }
    const at = this.settle(this.toWorld(p));
    if (isRectTool(tool)) {
      this.gesture = { type: 'draw', entity: this.createRect(tool, at), fixed: at, down: p, moved: false };
      return;
    }
    if (tool === 'start' || tool === 'portal') {
      const { start, portal } = this.level;
      const entity: PointEntity = tool === 'start' ? { kind: 'start', item: start } : { kind: 'portal', item: portal };
      this.gesture = { type: 'place', entity, from: { x: entity.item.x, y: entity.item.y } };
    } else {
      this.gesture = { type: 'place', entity: this.createPoint(tool, at), from: null };
    }
    this.updateGesture();
  }

  private startSelect(p: Vec2, touch: boolean): void {
    const handle = this.pickHandle(p, touch ? HANDLE_REACH_TOUCH : HANDLE_REACH);
    if (handle && this.selected && isRect(this.selected)) {
      const { x, y, w, h } = this.selected.item;
      const corner = this.toScreen(handle.corner.x, handle.corner.y);
      this.gesture = {
        type: 'resize',
        entity: this.selected,
        from: { x, y, w, h },
        fixed: handle.opposite,
        offset: { x: corner.x - p.x, y: corner.y - p.y },
        down: p,
        moved: false,
      };
      return;
    }
    const entity = this.pick(p, touch ? HIT_REACH_TOUCH : HIT_REACH);
    this.select(entity);
    if (!entity) return;
    const { x, y } = entity.item;
    this.gesture = { type: 'move', entity, from: { x, y }, grab: this.toWorld(p), down: p, moved: false };
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    const p = this.localPoint(e);
    const { gesture } = this;
    if (e.pointerType === 'touch') {
      if (!this.touches.has(e.pointerId)) return;
      this.touches.set(e.pointerId, p);
      if (gesture?.type === 'pinch') this.updatePinch(gesture);
      if (this.touches.size > 1) return;
    } else {
      if (!e.isPrimary) return;
      this.pointerInside = true;
    }

    if (gesture?.type === 'pan') this.panBy(p.x - this.pointer.x, p.y - this.pointer.y);
    this.pointer = p;
    if (gesture) this.updateGesture();
    else if (e.pointerType !== 'touch') this.updateHover();
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (!this.touches.delete(e.pointerId)) return;
      if (this.gesture?.type === 'pinch') {
        // The finger left over stays idle instead of drawing.
        if (this.touches.size < 2) this.gesture = null;
        return;
      }
      if (this.touches.size > 0) return;
    } else if (!e.isPrimary) return;
    this.pointer = this.localPoint(e);
    this.finishGesture();
    if (e.pointerType !== 'touch') this.updateHover();
    this.updateCursor();
  };

  /** Also fires after every normal release, when there is nothing left to cancel. */
  private readonly onPointerLost = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (!this.touches.delete(e.pointerId)) return;
    } else if (!e.isPrimary) return;
    this.cancelGesture();
  };

  private releasePointers(): void {
    this.touches.clear();
    this.spaceHeld = false;
    this.cancelGesture();
    this.updateCursor();
  }

  private updateHover(): void {
    this.hovered = this.tool === 'select' ? this.pick(this.pointer, HIT_REACH) : null;
    this.updateCursor();
  }

  private updateCursor(): void {
    let cursor = 'crosshair';
    if (this.gesture?.type === 'pan') cursor = 'grabbing';
    else if (this.spaceHeld) cursor = 'grab';
    else if (this.tool === 'select') {
      cursor = this.pickHandle(this.pointer, HANDLE_REACH)?.cursor ?? (this.hovered ? 'move' : 'default');
    }
    this.stage.style.cursor = cursor;
  }

  // ---------------------------------------------------------------- Gestures

  private updateGesture(): void {
    const { gesture, pointer } = this;
    if (!gesture || gesture.type === 'pan' || gesture.type === 'pinch') return;
    // A plain click must never nudge or snap what it lands on.
    if ('moved' in gesture) {
      gesture.moved ||= distance(pointer, gesture.down) >= DRAG_THRESHOLD;
      if (!gesture.moved) return;
    }

    const world = this.toWorld(pointer);
    let next: Vec2 | Box;
    switch (gesture.type) {
      case 'move':
        next = this.settle({
          x: gesture.from.x + world.x - gesture.grab.x,
          y: gesture.from.y + world.y - gesture.grab.y,
        });
        break;
      case 'resize': {
        const corner = this.toWorld({ x: pointer.x + gesture.offset.x, y: pointer.y + gesture.offset.y });
        next = this.spanBox(gesture.fixed, this.settle(corner));
        break;
      }
      case 'draw':
        next = this.spanBox(gesture.fixed, this.settle(world));
        break;
      case 'place':
        next = this.settle(world);
        break;
    }
    Object.assign(gesture.entity.item, next);
    this.sim = null;
  }

  private finishGesture(): void {
    this.updateGesture();
    const { gesture } = this;
    this.gesture = null;
    if (!gesture || gesture.type === 'pan' || gesture.type === 'pinch') return;
    if (gesture.type === 'draw') {
      if (gesture.moved) this.add(gesture.entity);
      else this.showToast(t('dragToDraw'));
    } else if (gesture.type === 'place') {
      if (gesture.from) this.changed();
      else this.add(gesture.entity);
    } else if (gesture.moved) this.changed();
  }

  private cancelGesture(): void {
    const { gesture } = this;
    if (!gesture) return;
    this.gesture = null;
    if ('from' in gesture && gesture.from) Object.assign(gesture.entity.item, gesture.from);
    this.sim = null;
    this.updateCursor();
  }

  // ---------------------------------------------------------------- Navigation

  private setView(x: number, y: number, zoom: number): void {
    this.camera = createCamera(x, y, zoom, LIMITS.zoomMin, LIMITS.zoomMax);
    this.hasView = true;
  }

  private panBy(dx: number, dy: number): void {
    const { camera } = this;
    const x = -dx / camera.zoom;
    const y = -dy / camera.zoom;
    camera.x += x;
    camera.y += y;
    camera.targetX += x;
    camera.targetY += y;
  }

  private updatePinch(gesture: Extract<Gesture, { type: 'pinch' }>): void {
    const [a, b] = this.touches.values();
    if (!a || !b) return;
    const mid = midpoint(a, b);
    const spread = Math.max(1, distance(a, b));
    const pivot = this.toWorld(gesture.mid);
    const zoom = limitZoom((this.camera.zoom * spread) / gesture.distance);
    const { width, height } = this.viewport;
    this.setView(pivot.x - (mid.x - width / 2) / zoom, pivot.y - (mid.y - height / 2) / zoom, zoom);
    gesture.mid = mid;
    gesture.distance = spread;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    let steps = -e.deltaY / 100;
    if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) steps = -e.deltaY / 3;
    else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) steps = -Math.sign(e.deltaY);
    // A trackpad pinch arrives as a wheel event with small deltas.
    else if (e.ctrlKey && Math.abs(e.deltaY) < 50) steps = -e.deltaY / 25;
    const p = this.localPoint(e);
    const factor = DEFAULT_TUNING.wheelZoomFactor ** clamp(steps, -5, 5);
    applyZoomImpulse(this.camera, this.viewport, p.x, p.y, factor);
  };

  /** Frames the whole level in the space the panels leave free. */
  private fitView(): void {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const { level } = this;
    const { portal } = level;
    const include = (x: number, y: number, w: number, h: number): void => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + w);
      y1 = Math.max(y1, y + h);
    };
    for (const entity of this.entities()) {
      const { x, y } = entity.item;
      if (isRect(entity)) include(x, y, entity.item.w, entity.item.h);
      else include(x, y, 0, 0);
    }
    include(portal.x - portal.radius, portal.y - portal.radius, portal.radius * 2, portal.radius * 2);

    const { width, height } = this.viewport;
    const tools = this.toolbar.getBoundingClientRect();
    const margin = 24;
    const column = tools.height > tools.width;
    const left = (column ? tools.right : 0) + margin;
    const top = this.top.getBoundingClientRect().bottom + margin;
    const bottom = (column ? height - REPORT_CLEARANCE : tools.top) - margin;
    const freeW = Math.max(80, width - margin - left);
    const freeH = Math.max(80, bottom - top);
    const zoom = limitZoom(Math.min(freeW / (x1 - x0), freeH / (y1 - y0)));
    this.setView(
      (x0 + x1) / 2 - (left + freeW / 2 - width / 2) / zoom,
      (y0 + y1) / 2 - (top + freeH / 2 - height / 2) / zoom,
      zoom,
    );
  }

  // ================================================================ Keyboard

  /**
   * Runs in the capture phase and keeps keys from the game's own window listener, where R,
   * Esc, Tab and Enter would restart the level or open the map.
   */
  private readonly onKeyDown = (e: KeyboardEvent): void => {
    // composedPath sees into shadow DOM, where the report widget keeps its text box.
    const target = e.composedPath()[0];
    if (target instanceof Element) {
      const ours =
        this.root.contains(target) || target === this.canvas || target.matches('html, body');
      if (!ours || target.closest('input')) return;
    }
    e.stopPropagation();

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      this.undo(key === 'y' || e.shiftKey ? 1 : -1);
      return;
    }
    if (e.altKey) return;

    if (e.code === 'Space') {
      // A button reached with Tab keeps Space for itself.
      if (target instanceof Element && target.closest('button')) return;
      e.preventDefault();
      this.spaceHeld = true;
      this.updateCursor();
      return;
    }
    if (e.repeat) return;
    const spec = TOOLS.find((tool) => tool.code === e.code);
    if (spec) this.setTool(spec.id);
    else if (e.code === 'KeyG') this.toggleSnap();
    else if (e.code === 'KeyF') this.fitView();
    else if (e.key === 'Delete' || e.key === 'Backspace') this.removeSelected();
    else if (e.key === 'Escape') this.stepBack();
    else return;
    e.preventDefault();
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code !== 'Space' || !this.spaceHeld) return;
    this.spaceHeld = false;
    this.updateCursor();
  };

  /** Escape backs out of one thing at a time and never leaves the editor. */
  private stepBack(): void {
    if (this.gesture) this.cancelGesture();
    else if (this.tool !== 'select') this.setTool('select');
    else this.select(null);
  }

  // ================================================================ Drawing

  /**
   * Uses the game renderer's own drawing steps, so a level looks here exactly as it plays.
   * renderLevel itself is not used because it always adds the player and the portal pointer.
   */
  private drawLevel(nowSec: number): void {
    const { renderer: r, camera } = this;
    const sim = (this.sim ??= this.buildSim());
    r['tick'](nowSec);
    r['s'].begin(camera, COLOR.bg);
    r['drawGrid'](camera);
    for (const zone of sim.zones) r['drawZone'](zone);
    r['drawPortal'](sim.portal, camera, PLAYER_RADIUS);
    r['drawWalls'](sim.walls, 0, nowSec);
    r['drawWires'](sim.switches, sim.walls, nowSec);
    for (const ring of sim.slingshots) r['drawSlingshot'](ring, nowSec);
    for (const pin of sim.anchors) r['drawPin'](pin, false, this.pointer, false);
    for (const sw of sim.switches) r['drawSwitch'](sw, nowSec);
    for (const hint of sim.hints) r['drawHint'](hint, camera.zoom);
    for (const eye of sim.sentinels) r['drawSentinel'](eye, nowSec);
  }

  /** The draft plus whatever is being drawn or placed right now. */
  private buildSim(): SimState {
    const { gesture, level } = this;
    const pending =
      (gesture?.type === 'draw' && gesture.moved) || (gesture?.type === 'place' && !gesture.from)
        ? gesture.entity
        : null;
    let source = level;
    if (pending) {
      source = {
        ...level,
        walls: [...level.walls],
        zones: [...level.zones],
        slingshots: [...level.slingshots],
        sentinels: [...level.sentinels],
        switches: [...level.switches],
        anchors: [...level.anchors],
      };
      listOf(source, pending)?.push(pending.item);
    }
    const sim = createSimState(source);
    for (const eye of sim.sentinels) {
      // Wide open from the first frame, so an eye is easy to spot.
      eye.seeing = true;
      this.renderer['eyelids'].set(eye, 1);
    }
    return sim;
  }

  private drawOverlay(): void {
    const s = this.renderer['s'];
    const { gesture, selected, hovered } = this;

    this.drawStart();
    for (const zone of this.level.zones) {
      if (zone.kind !== 'macro_fog' || zone.w * s.zoom < 90 || zone.h * s.zoom < 40) continue;
      s.text(t('fog').toUpperCase(), s.sx(zone.x) + 12, s.sy(zone.y) + 16, 11, { color: COLOR.dim, weight: 600, align: 'left' });
    }

    if (hovered && !gesture && hovered.item !== selected?.item) this.outline(hovered, 0.55, 1);
    if (selected) {
      this.outline(selected, 1, 1.5);
      if (isRect(selected) && this.tool === 'select' && gesture?.type !== 'move') this.drawHandles(selected.item);
    }

    if ((gesture?.type === 'resize' || gesture?.type === 'draw') && gesture.moved) {
      const { item } = gesture.entity;
      if (gesture.type === 'draw') this.outline(gesture.entity, 1, 1.5);
      const y = Math.min(s.sy(item.y + item.h) + 20, s.height - 16);
      s.text(`${tidy(item.w)} × ${tidy(item.h)}`, s.sx(item.x + item.w / 2), y, 12, {
        color: COLOR.text,
        weight: 700,
        mono: true,
        outline: COLOR.bg,
      });
    }

    if (this.tool !== 'select' && this.pointerInside && !gesture && !this.spaceHeld) this.drawAim();
    s.ctx.globalAlpha = 1;
  }

  /** The player exactly as it will appear: its size is set by the start zoom. */
  private drawStart(): void {
    const s = this.renderer['s'];
    const { start } = this.level;
    const x = s.sx(start.x);
    const y = s.sy(start.y);
    const r = Math.max(5, (PLAYER_RADIUS * s.zoom) / start.zoom);
    if (!s.visible(x, y, r + 40)) return;
    s.fillCircle(x, y, r, COLOR.bg, 0.55);
    s.ctx.beginPath();
    if (s.addCircle(x, y, r)) s.strokeLit(COLOR.text, 1, 2);
    s.fillCircle(x, y, clamp(r * 0.14, 1.5, 12), COLOR.text, 1);
    s.ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      s.addLine(x + dx * (r + 5), y + dy * (r + 5), x + dx * (r + 10), y + dy * (r + 10));
    }
    s.stroke(COLOR.dim, 1, 1.5);
    s.text(t('start').toUpperCase(), x, y + r + 21, 11, { color: COLOR.text, weight: 600, outline: COLOR.bg });
  }

  private outline(entity: Entity, alpha: number, width: number): void {
    const s = this.renderer['s'];
    const { x, y } = entity.item;
    if (isRect(entity)) {
      s.ctx.beginPath();
      if (s.addWorldRect(x, y, entity.item.w, entity.item.h)) s.stroke(COLOR.cyan, alpha, width);
      return;
    }
    const half = this.halfSize(entity);
    if (entity.kind === 'hint') {
      const w = half.x / s.zoom;
      const h = half.y / s.zoom;
      s.ctx.beginPath();
      if (s.addWorldRect(x - w, y - h, w * 2, h * 2)) s.stroke(COLOR.cyan, alpha, width);
      return;
    }
    s.circle(s.sx(x), s.sy(y), Math.max(half.x, 8) + 6, COLOR.cyan, alpha, width);
  }

  private drawHandles(box: Box): void {
    const s = this.renderer['s'];
    for (const { at } of this.handlesOf(box)) {
      if (!s.visible(at.x, at.y, 8)) continue;
      s.ctx.beginPath();
      s.ctx.rect(s.snap(at.x - 4), s.snap(at.y - 4), 8, 8);
      s.fill(COLOR.bg, 1);
      s.stroke(COLOR.cyan, 1, 1.5);
    }
  }

  /** A cross on the exact point the next click will use. */
  private drawAim(): void {
    const s = this.renderer['s'];
    const p = this.settle(this.toWorld(this.pointer));
    const x = s.snap(s.sx(p.x));
    const y = s.snap(s.sy(p.y));
    s.ctx.beginPath();
    s.ctx.moveTo(x - 9, y);
    s.ctx.lineTo(x + 9, y);
    s.ctx.moveTo(x, y - 9);
    s.ctx.lineTo(x, y + 9);
    s.stroke(COLOR.cyan, 1, 1.5);
  }
}
