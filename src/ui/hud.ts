import './hud.css';
import { playerLabel } from '../community/api';
import { levelText } from '../editor/codec';
import { getLang, langTag, localDecimal, relabel, setLabel, t, type Lang, type StringKey } from '../i18n';
import { getChapters, SANDBOX_CHAPTER } from '../levels/chapters';
import { levelName } from '../levels/localize';
import type { AppMode, LevelDef, LevelRecord, SimState, TuningConfig } from '../types';

export interface HudCallbacks {
  onRestart: () => void;
  onOpenMap: () => void;
  onNextLevel: () => void;
  onToggleMute: () => void;
  onTuningChange: (tuning: TuningConfig) => void;
  onResetTuning: () => void;
  onSelectLevel: (levelId: string) => void;
  onOpenCommunity?: () => void;
  /** Its menu entry stays hidden while this is missing. */
  onOpenSkins?: () => void;
  /** Editor controls stay hidden while the callback behind them is missing. */
  onOpenEditor?: () => void;
  onBackToEditor?: () => void;
  /** Report the outcome with HudController.showShareResult(). */
  onCopyShareLink?: () => void;
  /** The host saves the choice with setLang(), then calls refreshLanguage(). */
  onLanguageChange?: (lang: Lang) => void;
}

/** What the victory panel adds for a community level. */
export interface CommunityVictory {
  id: string;
  liked: boolean;
  likes: number;
  isNewWr?: boolean;
  wrTime?: number | null;
  wrHolder?: string | null;
  onToggleLike: () => void;
  onBackToCommunity: () => void;
}

const NOTICE_MS = 5000;
const LANGUAGES: { lang: Lang; name: string }[] = [
  { lang: 'pt', name: 'Português' },
  { lang: 'en', name: 'English' },
];
const SHARE_RESULT_MS = 2000;
/** The controls hint leaves once the player has made this many moves. */
const HINT_ACTIONS = 2;

const icon = (paths: string, className = 'icon'): string =>
  `<svg class="${className}" viewBox="0 0 20 20" aria-hidden="true">${paths}</svg>`;
const SPEAKER_ICON = icon(
  '<path d="M3 7.5v5h3l4 3.5V4L6 7.5z"/>' +
    '<path class="icon-on" d="M13 7.5a3.5 3.5 0 0 1 0 5M15.3 5a7 7 0 0 1 0 10"/>' +
    '<path class="icon-off" d="m13 8 4 4m0-4-4 4"/>',
);
const MENU_ICON = icon('<path d="M3 5.5h14M3 10h14M3 14.5h14"/>');
const FULLSCREEN_ICON = icon('<path d="M3.5 7.5v-4h4M12.5 3.5h4v4M16.5 12.5v4h-4M7.5 16.5h-4v-4"/>');
const EXIT_FULLSCREEN_ICON = icon('<path d="M7.5 3.5v4h-4M16.5 7.5h-4v-4M12.5 16.5v-4h4M3.5 12.5h4v4"/>');
const DIAMOND_ICON = icon('<path d="M10 3.5 16.5 10 10 16.5 3.5 10z"/>', 'pip-icon');
const STAR_ICON = icon('<path d="m10 1.8 2.4 5.3 5.8.6-4.3 3.9 1.2 5.7-5.1-2.9-5.1 2.9 1.2-5.7-4.3-3.9 5.8-.6z"/>', 'pip-icon');

/** In the order they are shown. */
const MEDALS = ['time', 'actions', 'both'] as const;
type Medal = (typeof MEDALS)[number];
const COMPLETED_BIT = 8;

/** Words only the HUD uses. The rest come from i18n.ts. */
const OWN_EN = {
  skins: 'Skins',
  fullscreen: 'Fullscreen',
  exitFullscreen: 'Exit fullscreen',
  parTime: 'Par Time',
  parActions: 'Par Actions',
  dualPar: 'Dual Par',
  dualParHow: 'Time + Actions in one run',
  earned: 'earned',
  notEarned: 'not earned yet',
};
type OwnKey = keyof typeof OWN_EN;
const OWN: Record<Lang, Record<OwnKey, string>> = {
  en: OWN_EN,
  pt: {
    skins: 'Personalizar',
    fullscreen: 'Ecrã inteiro',
    exitFullscreen: 'Sair do ecrã inteiro',
    parTime: 'Par de tempo',
    parActions: 'Par de ações',
    dualPar: 'Perfeito',
    dualParHow: 'Tempo + Ações numa só tentativa',
    earned: 'conquistado',
    notEarned: 'por conquistar',
  },
};
const own = (key: OwnKey): string => OWN[getLang()][key];
const MEDAL_NAMES: Record<Medal, OwnKey> = { time: 'parTime', actions: 'parActions', both: 'dualPar' };

