import './skinModal.css';
import { getLang, langTag } from '../i18n';
import type { LevelDef, LevelRecord } from '../types';
import { drawReticleSkin, type ReticleDrawState } from './skinRenderer';
import {
  ACCENTS,
  SKINS,
  saveSkinSelection,
  type AccentId,
  type SkinDef,
  type SkinSelection,
  type SkinUnlock,
} from './skins';

export interface SkinModalCallbacks {
  /** The choice is already saved. open() also fires it if the current skin is locked again. */
  onChange: (sel: SkinSelection) => void;
  /** The player dismissed the panel. Not called by close(). */
  onClose: () => void;
}

const TEXT = {
  pt: { title: 'Personagens', color: 'Cor', close: 'Fechar', locked: 'Bloqueado' },
  en: { title: 'Characters', color: 'Color', close: 'Close', locked: 'Locked' },
};

/** CSS pixels; skinModal.css sets the same size. */
const PREVIEW_W = 112;
const PREVIEW_H = 104;
const PREVIEW_RADIUS = 24;

const ICON_CLOSE = 'M4.5 4.5l11 11M15.5 4.5l-11 11';
const ICON_LOCK = 'M4.5 9h11v7.5h-11zM7 9V6.5a3 3 0 0 1 6 0V9';

interface Card {
  skin: SkinDef;
  node: HTMLButtonElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  name: HTMLElement;
  desc: HTMLElement;
  count: HTMLElement;
  bar: HTMLElement;
  unlock: SkinUnlock;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

function button(className: string, onClick: () => void, ...children: Node[]): HTMLButtonElement {
  const node = el('button', className, ...children);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function icon(path: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('skins-icon');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

/**
 * Panel for choosing the player's shape and colour. Create it after the HUD, which replaces
 * everything inside the root. While isOpen(), the host should not step the game.
 */
export class SkinModal {
  private readonly view = el('div', 'skins');
  private readonly title = el('h2', 'skins-title');
  private readonly tally = el('span', 'skins-tally');
  private readonly closeButton = button('skins-close', () => this.dismiss(), icon(ICON_CLOSE));
  private readonly accentLabel = el('span', 'skins-accents-label');
  private readonly accentRow = el('div', 'skins-swatches');
  private readonly accentButtons = new Map<AccentId, HTMLButtonElement>();
  private readonly scroller = el('div', 'skins-scroll');
  private readonly cards: Card[];
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  private selection: SkinSelection = { skinId: 'aperture', accentId: 'default' };
  /** Set while open. */
  private listeners: AbortController | null = null;
  private returnFocus: HTMLElement | null = null;
  private frame = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly levels: LevelDef[],
    private readonly callbacks: SkinModalCallbacks,
  ) {
    this.cards = SKINS.map((skin) => this.buildCard(skin));
    this.buildDom();
    this.refreshLanguage();
    root.append(this.view);
  }

  // ================================================================ Public

  open(records: Record<string, LevelRecord>, current: SkinSelection): void {
    for (const card of this.cards) card.unlock = card.skin.checkUnlock(records, this.levels);
    // Cleared records or new pars can lock a skin again: the game then has to switch too.
    const owned = this.cards.some((c) => c.skin.id === current.skinId && c.unlock.unlocked);
    this.selection = { skinId: owned ? current.skinId : 'aperture', accentId: current.accentId };
    this.refreshLanguage();
    this.syncSelection();
    if (!owned) this.commitSelection();
    if (this.listeners) return;

    this.listeners = new AbortController();
    window.addEventListener('keydown', this.onKeyDown, { signal: this.listeners.signal, capture: true });
    const active = document.activeElement;
    this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    this.view.hidden = false;
    this.root.classList.add('skins-open');
    this.scroller.scrollTop = 0;
    this.scroller.focus({ preventScroll: true });
    this.frame = requestAnimationFrame(this.animate);
  }

  close(): void {
    if (!this.listeners) return;
    this.listeners.abort();
    this.listeners = null;
    cancelAnimationFrame(this.frame);
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.view.contains(active)) active.blur();
    this.view.hidden = true;
    this.root.classList.remove('skins-open');
    this.returnFocus?.focus({ preventScroll: true });
    this.returnFocus = null;
  }

  isOpen(): boolean {
    return this.listeners !== null;
  }

  /** Call after setLang(). Works while closed too. */
  refreshLanguage(): void {
    const pt = getLang() === 'pt';
    const text = TEXT[getLang()];
    this.view.lang = langTag();
    this.title.textContent = text.title;
    this.tally.textContent = `${this.cards.filter((c) => c.unlock.unlocked).length} / ${this.cards.length}`;
    this.closeButton.setAttribute('aria-label', text.close);
    this.closeButton.title = `${text.close} (Esc)`;
    this.accentLabel.textContent = text.color;
    this.accentRow.setAttribute('aria-label', text.color);
    for (const accent of ACCENTS) {
      const node = this.accentButtons.get(accent.id);
      const label = pt ? accent.labelPt : accent.labelEn;
      node?.setAttribute('title', label);
      node?.setAttribute('aria-label', label);
    }
    for (const card of this.cards) {
      const { skin, unlock, node } = card;
      const name = pt ? skin.namePt : skin.nameEn;
      const count = `${unlock.progress} / ${unlock.total} ${pt ? unlock.hintPt : unlock.hintEn}`;
      node.disabled = !unlock.unlocked;
      node.classList.toggle('is-locked', !unlock.unlocked);
      card.name.textContent = name;
      card.desc.textContent = pt ? skin.descPt : skin.descEn;
      card.count.textContent = count;
      card.bar.style.width = `${(unlock.progress / unlock.total) * 100}%`;
      if (unlock.unlocked) node.removeAttribute('aria-label');
      else node.setAttribute('aria-label', `${name}. ${text.locked}: ${count}`);
    }
  }

  destroy(): void {
    this.close();
    this.view.remove();
  }

  // ================================================================ Page

  private buildCard(skin: SkinDef): Card {
    const canvas = el('canvas', 'skins-preview');
    canvas.setAttribute('aria-hidden', 'true');
    const name = el('span', 'skins-name');
    const desc = el('span', 'skins-desc');
    const count = el('span', 'skins-count');
    const bar = el('span', 'skins-bar-fill');
    const node = button(
      'skins-card',
      () => this.select({ ...this.selection, skinId: skin.id }),
      canvas,
      el('span', 'skins-lock', icon(ICON_LOCK)),
      name,
      desc,
      el('span', 'skins-progress', el('span', 'skins-bar', bar), count),
    );
    const unlock = skin.checkUnlock({}, this.levels);
    return { skin, node, canvas, ctx: canvas.getContext('2d'), name, desc, count, bar, unlock };
  }

  private buildDom(): void {
    const { view, scroller, accentRow } = this;
    view.hidden = true;
    this.title.id = 'skins-title';
    accentRow.setAttribute('role', 'group');
    for (const accent of ACCENTS) {
      const chip = el('span', 'skins-swatch-color');
      // 'default' has no single colour: each skin keeps its own, so its swatch shows several.
      if (accent.hex) chip.style.background = accent.hex;
      else chip.classList.add('is-original');
      const node = button('skins-swatch', () => this.select({ ...this.selection, accentId: accent.id }), chip);
      this.accentButtons.set(accent.id, node);
      accentRow.append(node);
    }
    scroller.tabIndex = -1;
    scroller.append(el('div', 'skins-grid', ...this.cards.map((card) => card.node)));

    const panel = el(
      'section',
      'skins-panel',
      el('header', 'skins-head', this.title, this.tally, this.closeButton),
      el('div', 'skins-accents', this.accentLabel, accentRow),
      scroller,
    );
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', this.title.id);
    view.append(panel);

    view.addEventListener('click', (e) => {
      // The HUD blurs whatever has focus after a click.
      e.stopPropagation();
      if (e.target === view) this.dismiss();
    });
    // The game listens on window for its shortcuts.
    view.addEventListener('keydown', (e) => e.stopPropagation());
  }

  private select(next: SkinSelection): void {
    if (next.skinId === this.selection.skinId && next.accentId === this.selection.accentId) return;
    this.selection = next;
    this.syncSelection();
    this.commitSelection();
  }

  private commitSelection(): void {
    saveSkinSelection(this.selection);
    this.callbacks.onChange({ ...this.selection });
  }

  private syncSelection(): void {
    for (const { skin, node } of this.cards) {
      node.setAttribute('aria-pressed', String(skin.id === this.selection.skinId));
    }
    for (const [id, node] of this.accentButtons) {
      node.setAttribute('aria-pressed', String(id === this.selection.accentId));
    }
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as Node;
    const inside = this.view.contains(target);
    const onGame =
      target === document.body || target instanceof HTMLCanvasElement || this.root.contains(target);
    // Another dialog, such as the problem report, keeps its own keys.
    if (!inside && !onGame) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.dismiss();
    } else if (!inside) {
      e.stopImmediatePropagation();
    }
  };

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }

  // ================================================================ Previews

  private readonly animate = (ms: number): void => {
    this.frame = requestAnimationFrame(this.animate);
    const still = this.reducedMotion.matches;
    const nowSec = still ? 1 : ms / 1000;
    // Wanders and changes pace, so the skins that react to movement show it.
    const heading = -Math.PI / 4 + Math.sin(nowSec * 0.7) * 1.5;
    const speed = still ? 0 : 450 + 450 * Math.sin(nowSec * 1.1);
    const state: ReticleDrawState = {
      nowSec,
      vx: Math.cos(heading) * speed,
      vy: Math.sin(heading) * speed,
      speed,
      zoom: 1,
      slingshotBoost: 1,
      inInvertedZone: false,
    };
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 4);
    const w = Math.round(PREVIEW_W * dpr);
    const h = Math.round(PREVIEW_H * dpr);
    for (const { canvas, ctx, skin } of this.cards) {
      if (!ctx) continue;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
      const shown: SkinSelection = { skinId: skin.id, accentId: this.selection.accentId };
      drawReticleSkin(ctx, PREVIEW_W / 2, PREVIEW_H / 2, PREVIEW_RADIUS, shown, state);
    }
  };
}
