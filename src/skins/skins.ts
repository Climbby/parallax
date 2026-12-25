import { SANDBOX_CHAPTER } from '../levels/chapters';
import type { LevelDef, LevelRecord } from '../types';

export type SkinId =
  | 'aperture'
  | 'diamond'
  | 'iris'
  | 'matryoshka'
  | 'vortex'
  | 'singularity'
  | 'horizon'
  | 'speedster'
  | 'minimalist'
  | 'perfectionist';

export type AccentId = 'default' | 'cyan' | 'gold' | 'emerald' | 'rose' | 'violet' | 'white';

export interface SkinSelection {
  skinId: SkinId;
  accentId: AccentId;
}

export interface SkinUnlock {
  unlocked: boolean;
  /** Never above total. */
  progress: number;
  total: number;
  /** What is being counted; reads on from the numbers: "3 / 5 Cap. 1". */
  hintPt: string;
  hintEn: string;
}

export interface SkinDef {
  id: SkinId;
  namePt: string;
  nameEn: string;
  descPt: string;
  descEn: string;
  /** Used while the accent is 'default'. */
  defaultColor: string;
  checkUnlock: (records: Record<string, LevelRecord>, levels: LevelDef[]) => SkinUnlock;
}

type UnlockCheck = SkinDef['checkUnlock'];

const CHAPTER_LEVELS = 5;

const always: UnlockCheck = () => ({ unlocked: true, progress: 1, total: 1, hintPt: '', hintEn: '' });

const chapterDone =
  (chapter: number): UnlockCheck =>
  (records, levels) => {
    const own = levels.filter((level) => level.chapter === chapter);
    const total = own.length || CHAPTER_LEVELS;
    const progress = own.filter((level) => records[level.id]?.completed).length;
    return { unlocked: progress >= total, progress, total, hintPt: `Cap. ${chapter}`, hintEn: `Ch. ${chapter}` };
  };

/** Counts campaign levels only: the sandbox has pars too, but they mean nothing. */
const medals =
  (
    total: number,
    earned: (record: LevelRecord, level: LevelDef) => boolean,
    hintPt: string,
    hintEn: string,
  ): UnlockCheck =>
  (records, levels) => {
    let count = 0;
    for (const level of levels) {
      const record = records[level.id];
      if (level.chapter !== SANDBOX_CHAPTER && record?.completed && earned(record, level)) count++;
    }
    return { unlocked: count >= total, progress: Math.min(count, total), total, hintPt, hintEn };
  };

/** In the order they are shown. */
export const SKINS: readonly SkinDef[] = [
  {
    id: 'aperture',
    namePt: 'Abertura',
    nameEn: 'Aperture',
    descPt: 'A mira original',
    descEn: 'The original reticle',
    defaultColor: '#F2F4F8',
    checkUnlock: always,
  },
  {
    id: 'diamond',
    namePt: 'Diamante',
    nameEn: 'Diamond',
    descPt: 'Prisma em contrarrotação',
    descEn: 'Counter-rotating prism',
    defaultColor: '#22D3EE',
    checkUnlock: chapterDone(1),
  },
  {
    id: 'iris',
    namePt: 'Íris',
    nameEn: 'Iris',
    descPt: 'Segue o movimento',
    descEn: 'Follows your movement',
    defaultColor: '#F43F5E',
    checkUnlock: chapterDone(2),
  },
  {
    id: 'matryoshka',
    namePt: 'Matryoshka',
    nameEn: 'Matryoshka',
    descPt: 'Molduras dentro de molduras',
    descEn: 'Frames inside frames',
    defaultColor: '#34D399',
    checkUnlock: chapterDone(3),
  },
  {
    id: 'vortex',
    namePt: 'Vórtice',
    nameEn: 'Vortex',
    descPt: 'Acelera contigo',
    descEn: 'Spins up with you',
    defaultColor: '#A855F7',
    checkUnlock: chapterDone(4),
  },
  {
    id: 'singularity',
    namePt: 'Singularidade',
    nameEn: 'Singularity',
    descPt: 'Um buraco negro em órbita',
    descEn: 'A black hole in orbit',
    defaultColor: '#F59E0B',
    checkUnlock: chapterDone(5),
  },
  {
    id: 'horizon',
    namePt: 'Horizonte',
    nameEn: 'Horizon',
    descPt: 'Rosa dos ventos',
    descEn: 'Compass star',
    defaultColor: '#EC4899',
    checkUnlock: chapterDone(6),
  },
  {
    id: 'speedster',
    namePt: 'Velocista',
    nameEn: 'Speedster',
    descPt: 'Aponta para onde vais',
    descEn: "Points where you're going",
    defaultColor: '#38BDF8',
    checkUnlock: medals(10, (r, l) => r.bestTime <= l.parTime, 'medalhas de tempo', 'time medals'),
  },
  {
    id: 'minimalist',
    namePt: 'Minimalista',
    nameEn: 'Minimalist',
    descPt: 'Só o essencial',
    descEn: 'Only the essentials',
    defaultColor: '#E6FBFF',
    checkUnlock: medals(10, (r, l) => r.bestActions <= l.parActions, 'medalhas de ações', 'action medals'),
  },
  {
    id: 'perfectionist',
    namePt: 'Perfeccionista',
    nameEn: 'Perfectionist',
    descPt: 'Coroa de oito pontas',
    descEn: 'Eight-point crown',
    defaultColor: '#FBBF24',
    checkUnlock: medals(5, (r) => r.bothPar === true, 'medalhas de ouro', 'gold medals'),
  },
];

/** hex is null for 'default': each skin then keeps its own colour. */
export const ACCENTS: { id: AccentId; hex: string | null; labelPt: string; labelEn: string }[] = [
  { id: 'default', hex: null, labelPt: 'Original', labelEn: 'Original' },
  { id: 'cyan', hex: '#22D3EE', labelPt: 'Ciano', labelEn: 'Cyan' },
  { id: 'gold', hex: '#FBBF24', labelPt: 'Dourado', labelEn: 'Gold' },
  { id: 'emerald', hex: '#34D399', labelPt: 'Esmeralda', labelEn: 'Emerald' },
  { id: 'rose', hex: '#F43F5E', labelPt: 'Rosa', labelEn: 'Rose' },
  { id: 'violet', hex: '#A855F7', labelPt: 'Violeta', labelEn: 'Violet' },
  { id: 'white', hex: '#F2F4F8', labelPt: 'Branco', labelEn: 'White' },
];

const STORAGE_KEY = 'parallax.skin.v1';

export function loadSkinSelection(): SkinSelection {
  let stored: Partial<Record<keyof SkinSelection, unknown>> | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    // Storage blocked or damaged: use the defaults.
  }
  return {
    skinId: SKINS.find((skin) => skin.id === stored?.skinId)?.id ?? 'aperture',
    accentId: ACCENTS.find((accent) => accent.id === stored?.accentId)?.id ?? 'default',
  };
}

export function saveSkinSelection(sel: SkinSelection): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ skinId: sel.skinId, accentId: sel.accentId }));
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
}

export function resolveSkinColor(sel: SkinSelection): string {
  return (
    ACCENTS.find((accent) => accent.id === sel.accentId)?.hex ??
    SKINS.find((skin) => skin.id === sel.skinId)?.defaultColor ??
    SKINS[0].defaultColor
  );
}