/** Clicks this soon after the victory panel appears were aimed at the game. */
const VICTORY_CLICK_GUARD_MS = 350;

type NumberKey = 'tapZoomFactor' | 'holdZoomRate' | 'wheelZoomFactor' | 'smoothing';
type ToggleKey = 'showAnchorTether' | 'showGhost' | 'trackpadMode';

interface SliderSpec {
  key: NumberKey;
  label: StringKey;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const SLIDERS: SliderSpec[] = [
  { key: 'tapZoomFactor', label: 'clickStrength', min: 1.05, max: 2, step: 0.01, format: (v) => `×${decimal(v, 2)}` },
  { key: 'holdZoomRate', label: 'holdSpeed', min: 0.4, max: 4, step: 0.05, format: (v) => decimal(v, 2) },
  { key: 'wheelZoomFactor', label: 'scrollStrength', min: 1.05, max: 1.8, step: 0.01, format: (v) => `×${decimal(v, 2)}` },
  // The engine's value is a follow rate: higher is snappier.
  { key: 'smoothing', label: 'smoothing', min: 4, max: 30, step: 0.5, format: (v) => decimal(v, 1) },
];

const TOGGLES: { key: ToggleKey; label: StringKey }[] = [
  { key: 'showAnchorTether', label: 'anchorTether' },
  { key: 'showGhost', label: 'ghost' },
  { key: 'trackpadMode', label: 'trackpadMode' },
];

function decimal(value: number, digits: number): string {
  return localDecimal(value.toFixed(digits));
}

function formatSeconds(tenths: number): string {
  if (tenths < 600) return `${decimal(tenths / 10, 1)} s`;
  const seconds = Math.floor(tenths / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The same, tighter, for the line under the level's name. */
const formatClock = (tenths: number): string => formatSeconds(tenths).replace(' ', '');

const toTenths = (seconds: number): number => Math.floor(seconds * 10 + 1e-6);

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  node.append(...children);
  return node;
}

/** Without a label, the caller fills the button in. */
function button(
  className: string,
  label: StringKey | null,
  onClick: (e: MouseEvent) => void,
  key?: string,
): HTMLButtonElement {
  const node = el('button', className);
  node.type = 'button';
  if (label) setLabel(node, label);
  if (key) node.append(el('span', 'kbd', key));
  node.addEventListener('click', onClick);
  return node;
}

/** Text node writer that skips the DOM when nothing changed. */
class Text {
  private last = '';

  constructor(readonly node: HTMLElement) {
    this.last = node.textContent ?? '';
  }

  set(value: string): void {
    if (value === this.last) return;
    this.last = value;
    this.node.textContent = value;
  }
}

/** One live number; its name is only read out. Formats only when its numeric key changes. */
class Stat {
  readonly root: HTMLElement;
  private readonly value: Text;
  private key = NaN;
  private over = false;

  constructor(label: StringKey) {
    this.value = new Text(el('span', 'stat-value'));
    this.root = el('span', 'stat', '', setLabel(el('span', 'sr-only'), label), this.value.node);
  }

  set(key: number, format: (key: number) => string, over = false): void {
    if (key !== this.key) {
      this.key = key;
      this.value.set(format(key));
    }
    if (over !== this.over) {
      this.over = over;
      this.value.node.classList.toggle('is-over', over);
    }
  }

  /** Forces the next set() to format again, for formats that depend on the level or the language. */
  invalidate(): void {
    this.key = NaN;
  }
}

interface LevelButton {
  level: LevelDef;
  node: HTMLButtonElement;
  pips: HTMLElement[];
  /** As last drawn; see medalBits(). */
  medals: number;
  current: boolean;
}

export class HudController {
  private readonly callbacks: HudCallbacks;
  private readonly mount: HTMLElement;
  private readonly controlHint: StringKey;
  private mode: AppMode | null = null;

  // Custom levels
  private custom: 'editor' | 'shared' | null = null;
  private readonly customBar = el('div', 'custom-bar');
  private shareLabels: Text[] = [];
  private shareTimer = 0;

  // Top right, shared by both screens
  private readonly toolbar = el('div', 'toolbar');
  private readonly restartButton = button('btn btn-tool btn-restart', null, () => this.callbacks.onRestart());
  private readonly fullscreenButton = button('btn btn-tool', null, () => this.toggleFullscreen());
  private readonly menuToggle = button('btn btn-tool', null, () => this.setMenuOpen(this.menu.hidden));

  // Playing
  private readonly playing = el('div', 'hud');
  private readonly levelId = new Text(el('span', 'hud-id'));
  private readonly levelName = new Text(el('span', 'hud-title'));
  private readonly zoomStat = new Stat('zoom');
  private readonly actionStat = new Stat('actions');
  private readonly timeStat = new Stat('time');
  private readonly playHint = el('div', 'hud-hint');
  private hintShown = false;
  private shownLevel: LevelDef | null = null;

  // Overworld
  private readonly overworld = el('div', 'hud');
  private readonly mapCount = new Text(el('div', 'hud-count'));
  private readonly picker = el('div', 'level-picker');
  private readonly pickerLabel = new Text(el('span'));
  private readonly pickerToggle = button('btn btn-tool', null, () => this.setPickerOpen(this.picker.hidden));
  /** done * 1000 + total, as last written in the toggle. */
  private pickerCount = -1;
  private pickerLevels: LevelDef[] | null = null;
  private levelButtons: LevelButton[] = [];

  // Menu
  private readonly menu = el('div', 'drawer');
  private readonly menuMap = this.menuItem('map', () => this.callbacks.onOpenMap(), 'Esc');
  private readonly menuCommunity = this.menuItem('community', () => this.callbacks.onOpenCommunity?.());
  private readonly menuSkins = this.menuItem(null, () => this.callbacks.onOpenSkins?.());
  private readonly menuSkinsLabel = new Text(this.menuSkins.appendChild(el('span', '', own('skins'))));
  private readonly menuEditor = this.menuItem('editor', () => this.callbacks.onOpenEditor?.());
  private readonly muteLabel = new Text(el('span', '', t('soundOn')));
  private readonly muteButton = button('menu-item btn-mute', null, () => this.callbacks.onToggleMute());
  private readonly tune = el('details', 'tune');
  private readonly sliders = new Map<NumberKey, { input: HTMLInputElement; output: Text; spec: SliderSpec }>();
  private readonly toggles = new Map<ToggleKey, HTMLInputElement>();
  private readonly langButtons = new Map<Lang, HTMLButtonElement>();
  private dragging: HTMLInputElement | null = null;
  private tuning: TuningConfig | null = null;

  // Victory
  private readonly victory = el('div', 'overlay overlay-victory');
  private victoryShownAt = 0;
  /** What the victory panel shows, to draw it again in another language. */
  private victoryArgs: Parameters<HudController['showVictory']> | null = null;
  private community: CommunityVictory | null = null;
  private readonly communityBox = el('div', 'community-victory');
  private readonly communityRecord = el('p', 'community-record');
  private readonly likeButton = button('btn btn-like', null, (e) => {
    if (!this.isGuardedClick(e)) this.community?.onToggleLike();
  });
  private readonly communityButton = button('btn', 'community', (e) => {
    if (this.isGuardedClick(e)) return;
    const back = this.community?.onBackToCommunity;
    this.hideVictory();
    back?.();
  });

  private readonly notice = el('div', 'hud-notice');
  private noticeTimer = 0;

  constructor(callbacks: HudCallbacks, root?: HTMLElement) {
    this.callbacks = callbacks;
    const mount = root ?? document.getElementById('hud-root');
    if (!mount) throw new Error('#hud-root not found');
    this.mount = mount;
    mount.lang = langTag();
    const touch = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.controlHint = touch ? 'touchHint' : 'desktopHint';

    this.buildPlaying();
    this.buildOverworld();
    this.buildToolbar();
    this.buildMenu();
    this.victory.setAttribute('role', 'dialog');
    setLabel(this.victory, 'levelComplete', 'aria-label');
    this.playing.hidden = true;
    this.overworld.hidden = true;
    this.victory.hidden = true;
    this.notice.hidden = true;
    this.notice.setAttribute('role', 'status');
    this.communityRecord.setAttribute('aria-live', 'polite');
    this.communityBox.append(this.communityRecord, el('div', 'community-actions', '', this.likeButton, this.communityButton));
    mount.replaceChildren(this.playing, this.overworld, this.toolbar, this.picker, this.menu, this.victory, this.notice);

    // A control clicked with the mouse gives focus back, so Space and Tab stay with the game.
    mount.addEventListener('click', (e) => {
      if (e.detail > 0 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    window.addEventListener('pointerdown', this.onOutsidePointer, { capture: true, passive: true });
    window.addEventListener('keydown', this.onEscape, { capture: true });
  }

  /** An open panel gives way as soon as the player touches anything else. */
  private readonly onOutsidePointer = (e: PointerEvent): void => {
    const path = e.composedPath();
    if (!path.includes(this.picker) && !path.includes(this.pickerToggle)) this.setPickerOpen(false);
    // Tuning is done while playing, so the menu stays for as long as the sliders are out.
    if (!this.tune.open && !path.includes(this.menu) && !path.includes(this.menuToggle)) this.setMenuOpen(false);
  };

  private readonly onEscape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || (this.picker.hidden && this.menu.hidden)) return;
    // Escape inside another dialog, such as the problem report, belongs to that dialog.
    const target = e.target as Node | null;
    if (target !== document.body && !this.mount.contains(target)) return;
    e.preventDefault();
    const [panel, toggle] = this.menu.hidden ? [this.picker, this.pickerToggle] : [this.menu, this.menuToggle];
    const hadFocus = panel.contains(document.activeElement);
    this.setPickerOpen(false);
    this.setMenuOpen(false);
    if (hadFocus) toggle.focus();
  };

  // -------------------------------------------------------------- Language

  /** Call after setLang(): translates everything on screen in place. */
  refreshLanguage(): void {
    this.mount.lang = langTag();
    relabel(this.mount);
    this.syncLanguageButtons();
    this.resetShareLabels();

    this.menuSkinsLabel.set(own('skins'));
    this.syncFullscreen();

    // Numbers change too: the decimal mark depends on the language.
    for (const stat of [this.zoomStat, this.timeStat]) stat.invalidate();
    const { tuning } = this;
    this.tuning = null;
    if (tuning) this.syncTuning(tuning);

    // The next frame writes these again.
    this.shownLevel = null;
    this.pickerCount = -1;
    this.pickerLevels = null;

    if (!this.victory.hidden && this.victoryArgs) {
      const { community, victoryShownAt } = this;
      this.showVictory(...this.victoryArgs);
      this.victoryShownAt = victoryShownAt;
      this.setCommunityVictory(community);
    }
  }

  private syncLanguageButtons(): void {
    for (const [lang, node] of this.langButtons) node.setAttribute('aria-pressed', String(lang === getLang()));
  }

  private languageField(): HTMLElement {
    const group = el('div', 'lang-toggle');
    group.setAttribute('role', 'group');
    setLabel(group, 'language', 'aria-label');
    for (const { lang, name } of LANGUAGES) {
      const node = button('btn btn-lang', null, () => {
        if (lang !== getLang()) this.callbacks.onLanguageChange?.(lang);
      });
      node.textContent = lang.toUpperCase();
      node.lang = lang;
      node.title = name;
      node.setAttribute('aria-label', name);
      this.langButtons.set(lang, node);
      group.append(node);
    }
    this.syncLanguageButtons();
    const field = el('div', 'field', '', setLabel(el('span', 'field-label'), 'language'), group);
    field.hidden = !this.callbacks.onLanguageChange;
    return field;
  }

  // -------------------------------------------------------------- Modes

  setMode(mode: AppMode): void {
    this.hideVictory();
    if (mode !== 'playing') this.setCustomMode(false, false);
    if (mode === this.mode) return;
    this.mode = mode;
    this.setPickerOpen(false);
    this.setMenuOpen(false);
    this.playing.hidden = mode !== 'playing';
    this.overworld.hidden = mode !== 'overworld';
    this.restartButton.hidden = this.playing.hidden;
    this.pickerToggle.hidden = this.overworld.hidden;
    this.syncMenu();
  }

  // -------------------------------------------------------------- Custom levels

  /**
   * Shows the bar for a level that is not part of the campaign. `fromEditor` is a playtest;
   * otherwise it came from a shared link. Leaving the 'playing' mode turns it off.
   */
  setCustomMode(isCustom: boolean, fromEditor: boolean): void {
    // The editor may have changed the level in place, so its name is read again.
    this.shownLevel = null;
    const next = !isCustom ? null : fromEditor ? 'editor' : 'shared';
    if (next === this.custom) return;
    this.custom = next;

    const { onOpenEditor, onBackToEditor, onCopyShareLink, onOpenMap } = this.callbacks;
    this.resetShareLabels();
    this.shareLabels = [];
    const items: HTMLElement[] = [];
    // The editor covers the HUD without changing its mode, so the menu is closed here.
    const leave = (run: () => void) => () => {
      this.setMenuOpen(false);
      run();
    };
    if (next === 'editor') {
      if (onBackToEditor) items.push(button('btn', 'backToEditor', leave(onBackToEditor)));
      if (onCopyShareLink) items.push(this.shareButton('btn', onCopyShareLink));
    } else if (next === 'shared') {
      if (onOpenEditor) items.push(button('btn', 'openInEditor', leave(onOpenEditor)));
      items.push(button('btn', 'map', leave(onOpenMap)));
    }
    this.customBar.replaceChildren(...items);
    this.customBar.hidden = items.length === 0;
    this.syncMenu();
  }

  /** Call once the clipboard write settles; the share button says how it went. */
  showShareResult(copied: boolean): void {
    this.resetShareLabels();
    for (const label of this.shareLabels) label.set(t(copied ? 'copied' : 'notCopied'));
    this.shareTimer = window.setTimeout(() => this.resetShareLabels(), SHARE_RESULT_MS);
  }

  private resetShareLabels(): void {
    window.clearTimeout(this.shareTimer);
    for (const label of this.shareLabels) label.set(t('shareLink'));
  }

  private shareButton(className: string, onShare: () => void): HTMLButtonElement {
    const label = new Text(el('span', '', t('shareLink')));
    label.node.setAttribute('aria-live', 'polite');
    this.shareLabels.push(label);
    const node = button(`${className} btn-share`, null, () => onShare());
    node.append(label.node);
    return node;
  }

  /** A short message that isn't tied to a level, such as a link that could not be opened. */
  showNotice(text: string): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.textContent = text;
    this.notice.hidden = false;
    this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), NOTICE_MS);
  }

