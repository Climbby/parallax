import './hud.css';
import { CHAPTERS, SANDBOX_CHAPTER } from '../levels/chapters';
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
  /** Editor controls stay hidden while the callback behind them is missing. */
  onOpenEditor?: () => void;
  onBackToEditor?: () => void;
  /** Report the outcome with HudController.showShareResult(). */
  onCopyShareLink?: () => void;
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
const TOUCH_HINT = '1 dedo = Puxar (Zoom In) · 2 dedos = Empurrar (Zoom Out)';
const MOUSE_HINT = 'Clique Esq / Scroll ↑ = Puxar · Clique Dir / Scroll ↓ = Empurrar';
const SHARE_LABEL = 'Partilhar Link';
const SHARE_RESULT_MS = 2000;
const SPEAKER_ICON =
  '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7.5v5h3l4 3.5V4L6 7.5z"/>' +
  '<path class="icon-on" d="M13 7.5a3.5 3.5 0 0 1 0 5M15.3 5a7 7 0 0 1 0 10"/>' +
  '<path class="icon-off" d="m13 8 4 4m0-4-4 4"/></svg>';

/** Clicks this soon after the victory panel appears were aimed at the game. */
const VICTORY_CLICK_GUARD_MS = 350;

type NumberKey = 'tapZoomFactor' | 'holdZoomRate' | 'wheelZoomFactor' | 'smoothing';
type ToggleKey = 'showAnchorTether' | 'showGhost' | 'trackpadMode';

