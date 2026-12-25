import './hub.css';
import { cleanText, decodeLevelFromHash, levelText } from '../editor/codec';
import {
  formatActions,
  formatCount,
  langTag,
  localDecimal,
  relabel,
  setLabel,
  t,
  type StringKey,
} from '../i18n';
import type { LevelDef } from '../types';
import {
  ApiError,
  fetchCommunityLevels,
  getPlayerName,
  PLAYER_NAME_LENGTH,
  playerLabel,
  publishCommunityLevel,
  setPlayerName,
  SITE_URL,
  toggleCommunityLike,
  unpublishCommunityLevel,
  type CommunityLevelSummary,
  type SortMode,
} from './api';
import {
  areMyLevelsStored,
  clearMyLevelPublished,
  deleteMyLevel,
  duplicateMyLevel,
  loadMyLevels,
  markMyLevelPublished,
  type SavedLocalLevel,
} from './myLevels';

export interface CommunityHubCallbacks {
  onPlayCommunityLevel: (item: CommunityLevelSummary, level: LevelDef) => void;
  /** Also runs for "Test now": finishing the level should then verify it. */
  onPlayLocalLevel: (saved: SavedLocalLevel) => void;
  onEditLocalLevel: (saved: SavedLocalLevel) => void;
  onNewLevel: () => void;
  /** The player dismissed the hub. Not called by close(), nor before the callbacks above. */
  onClose: () => void;
}

type Tab = 'browse' | 'mine';
/** The card showing "verify first" or "really delete?". */
type Prompt = { localId: string; kind: 'verify' | 'delete' } | null;

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 250;
const TOAST_MS = 3500;
/** Long enough to reach the toast's button. */
const TOAST_ACTION_MS = 8000;

const TABS: { id: Tab; label: StringKey }[] = [
  { id: 'browse', label: 'explore' },
  { id: 'mine', label: 'myLevels' },
];

const SORTS: { id: SortMode; label: StringKey }[] = [
  { id: 'popular', label: 'popular' },
  { id: 'newest', label: 'newest' },
  { id: 'hardest', label: 'hardest' },
  { id: 'easiest', label: 'easiest' },
];