  // -------------------------------------------------------------- Toolbar

  private buildToolbar(): void {
    this.restartButton.textContent = 'R';
    this.restartButton.dataset.shortcut = 'R';
    setLabel(this.restartButton, 'restart', 'aria-label', 'title');
    this.restartButton.hidden = true;
    this.pickerToggle.hidden = true;

    this.fullscreenButton.hidden =
      !document.fullscreenEnabled || typeof document.documentElement.requestFullscreen !== 'function';
    // Escape and the browser's own menu also leave fullscreen, so the icon follows the event.
    document.addEventListener('fullscreenchange', () => this.syncFullscreen());
    this.syncFullscreen();

    this.toolbar.append(this.restartButton, this.pickerToggle, this.fullscreenButton, this.menuToggle);
  }

  /** Does nothing where the browser has no fullscreen. */
  toggleFullscreen(): void {
    if (this.fullscreenButton.hidden) return;
    const change = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    // Refused by the browser: nothing changes, and the button still says so.
    change.catch(() => {});
  }

  private syncFullscreen(): void {
    const active = document.fullscreenElement !== null;
    const label = own(active ? 'exitFullscreen' : 'fullscreen');
    this.fullscreenButton.innerHTML = active ? EXIT_FULLSCREEN_ICON : FULLSCREEN_ICON;
    this.fullscreenButton.title = label;
    this.fullscreenButton.setAttribute('aria-label', label);
  }