interface SliderSpec {
  key: NumberKey;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const SLIDERS: SliderSpec[] = [
  { key: 'tapZoomFactor', label: 'Força do clique', min: 1.05, max: 2, step: 0.01, format: (v) => `×${decimal(v, 2)}` },
  { key: 'holdZoomRate', label: 'Velocidade a segurar', min: 0.4, max: 4, step: 0.05, format: (v) => decimal(v, 2) },
  { key: 'wheelZoomFactor', label: 'Força do scroll', min: 1.05, max: 1.8, step: 0.01, format: (v) => `×${decimal(v, 2)}` },
  // The engine's value is a follow rate: higher is snappier.
  { key: 'smoothing', label: 'Suavização (menos = mais suave)', min: 4, max: 30, step: 0.5, format: (v) => decimal(v, 1) },
];

const TOGGLES: { key: ToggleKey; label: string }[] = [
  { key: 'showAnchorTether', label: 'Linha de âncora' },
  { key: 'showGhost', label: 'Fantasma' },
  { key: 'trackpadMode', label: 'Modo trackpad' },
];

function decimal(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

function formatSeconds(tenths: number): string {
  if (tenths < 600) return `${decimal(tenths / 10, 1)} s`;
  const seconds = Math.floor(tenths / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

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

function button(className: string, label: string, onClick: (e: MouseEvent) => void, key?: string): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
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

/** Label plus value in the top right. Formats only when its numeric key changes. */
class Stat {
  readonly root: HTMLElement;
  private readonly value: Text;
  private key = NaN;
  private over = false;

  constructor(label: string, className = 'stat') {
    this.value = new Text(el('div', 'stat-value'));
    this.root = el('div', className, '', el('div', 'stat-label', label), this.value.node);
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

  /** Forces the next set() to format again, for formats that depend on the level. */
  invalidate(): void {
    this.key = NaN;
  }

  show(visible: boolean): void {
    if (this.root.hidden === visible) this.root.hidden = !visible;
  }
}

interface LevelButton {
  level: LevelDef;
  node: HTMLButtonElement;
  done: boolean;
  current: boolean;
}

export class HudController {
  private readonly callbacks: HudCallbacks;
  private readonly mount: HTMLElement;
  private readonly controlHint: string;
  private mode: AppMode | null = null;

  // Custom levels
  private custom: 'editor' | 'shared' | null = null;
  private readonly customBar = el('div', 'custom-bar');
  private readonly editorButtons: HTMLButtonElement[] = [];
  private shareLabels: Text[] = [];
  private shareTimer = 0;

  // Playing
  private readonly playing = el('div', 'hud');
  private readonly levelName = new Text(el('div', 'hud-name'));
  private readonly levelSubtitle = new Text(el('div', 'hud-subtitle'));
  private readonly zoomStat = new Stat('Zoom');
  private readonly portalStat = new Stat('Portal');
  private readonly timeStat = new Stat('Tempo');
  private readonly actionStat = new Stat('Ações');
  private readonly bestStat = new Stat('Melhor', 'stat stat-best');
  private readonly muteLabel = new Text(el('span', 'btn-text', 'Som ligado'));
  private readonly muteButton = button('btn btn-quiet btn-mute', '', () => this.callbacks.onToggleMute());
  private readonly playMapButton = button('btn', 'Mapa', () => this.callbacks.onOpenMap(), 'Esc');
  private readonly playHint = el('div', 'hud-hint');
  private shownLevel: LevelDef | null = null;

  // Overworld
  private readonly overworld = el('div', 'hud');
  private readonly mapTitle = new Text(el('div', 'hud-name', 'PARALLAX'));
  private readonly mapSubtitle = new Text(el('div', 'hud-subtitle'));
  private readonly mapTime = new Stat('Melhor tempo');
  private readonly mapActions = new Stat('Menos ações');
  private readonly picker = el('div', 'level-picker');
  private readonly pickerLabel = new Text(el('span', '', 'Níveis'));
  private readonly pickerToggle = button('btn', '', () => this.setPickerOpen(this.picker.hidden));
  /** done * 1000 + total, as last written in the toggle. */
  private pickerCount = -1;
  private pickerLevels: LevelDef[] | null = null;
  private levelButtons: LevelButton[] = [];
  /** Level whose picker button is under the mouse. */
  private pointedLevel: LevelDef | null = null;

  // Tuning
  private readonly drawer = el('div', 'drawer');
  private readonly drawerBody = el('div', 'drawer-body');
  private readonly drawerToggle = button('drawer-toggle', 'Afinar', () =>
    this.setDrawerOpen(this.drawer.dataset.open !== 'true'),
  );
  private readonly sliders = new Map<NumberKey, { input: HTMLInputElement; output: Text; spec: SliderSpec }>();
  private readonly toggles = new Map<ToggleKey, HTMLInputElement>();
  private dragging: HTMLInputElement | null = null;
  private tuning: TuningConfig | null = null;

  // Victory
  private readonly victory = el('div', 'overlay overlay-victory');
  private victoryShownAt = 0;
  private community: CommunityVictory | null = null;
  private readonly communityBox = el('div', 'community-victory');
  private readonly communityRecord = el('p', 'community-record');
  private readonly likeButton = button('btn btn-like', '', (e) => {
    if (!this.isGuardedClick(e)) this.community?.onToggleLike();
  });
  private readonly communityButton = button('btn', 'Comunidade', (e) => {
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
    mount.lang = 'pt-PT';
    const touch = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.controlHint = touch ? TOUCH_HINT : MOUSE_HINT;

    this.buildPlaying();
    this.buildOverworld();
    this.buildDrawer();
    this.victory.setAttribute('role', 'dialog');
    this.victory.setAttribute('aria-label', 'Nível concluído');
    this.playing.hidden = true;
    this.overworld.hidden = true;
    this.victory.hidden = true;
    this.notice.hidden = true;
    this.notice.setAttribute('role', 'status');
    this.communityRecord.setAttribute('aria-live', 'polite');
    this.communityBox.append(this.communityRecord, el('div', 'community-actions', '', this.likeButton, this.communityButton));
    mount.replaceChildren(this.playing, this.overworld, this.drawer, this.victory, this.notice);

    // A control clicked with the mouse gives focus back, so Space and Tab stay with the game.
    mount.addEventListener('click', (e) => {
      if (e.detail > 0 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    window.addEventListener('pointerdown', this.onOutsidePointer, { capture: true, passive: true });
    window.addEventListener('keydown', this.onEscape, { capture: true });
  }

  /** The level panel gives way as soon as the player touches anything else. */
  private readonly onOutsidePointer = (e: PointerEvent): void => {
    if (this.picker.hidden) return;
    const path = e.composedPath();
    if (!path.includes(this.picker) && !path.includes(this.pickerToggle)) this.setPickerOpen(false);
  };

  private readonly onEscape = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || this.picker.hidden) return;
    // Escape inside another dialog, such as the problem report, belongs to that dialog.
    const target = e.target as Node | null;
    if (target !== document.body && !this.mount.contains(target)) return;
    e.preventDefault();
    const hadFocus = this.picker.contains(document.activeElement);
    this.setPickerOpen(false);
    if (hadFocus) this.pickerToggle.focus();
  };

  // -------------------------------------------------------------- Modes

  setMode(mode: AppMode): void {
    this.hideVictory();
    if (mode !== 'playing') this.setCustomMode(false, false);
    if (mode === this.mode) return;
    this.mode = mode;
    this.setPickerOpen(false);
    this.playing.hidden = mode !== 'playing';
    this.overworld.hidden = mode !== 'overworld';
    // Tuning only makes sense where there is something to zoom.
    this.drawer.hidden = this.playing.hidden && this.overworld.hidden;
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
    if (next === 'editor') {
      if (onBackToEditor) items.push(button('btn', 'Voltar ao Editor', () => onBackToEditor()));
      if (onCopyShareLink) items.push(this.shareButton('btn', onCopyShareLink));
    } else if (next === 'shared') {
      if (onOpenEditor) items.push(button('btn', 'Abrir no Editor', () => onOpenEditor()));
      items.push(button('btn', 'Mapa', () => onOpenMap()));
    }
    this.customBar.replaceChildren(...items);
    this.customBar.hidden = items.length === 0;
    this.mount.classList.toggle('has-custom-bar', items.length > 0);
    this.playMapButton.hidden = next === 'shared';
    for (const node of this.editorButtons) node.hidden = !onOpenEditor || next !== null;
  }

  /** Call once the clipboard write settles; the share button says how it went. */
  showShareResult(copied: boolean): void {
    this.resetShareLabels();
    for (const label of this.shareLabels) label.set(copied ? 'Link copiado' : 'Não copiado');
    this.shareTimer = window.setTimeout(() => this.resetShareLabels(), SHARE_RESULT_MS);
  }

  private resetShareLabels(): void {
    window.clearTimeout(this.shareTimer);
    for (const label of this.shareLabels) label.set(SHARE_LABEL);
  }

  private shareButton(className: string, onShare: () => void): HTMLButtonElement {
    const label = new Text(el('span', '', SHARE_LABEL));
    label.node.setAttribute('aria-live', 'polite');
    this.shareLabels.push(label);
    const node = button(`${className} btn-share`, '', () => onShare());
    node.append(label.node);
    return node;
  }

  private editorButton(): HTMLButtonElement {
    const node = button('btn btn-editor', 'Editor', () => this.callbacks.onOpenEditor?.());
    node.hidden = !this.callbacks.onOpenEditor;
    this.editorButtons.push(node);
    return node;
  }

  /** Community and Editor share one box, so phones can place them as a single grid item. */
  private navButtons(): HTMLElement {
    const community = button('btn btn-community', 'Comunidade', (e) => {
      // Blurred first, so closing the hub doesn't hand Space back to this button.
      if (e.detail > 0) community.blur();
      this.callbacks.onOpenCommunity?.();
    });
    community.hidden = !this.callbacks.onOpenCommunity;
    return el('div', 'hud-nav', '', community, this.editorButton());
  }

  /** A short message that isn't tied to a level, such as a link that could not be opened. */
  showNotice(text: string): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.textContent = text;
    this.notice.hidden = false;
    this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), NOTICE_MS);
  }

  // -------------------------------------------------------------- Playing

  updatePlaying(state: SimState, record: LevelRecord | undefined, tuning: TuningConfig): void {
    const level = state.levelDef;
    if (level !== this.shownLevel) {
      this.shownLevel = level;
      this.levelName.set(this.custom || level.chapter === SANDBOX_CHAPTER ? level.name : `${level.id}  ${level.name}`);
      this.levelSubtitle.set(level.subtitle);
      this.portalStat.invalidate();
      this.actionStat.invalidate();
    }

    // The sandbox has no pars to beat.
    const free = level.chapter === SANDBOX_CHAPTER;
    const { zoom } = state.camera;
    this.zoomStat.set(zoom < 10 ? Math.round(zoom * 100) : Math.round(zoom * 10) * 10, formatZoom);
    this.portalStat.set(0, () => `${trimmed(level.portal.targetZoomMin)}–${trimmed(level.portal.targetZoomMax)}×`);
    this.timeStat.set(toTenths(state.elapsedTime), formatSeconds, !free && state.elapsedTime > level.parTime);
    this.actionStat.set(
      state.actionCount,
      (count) => (free ? String(count) : `${count}/${level.parActions}`),
      !free && state.actionCount > level.parActions,
    );

    const best = record?.completed ? record : undefined;
    this.bestStat.show(best !== undefined);
    // Whoever has finished the level knows the controls.
    if (this.playHint.hidden !== (best !== undefined)) this.playHint.hidden = best !== undefined;
    if (best) this.bestStat.set(toTenths(best.bestTime), formatSeconds);
    this.syncTuning(tuning);
  }

  private buildPlaying(): void {
    this.muteButton.innerHTML = SPEAKER_ICON;
    this.muteButton.append(this.muteLabel.node, el('span', 'kbd', 'M'));
    this.playHint.textContent = this.controlHint;
    this.customBar.hidden = true;
    this.bestStat.show(false);

    this.playing.append(
      el(
        'div',
        'hud-bar',
        '',
        el('div', 'hud-level', '', this.levelName.node, this.levelSubtitle.node),
        this.customBar,
        el(
          'div',
          'hud-side',
          '',
          el(
            'div',
            'hud-stats',
            '',
            this.zoomStat.root,
            this.portalStat.root,
            this.timeStat.root,
            this.actionStat.root,
            this.bestStat.root,
          ),
          this.navButtons(),
        ),
      ),
      el(
        'div',
        'hud-bottom',
        '',
        this.playHint,
        el(
          'div',
          'hud-actions',
          '',
          button('btn', 'Recomeçar', () => this.callbacks.onRestart(), 'R'),
          this.playMapButton,
          this.muteButton,
        ),
      ),
    );
  }

  // -------------------------------------------------------------- Overworld

  updateOverworld(levels: LevelDef[], records: Record<string, LevelRecord>, hoveredLevel: LevelDef | null): void {
    if (levels !== this.pickerLevels) this.buildPicker(levels);

    const level = this.pointedLevel ?? hoveredLevel;
    let done = 0;
    let total = 0;
    for (const item of this.levelButtons) {
      const completed = records[item.level.id]?.completed === true;
      if (item.level.chapter !== SANDBOX_CHAPTER) {
        total++;
        if (completed) done++;
      }
      if (completed !== item.done) {
        item.done = completed;
        item.node.classList.toggle('is-done', completed);
        item.node.setAttribute('aria-label', levelLabel(item.level, completed));
      }
      const current = item.level === level;
      if (current !== item.current) {
        item.current = current;
        item.node.classList.toggle('is-current', current);
      }
    }

    this.mapTitle.set(level ? level.name : 'PARALLAX');
    this.mapSubtitle.set(level ? level.subtitle : 'Aproxima-te de um nó para jogar');
    const count = done * 1000 + total;
    if (count !== this.pickerCount) {
      this.pickerCount = count;
      this.pickerLabel.set(`Níveis (${done}/${total})`);
    }

    const record = level ? records[level.id] : undefined;
    const best = record?.completed ? record : undefined;
    this.mapTime.show(best !== undefined);
    this.mapActions.show(best !== undefined);
    if (best) {
      this.mapTime.set(toTenths(best.bestTime), formatSeconds);
      this.mapActions.set(best.bestActions, String);
    }
  }

  private buildOverworld(): void {
    this.mapTime.show(false);
    this.mapActions.show(false);
    this.picker.id = 'level-picker';
    this.picker.hidden = true;
    this.picker.setAttribute('role', 'group');
    this.picker.setAttribute('aria-label', 'Níveis');
    this.pickerToggle.append(this.pickerLabel.node);
    this.pickerToggle.setAttribute('aria-controls', this.picker.id);
    this.pickerToggle.setAttribute('aria-expanded', 'false');

    this.overworld.append(
      el(
        'div',
        'hud-bar',
        '',
        el('div', 'hud-level', '', this.mapTitle.node, this.mapSubtitle.node),
        el(
          'div',
          'hud-side',
          '',
          el('div', 'hud-stats', '', this.mapTime.root, this.mapActions.root),
          this.navButtons(),
        ),
      ),
      el(
        'div',
        'hud-bottom',
        '',
        this.picker,
        el('div', 'hud-hint', this.controlHint),
        el('div', 'hud-actions', '', this.pickerToggle),
      ),
    );
  }

  private setPickerOpen(open: boolean): void {
    // A button that disappears under the mouse never reports the mouse leaving.
    this.pointedLevel = null;
    if (open === !this.picker.hidden) return;
    if (open) this.setDrawerOpen(false);
    this.picker.hidden = !open;
    this.mount.classList.toggle('has-picker', open);
    this.pickerToggle.setAttribute('aria-expanded', String(open));
  }

  private buildPicker(levels: LevelDef[]): void {
    this.pickerLevels = levels;
    this.pointedLevel = null;
    this.levelButtons = [];
    const groups: HTMLElement[] = [];

    for (const chapter of CHAPTERS) {
      const own = levels.filter((level) => level.chapter === chapter.id);
      if (own.length === 0) continue;
      const row = el('div', 'level-group-row');
      for (const level of own) {
        const text = chapter.id === SANDBOX_CHAPTER ? 'Livre' : String(level.indexInChapter);
        const node = button('btn btn-level', text, () => {
          this.setPickerOpen(false);
          this.callbacks.onSelectLevel(level.id);
        });
        node.setAttribute('aria-label', levelLabel(level, false));
        node.addEventListener('pointerenter', () => (this.pointedLevel = level));
        node.addEventListener('pointerleave', () => {
          if (this.pointedLevel === level) this.pointedLevel = null;
        });
        row.append(node);
        this.levelButtons.push({ level, node, done: false, current: false });
      }
      const group = el('div', 'level-group', '', el('div', 'level-group-name', chapter.name), row);
      group.style.setProperty('--chapter', chapter.color);
      groups.push(group);
    }
    this.picker.replaceChildren(...groups);
  }

  // -------------------------------------------------------------- Victory

  showVictory(
    level: LevelDef,
    time: number,
    actions: number,
    parTime: boolean,
    parActions: boolean,
    isFinalLevel: boolean,
  ): void {
    const { onRestart, onOpenMap, onNextLevel, onOpenEditor, onBackToEditor, onCopyShareLink } = this.callbacks;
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
      if (onBackToEditor) actionsRow.append(button('btn btn-primary', 'Voltar ao Editor', act(onBackToEditor)));
      actionsRow.append(button('btn', 'Repetir', act(onRestart)));
      if (onCopyShareLink) {
        // Only the copy in the bar outlives this panel.
        this.shareLabels.length = Math.min(this.shareLabels.length, 1);
        actionsRow.append(this.shareButton('btn btn-quiet', onCopyShareLink));
      }
    } else if (this.custom === 'shared') {
      actionsRow.append(button('btn btn-primary', 'Repetir', act(onRestart)));
      if (onOpenEditor) actionsRow.append(button('btn', 'Abrir no Editor', act(onOpenEditor)));
      actionsRow.append(button('btn btn-quiet', 'Mapa', act(onOpenMap)));
    } else {
      if (last) actionsRow.append(button('btn btn-primary', 'Voltar ao mapa', act(onOpenMap)));
      else actionsRow.append(button('btn btn-primary', 'Próximo', act(onNextLevel), 'Espaço'));
      actionsRow.append(button('btn', 'Repetir', act(onRestart)));
      if (!last) actionsRow.append(button('btn btn-quiet', 'Mapa', act(onOpenMap)));
    }

    this.victory.replaceChildren(
      el(
        'div',
        'overlay-panel',
        '',
        el('h2', 'overlay-title', finale ? 'Chegaste ao centro' : level.name),
        el('p', 'overlay-subtitle', finale ? 'Campanha concluída' : 'Nível concluído'),
        el(
          'div',
          'result-list',
          '',
          result(sandbox ? 'Tempo' : `Tempo (par ${level.parTime} s)`, formatSeconds(toTenths(time)), !sandbox && parTime),
          result(sandbox ? 'Ações' : `Ações (par ${level.parActions})`, String(actions), !sandbox && parActions),
        ),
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
    this.likeButton.textContent = `${info.liked ? '❤️' : '🤍'} ${info.liked ? 'Gostaste' : 'Gosto'} · ${info.likes}`;
    this.likeButton.setAttribute('aria-pressed', String(info.liked));
    const time = typeof info.wrTime === 'number' ? `${decimal(info.wrTime, 2)} s` : '';
    this.communityRecord.classList.toggle('is-new', info.isNewWr === true);
    this.communityRecord.textContent = info.isNewWr
      ? `Novo recorde mundial! ${time}`
      : time
        ? `Recorde mundial: ${time}${info.wrHolder ? ` · ${info.wrHolder}` : ''}`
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
      this.muteLabel.set(next.muted ? 'Som desligado' : 'Som ligado');
      this.muteButton.classList.toggle('is-muted', next.muted);
    }
  }

  private changeTuning(change: Partial<TuningConfig>): void {
    if (!this.tuning) return;
    const next = { ...this.tuning, ...change };
    this.syncTuning(next);
    this.callbacks.onTuningChange({ ...next });
  }

  private buildDrawer(): void {
    const body = this.drawerBody;
    body.id = 'tuning-drawer';
    body.inert = true;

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
    body.append(button('btn drawer-reset', 'Repor padrões', () => this.callbacks.onResetTuning()));

    this.drawerToggle.setAttribute('aria-expanded', 'false');
    this.drawerToggle.setAttribute('aria-controls', body.id);
    this.drawer.dataset.open = 'false';
    this.drawer.append(this.drawerToggle, body);
  }

  private setDrawerOpen(open: boolean): void {
    if (open) this.setPickerOpen(false);
    this.drawer.dataset.open = String(open);
    this.drawerToggle.setAttribute('aria-expanded', String(open));
    this.drawerBody.inert = !open;
  }
}

function formatZoom(hundredths: number): string {
  return `${hundredths < 1000 ? decimal(hundredths / 100, 2) : decimal(hundredths / 100, 1)}×`;
}

/** 0.8 as "0,8", 12 as "12". */
function trimmed(value: number): string {
  return String(value).replace('.', ',');
}

function levelLabel(level: LevelDef, completed: boolean): string {
  const name = level.chapter === SANDBOX_CHAPTER ? level.name : `${level.id} ${level.name}`;
  return completed ? `${name}, concluído` : name;
}

function fieldLabel(text: string, forId: string): HTMLLabelElement {
  const label = el('label', 'field-label', text);
  label.htmlFor = forId;
  return label;
}

function result(label: string, value: string, par: boolean): HTMLElement {
  return el(
    'div',
    'result',
    '',
    el('span', 'result-label', label),
    el('span', par ? 'result-value is-par' : 'result-value', par ? `✓ ${value}` : value),
  );
}