/** Same icons and colours as the editor's tools. */
const TAGS: { id: string; label: StringKey; color: string; icon: string }[] = [
  { id: 'crystal', label: 'crystal', color: '#22D3EE', icon: 'M3 5.5h14v9H3zM3 14.5l4.5-9 4.5 9 5-9' },
  {
    id: 'sentinel',
    label: 'eye',
    color: '#F43F5E',
    icon: 'M2 10q8-10 16 0-8 10-16 0zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  },
  { id: 'matryoshka', label: 'matryoshka', color: '#FBBF24', icon: 'M10 2.5l7.5 7.5-7.5 7.5L2.5 10zM10 7l3 3-3 3-3-3z' },
  {
    id: 'anchor',
    label: 'anchor',
    color: '#38BDF8',
    icon: 'M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8M10 2v6M10 12v6M2 10h6M12 10h6',
  },
  { id: 'inverted', label: 'inverted', color: '#A855F7', icon: 'M3 7.5h13l-3.5-4M17 12.5H4l3.5 4' },
  { id: 'fog', label: 'fog', color: '#8391A7', icon: 'M3 5.5h14M3 10h3M8.5 10h8.5M3 14.5h9M14.5 14.5H17' },
  { id: 'spike', label: 'spike', color: '#FB3B5C', icon: 'M3 15h14M3 15l2.33-9 2.33 9L10 6l2.33 9 2.34-9L17 15' },
  { id: 'chasm', label: 'chasm', color: '#818CF8', icon: 'M2 6h5l1.5 11M18 6h-5l-1.5 11M7 6q3-3 6 0' },
];

const ICON = {
  close: 'M4.5 4.5l11 11M15.5 4.5l-11 11',
  heart: 'M10 16.5L3.6 10A3.9 3.9 0 0 1 9.1 4.5l.9.9.9-.9a3.9 3.9 0 0 1 5.5 5.5z',
  globe: 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15M2.5 10h15M10 2.5q-6 7.5 0 15M10 2.5q6 7.5 0 15',
  check: 'M4 10.5l4 4 8-9',
};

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
  svg.classList.add('hub-icon');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function textInput(className: string, label: StringKey, maxLength: number): HTMLInputElement {
  const node = el('input', className);
  node.type = 'text';
  node.maxLength = maxLength;
  node.spellcheck = false;
  node.autocomplete = 'off';
  return setLabel(node, label, 'placeholder', 'aria-label');
}

function tagChips(tags: string[]): HTMLElement {
  const row = el('div', 'hub-tags');
  for (const tag of TAGS) {
    if (!tags.includes(tag.id)) continue;
    const chip = el('span', 'hub-tag', '', icon(tag.icon), el('span', '', t(tag.label)));
    chip.style.setProperty('--tag', tag.color);
    row.append(chip);
  }
  return row;
}

function stat(label: string, value: string, note: string): HTMLElement {
  return el(
    'div',
    'hub-stat',
    '',
    el('div', 'hub-stat-label', label),
    el('div', 'hub-stat-value', value),
    el('div', 'hub-stat-note', note),
  );
}

function state(title: string, ...actions: Node[]): HTMLElement {
  return el('div', 'hub-state', '', el('p', 'hub-state-title', title), ...actions);
}

// ---------------------------------------------------------------- Text

function formatTime(seconds: number): string {
  const hundredths = Math.round(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  const rest = localDecimal(((hundredths % 6000) / 100).toFixed(2));
  return minutes > 0 ? `${minutes}:${rest.padStart(5, '0')}` : `${rest}s`;
}

const errorText = (error: unknown): string =>
  error instanceof ApiError ? error.message : t('errorGeneric');

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Missing on plain http, or refused: fall back to a selection copy.
  }
  const area = el('textarea', 'hub-offscreen');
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

// ---------------------------------------------------------------- Hub

/**
 * Full-height panel with the community's levels and the player's own.
 *
 * Create it after the HUD, which replaces everything inside the root, and close the level
 * editor before opening it: the editor hides everything else in there. While isOpen(), the
 * host should not step the game.
 *
 * Playing, editing and creating close the hub first and then fire their callback. onClose
 * only fires when the player dismisses it.
 */
export class CommunityHub {
  private readonly root = el('div', 'hub');
  private readonly scroller = el('div', 'hub-scroll');
  private readonly toast = el('div', 'hub-toast');
  private readonly tabButtons = new Map<Tab, HTMLButtonElement>();
  private readonly pages: Record<Tab, HTMLElement> = {
    browse: el('div', 'hub-page'),
    mine: el('div', 'hub-page'),
  };
  private readonly browseList = el('div', 'hub-list');
  private readonly mineList = el('div', 'hub-list');
  private readonly searchInput = textInput('hub-input hub-search', 'searchLevels', 64);
  private readonly nameInput = textInput('hub-input', 'yourName', PLAYER_NAME_LENGTH);
  private readonly sortButtons = new Map<SortMode, HTMLButtonElement>();
  private readonly tagButtons = new Map<string, HTMLButtonElement>();

  private tab: Tab = 'browse';
  /** Set while open. */
  private listeners: AbortController | null = null;
  private returnFocus: HTMLElement | null = null;
  private toastTimer = 0;
  private searchTimer = 0;

  // Browse
  private sort: SortMode = 'popular';
  private query = '';
  private tag = '';
  private items: CommunityLevelSummary[] = [];
  private total = 0;
  /** Only the latest request may touch the list. */
  private requestId = 0;
  private readonly liking = new Set<string>();

  // Mine
  private readonly busy = new Set<string>();
  private prompt: Prompt = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: CommunityHubCallbacks,
  ) {
    this.buildDom();
    container.append(this.root);
  }

  // ================================================================ Public

  /** Without a tab, shows the last one used. */
  open(tab: Tab = this.tab): void {
    if (!this.listeners) {
      this.listeners = new AbortController();
      window.addEventListener('keydown', this.onKeyDown, { signal: this.listeners.signal, capture: true });
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
      this.root.hidden = false;
      this.container.classList.add('hub-open');
    }
    this.nameInput.value = getPlayerName();
    this.selectTab(tab);
    // Not the search box: that would open the keyboard on phones.
    this.scroller.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.listeners) return;
    this.listeners.abort();
    this.listeners = null;
    window.clearTimeout(this.searchTimer);
    this.requestId++;
    this.prompt = null;
    this.hideToast();
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
    this.root.hidden = true;
    this.container.classList.remove('hub-open');
    this.returnFocus?.focus({ preventScroll: true });
    this.returnFocus = null;
  }

  isOpen(): boolean {
    return this.listeners !== null;
  }

  /** Reads the current tab's levels again. */
  refresh(): void {
    if (!this.isOpen()) return;
    if (this.tab === 'mine') this.renderMine();
    else void this.loadLevels();
  }

  /** Call after setLang(). Works while closed too, so the next open() is already translated. */
  refreshLanguage(): void {
    this.root.lang = langTag();
    relabel(this.root);
    this.hideToast();
    if (this.items.length) this.renderBrowse();
    this.refresh();
  }

  destroy(): void {
    this.close();
    this.root.remove();
  }

  // ================================================================ Frame

  private buildDom(): void {
    const { root, scroller, toast } = this;
    root.hidden = true;
    root.lang = langTag();

    const tabs = el('div', 'hub-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const { id, label } of TABS) {
      const node = setLabel(button('hub-tab', '', () => this.selectTab(id)), label);
      node.id = `hub-tab-${id}`;
      node.setAttribute('role', 'tab');
      node.setAttribute('aria-controls', `hub-page-${id}`);
      this.tabButtons.set(id, node);
      tabs.append(node);
      const page = this.pages[id];
      page.id = `hub-page-${id}`;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', node.id);
    }
    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const next = this.tab === 'browse' ? 'mine' : 'browse';
      this.selectTab(next);
      this.tabButtons.get(next)?.focus();
    });
    const close = button('hub-close', '', () => this.dismiss());
    close.dataset.shortcut = 'Esc';
    setLabel(close, 'close', 'aria-label', 'title');
    close.append(icon(ICON.close));

    this.buildBrowse();
    this.buildMine();
    scroller.tabIndex = -1;
    scroller.append(this.pages.browse, this.pages.mine);
    toast.setAttribute('role', 'status');
    toast.hidden = true;

    const panel = el('section', 'hub-panel', '', el('header', 'hub-head', '', tabs, close), scroller, toast);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    setLabel(panel, 'community', 'aria-label');
    root.append(panel);

    root.addEventListener('click', (e) => {
      // The HUD blurs whatever has focus after a click, which would close the keyboard here.
      e.stopPropagation();
      if (e.target === root) this.dismiss();
    });
    // The game listens on window: typing R or M in a field must not restart or mute it.
    root.addEventListener('keydown', (e) => e.stopPropagation());
    // Lets a field show its paste menu; the HUD blocks it for the game.
    root.addEventListener('contextmenu', (e) => e.stopPropagation());
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as Node;
    const inside = this.root.contains(target);
    const onGame =
      target === document.body || target instanceof HTMLCanvasElement || this.container.contains(target);
    // Another dialog, such as the problem report, keeps its own keys.
    if (!inside && !onGame) return;
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (target === this.searchInput && this.searchInput.value) {
        this.searchInput.value = '';
        this.applySearch();
      } else {
        this.dismiss();
      }
      return;
    }
    if (!inside) e.stopImmediatePropagation();
  };

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }

  private leave(then: () => void): void {
    this.close();
    then();
  }

  private selectTab(tab: Tab): void {
    if (tab !== this.tab) this.scroller.scrollTop = 0;
    this.tab = tab;
    this.prompt = null;
    for (const [id, node] of this.tabButtons) {
      const selected = id === tab;
      node.setAttribute('aria-selected', String(selected));
      node.tabIndex = selected ? 0 : -1;
      this.pages[id].hidden = !selected;
    }
    this.refresh();
  }

  private showToast(text: string, action?: Node): void {
    window.clearTimeout(this.toastTimer);
    this.toast.replaceChildren(el('span', '', text));
    if (action) this.toast.append(action);
    this.toast.hidden = false;
    this.toastTimer = window.setTimeout(() => this.hideToast(), action ? TOAST_ACTION_MS : TOAST_MS);
  }

  private hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toast.hidden = true;
  }

  private async copyLink(publishedId: string): Promise<void> {
    const url = `${SITE_URL}#c=${publishedId}`;
    const copied = await copyText(url);
    if (!this.isOpen()) return;
    if (copied) {
      this.showToast(t('copied'));
      return;
    }
    const field = textInput('hub-input hub-toast-link', 'levelLink', 200);
    field.readOnly = true;
    field.value = url;
    this.showToast(t('copyThisLink'), field);
    field.select();
  }

  // ================================================================ Browse

  private buildBrowse(): void {
    const { searchInput } = this;
    searchInput.type = 'search';
    searchInput.enterKeyHint = 'search';
    searchInput.addEventListener('input', () => {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => this.applySearch(), SEARCH_DELAY_MS);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      this.applySearch();
      searchInput.blur();
    });

    const sorts = el('div', 'hub-sorts');
    sorts.setAttribute('role', 'group');
    setLabel(sorts, 'sortBy', 'aria-label');
    for (const { id, label } of SORTS) {
      const node = button('hub-sort', '', () => {
        if (this.sort === id) return;
        this.sort = id;
        this.syncFilters();
        void this.loadLevels();
      });
      setLabel(node, label);
      this.sortButtons.set(id, node);
      sorts.append(node);
    }

    const filters = el('div', 'hub-filters');
    filters.setAttribute('role', 'group');
    setLabel(filters, 'mechanics', 'aria-label');
    for (const tag of TAGS) {
      const node = button('hub-filter', '', () => {
        this.tag = this.tag === tag.id ? '' : tag.id;
        this.syncFilters();
        void this.loadLevels();
      });
      node.style.setProperty('--tag', tag.color);
      node.append(icon(tag.icon), setLabel(el('span', ''), tag.label));
      this.tagButtons.set(tag.id, node);
      filters.append(node);
    }
    this.syncFilters();
    this.pages.browse.append(el('div', 'hub-tools', '', searchInput, sorts, filters), this.browseList);
  }

  private syncFilters(): void {
    for (const [id, node] of this.sortButtons) node.setAttribute('aria-pressed', String(id === this.sort));
    for (const [id, node] of this.tagButtons) node.setAttribute('aria-pressed', String(id === this.tag));
  }

  private applySearch(): void {
    window.clearTimeout(this.searchTimer);
    const query = this.searchInput.value.trim();
    if (query === this.query) return;
    this.query = query;
    void this.loadLevels();
  }

  private fetchPage(offset: number): ReturnType<typeof fetchCommunityLevels> {
    return fetchCommunityLevels({ sort: this.sort, q: this.query, tag: this.tag, limit: PAGE_SIZE, offset });
  }

  private async loadLevels(): Promise<void> {
    const request = ++this.requestId;
    // The old cards stay, dimmed, so the list doesn't jump on every filter.
    this.browseList.setAttribute('aria-busy', 'true');
    if (!this.items.length) this.browseList.replaceChildren(state(t('loading')));
    try {
      const { levels, total } = await this.fetchPage(0);
      if (request !== this.requestId) return;
      this.items = levels;
      this.total = total;
      this.renderBrowse();
    } catch (error) {
      if (request !== this.requestId) return;
      this.items = [];
      this.total = 0;
      this.browseList.replaceChildren(
        state(errorText(error), button('btn', t('tryAgain'), () => void this.loadLevels())),
      );
    }
    this.browseList.removeAttribute('aria-busy');
  }

  private async loadMore(trigger: HTMLButtonElement): Promise<void> {
    const request = this.requestId;
    trigger.disabled = true;
    try {
      const { levels, total } = await this.fetchPage(this.items.length);
      if (request !== this.requestId) return;
      // The order can shift between pages, which would repeat a level.
      const known = new Set(this.items.map((i) => i.id));
      const fresh = levels.filter((l) => !known.has(l.id));
      this.items.push(...fresh);
      this.total = fresh.length ? total : this.items.length;
      this.browseList.querySelector('.hub-grid')?.append(...fresh.map((item) => this.browseCard(item)));
      if (this.items.length >= this.total) trigger.remove();
    } catch (error) {
      if (request === this.requestId) this.showToast(errorText(error));
    } finally {
      trigger.disabled = false;
    }
  }

  private renderBrowse(): void {
    if (!this.items.length) {
      this.browseList.replaceChildren(
        this.query || this.tag
          ? state(t('noResults'), button('btn', t('clearFilters'), () => this.clearFilters()))
          : state(t('noCommunityLevels'), button('btn', t('publishMine'), () => this.selectTab('mine'))),
      );
      return;
    }
    this.browseList.replaceChildren(el('div', 'hub-grid', '', ...this.items.map((item) => this.browseCard(item))));
    if (this.items.length < this.total) {
      const more = button('btn hub-more', t('showMore'), () => void this.loadMore(more));
      this.browseList.append(more);
    }
  }

  private clearFilters(): void {
    window.clearTimeout(this.searchTimer);
    this.searchInput.value = '';
    this.query = '';
    this.tag = '';
    this.syncFilters();
    void this.loadLevels();
  }

  private browseCard(item: CommunityLevelSummary): HTMLElement {
    const title = levelText(item.name);
    const name = el('h3', 'hub-name', title);
    name.title = title;
    const author = playerLabel(item.author);
    const byline = el('p', 'hub-author', item.isMine ? `${author} · ${t('itsYou')}` : author);

    const clears =
      item.plays > 0
        ? stat(
            t('clearRate'),
            `${Math.round(item.clearRate * 100)}%`,
            `${formatCount(item.clears)}/${formatCount(item.plays)}`,
          )
        : stat(t('clearRate'), '–', t('noPlays'));
    const recordNote = [item.wrActions === null ? '' : formatActions(item.wrActions), item.wrHolder ? playerLabel(item.wrHolder) : ''];
    const record =
      item.wrTime === null
        ? stat(t('record'), '–', t('noRecord'))
        : stat(t('record'), formatTime(item.wrTime), recordNote.filter(Boolean).join(' · '));

    return el(
      'article',
      'hub-card',
      '',
      el('div', 'hub-card-head', '', el('div', 'hub-card-title', '', name, byline), this.likeButton(item)),
      tagChips(item.tags),
      el('div', 'hub-stats', '', clears, record),
      el(
        'div',
        'hub-actions',
        '',
        button('btn btn-primary', t('play'), () => this.playCommunity(item)),
        button('btn', t('copyLinkShort'), () => void this.copyLink(item.id)),
      ),
    );
  }

  private playCommunity(item: CommunityLevelSummary): void {
    const level = decodeLevelFromHash(item.code);
    if (level) this.leave(() => this.callbacks.onPlayCommunityLevel(item, level));
    else this.showToast(t('errorBrokenLevel'));
  }

  private likeButton(item: CommunityLevelSummary): HTMLButtonElement {
    const total = el('span', '');
    const node = button('hub-like', '', () => void toggle());
    node.append(icon(ICON.heart), total);
    const sync = (): void => {
      total.textContent = formatCount(item.likes);
      node.setAttribute('aria-pressed', String(item.likedByMe));
      node.setAttribute('aria-label', `${t('like')}, ${item.likes}`);
    };
    const toggle = async (): Promise<void> => {
      if (this.liking.has(item.id)) return;
      this.liking.add(item.id);
      const before = { likedByMe: item.likedByMe, likes: item.likes };
      item.likedByMe = !before.likedByMe;
      item.likes = Math.max(0, before.likes + (item.likedByMe ? 1 : -1));
      sync();
      try {
        const { liked, likes } = await toggleCommunityLike(item.id);
        item.likedByMe = liked;
        item.likes = likes;
      } catch (error) {
        Object.assign(item, before);
        if (this.isOpen()) this.showToast(errorText(error));
      } finally {
        this.liking.delete(item.id);
        sync();
      }
    };
    sync();
    return node;
  }

  // ================================================================ Mine

  private buildMine(): void {
    const { nameInput } = this;
    nameInput.enterKeyHint = 'done';
    nameInput.addEventListener('input', () => setPlayerName(nameInput.value));
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) nameInput.blur();
    });
    this.pages.mine.append(
      el(
        'div',
        'hub-tools hub-tools-mine',
        '',
        el('label', 'hub-nickname', '', setLabel(el('span', 'hub-nickname-label'), 'yourName'), nameInput),
        setLabel(
          button('btn', '', () => this.leave(() => this.callbacks.onNewLevel())),
          'createLevel',
        ),
      ),
      this.mineList,
    );
  }

  private renderMine(focus?: string): void {
    const levels = loadMyLevels();
    // Every change redraws the cards, so the keyboard's place is put back by name.
    const active = document.activeElement;
    const target = focus ?? (active instanceof HTMLElement ? active.dataset.action : undefined);
    const content: Node[] = [];
    if (!areMyLevelsStored()) {
      content.push(el('p', 'hub-warning', t('storageFull')));
    }
    content.push(
      levels.length
        ? el('div', 'hub-grid', '', ...levels.map((saved) => this.mineCard(saved)))
        : state(
            t('noLevelsOfMine'),
            button('btn btn-primary', t('createFirst'), () => this.leave(() => this.callbacks.onNewLevel())),
          ),
    );
    this.mineList.replaceChildren(...content);
    if (target) this.mineList.querySelector<HTMLElement>(`[data-action="${CSS.escape(target)}"]`)?.focus();
  }

  private setPrompt(prompt: Prompt, focus: string): void {
    this.prompt = prompt;
    this.renderMine(focus);
  }

  private mineCard(saved: SavedLocalLevel): HTMLElement {
    const { localId, publishedId } = saved;
    const busy = this.busy.has(localId);
    const prompt = this.prompt?.localId === localId ? this.prompt.kind : null;
    const action = (id: string, className: string, label: string, run: () => void): HTMLButtonElement => {
      const node = button(className, label, run);
      node.dataset.action = `${localId}:${id}`;
      node.disabled = busy;
      return node;
    };

    const title = levelText(saved.level.name);
    const name = el('h3', 'hub-name', title);
    name.title = title;
    const badges = el('div', 'hub-badges');
    if (publishedId) badges.append(el('span', 'hub-badge is-published', t('published'), icon(ICON.globe)));
    if (!saved.verified) badges.append(el('span', 'hub-badge is-pending', t('unverifiedBadge')));
    else if (!publishedId) badges.append(el('span', 'hub-badge is-verified', t('verified'), icon(ICON.check)));

    const publishLabel = busy ? t('sending') : publishedId ? t('update') : t('publish');
    const card = el(
      'article',
      'hub-card',
      '',
      name,
      badges,
      tagChips(saved.tags),
      el(
        'div',
        'hub-actions hub-actions-mine',
        '',
        action('play', 'btn btn-primary', t('play'), () => this.playLocal(saved)),
        action('edit', 'btn', t('edit'), () => this.leave(() => this.callbacks.onEditLocalLevel(saved))),
        action('publish', 'btn', publishLabel, () => this.publish(saved)),
      ),
    );

    if (prompt === 'verify') {
      card.append(
        el(
          'div',
          'hub-prompt',
          '',
          el('p', '', t('verifyFirst')),
          action('test', 'btn', t('testNow'), () => this.playLocal(saved)),
        ),
      );
    }

    const secondary = el('div', 'hub-actions hub-actions-quiet');
    if (prompt === 'delete') {
      secondary.append(
        el('span', 'hub-question', publishedId ? t('deleteEverywhere') : t('deleteLevel')),
        action('confirm', 'btn btn-quiet hub-danger', t('delete'), () => void this.remove(saved)),
        action('cancel', 'btn btn-quiet', t('cancel'), () => this.setPrompt(null, `${localId}:delete`)),
      );
    } else {
      if (publishedId) {
        secondary.append(action('unpublish', 'btn btn-quiet', t('unpublish'), () => void this.unpublish(saved)));
      }
      secondary.append(
        action('duplicate', 'btn btn-quiet', t('duplicate'), () => {
          duplicateMyLevel(localId);
          this.prompt = null;
          this.renderMine();
          this.scroller.scrollTop = 0;
          this.showToast(t('levelDuplicated'));
        }),
        action('delete', 'btn btn-quiet', t('delete'), () =>
          this.setPrompt({ localId, kind: 'delete' }, `${localId}:cancel`),
        ),
      );
    }
    card.append(secondary);
    return card;
  }

  private playLocal(saved: SavedLocalLevel): void {
    this.leave(() => this.callbacks.onPlayLocalLevel(saved));
  }

  private publish(saved: SavedLocalLevel): void {
    if (!saved.verified) {
      this.setPrompt({ localId: saved.localId, kind: 'verify' }, `${saved.localId}:test`);
      return;
    }
    const author = cleanText(this.nameInput.value, PLAYER_NAME_LENGTH);
    if (!author) {
      this.showToast(t('nameToPublish'));
      this.nameInput.focus();
      return;
    }
    void this.whileBusy(saved.localId, async () => {
      const { id } = await publishCommunityLevel({
        id: saved.publishedId,
        code: saved.code,
        name: saved.level.name,
        author,
        tags: saved.tags,
        clearTime: saved.verifyTime,
        clearActions: saved.verifyActions,
      });
      markMyLevelPublished(saved.localId, id);
      this.showToast(
        saved.publishedId ? t('levelUpdated') : t('levelPublished'),
        button('hub-link', t('copyLink'), () => void this.copyLink(id)),
      );
    });
  }

  private async unpublish(saved: SavedLocalLevel): Promise<void> {
    await this.whileBusy(saved.localId, async () => {
      if (saved.publishedId) await this.takeDown(saved.publishedId, [404]);
      clearMyLevelPublished(saved.localId);
      this.showToast(t('levelUnpublished'));
    });
  }

  private async remove(saved: SavedLocalLevel): Promise<void> {
    await this.whileBusy(saved.localId, async () => {
      // Online first: without the local copy there would be no way left to take it down.
      // With 403 there already is none, and refusing would keep the local copy forever.
      if (saved.publishedId) await this.takeDown(saved.publishedId, [403, 404]);
      deleteMyLevel(saved.localId);
      this.showToast(t('levelDeleted'));
    });
  }

  private async takeDown(publishedId: string, accepted: number[]): Promise<void> {
    try {
      await unpublishCommunityLevel(publishedId);
    } catch (error) {
      if (!(error instanceof ApiError && accepted.includes(error.status))) throw error;
    }
  }

  /** Locks one card while its request runs, and reports a failure. */
  private async whileBusy(localId: string, work: () => Promise<void>): Promise<void> {
    if (this.busy.has(localId)) return;
    this.busy.add(localId);
    this.prompt = null;
    this.renderMine();
    try {
      await work();
    } catch (error) {
      this.showToast(errorText(error));
    } finally {
      this.busy.delete(localId);
      this.renderMine();
    }
  }
}