  // -------------------------------------------------------------- Playing

  /** Runs every frame: the DOM is only touched when a value changes. */
  updatePlaying(state: SimState, record: LevelRecord | undefined, tuning: TuningConfig): void {
    const level = state.levelDef;
    // The sandbox has no pars to beat.
    const free = level.chapter === SANDBOX_CHAPTER;
    if (level !== this.shownLevel) {
      this.shownLevel = level;
      const campaign = !this.custom && !free;
      this.levelId.node.hidden = !campaign;
      this.levelId.set(campaign ? level.id : '');
      this.levelName.set(levelText(levelName(level)));
      const color = getChapters().find((chapter) => chapter.id === level.chapter)?.color;
      this.playing.style.setProperty('--chapter', color ?? 'var(--text)');
      this.actionStat.invalidate();
    }

    const { zoom } = state.camera;
    this.zoomStat.set(zoom < 10 ? Math.round(zoom * 100) : Math.round(zoom * 10) * 10, formatZoom);
    this.actionStat.set(
      state.actionCount,
      (count) => (free ? String(count) : `${count}/${level.parActions}`),
      !free && state.actionCount > level.parActions,
    );
    this.timeStat.set(toTenths(state.elapsedTime), formatClock, !free && state.elapsedTime > level.parTime);

    // Only a new player's first moves need the controls spelled out.
    const hint = !this.custom && level.id === '1-1' && state.actionCount < HINT_ACTIONS && !record?.completed;
    if (hint !== this.hintShown) {
      this.hintShown = hint;
      this.playHint.classList.toggle('is-shown', hint);
    }
    this.syncTuning(tuning);
  }

