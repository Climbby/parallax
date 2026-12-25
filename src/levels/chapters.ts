import { getLang, type Lang } from '../i18n';

export interface ChapterMeta {
  id: number;
  name: string;
  color: string;
  description: string;
}

/** Chapter that holds the Sandbox level; it is not part of the campaign. */
export const SANDBOX_CHAPTER = 7;

const PT: ChapterMeta[] = [
  { id: 1, name: 'FOCO', color: '#22D3EE', description: 'Movimento, Impulso & Cristal' },
  { id: 2, name: 'O OLHO', color: '#F43F5E', description: 'Furtividade de Campo de Visão' },
  { id: 3, name: 'MATRYOSHKA', color: '#10B981', description: 'Mundos dentro de Mundos' },
  { id: 4, name: 'DISTORÇÃO', color: '#A855F7', description: 'Âncoras & Campos Invertidos' },
  { id: 5, name: 'O NÚCLEO', color: '#F59E0B', description: 'A Singularidade' },
  { id: 6, name: 'HORIZONTE', color: '#EC4899', description: 'Sequências Finais & Desafios de Mestre' },
  { id: SANDBOX_CHAPTER, name: 'SANDBOX', color: '#94A3B8', description: 'Sandbox Livre' },
];

const EN_TEXT: Record<number, Pick<ChapterMeta, 'name' | 'description'>> = {
  1: { name: 'FOCUS', description: 'Movement, Momentum & Crystal' },
  2: { name: 'THE EYE', description: 'Field-of-View Stealth' },
  3: { name: 'MATRYOSHKA', description: 'Worlds Within Worlds' },
  4: { name: 'DISTORTION', description: 'Anchors & Inverted Fields' },
  5: { name: 'THE CORE', description: 'The Singularity' },
  6: { name: 'HORIZON', description: 'Final Sequences & Master Challenges' },
  [SANDBOX_CHAPTER]: { name: 'SANDBOX', description: 'Free Sandbox' },
};

const CHAPTERS: Record<Lang, ChapterMeta[]> = {
  pt: PT,
  en: PT.map((chapter) => ({ ...chapter, ...EN_TEXT[chapter.id] })),
};

/** In the current language. Cheap enough to call every frame. */
export const getChapters = (): ChapterMeta[] => CHAPTERS[getLang()];
