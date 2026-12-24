export type Lang = 'pt' | 'en';

const LANG_KEY = 'parallax.lang';

const EN = {
  // Navigation and level controls
  community: 'Community',
  myLevels: 'My levels',
  levels: 'Levels',
  editor: 'Editor',
  map: 'Map',
  backToMap: 'Back to map',
  backToEditor: 'Back to editor',
  openInEditor: 'Open in editor',
  play: 'Play',
  restart: 'Restart',
  retry: 'Retry',
  nextLevel: 'Next',
  tune: 'Tune',
  sound: 'Sound',
  soundOn: 'Sound on',
  soundOff: 'Sound off',
  language: 'Language',
  spaceKey: 'Space',

  // Stats and results
  zoom: 'Zoom',
  portal: 'Portal',
  time: 'Time',
  actions: 'Actions',
  best: 'Best',
  bestTime: 'Best time',
  fewestActions: 'Fewest actions',
  worldRecord: 'World record',
  levelComplete: 'Level complete',
  campaignComplete: 'Campaign complete',
  finaleTitle: 'You reached the center',

  // Hints
  desktopHint: 'Left click / Scroll ↑ = Pull · Right click / Scroll ↓ = Push',
  touchHint: '1 finger = Pull (zoom in) · 2 fingers = Push (zoom out)',
  mapHint: 'Move close to a node to play',

  // Tuning
  clickStrength: 'Click strength',
  holdSpeed: 'Hold speed',
  scrollStrength: 'Scroll strength',
  smoothing: 'Smoothing (lower = smoother)',
  anchorTether: 'Anchor line',
  ghost: 'Ghost',
  trackpadMode: 'Trackpad mode',

  // Sharing and community
  publish: 'Publish',
  verified: 'Verified',
  unverified: 'Unverified',
  shareLink: 'Share link',
  copied: 'Link copied',
  notCopied: 'Not copied',
  like: 'Like',

  // Editor
  newLevel: 'New',
  test: 'Test',
  exit: 'Exit',
  undo: 'Undo',
  redo: 'Redo',
  delete: 'Delete',
  levelName: 'Level name',
};

/** European Portuguese, worded like the labels already in the game. */
const PT: Record<keyof typeof EN, string> = {
  community: 'Comunidade',
  myLevels: 'Os meus níveis',
  levels: 'Níveis',
  editor: 'Editor',
  map: 'Mapa',
  backToMap: 'Voltar ao mapa',
  backToEditor: 'Voltar ao Editor',
  openInEditor: 'Abrir no Editor',
  play: 'Jogar',
  restart: 'Recomeçar',
  retry: 'Repetir',
  nextLevel: 'Próximo',
  tune: 'Afinar',
  sound: 'Som',
  soundOn: 'Som ligado',
  soundOff: 'Som desligado',
  language: 'Idioma',
  spaceKey: 'Espaço',

  zoom: 'Zoom',
  portal: 'Portal',
  time: 'Tempo',
  actions: 'Ações',
  best: 'Melhor',
  bestTime: 'Melhor tempo',
  fewestActions: 'Menos ações',
  worldRecord: 'Recorde mundial',
  levelComplete: 'Nível concluído',
  campaignComplete: 'Campanha concluída',
  finaleTitle: 'Chegaste ao centro',

  desktopHint: 'Clique Esq / Scroll ↑ = Puxar · Clique Dir / Scroll ↓ = Empurrar',
  touchHint: '1 dedo = Puxar (Zoom In) · 2 dedos = Empurrar (Zoom Out)',
  mapHint: 'Aproxima-te de um nó para jogar',

  clickStrength: 'Força do clique',
  holdSpeed: 'Velocidade a segurar',
  scrollStrength: 'Força do scroll',
  smoothing: 'Suavização (menos = mais suave)',
  anchorTether: 'Linha de âncora',
  ghost: 'Fantasma',
  trackpadMode: 'Modo trackpad',

  publish: 'Publicar',
  verified: 'Verificado',
  unverified: 'Não verificado',
  shareLink: 'Partilhar Link',
  copied: 'Link copiado',
  notCopied: 'Não copiado',
  like: 'Gosto',

  newLevel: 'Novo',
  test: 'Testar',
  exit: 'Sair',
  undo: 'Anular',
  redo: 'Refazer',
  delete: 'Apagar',
  levelName: 'Nome do nível',
};

const STRINGS: Record<Lang, Record<string, string>> = { pt: PT, en: EN };

/** Kept in memory so t() is cheap per frame and still works when storage is blocked. */
let current: Lang | null = null;

function detectLang(): Lang {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (stored === 'pt' || stored === 'en') return stored;
  } catch {
    // Storage blocked: fall through to the browser language.
  }
  return navigator.language?.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

export function getLang(): Lang {
  return (current ??= detectLang());
}

/** Labels already on screen keep their text until the caller renders them again. */
export function setLang(lang: Lang): void {
  current = lang;
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
}

/** An unknown key comes back as is, so a missing string is easy to spot. */
export function t(key: string): string {
  const strings = STRINGS[getLang()];
  return Object.hasOwn(strings, key) ? strings[key] : key;
}