  private buildPlaying(): void {
    setLabel(this.playHint, this.controlHint);
    this.customBar.hidden = true;
    this.playing.append(
      el(
        'div',
        'hud-bar',
        '',
        el(
          'div',
          'hud-level',
          '',
          el('div', 'hud-name', '', this.levelId.node, this.levelName.node),
          el('div', 'hud-stats', '', this.zoomStat.root, this.actionStat.root, this.timeStat.root),
        ),
        this.customBar,
      ),
      this.playHint,
    );
  }

  // -------------------------------------------------------------- Overworld

  /** The map itself names the level under the cursor and shows its results. */
  updateOverworld(levels: LevelDef[], records: Record<string, LevelRecord>, hoveredLevel: LevelDef | null): void {
    if (levels !== this.pickerLevels) this.buildPicker(levels);

    let done = 0;
    let total = 0;
    for (const item of this.levelButtons) {
      const medals = medalBits(item.level, records[item.level.id]);
      if (item.level.chapter !== SANDBOX_CHAPTER) {
        total++;
        if (medals & COMPLETED_BIT) done++;
      }
      if (medals !== item.medals) {
        item.medals = medals;
        item.node.classList.toggle('is-done', (medals & COMPLETED_BIT) !== 0);
        item.pips.forEach((node, i) => node.classList.toggle('is-earned', (medals & (1 << i)) !== 0));
        item.node.setAttribute('aria-label', levelLabel(item.level, medals));
      }
      const current = item.level === hoveredLevel;
      if (current !== item.current) {
        item.current = current;
        item.node.classList.toggle('is-current', current);
      }
    }

    const count = done * 1000 + total;
    if (count !== this.pickerCount) {
      this.pickerCount = count;
      this.mapCount.set(`${done}/${total}`);
      this.pickerLabel.set(`${t('levels')} (${done}/${total})`);
    }
  }

