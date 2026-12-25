export type Lang = 'pt' | 'en';

const LANG_KEY = 'parallax.lang';

const EN = {
  // Navigation and level controls
  community: 'Community',
  myLevels: 'My Levels',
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
  shareLink: 'Share Link',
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

  // HUD
  reset: 'Reset to defaults',
  free: 'Free',
  completed: 'completed',
  newWorldRecord: 'New world record!',
  liked: 'Liked',
  actionOne: 'action',
  actionMany: 'actions',

  // Level 1-1
  introPullMouse: 'LEFT CLICK / SCROLL ↑  PULL (ZOOM IN)',
  introPushMouse: 'RIGHT CLICK / SCROLL ↓  PUSH (ZOOM OUT)',
  introPullTouch: '1 FINGER · PULL (ZOOM IN)',
  introPushTouch: '2 FINGERS · PUSH (ZOOM OUT)',
  introPortal: 'MATCH ZOOM TO THE PORTAL',

  // Community hub
  explore: 'Explore',
  sortBy: 'Sort by',
  popular: 'Popular',
  newest: 'Newest',
  hardest: 'Hardest',
  easiest: 'Easiest',
  mechanics: 'Mechanics',
  matryoshka: 'Matryoshka',
  searchLevels: 'Search level or author',
  yourName: 'Your name',
  close: 'Close',
  loading: 'Loading…',
  tryAgain: 'Try again',
  noResults: 'No levels found',
  clearFilters: 'Clear filters',
  noCommunityLevels: 'No levels published yet',
  publishMine: 'Publish one of mine',
  showMore: 'Show more',
  itsYou: 'you',
  clearRate: 'Clear rate',
  noPlays: 'No plays yet',
  record: 'Record',
  noRecord: 'No record yet',
  copyLinkShort: 'Copy Link',
  copyLink: 'Copy Link',
  copyThisLink: 'Copy this link:',
  levelLink: 'Level link',
  createLevel: '+ New Level',
  storageFull: "No space left on this device. Your latest changes won't be saved.",
  noLevelsOfMine: "You haven't made any levels yet",
  createFirst: 'Create your first',
  published: 'Published',
  unverifiedBadge: 'Unverified — beat in Test first',
  sending: 'Sending…',
  update: 'Update',
  edit: 'Edit',
  verifyFirst: 'Beat the level in Test before publishing',
  testNow: 'Test now',
  deleteEverywhere: 'Delete from the community too?',
  deleteLevel: 'Delete this level?',
  cancel: 'Cancel',
  unpublish: 'Unpublish',
  duplicate: 'Duplicate',
  levelDuplicated: 'Level duplicated',
  nameToPublish: 'Enter your name to publish',
  levelUpdated: 'Level updated',
  levelPublished: 'Level published',
  levelUnpublished: 'Level unpublished',
  levelDeleted: 'Level deleted',
  anonymous: 'Anonymous',
  untitledLevel: 'Untitled level',
  communityLevel: 'Community level',
  blankLevelName: 'New level',
  copySuffix: ' (copy)',

  // Errors
  errorGeneric: 'Something went wrong. Try again.',
  errorBrokenLevel: "This level is damaged and won't open.",
  errorLike: "Couldn't save your like.",
  errorOpenLevel: "Couldn't open the level.",
  errorNotOwner: 'This level was published from another device.',
  errorNotFound: 'This level no longer exists.',
  errorTooLarge: 'The level is too large to publish.',
  errorTooMany: 'Too many requests. Wait a moment.',
  errorServer: 'The server failed. Try again.',
  errorRefused: 'The server refused the request.',
  errorInvalid: 'The server sent an invalid response.',
  errorTimeout: 'The server took too long to respond.',
  errorConnection: "Couldn't reach the server.",
  errorOffline: 'No internet connection.',

  // Editor tools and inspector
  tools: 'Tools',
  select: 'Select',
  wall: 'Wall',
  crystal: 'Crystal',
  door: 'Door',
  lock: 'Lock',
  slingshot: 'Slingshot',
  eye: 'Eye',
  anchor: 'Anchor',
  inverted: 'Inverted',
  fog: 'Fog',
  start: 'Start',
  snap: 'Snap to grid',
  fit: 'Fit level',
  level: 'Level',
  invertedZone: 'Inverted zone',
  text: 'Text',
  message: 'Message',
  radius: 'Radius',
  lockCode: 'Code',
  minZoom: 'Min zoom',
  maxZoom: 'Max zoom',
  shatterSpeed: 'Shatter speed',
  fogUntil: 'Clears at zoom',
  boost: 'Boost',
  chargeTime: 'Seconds to fire',
  range: 'Range',
  useCurrentZoom: 'Use current zoom',
  linkCopied: 'Link copied!',
  levelFull: 'The level is full.',
  dragToDraw: 'Drag to draw.',
  spike: 'Spikes',
  chasm: 'Chasm',
  chasmMaxZoom: 'Crossable up to zoom',

  // Menu and medals
  skins: 'Skins',
  menu: 'Menu',
  fullscreen: 'Fullscreen',
  bothPar: 'Gold medal',
  bothParHint: 'Meet both pars in a single run',

  // Publishing refusals, named after the server's error codes
  verification_required: 'Beat the level first to verify before publishing.',
  duplicate_level: 'This level is already published in the Community.',
  catalog_full: 'The community catalog is currently full.',
  rate_limited: 'Daily publish limit reached. Try again later.',
  rateLimitedWait: 'Daily publish limit reached. Try again in {wait}.',
};

