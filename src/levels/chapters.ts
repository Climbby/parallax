export interface ChapterMeta {
  id: number;
  name: string;
  color: string;
  description: string;
}

/** Chapter that holds the Sandbox level; it is not part of the campaign. */
export const SANDBOX_CHAPTER = 7;

export const CHAPTERS: ChapterMeta[] = [
  { id: 1, name: 'FOCO', color: '#22D3EE', description: 'Movimento, Impulso & Cristal' },
  { id: 2, name: 'O OLHO', color: '#F43F5E', description: 'Furtividade de Campo de Visão' },
  { id: 3, name: 'MATRYOSHKA', color: '#10B981', description: 'Mundos dentro de Mundos' },
  { id: 4, name: 'DISTORÇÃO', color: '#A855F7', description: 'Âncoras & Campos Invertidos' },
  { id: 5, name: 'O NÚCLEO', color: '#F59E0B', description: 'A Singularidade' },
  { id: 6, name: 'HORIZONTE', color: '#EC4899', description: 'Sequências Finais & Desafios de Mestre' },
  { id: SANDBOX_CHAPTER, name: 'SANDBOX', color: '#94A3B8', description: 'Sandbox Livre' },
];