  private buildOverworld(): void {
    this.picker.id = 'level-picker';
    this.picker.hidden = true;
    this.picker.setAttribute('role', 'group');
    setLabel(this.picker, 'levels', 'aria-label');
    this.pickerToggle.append(this.pickerLabel.node);
    this.pickerToggle.setAttribute('aria-controls', this.picker.id);
    this.pickerToggle.setAttribute('aria-expanded', 'false');
    this.overworld.append(el('div', 'hud-bar', '', this.mapCount.node));
  }

  private setPickerOpen(open: boolean): void {
    if (open === !this.picker.hidden) return;
    if (open) this.setMenuOpen(false);
    this.picker.hidden = !open;
    this.pickerToggle.setAttribute('aria-expanded', String(open));
  }

  private buildPicker(levels: LevelDef[]): void {
    this.pickerLevels = levels;
    this.levelButtons = [];
    const groups: HTMLElement[] = [];

    for (const chapter of getChapters()) {
      const chapterLevels = levels.filter((level) => level.chapter === chapter.id);
      if (chapterLevels.length === 0) continue;
      const sandbox = chapter.id === SANDBOX_CHAPTER;
      const group = el('div', 'level-group', '', el('div', 'level-group-name', chapter.name));
      group.style.setProperty('--chapter', chapter.color);
      for (const level of chapterLevels) {
        const pips = sandbox ? [] : MEDALS.map(pip);
        const node = button('level-row', null, () => {
          this.setPickerOpen(false);
          this.callbacks.onSelectLevel(level.id);
        });
        node.append(
          el('span', 'level-number', sandbox ? '–' : String(level.indexInChapter)),
          el('span', 'level-row-name', sandbox ? t('free') : levelName(level)),
          el('span', 'pips', '', ...pips),
        );
        node.setAttribute('aria-label', levelLabel(level));
        group.append(node);
        this.levelButtons.push({ level, node, pips, medals: 0, current: false });
      }
      groups.push(group);
    }
    this.picker.replaceChildren(...groups);
  }

  // -------------------------------------------------------------- Victory

  /** `bothPar` defaults to both flags, which describe the same run. */
  showVictory(
    level: LevelDef,
    time: number,
    actions: number,
    parTime: boolean,
    parActions: boolean,
    isFinalLevel: boolean,
    bothPar: boolean = parTime && parActions,
  ): void {
    const { onRestart, onOpenMap, onNextLevel, onOpenEditor, onBackToEditor, onCopyShareLink } = this.callbacks;
    this.victoryArgs = [level, time, actions, parTime, parActions, isFinalLevel, bothPar];
    this.setMenuOpen(false);
    this.setCommunityVictory(null);
    const act = (run: () => void) => (e: MouseEvent) => {
      if (this.isGuardedClick(e)) return;
      this.hideVictory();
      run();
    };
    const sandbox = level.chapter === SANDBOX_CHAPTER;
    const last = isFinalLevel || sandbox;
    const finale = isFinalLevel && !sandbox && !this.custom;

    const actionsRow = el('div', 'overlay-actions');
    if (this.custom === 'editor') {
      if (onBackToEditor) actionsRow.append(button('btn btn-primary', 'backToEditor', act(onBackToEditor)));
      actionsRow.append(button('btn', 'retry', act(onRestart)));
      if (onCopyShareLink) {
        // Only the copy in the bar outlives this panel.
        this.shareLabels.length = Math.min(this.shareLabels.length, 1);
        actionsRow.append(this.shareButton('btn btn-quiet', onCopyShareLink));
      }
    } else if (this.custom === 'shared') {
      actionsRow.append(button('btn btn-primary', 'retry', act(onRestart)));
      if (onOpenEditor) actionsRow.append(button('btn', 'openInEditor', act(onOpenEditor)));
      actionsRow.append(button('btn btn-quiet', 'map', act(onOpenMap)));
    } else {
      if (last) actionsRow.append(button('btn btn-primary', 'backToMap', act(onOpenMap)));
      else actionsRow.append(button('btn btn-primary', 'nextLevel', act(onNextLevel), t('spaceKey')));
      actionsRow.append(button('btn', 'retry', act(onRestart)));
      if (!last) actionsRow.append(button('btn btn-quiet', 'map', act(onOpenMap)));
    }

    this.victory.replaceChildren(
      el(
        'div',
        'overlay-panel',
        '',
        el('h2', 'overlay-title', finale ? t('finaleTitle') : levelText(levelName(level))),
        el('p', 'overlay-subtitle', t(finale ? 'campaignComplete' : 'levelComplete')),
        el(
          'div',
          'result-list',
          '',
          result(sandbox ? t('time') : `${t('time')} (par ${trimmed(level.parTime)} s)`, formatSeconds(toTenths(time))),
          result(sandbox ? t('actions') : `${t('actions')} (par ${level.parActions})`, String(actions)),
        ),
        ...(sandbox
          ? []
          : [el('div', 'medals', '', medalBadge('time', parTime), medalBadge('actions', parActions), medalBadge('both', bothPar))]),
        this.communityBox,
        actionsRow,
      ),
    );
    this.victoryShownAt = performance.now();
    this.victory.hidden = false;
  }