export type StringKey = keyof typeof EN;

/** European Portuguese, worded like the labels already in the game. */
const PT: Record<StringKey, string> = {
  community: 'Comunidade',
  myLevels: 'Os Meus Níveis',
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

  reset: 'Repor padrões',
  free: 'Livre',
  completed: 'concluído',
  newWorldRecord: 'Novo recorde mundial!',
  liked: 'Gostaste',
  actionOne: 'ação',
  actionMany: 'ações',

  introPullMouse: 'CLIQUE ESQ / SCROLL ↑  PUXAR',
  introPushMouse: 'CLIQUE DIR / SCROLL ↓  EMPURRAR',
  introPullTouch: '1 DEDO · PUXAR (ZOOM IN)',
  introPushTouch: '2 DEDOS · EMPURRAR (ZOOM OUT)',
  introPortal: 'ALINHA O ZOOM NO PORTAL',

  explore: 'Explorar',
  sortBy: 'Ordenar',
  popular: 'Populares',
  newest: 'Recentes',
  hardest: 'Mais Difíceis',
  easiest: 'Mais Fáceis',
  mechanics: 'Mecânicas',
  matryoshka: 'Matrioska',
  searchLevels: 'Procurar nível ou autor',
  yourName: 'O teu nome',
  close: 'Fechar',
  loading: 'A carregar…',
  tryAgain: 'Tentar outra vez',
  noResults: 'Nenhum nível encontrado',
  clearFilters: 'Limpar filtros',
  noCommunityLevels: 'Ainda não há níveis publicados',
  publishMine: 'Publicar um meu',
  showMore: 'Mostrar mais',
  itsYou: 'és tu',
  clearRate: 'Conclusão',
  noPlays: 'Sem jogadas',
  record: 'Recorde',
  noRecord: 'Sem recorde',
  copyLinkShort: 'Link',
  copyLink: 'Copiar link',
  copyThisLink: 'Copia este link:',
  levelLink: 'Link do nível',
  createLevel: '+ Novo Nível',
  storageFull: 'Sem espaço neste dispositivo. As últimas alterações não ficam guardadas.',
  noLevelsOfMine: 'Ainda não criaste nenhum nível',
  createFirst: 'Criar o primeiro',
  published: 'Publicado',
  unverifiedBadge: 'Por Verificar — passa em Testar',
  sending: 'A enviar…',
  update: 'Atualizar',
  edit: 'Editar',
  verifyFirst: 'Passa o nível em Testar para verificar antes de publicar',
  testNow: 'Testar agora',
  deleteEverywhere: 'Apagar também da comunidade?',
  deleteLevel: 'Apagar este nível?',
  cancel: 'Cancelar',
  unpublish: 'Despublicar',
  duplicate: 'Duplicar',
  levelDuplicated: 'Nível duplicado',
  nameToPublish: 'Escreve o teu nome para publicar',
  levelUpdated: 'Nível atualizado',
  levelPublished: 'Nível publicado',
  levelUnpublished: 'Nível despublicado',
  levelDeleted: 'Nível apagado',
  anonymous: 'Anónimo',
  untitledLevel: 'Nível sem nome',
  communityLevel: 'Nível da comunidade',
  blankLevelName: 'Novo nível',
  copySuffix: ' (cópia)',

  errorGeneric: 'Algo correu mal. Tenta outra vez.',
  errorBrokenLevel: 'Este nível está danificado e não abre.',
  errorLike: 'Não foi possível guardar o gosto.',
  errorOpenLevel: 'Não foi possível abrir o nível.',
  errorNotOwner: 'Este nível foi publicado noutro dispositivo.',
  errorNotFound: 'Este nível já não existe.',
  errorTooLarge: 'O nível é demasiado grande para publicar.',
  errorTooMany: 'Demasiados pedidos. Espera um momento.',
  errorServer: 'O servidor falhou. Tenta outra vez.',
  errorRefused: 'O servidor recusou o pedido.',
  errorInvalid: 'O servidor deu uma resposta inválida.',
  errorTimeout: 'O servidor demorou demasiado a responder.',
  errorConnection: 'Não foi possível ligar ao servidor.',
  errorOffline: 'Sem ligação à internet.',

  tools: 'Ferramentas',
  select: 'Selecionar',
  wall: 'Parede',
  crystal: 'Cristal',
  door: 'Porta',
  lock: 'Fechadura',
  slingshot: 'Fisga',
  eye: 'Olho',
  anchor: 'Âncora',
  inverted: 'Invertida',
  fog: 'Névoa',
  start: 'Início',
  snap: 'Prender à grelha',
  fit: 'Ver o nível inteiro',
  level: 'Nível',
  invertedZone: 'Zona invertida',
  text: 'Texto',
  message: 'Mensagem',
  radius: 'Raio',
  lockCode: 'Código',
  minZoom: 'Zoom mín.',
  maxZoom: 'Zoom máx.',
  shatterSpeed: 'Velocidade para partir',
  fogUntil: 'Até ao zoom',
  boost: 'Impulso',
  chargeTime: 'Segundos até disparar',
  range: 'Alcance',
  useCurrentZoom: 'Usar zoom atual',
  linkCopied: 'Link copiado!',
  levelFull: 'O nível está cheio.',
  dragToDraw: 'Arrasta para desenhar.',
  spike: 'Espinhos',
  chasm: 'Abismo',
  chasmMaxZoom: 'Atravessável até ao zoom',

  skins: 'Skins',
  menu: 'Menu',
  fullscreen: 'Ecrã inteiro',
  bothPar: 'Medalha de ouro',
  bothParHint: 'Cumpre o tempo e as ações de referência na mesma tentativa',

  verification_required: 'Passa o nível primeiro para verificar antes de publicar.',
  duplicate_level: 'Este nível já foi publicado na Comunidade.',
  catalog_full: 'O catálogo comunitário atingiu o limite.',
  rate_limited: 'Limite diário atingido. Tenta novamente mais tarde.',
  rateLimitedWait: 'Limite diário atingido. Tenta novamente em {wait}.',
};

