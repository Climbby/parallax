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
}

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
  private mode: AppMode | null = null;

  // Playing
  private readonly playing = el('div', 'hud');
  private readonly levelName = new Text(el('div', 'hud-name'));
  private readonly levelSubtitle = new Text(el('div', 'hud-subtitle'));
  private readonly zoomStat = new Stat('Zoom');
  private readonly portalStat = new Stat('Portal', 'stat stat-extra');
  private readonly timeStat = new Stat('Tempo');
  private readonly actionStat = new Stat('Ações');
  private readonly bestStat = new Stat('Melhor', 'stat stat-extra');
  private readonly muteLabel = new Text(el('span', '', 'Som ligado'));
  private shownLevel: LevelDef | null = null;

  // Overworld
  private readonly overworld = el('div', 'hud');
  private readonly mapTitle = new Text(el('div', 'hud-name', 'PARALLAX'));
  private readonly mapSubtitle = new Text(el('div', 'hud-subtitle'));
  private readonly mapDone = new Stat('Concluídos');
  private readonly mapTime = new Stat('Melhor tempo', 'stat stat-extra');
  private readonly mapActions = new Stat('Menos ações', 'stat stat-extra');
  private readonly picker = el('div', 'hud-actions level-picker');
  private pickerLevels: LevelDef[] | null = null;
  private levelButtons: LevelButton[] = [];
  /** Level whose picker button is under the mouse. */
  private pointedLevel: LevelDef | null = null;

  // Tuning
  private readonly drawer = el('div', 'drawer');
  private readonly sliders = new Map<NumberKey, { input: HTMLInputElement; output: Text; spec: SliderSpec }>();
  private readonly toggles = new Map<ToggleKey, HTMLInputElement>();
  private dragging: HTMLInputElement | null = null;
  private tuning: TuningConfig | null = null;

  // Victory
  private readonly victory = el('div', 'overlay overlay-victory');
  private victoryShownAt = 0;

  constructor(callbacks: HudCallbacks, root?: HTMLElement) {
    this.callbacks = callbacks;
    const mount = root ?? document.getElementById('hud-root');
    if (!mount) throw new Error('#hud-root not found');
    mount.lang = 'pt-PT';

    this.buildPlaying();
    this.buildOverworld();
    this.buildDrawer();
    this.victory.setAttribute('role', 'dialog');
    this.victory.setAttribute('aria-label', 'Nível concluído');
    this.playing.hidden = true;
    this.overworld.hidden = true;
    this.victory.hidden = true;
    mount.replaceChildren(this.playing, this.overworld, this.drawer, this.victory);

    // A control clicked with the mouse gives focus back, so Space and Tab stay with the game.
    mount.addEventListener('click', (e) => {
      if (e.detail > 0 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  }

  // -------------------------------------------------------------- Modes

  setMode(mode: AppMode): void {
    this.hideVictory();
    if (mode === this.mode) return;
    this.mode = mode;
    this.pointedLevel = null;
    this.playing.hidden = mode !== 'playing';
    this.overworld.hidden = mode !== 'overworld';
  }

  // -------------------------------------------------------------- Playing

  updatePlaying(state: SimState, record: LevelRecord | undefined, tuning: TuningConfig): void {
    const level = state.levelDef;
    if (level !== this.shownLevel) {
      this.shownLevel = level;
      this.levelName.set(level.chapter === SANDBOX_CHAPTER ? level.name : `${level.id}  ${level.name}`);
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
    if (best) this.bestStat.set(toTenths(best.bestTime), formatSeconds);
    this.syncTuning(tuning);
  }

  private buildPlaying(): void {
    const { onRestart, onOpenMap, onToggleMute } = this.callbacks;
    const mute = button('btn btn-quiet', '', () => onToggleMute());
    mute.append(this.muteLabel.node, el('span', 'kbd', 'M'));
    this.bestStat.show(false);

    this.playing.append(
      el('div', 'hud-level', '', this.levelName.node, this.levelSubtitle.node),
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
      el(
        'div',
        'hud-actions',
        '',
        button('btn', 'Recomeçar', () => onRestart(), 'R'),
        button('btn', 'Mapa', () => onOpenMap(), 'Esc'),
        mute,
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
    this.mapSubtitle.set(level ? level.subtitle : 'Clique esq. aproxima, dir. afasta. Entra num nó para jogar.');
    this.mapDone.set(done * 1000 + total, () => `${done}/${total}`);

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
    this.overworld.append(
      el('div', 'hud-level', '', this.mapTitle.node, this.mapSubtitle.node),
      el('div', 'hud-stats', '', this.mapTime.root, this.mapActions.root, this.mapDone.root),
      this.picker,
    );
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
        const node = button('btn btn-level', text, () => this.callbacks.onSelectLevel(level.id));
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
    const { onRestart, onOpenMap, onNextLevel } = this.callbacks;
    const act = (run: () => void) => (e: MouseEvent) => {
      if (e.detail > 0 && performance.now() - this.victoryShownAt < VICTORY_CLICK_GUARD_MS) return;
      this.hideVictory();
      run();
    };
    const sandbox = level.chapter === SANDBOX_CHAPTER;
    const last = isFinalLevel || sandbox;

    const actionsRow = el('div', 'overlay-actions');
    if (last) {
      actionsRow.append(button('btn btn-primary', 'Voltar ao mapa', act(onOpenMap)));
    } else {
      actionsRow.append(button('btn btn-primary', 'Próximo', act(onNextLevel), 'Espaço'));
    }
    actionsRow.append(button('btn', 'Repetir', act(onRestart)));
    if (!last) actionsRow.append(button('btn btn-quiet', 'Mapa', act(onOpenMap)));

    this.victory.replaceChildren(
      el(
        'div',
        'overlay-panel',
        '',
        el('h2', 'overlay-title', isFinalLevel && !sandbox ? 'Chegaste ao centro' : level.name),
        el('p', 'overlay-subtitle', isFinalLevel && !sandbox ? 'Campanha concluída' : 'Nível concluído'),
        el(
          'div',
          'result-list',
          '',
          result(sandbox ? 'Tempo' : `Tempo (par ${level.parTime} s)`, formatSeconds(toTenths(time)), !sandbox && parTime),
          result(sandbox ? 'Ações' : `Ações (par ${level.parActions})`, String(actions), !sandbox && parActions),
        ),
        actionsRow,
      ),
    );
    this.victoryShownAt = performance.now();
    this.victory.hidden = false;
  }

  hideVictory(): void {
    if (!this.victory.hidden) this.victory.hidden = true;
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
    if (!old || old.muted !== next.muted) this.muteLabel.set(next.muted ? 'Som desligado' : 'Som ligado');
  }

  private changeTuning(change: Partial<TuningConfig>): void {
    if (!this.tuning) return;
    const next = { ...this.tuning, ...change };
    this.syncTuning(next);
    this.callbacks.onTuningChange({ ...next });
  }

  private buildDrawer(): void {
    const body = el('div', 'drawer-body');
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

    const toggle = button('drawer-toggle', 'Afinar', () => {
      const open = this.drawer.dataset.open !== 'true';
      this.drawer.dataset.open = String(open);
      toggle.setAttribute('aria-expanded', String(open));
      body.inert = !open;
    });
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', body.id);
    this.drawer.dataset.open = 'false';
    this.drawer.append(toggle, body);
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