  hideVictory(): void {
    if (this.victory.hidden) return;
    this.victory.hidden = true;
    this.setCommunityVictory(null);
  }

  /** Call after showVictory(), and again whenever the like or the record changes. */
  setCommunityVictory(info: CommunityVictory | null): void {
    this.community = info;
    this.communityBox.hidden = info === null;
    if (!info) return;
    this.likeButton.textContent = `${info.liked ? '❤️' : '🤍'} ${t(info.liked ? 'liked' : 'like')} · ${info.likes}`;
    this.likeButton.setAttribute('aria-pressed', String(info.liked));
    const time = typeof info.wrTime === 'number' ? `${decimal(info.wrTime, 2)} s` : '';
    this.communityRecord.classList.toggle('is-new', info.isNewWr === true);
    this.communityRecord.textContent = info.isNewWr
      ? `${t('newWorldRecord')} ${time}`
      : time
        ? `${t('worldRecord')}: ${time}${info.wrHolder ? ` · ${playerLabel(info.wrHolder)}` : ''}`
        : '';
    this.communityRecord.hidden = !this.communityRecord.textContent;
  }

  private isGuardedClick(e: MouseEvent): boolean {
    return e.detail > 0 && performance.now() - this.victoryShownAt < VICTORY_CLICK_GUARD_MS;
  }

  // -------------------------------------------------------------- Tuning

  /** Cheap to call every frame: nothing is touched unless a value changed. */
  syncTuning(tuning: TuningConfig): void {
    const old = this.tuning;
    const next = { ...tuning };
    this.tuning = next;

    for (const [key, { input, output, spec }] of this.sliders) {
      if (old && old[key] === next[key]) continue;
      output.set(spec.format(next[key]));
      if (this.dragging !== input) input.value = String(next[key]);
    }
    for (const [key, input] of this.toggles) {
      if (!old || old[key] !== next[key]) input.checked = next[key];
    }
    if (!old || old.muted !== next.muted) {
      this.muteLabel.set(t(next.muted ? 'soundOff' : 'soundOn'));
      this.muteButton.classList.toggle('is-muted', next.muted);
    }
  }

  private changeTuning(change: Partial<TuningConfig>): void {
    if (!this.tuning) return;
    const next = { ...this.tuning, ...change };
    this.syncTuning(next);
    this.callbacks.onTuningChange({ ...next });
  }

  // -------------------------------------------------------------- Menu

  private buildMenu(): void {
    this.menu.id = 'hud-menu';
    this.menu.hidden = true;
    this.menu.setAttribute('role', 'group');
    this.menu.setAttribute('aria-label', 'Menu');
    this.menuToggle.innerHTML = MENU_ICON;
    this.menuToggle.title = 'Menu';
    this.menuToggle.setAttribute('aria-label', 'Menu');
    this.menuToggle.setAttribute('aria-controls', this.menu.id);
    this.menuToggle.setAttribute('aria-expanded', 'false');

    this.muteButton.innerHTML = SPEAKER_ICON;
    this.muteButton.append(this.muteLabel.node, el('span', 'kbd', 'M'));

    setLabel(this.tune.appendChild(el('summary', 'menu-item')), 'tune');
    this.tune.append(this.buildTuning());

    this.menu.append(
      el('div', 'menu-group', '', this.menuMap, this.menuCommunity, this.menuSkins, this.menuEditor),
      el('div', 'menu-group', '', this.muteButton, this.languageField()),
      this.tune,
    );
    this.syncMenu();
  }