const STRINGS: Record<Lang, Record<StringKey, string>> = { pt: PT, en: EN };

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

export function t(key: StringKey): string {
  return STRINGS[getLang()][key];
}

// ---------------------------------------------------------------- Numbers

/** For `lang` attributes and number formats. */
export function langTag(): string {
  return getLang() === 'pt' ? 'pt-PT' : 'en';
}

/** Swaps the decimal point for a comma in Portuguese. */
export function localDecimal(text: string): string {
  return getLang() === 'pt' ? text.replace('.', ',') : text;
}

export const formatCount = (n: number): string => n.toLocaleString(langTag());

export const formatActions = (n: number): string => `${formatCount(n)} ${t(n === 1 ? 'actionOne' : 'actionMany')}`;

// ---------------------------------------------------------------- Labels in the page

const TARGETS = ['text', 'aria-label', 'title', 'placeholder'] as const;
type LabelTarget = (typeof TARGETS)[number];

function writeLabel(node: HTMLElement, key: StringKey, target: LabelTarget): void {
  const { shortcut } = node.dataset;
  const text = t(key);
  if (target === 'title') node.title = shortcut ? `${text} (${shortcut})` : text;
  else if (target !== 'text') node.setAttribute(target, text);
  // Only the leading text: a button may also hold its keyboard shortcut.
  else if (node.firstChild instanceof Text) node.firstChild.data = text;
  else node.prepend(text);
}

/** Labels an element and keeps the key on it, so relabel() can translate it in place. */
export function setLabel<T extends HTMLElement>(node: T, key: StringKey, ...targets: LabelTarget[]): T {
  for (const target of targets.length ? targets : (['text'] as const)) {
    node.setAttribute(`data-t-${target}`, key);
    writeLabel(node, key, target);
  }
  return node;
}

/** Translates everything inside `root` that was labelled with setLabel(). */
export function relabel(root: HTMLElement): void {
  for (const target of TARGETS) {
    for (const node of root.querySelectorAll<HTMLElement>(`[data-t-${target}]`)) {
      writeLabel(node, node.getAttribute(`data-t-${target}`) as StringKey, target);
    }
  }
}