  /** Closes the menu first, so it isn't still open on the way back from another screen. */
  private menuItem(label: StringKey | null, run: () => void, key?: string): HTMLButtonElement {
    const open = (e: MouseEvent): void => {
      // Blurred first, so closing the hub doesn't hand Space back to this button.
      if (e.detail > 0) node.blur();
      this.setMenuOpen(false);
      run();
    };
    const node = button('menu-item', label, open, key);
    return node;
  }

  /** Shows only the destinations that make sense on this screen and that the host can open. */
  private syncMenu(): void {
    const { onOpenCommunity, onOpenSkins, onOpenEditor } = this.callbacks;
    // A custom level has its own buttons for these in the bar.
    this.menuMap.hidden = this.mode !== 'playing' || this.custom === 'shared';
    this.menuEditor.hidden = !onOpenEditor || this.custom !== null;
    this.menuCommunity.hidden = !onOpenCommunity;
    this.menuSkins.hidden = !onOpenSkins;
  }

  private setMenuOpen(open: boolean): void {
    if (open === !this.menu.hidden) return;
    if (open) this.setPickerOpen(false);
    this.menu.hidden = !open;
    this.menuToggle.setAttribute('aria-expanded', String(open));
  }

  private buildTuning(): HTMLElement {
    const body = el('div', 'tune-body');
    for (const spec of SLIDERS) {
      const input = el('input');
      input.type = 'range';
      input.id = `tuning-${spec.key}`;
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.addEventListener('input', () => this.changeTuning({ [spec.key]: input.valueAsNumber }));
      input.addEventListener('pointerdown', () => (this.dragging = input));
      const release = () => (this.dragging = null);
      input.addEventListener('pointerup', release);
      input.addEventListener('pointercancel', release);
      input.addEventListener('lostpointercapture', release);

      const output = el('output', 'field-value');
      output.htmlFor.add(input.id);
      this.sliders.set(spec.key, { input, output: new Text(output), spec });
      body.append(el('div', 'field', '', fieldLabel(spec.label, input.id), output, input));
    }

    for (const { key, label } of TOGGLES) {
      const input = el('input');
      input.type = 'checkbox';
      input.id = `tuning-${key}`;
      input.addEventListener('change', () => this.changeTuning({ [key]: input.checked }));
      this.toggles.set(key, input);
      body.append(el('div', 'field field-check', '', fieldLabel(label, input.id), input));
    }
    body.append(button('btn tune-reset', 'reset', () => this.callbacks.onResetTuning()));
    return body;
  }
}

function formatZoom(hundredths: number): string {
  return `${hundredths < 1000 ? decimal(hundredths / 100, 2) : decimal(hundredths / 100, 1)}×`;
}

/** 0.8 as "0,8" or "0.8", 12 as "12". */
function trimmed(value: number): string {
  return localDecimal(String(value));
}

function levelLabel(level: LevelDef, medals = 0): string {
  const name = level.chapter === SANDBOX_CHAPTER ? levelName(level) : `${level.id} ${levelName(level)}`;
  if (!(medals & COMPLETED_BIT)) return name;
  const earned = MEDALS.filter((_, i) => medals & (1 << i)).map((medal) => own(MEDAL_NAMES[medal]));
  return [name, t('completed'), ...earned].join(', ');
}

/** Which medals a record holds: one bit each in the order of MEDALS, plus COMPLETED_BIT. */
function medalBits(level: LevelDef, record: LevelRecord | undefined): number {
  if (!record?.completed) return 0;
  if (level.chapter === SANDBOX_CHAPTER) return COMPLETED_BIT;
  return (
    COMPLETED_BIT |
    (record.bestTime <= level.parTime ? 1 : 0) |
    (record.bestActions <= level.parActions ? 2 : 0) |
    (record.bothPar ? 4 : 0)
  );
}

function fieldLabel(key: StringKey, forId: string): HTMLLabelElement {
  const label = setLabel(el('label', 'field-label'), key);
  label.htmlFor = forId;
  return label;
}

function result(label: string, value: string): HTMLElement {
  return el('div', 'result', '', el('span', 'result-label', label), el('span', 'result-value', value));
}

/** One medal shape. `.is-earned` on it, or on a parent, fills it in. */
function pip(medal: Medal): HTMLElement {
  const node = el('span', `pip pip-${medal}`);
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = medal === 'both' ? STAR_ICON : DIAMOND_ICON;
  return node;
}

function medalBadge(medal: Medal, earned: boolean): HTMLElement {
  const name = own(MEDAL_NAMES[medal]);
  const node = el('div', earned ? 'medal is-earned' : 'medal', '', pip(medal), el('span', 'medal-name', name));
  const how = medal === 'both' ? `${own('dualParHow')}, ` : '';
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${name}: ${earned ? own('earned') : how + own('notEarned')}`);
  if (medal === 'both' && !earned) node.title = own('dualParHow');
  return node;
}
