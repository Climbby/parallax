import type { LevelDef, Vec2 } from '../types';
import { SANDBOX_CHAPTER } from './chapters';

/*
  Level geometry rules used below (player world radius = 14 / zoom):
  - A gap of G world units lets the player through once zoom > 28 / G.
  - An eye offset by D from the player is off-screen once zoom > halfViewportHeight / D.
    Offsets are 220+ (170 in 2-3), so zoom 3.3 (4.3 in 2-3) hides every eye at 2560x1440.
    Sideways it is halfViewportWidth / D: 3.3 in the shafts of 2-4 and 6-2, 3.9 in 2-5.
  - Portal radii exceed 14 / targetZoomMin, so the whole player fits inside.
  - Pars leave a margin over a solver that plays with the default tuning at 1280x720, where
    each tap moves you least: about 1.7x its taps, or 2.2x where eyes are the main threat.
*/

type WallDef = LevelDef['walls'][number];
type SwitchDef = NonNullable<LevelDef['switches']>[number];
type Side = 'top' | 'right' | 'bottom' | 'left';

/** Thickness of the outer walls. */
const T = 40;

const solid = (id: string, x: number, y: number, w: number, h: number): WallDef => ({
  id,
  x,
  y,
  w,
  h,
  kind: 'solid',
});

const crystal = (id: string, x: number, y: number, w: number, h: number, shatterSpeed: number): WallDef => ({
  id,
  x,
  y,
  w,
  h,
  kind: 'crystal',
  shatterSpeed,
});

const door = (id: string, x: number, y: number, w: number, h: number, lockId: string): WallDef => ({
  id,
  x,
  y,
  w,
  h,
  kind: 'door',
  lockId,
});

/** Outer walls around the interior x, y, w, h. Sides in `skip` are supplied by a micro-lock. */
function room(x: number, y: number, w: number, h: number, skip: Side[] = []): WallDef[] {
  const sides: Record<Side, WallDef> = {
    top: solid('outer-top', x - T, y - T, w + 2 * T, T),
    bottom: solid('outer-bottom', x - T, y + h, w + 2 * T, T),
    left: solid('outer-left', x - T, y, T, h),
    right: solid('outer-right', x + w, y, T, h),
  };
  return (Object.keys(sides) as Side[]).filter((side) => !skip.includes(side)).map((side) => sides[side]);
}

/** Vertical wall from y0 to y1 with one opening of `gap` centred on gapY. */
function slit(id: string, x: number, w: number, y0: number, y1: number, gapY: number, gap: number): WallDef[] {
  return [
    solid(`${id}-a`, x, y0, w, gapY - gap / 2 - y0),
    solid(`${id}-b`, x, gapY + gap / 2, w, y1 - gapY - gap / 2),
  ];
}

/**
 * Horizontal wall with a micro-chamber cut into the face that touches the room.
 * At scale 1 the recess is 12x12: a lid with a 3-unit mouth (zoom > 9.4), a baffle
 * with a 4-unit passage (zoom > 7), then the switch in the far corner.
 */
function lockWall(
  id: string,
  lockId: string,
  wall: { x: number; y: number; w: number; h: number },
  recessX: number,
  /** Where the room is, seen from the wall. */
  opensTo: 'up' | 'down',
  scale = 1,
): { walls: WallDef[]; switch: SwitchDef } {
  const size = 12 * scale;
  // v is depth measured from the face that touches the room.
  const yOf = (v: number, h: number): number =>
    opensTo === 'up' ? wall.y + v * scale : wall.y + wall.h - (v + h) * scale;
  const part = (name: string, u: number, v: number, w: number, h: number): WallDef =>
    solid(`${id}-${name}`, recessX + u * scale, yOf(v, h), w * scale, h * scale);

  return {
    walls: [
      solid(`${id}-before`, wall.x, wall.y, recessX - wall.x, wall.h),
      solid(`${id}-after`, recessX + size, wall.y, wall.x + wall.w - recessX - size, wall.h),
      part('back', 0, 12, 12, wall.h / scale - 12),
      part('lid-a', 0, 0, 4.5, 2),
      part('lid-b', 7.5, 0, 4.5, 2),
      part('baffle', 0, 5, 8, 1),
    ],
    switch: {
      id: `${id}-switch`,
      x: recessX + 2.5 * scale,
      y: yOf(9.2, 0),
      radius: 1.2 * scale,
      lockId,
      minZoomHint: 12 / scale,
    },
  };
}

/** Horizontal wall from x0 to x1 with one opening of `gap` centred on gapX. */
function floorSlit(id: string, y: number, h: number, x0: number, x1: number, gapX: number, gap: number): WallDef[] {
  return [
    solid(`${id}-a`, x0, y, gapX - gap / 2 - x0, h),
    solid(`${id}-b`, gapX + gap / 2, y, x1 - gapX - gap / 2, h),
  ];
}

/**
 * One constellation per chapter: where it sits on the map, then its five levels.
 * The trail runs left to right through chapters 1-3 and back through 4-6.
 * Neighbours stay 240+ units apart, since the closest pair sets the node size.
 */
const CONSTELLATIONS: { origin: Vec2; nodes: [number, number][] }[] = [
  { origin: { x: -1295, y: -455 }, nodes: [[0, 200], [160, 20], [320, 200], [480, 20], [640, 200]] },
  { origin: { x: -345, y: -455 }, nodes: [[0, 100], [130, 302], [372, 350], [560, 198], [690, -5]] },
  { origin: { x: 605, y: -455 }, nodes: [[0, 0], [240, 40], [150, 265], [395, 290], [560, 110]] },
  { origin: { x: 605, y: 185 }, nodes: [[640, 60], [430, 190], [240, 30], [150, 270], [0, 80]] },
  { origin: { x: -345, y: 185 }, nodes: [[700, 150], [470, 20], [500, 290], [250, 270], [90, 90]] },
  { origin: { x: -1295, y: 185 }, nodes: [[640, 270], [410, 190], [200, 310], [0, 170], [170, 0]] },
];

function nodePos(chapter: number, indexInChapter: number): Vec2 {
  const { origin, nodes } = CONSTELLATIONS[chapter - 1];
  const [x, y] = nodes[indexInChapter - 1];
  return { x: origin.x + x, y: origin.y + y };
}

// Chapter 3 locks
const fechadura = lockWall('lock', 'a', { x: -T, y: 400, w: 900 + 2 * T, h: T }, 300, 'up');
const duplaA = lockWall('lock-a', 'a', { x: -T, y: 400, w: 1300 + 2 * T, h: T }, 240, 'up');
const duplaB = lockWall('lock-b', 'b', { x: -T, y: -T, w: 1300 + 2 * T, h: T }, 700, 'down');
// A quarter-scale lock in the floor of the small room inside the block.
const microcosmo = lockWall('inner-lock', 'dentro', { x: 380, y: 218, w: 60, h: 62 }, 396, 'up', 0.25);
// One door, two halves of the key at different scales.
const metadeA = lockWall('lock-a', 'a', { x: -T, y: 400, w: 1100 + 2 * T, h: T }, 220, 'up');
const metadeB = lockWall('lock-b', 'a', { x: -T, y: -T, w: 1100 + 2 * T, h: T }, 520, 'down', 0.5);
// Three keys, each half the size of the previous one.
const abismoA = lockWall('lock-a', 'a', { x: -T, y: 360, w: 840 + T, h: T }, 200, 'up');
const abismoB = lockWall('lock-b', 'b', { x: -T, y: -T, w: 1500 + 2 * T, h: T }, 600, 'down', 0.5);
const abismoC = lockWall('lock-c', 'c', { x: 840, y: 360, w: 660 + T, h: T }, 1000, 'up', 0.25);
// Chapter 5 and sandbox locks
const guardioes = lockWall('lock', 'a', { x: -T, y: 120, w: 1900 + 2 * T, h: T }, 800, 'up');
const singularidade = lockWall('lock', 'a', { x: 1300, y: 260, w: 900, h: 140 }, 1750, 'up');
const reatorA = lockWall('lock-a', 'nucleo', { x: -T, y: 400, w: 740, h: T }, 180, 'up');
const reatorB = lockWall('lock-b', 'nucleo', { x: -T, y: -T, w: 1520 + 2 * T, h: T }, 1300, 'down', 0.5);
// Chapter 6 locks: each one opens the way to the next, at 1, 1/4 and 1/8 scale.
const bonecaA = lockWall('lock-a', 'um', { x: -T, y: 400, w: 1200 + 2 * T, h: T }, 240, 'up');
const bonecaB = lockWall('lock-b', 'dois', { x: 500, y: 230, w: 120, h: 70 }, 530, 'up', 0.25);
const bonecaC = lockWall('lock-c', 'tres', { x: 500, y: 100, w: 120, h: 70 }, 596, 'down', 0.125);
const horizonteA = lockWall('lock-a', 'a', { x: 1400, y: 260, w: 900, h: 140 }, 1620, 'up');
const horizonteB = lockWall('lock-b', 'a', { x: 1400, y: 0, w: 900, h: 140 }, 1980, 'down', 0.5);
const livre = lockWall('lock', 'a', { x: -T, y: -T, w: 4000 + 2 * T, h: T }, 1900, 'down');

export const LEVELS: LevelDef[] = [
  // ---------------------------------------------------------------- 1. FOCO
  {
    id: '1-1',
    chapter: 1,
    indexInChapter: 1,
    name: 'Primeiro Passo',
    subtitle: 'O zoom é o teu passo',
    start: { x: 160, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 5,
    parActions: 8,
    parTime: 7,
    walls: room(0, 0, 1000, 400),
    portal: { x: 820, y: 200, radius: 60, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 330, y: 70, text: 'CLIQUE ESQ / SCROLL ↑  PUXAR', size: 20 },
      { x: 330, y: 330, text: 'CLIQUE DIR / SCROLL ↓  EMPURRAR', size: 20 },
      { x: 820, y: 100, text: 'ALINHA O ZOOM NO PORTAL', size: 18 },
    ],
    overworldPos: nodePos(1, 1),
  },
  {
    id: '1-2',
    chapter: 1,
    indexInChapter: 2,
    name: 'Fenda',
    subtitle: 'Perto, és mais pequeno',
    start: { x: 160, y: 210, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 10,
    parActions: 13,
    parTime: 10,
    // Gap 12: zoom > 2.4.
    walls: [...room(0, 0, 1100, 420), ...slit('fenda', 520, 40, 0, 420, 210, 12)],
    portal: { x: 880, y: 210, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 300, y: 80, text: 'APROXIMA PARA CABER', size: 20 },
      { x: 880, y: 110, text: 'AFASTA PARA ALINHAR', size: 18 },
    ],
    overworldPos: nodePos(1, 2),
  },
  {
    id: '1-3',
    chapter: 1,
    indexInChapter: 3,
    name: 'Estilhaço',
    subtitle: 'O cristal só cede à velocidade',
    start: { x: 140, y: 170, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 5,
    parActions: 10,
    parTime: 8,
    walls: [
      ...room(0, 0, 1460, 340),
      crystal('cristal-1', 600, 0, 24, 340, 700),
      crystal('cristal-2', 1040, 0, 24, 340, 1000),
    ],
    portal: { x: 1290, y: 170, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 330, y: 60, text: 'CURSOR LONGE = MAIS VELOCIDADE', size: 18 },
      { x: 830, y: 60, text: 'MAIS DEPRESSA', size: 18 },
    ],
    overworldPos: nodePos(1, 3),
  },
  {
    id: '1-4',
    chapter: 1,
    indexInChapter: 4,
    name: 'Descida',
    subtitle: 'Cair também é avançar',
    start: { x: 120, y: 130, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 8,
    parActions: 14,
    parTime: 11,
    walls: [
      ...room(0, 0, 700, 1080),
      solid('degrau-1', 0, 270, 500, 30),
      solid('degrau-2', 200, 540, 500, 30),
      crystal('cristal-1', 0, 810, 700, 24, 550),
    ],
    portal: { x: 520, y: 960, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 330, y: 60, text: 'CONTORNA AS PAREDES', size: 18 },
      { x: 350, y: 640, text: 'GANHA BALANÇO ↓', size: 18 },
    ],
    overworldPos: nodePos(1, 4),
  },
  {
    id: '1-5',
    chapter: 1,
    indexInChapter: 5,
    name: 'Catapulta',
    subtitle: 'A fisga duplica o próximo impulso',
    start: { x: 100, y: 180, zoom: 1 },
    // Limits how fast a tap can be without a ring; the rings make both crystals easier to break.
    minZoom: 0.8,
    maxZoom: 10,
    parActions: 26,
    parTime: 18,
    // Gap 10: zoom > 2.8.
    walls: [
      ...room(0, 0, 2000, 360),
      crystal('cristal-1', 600, 0, 24, 360, 2000),
      ...slit('fenda', 940, 40, 0, 360, 180, 10),
      crystal('cristal-2', 1560, 0, 24, 360, 2800),
    ],
    slingshots: [
      { id: 'fisga-1', x: 360, y: 180, radius: 45, boostMultiplier: 2 },
      { id: 'fisga-2', x: 1300, y: 180, radius: 45, boostMultiplier: 2 },
    ],
    portal: { x: 1800, y: 180, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 360, y: 80, text: 'PASSA NA FISGA', size: 18 },
      { x: 1300, y: 80, text: 'CARREGA E DISPARA', size: 18 },
    ],
    overworldPos: nodePos(1, 5),
  },

  // ---------------------------------------------------------------- 2. O OLHO
  {
    id: '2-1',
    chapter: 2,
    indexInChapter: 1,
    name: 'Ponto Cego',
    subtitle: 'Se está no ecrã, também te vê',
    start: { x: 80, y: 50, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 14,
    parActions: 34,
    parTime: 23,
    walls: room(0, 0, 1260, 100),
    sentinels: [{ id: 'olho-1', x: 520, y: -200, radius: 30, chargeTime: 2.2 }],
    portal: { x: 1170, y: 50, radius: 20, targetZoomMin: 2.5, targetZoomMax: 5.5 },
    hints: [
      { x: 130, y: 22, text: 'SE O VÊS, ELE VÊ-TE', size: 7, minZoom: 1.5 },
      { x: 300, y: 22, text: 'FICA PERTO PARA O TIRAR DO ECRÃ', size: 7, minZoom: 1.5 },
    ],
    overworldPos: nodePos(2, 1),
  },
  {
    id: '2-2',
    chapter: 2,
    indexInChapter: 2,
    name: 'Corredor Vigiado',
    subtitle: 'Três olhos, um corredor',
    start: { x: 80, y: 40, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 16,
    parActions: 57,
    parTime: 37,
    // Gap 16: zoom > 1.75, well below the zoom that hides the eyes.
    walls: [
      ...room(0, 0, 2000, 80),
      ...slit('passo-1', 450, 20, 0, 80, 20, 16),
      ...slit('passo-2', 900, 20, 0, 80, 60, 16),
      ...slit('passo-3', 1350, 20, 0, 80, 20, 16),
    ],
    sentinels: [
      { id: 'olho-1', x: 460, y: 300, radius: 30, chargeTime: 2 },
      { id: 'olho-2', x: 910, y: -220, radius: 30, chargeTime: 2 },
      { id: 'olho-3', x: 1360, y: 300, radius: 30, chargeTime: 2 },
    ],
    portal: { x: 1910, y: 40, radius: 18, targetZoomMin: 2.5, targetZoomMax: 5 },
    overworldPos: nodePos(2, 2),
  },
  {
    id: '2-3',
    chapter: 2,
    indexInChapter: 3,
    name: 'Emboscada',
    subtitle: 'Expõe-te só o tempo do golpe',
    start: { x: 100, y: 60, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 14,
    parActions: 44,
    parTime: 29,
    walls: [...room(0, 0, 1500, 120), crystal('cristal-1', 740, 0, 20, 120, 420)],
    sentinels: [{ id: 'olho-1', x: 750, y: -110, radius: 28, chargeTime: 2.8 }],
    portal: { x: 1410, y: 60, radius: 20, targetZoomMin: 2.5, targetZoomMax: 5.5 },
    hints: [{ x: 440, y: 24, text: 'AFASTA, PARTE, ESCONDE-TE', size: 8, minZoom: 1.2 }],
    overworldPos: nodePos(2, 3),
  },
  {
    id: '2-4',
    chapter: 2,
    indexInChapter: 4,
    name: 'Vertigem',
    subtitle: 'Dois olhos, sempre a cair',
    start: { x: 50, y: 50, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 14,
    parActions: 31,
    parTime: 21,
    // The eyes watch from the sides, so it is the screen's width that gives you away.
    walls: [
      ...room(0, 0, 100, 620),
      ...floorSlit('passo-1', 210, 16, 0, 100, 25, 16),
      ...floorSlit('passo-2', 400, 16, 0, 100, 75, 16),
    ],
    sentinels: [
      { id: 'olho-1', x: -400, y: 200, radius: 30, chargeTime: 1.8 },
      { id: 'olho-2', x: 500, y: 430, radius: 30, chargeTime: 1.8 },
    ],
    portal: { x: 50, y: 560, radius: 20, targetZoomMin: 3.5, targetZoomMax: 6 },
    hints: [
      { x: 50, y: 16, text: 'AGORA OLHAM DE LADO', size: 6, minZoom: 1.5 },
    ],
    overworldPos: nodePos(2, 4),
  },
  {
    id: '2-5',
    chapter: 2,
    indexInChapter: 5,
    name: 'A Ronda',
    subtitle: 'Dá a volta sem cruzar o olhar',
    start: { x: 50, y: 45, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 14,
    parActions: 69,
    parTime: 44,
    // One corridor, 90 wide, around the cage that holds the eye.
    walls: [
      ...room(0, 0, 760, 500),
      solid('jaula-topo', 90, 90, 580, 60),
      solid('jaula-base', 90, 350, 580, 60),
      solid('jaula-esquerda', 0, 150, 150, 200),
      solid('jaula-direita', 610, 150, 60, 200),
      crystal('cristal-1', 670, 240, 90, 16, 320),
      ...slit('passo-1', 380, 16, 410, 500, 480, 14),
    ],
    sentinels: [{ id: 'olho-1', x: 380, y: 250, radius: 34, chargeTime: 2 }],
    portal: { x: 50, y: 455, radius: 18, targetZoomMin: 4, targetZoomMax: 7 },
    hints: [
      { x: 200, y: 16, text: 'ELE ESTÁ NO CENTRO DE TUDO', size: 6, minZoom: 1.5 },
    ],
    overworldPos: nodePos(2, 5),
  },

  // ---------------------------------------------------------------- 3. MATRYOSHKA
  {
    id: '3-1',
    chapter: 3,
    indexInChapter: 1,
    name: 'A Fechadura',
    subtitle: 'A chave está dentro da parede',
    start: { x: 140, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 60,
    parActions: 38,
    parTime: 25,
    walls: [...room(0, 0, 900, 400, ['bottom']), ...fechadura.walls, door('porta-a', 580, 0, 30, 400, 'a')],
    switches: [fechadura.switch],
    portal: { x: 760, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 306, y: 340, text: 'HÁ UM MUNDO AQUI ↓', size: 18, maxZoom: 5 },
      { x: 306, y: 397.5, text: 'ENTRA', size: 1.4, minZoom: 7 },
    ],
    overworldPos: nodePos(3, 1),
  },
  {
    id: '3-2',
    chapter: 3,
    indexInChapter: 2,
    name: 'Dupla Chave',
    subtitle: 'Uma em baixo, outra em cima',
    start: { x: 120, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 60,
    parActions: 80,
    parTime: 50,
    walls: [
      ...room(0, 0, 1300, 400, ['top', 'bottom']),
      ...duplaA.walls,
      ...duplaB.walls,
      door('porta-a', 460, 0, 30, 400, 'a'),
      door('porta-b', 900, 0, 30, 400, 'b'),
    ],
    switches: [duplaA.switch, duplaB.switch],
    portal: { x: 1130, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 246, y: 350, text: '↓', size: 22, maxZoom: 5 },
      { x: 706, y: 50, text: '↑', size: 22, maxZoom: 5 },
    ],
    overworldPos: nodePos(3, 2),
  },
  {
    id: '3-3',
    chapter: 3,
    indexInChapter: 3,
    name: 'Microcosmo',
    subtitle: 'Uma fechadura dentro da fechadura',
    start: { x: 140, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 160,
    parActions: 62,
    parTime: 40,
    walls: [
      ...room(0, 0, 1000, 400),
      // Block 380..440 x 120..280 holding a 48x24 room (386..434 x 194..218).
      solid('bloco-topo', 380, 120, 60, 74),
      solid('bloco-direita', 434, 194, 6, 24),
      ...slit('bloco-boca', 380, 6, 194, 218, 206, 6),
      ...microcosmo.walls,
      door('porta-dentro', 414, 194, 2, 24, 'dentro'),
      door('porta-fora', 660, 0, 30, 400, 'fora'),
    ],
    switches: [
      microcosmo.switch,
      { id: 'inner-switch', x: 426, y: 206, radius: 2, lockId: 'fora', minZoomHint: 6 },
    ],
    portal: { x: 850, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 330, y: 206, text: '→', size: 22, maxZoom: 5 },
      { x: 397.5, y: 216.8, text: '↓', size: 0.9, minZoom: 14 },
    ],
    overworldPos: nodePos(3, 3),
  },
  {
    id: '3-4',
    chapter: 3,
    indexInChapter: 4,
    name: 'Chave Partida',
    subtitle: 'Duas metades, uma só porta',
    start: { x: 120, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 100,
    parActions: 91,
    parTime: 57,
    walls: [
      ...room(0, 0, 1100, 400, ['top', 'bottom']),
      ...metadeA.walls,
      ...metadeB.walls,
      door('porta-a', 760, 0, 30, 400, 'a'),
    ],
    switches: [metadeA.switch, metadeB.switch],
    portal: { x: 940, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 226, y: 350, text: '↓', size: 22, maxZoom: 5 },
      { x: 523, y: 50, text: '↑', size: 22, maxZoom: 5 },
    ],
    overworldPos: nodePos(3, 4),
  },
  {
    id: '3-5',
    chapter: 3,
    indexInChapter: 5,
    name: 'Abismo',
    subtitle: 'Cada chave é mais funda que a anterior',
    start: { x: 100, y: 180, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 200,
    parActions: 138,
    parTime: 85,
    // Mouths of 3, 1.5 and 0.75 units: zoom > 9.4, 18.7 and 37.4.
    walls: [
      ...room(0, 0, 1500, 360, ['top', 'bottom']),
      ...abismoA.walls,
      ...abismoB.walls,
      ...abismoC.walls,
      door('porta-a', 420, 0, 30, 360, 'a'),
      door('porta-b', 820, 0, 30, 360, 'b'),
      door('porta-c', 1180, 0, 30, 360, 'c'),
    ],
    switches: [abismoA.switch, abismoB.switch, abismoC.switch],
    portal: { x: 1350, y: 180, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 206, y: 310, text: '↓', size: 22, maxZoom: 5 },
      { x: 603, y: 50, text: '↑', size: 22, maxZoom: 5 },
      { x: 1001.5, y: 310, text: '↓', size: 22, maxZoom: 5 },
      { x: 1001.5, y: 358, text: 'MAIS FUNDO', size: 0.8, minZoom: 12 },
    ],
    overworldPos: nodePos(3, 5),
  },

  // ---------------------------------------------------------------- 4. DISTORÇÃO
  {
    id: '4-1',
    chapter: 4,
    indexInChapter: 1,
    name: 'Órbita',
    subtitle: 'As âncoras puxam o cursor',
    start: { x: 120, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 20,
    parActions: 37,
    parTime: 25,
    // Gap 10: zoom > 2.8. Each pin sits just past its gap, so zooming on it threads the wall.
    walls: [
      ...room(0, 0, 1300, 400),
      ...slit('anel-1', 340, 20, 0, 400, 100, 10),
      ...slit('anel-2', 640, 20, 0, 400, 300, 10),
      ...slit('anel-3', 940, 20, 0, 400, 100, 10),
    ],
    anchors: [
      { id: 'ancora-1', x: 372, y: 100, radius: 6, pullRadius: 40 },
      { id: 'ancora-2', x: 672, y: 300, radius: 6, pullRadius: 40 },
      { id: 'ancora-3', x: 972, y: 100, radius: 6, pullRadius: 40 },
    ],
    portal: { x: 1150, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [{ x: 170, y: 60, text: 'APONTA À ÂNCORA', size: 18 }],
    overworldPos: nodePos(4, 1),
  },
  {
    id: '4-2',
    chapter: 4,
    indexInChapter: 2,
    name: 'Espelho',
    subtitle: 'Aqui, puxar é empurrar',
    start: { x: 130, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 12,
    parActions: 16,
    parTime: 12,
    walls: [...room(0, 0, 1400, 400), ...slit('espelho', 600, 30, 0, 400, 200, 14)],
    zones: [
      { id: 'invertida-1', x: 380, y: 0, w: 440, h: 400, kind: 'inverted' },
      { id: 'invertida-2', x: 1080, y: 0, w: 320, h: 400, kind: 'inverted' },
    ],
    portal: { x: 1240, y: 200, radius: 60, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [{ x: 490, y: 70, text: 'TUDO AO CONTRÁRIO', size: 18 }],
    overworldPos: nodePos(4, 2),
  },
  {
    id: '4-3',
    chapter: 4,
    indexInChapter: 3,
    name: 'Pêndulo',
    subtitle: 'Balança, carrega, parte',
    start: { x: 120, y: 90, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 12,
    parActions: 16,
    parTime: 12,
    walls: [
      ...room(0, 0, 1640, 420),
      solid('pendulo-1', 340, 0, 30, 280),
      solid('pendulo-2', 640, 140, 30, 280),
      crystal('cristal-1', 1200, 0, 24, 420, 1400),
    ],
    anchors: [
      { id: 'ancora-1', x: 355, y: 350, radius: 8, pullRadius: 60 },
      { id: 'ancora-2', x: 655, y: 70, radius: 8, pullRadius: 60 },
    ],
    zones: [{ id: 'invertida-1', x: 370, y: 0, w: 270, h: 420, kind: 'inverted' }],
    slingshots: [{ id: 'fisga-1', x: 900, y: 210, radius: 45, boostMultiplier: 2 }],
    portal: { x: 1460, y: 210, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [{ x: 900, y: 110, text: 'CARREGA AQUI', size: 18 }],
    overworldPos: nodePos(4, 3),
  },
  {
    id: '4-4',
    chapter: 4,
    indexInChapter: 4,
    name: 'Quadrantes',
    subtitle: 'Metade do mapa está do avesso',
    start: { x: 110, y: 170, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 20,
    parActions: 38,
    parTime: 25,
    // Four rooms, clockwise. Gap 10: zoom > 2.8. The right-hand rooms are inverted.
    walls: [
      ...room(0, 0, 1000, 700),
      ...slit('norte', 490, 20, 0, 340, 90, 10),
      ...floorSlit('meio', 340, 20, 0, 1000, 880, 10),
      ...slit('sul', 490, 20, 360, 700, 610, 10),
    ],
    anchors: [
      { id: 'ancora-1', x: 522, y: 90, radius: 6, pullRadius: 40 },
      { id: 'ancora-2', x: 880, y: 372, radius: 6, pullRadius: 40 },
      { id: 'ancora-3', x: 478, y: 610, radius: 6, pullRadius: 40 },
    ],
    zones: [{ id: 'invertida-1', x: 500, y: 0, w: 500, h: 700, kind: 'inverted' }],
    portal: { x: 160, y: 530, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 750, y: 180, text: 'DO AVESSO', size: 20 },
      { x: 200, y: 60, text: 'SEGUE AS ÂNCORAS', size: 18 },
    ],
    overworldPos: nodePos(4, 4),
  },
  {
    id: '4-5',
    chapter: 4,
    indexInChapter: 5,
    name: 'Vórtice',
    subtitle: 'Cada volta aperta o cerco',
    start: { x: 90, y: 90, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 12,
    parActions: 31,
    parTime: 21,
    // A spiral corridor, 180 wide, that ends in the chamber at its centre.
    walls: [
      ...room(0, 0, 900, 900),
      solid('volta-1', 0, 180, 720, 20),
      solid('volta-2', 700, 200, 20, 520),
      solid('volta-3', 180, 700, 520, 20),
      solid('volta-4', 180, 380, 20, 320),
      solid('volta-5', 200, 380, 320, 20),
      crystal('cristal-1', 480, 400, 20, 300, 1600),
    ],
    anchors: [
      { id: 'ancora-1', x: 810, y: 90, radius: 8, pullRadius: 60 },
      { id: 'ancora-2', x: 810, y: 810, radius: 8, pullRadius: 60 },
      { id: 'ancora-3', x: 90, y: 810, radius: 8, pullRadius: 60 },
      { id: 'ancora-4', x: 90, y: 290, radius: 8, pullRadius: 60 },
    ],
    zones: [
      { id: 'invertida-1', x: 720, y: 200, w: 180, h: 520, kind: 'inverted' },
      { id: 'invertida-2', x: 0, y: 380, w: 180, h: 340, kind: 'inverted' },
    ],
    slingshots: [{ id: 'fisga-1', x: 610, y: 560, radius: 40, boostMultiplier: 2 }],
    portal: { x: 320, y: 550, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    overworldPos: nodePos(4, 5),
  },

  // ---------------------------------------------------------------- 5. O NÚCLEO
  {
    id: '5-1',
    chapter: 5,
    indexInChapter: 1,
    name: 'Colapso',
    subtitle: 'Cada sala cabe na anterior',
    start: { x: 120, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 50,
    parActions: 20,
    parTime: 14,
    // Rooms 640 > 200 > 80 > 30 wide; gaps 20, 8 and 3 need zoom 1.4, 3.5 and 9.4.
    walls: [
      ...room(0, 0, 1012, 400),
      crystal('cristal-1', 400, 0, 24, 400, 320),
      ...slit('colapso-1', 640, 40, 0, 400, 200, 20),
      solid('sala-2-topo', 680, 0, 200, 120),
      solid('sala-2-base', 680, 280, 200, 120),
      ...slit('colapso-2', 880, 16, 0, 400, 200, 8),
      solid('sala-3-topo', 896, 0, 80, 170),
      solid('sala-3-base', 896, 230, 80, 170),
      ...slit('colapso-3', 976, 6, 0, 400, 200, 3),
      solid('sala-4-topo', 982, 0, 30, 188),
      solid('sala-4-base', 982, 212, 30, 188),
    ],
    zones: [{ id: 'nevoa-1', x: 680, y: 0, w: 332, h: 400, kind: 'macro_fog', fogMaxZoom: 2 }],
    portal: { x: 1000, y: 200, radius: 3.5, targetZoomMin: 12, targetZoomMax: 24 },
    overworldPos: nodePos(5, 1),
  },
  {
    id: '5-2',
    chapter: 5,
    indexInChapter: 2,
    name: 'Guardiões',
    subtitle: 'A chave está entre os dois olhos',
    start: { x: 80, y: 60, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 60,
    parActions: 62,
    parTime: 40,
    walls: [
      ...room(0, 0, 1900, 120, ['bottom']),
      ...guardioes.walls,
      door('porta-a', 1180, 0, 24, 120, 'a'),
      crystal('cristal-1', 1500, 0, 20, 120, 320),
    ],
    sentinels: [
      { id: 'olho-1', x: 500, y: -220, radius: 32, chargeTime: 2.4 },
      { id: 'olho-2', x: 1100, y: 340, radius: 32, chargeTime: 2.4 },
    ],
    switches: [guardioes.switch],
    portal: { x: 1810, y: 60, radius: 20, targetZoomMin: 2.5, targetZoomMax: 5 },
    hints: [{ x: 806, y: 100, text: '↓', size: 12, minZoom: 1.2, maxZoom: 9 }],
    overworldPos: nodePos(5, 2),
  },
  {
    id: '5-3',
    chapter: 5,
    indexInChapter: 3,
    name: 'A Singularidade',
    subtitle: 'Tudo o que aprendeste, num ponto',
    start: { x: 80, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 60,
    parActions: 75,
    parTime: 47,
    walls: [
      ...room(0, 0, 2452, 400),
      crystal('cristal-1', 520, 0, 24, 400, 450),
      ...slit('espelho', 860, 30, 0, 400, 200, 12),
      // Watched corridor, 120 tall, with the lock in its floor.
      solid('corredor-topo', 1300, 0, 900, 140),
      ...singularidade.walls,
      door('porta-a', 2140, 140, 24, 120, 'a'),
      // Last room and the point itself. Gap 4: zoom > 7.
      ...slit('nucleo', 2400, 12, 0, 400, 200, 4),
      solid('nucleo-topo', 2412, 0, 40, 184),
      solid('nucleo-base', 2412, 216, 40, 184),
    ],
    slingshots: [{ id: 'fisga-1', x: 220, y: 200, radius: 45, boostMultiplier: 2 }],
    anchors: [{ id: 'ancora-1', x: 906, y: 200, radius: 6, pullRadius: 40 }],
    zones: [{ id: 'invertida-1', x: 660, y: 0, w: 440, h: 400, kind: 'inverted' }],
    sentinels: [{ id: 'olho-1', x: 1750, y: -80, radius: 34, chargeTime: 2.4 }],
    switches: [singularidade.switch],
    portal: { x: 2434, y: 200, radius: 5, targetZoomMin: 8, targetZoomMax: 16 },
    hints: [{ x: 1756, y: 244, text: '↓', size: 10, minZoom: 1.2, maxZoom: 9 }],
    overworldPos: nodePos(5, 3),
  },
  {
    id: '5-4',
    chapter: 5,
    indexInChapter: 4,
    name: 'Big Bang',
    subtitle: 'De um ponto até ao infinito',
    start: { x: 8, y: 200, zoom: 24 },
    minZoom: 0.5,
    maxZoom: 50,
    parActions: 29,
    parTime: 20,
    // Colapso in reverse. Gaps 2, 6 and 20 need zoom > 14, 4.7 and 1.4: leave before you grow.
    walls: [
      ...room(0, 0, 1500, 400),
      solid('ponto-topo', 0, 0, 20, 188),
      solid('ponto-base', 0, 212, 20, 188),
      ...slit('expansao-1', 20, 4, 0, 400, 206, 2),
      solid('sala-2-topo', 24, 0, 60, 170),
      solid('sala-2-base', 24, 230, 60, 170),
      ...slit('expansao-2', 84, 8, 0, 400, 184, 6),
      solid('sala-3-topo', 92, 0, 200, 120),
      solid('sala-3-base', 92, 280, 200, 120),
      ...slit('expansao-3', 292, 16, 0, 400, 240, 20),
      crystal('cristal-1', 980, 0, 24, 400, 2000),
    ],
    zones: [{ id: 'invertida-1', x: 308, y: 0, w: 300, h: 400, kind: 'inverted' }],
    slingshots: [{ id: 'fisga-1', x: 760, y: 200, radius: 45, boostMultiplier: 2 }],
    portal: { x: 1290, y: 200, radius: 60, targetZoomMin: 0.7, targetZoomMax: 1.3 },
    hints: [
      { x: 10, y: 191.5, text: 'CRESCE', size: 1.5, minZoom: 8 },
      { x: 458, y: 70, text: 'DO AVESSO', size: 18 },
    ],
    overworldPos: nodePos(5, 4),
  },
  {
    id: '5-5',
    chapter: 5,
    indexInChapter: 5,
    name: 'Reator',
    subtitle: 'Duas metades acordam o núcleo',
    start: { x: 760, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 100,
    parActions: 131,
    parTime: 81,
    // A hub with one half of the key in each wing; the door in its floor leads down to the core.
    walls: [
      ...room(0, 0, 1520, 400, ['top', 'bottom']),
      ...reatorA.walls,
      ...reatorB.walls,
      solid('chao-direita', 820, 400, 740, T),
      crystal('cristal-1', 500, 0, 24, 400, 900),
      ...slit('ala', 1000, 24, 0, 400, 200, 12),
      door('porta-nucleo', 700, 400, 120, T, 'nucleo'),
      // Core. Gaps 8 and 3: zoom > 3.5 and 9.4.
      solid('poco-esquerda', 660, 440, 40, 180),
      solid('poco-direita', 820, 440, 40, 180),
      ...floorSlit('nucleo-1', 620, 16, 660, 860, 760, 8),
      solid('nucleo-2-esquerda', 660, 636, 70, 60),
      solid('nucleo-2-direita', 790, 636, 70, 60),
      ...floorSlit('nucleo-2', 696, 6, 660, 860, 760, 3),
      solid('nucleo-3-esquerda', 660, 702, 85, 30),
      solid('nucleo-3-direita', 775, 702, 85, 30),
      solid('nucleo-fundo', 660, 732, 200, T),
    ],
    zones: [
      { id: 'invertida-1', x: 1024, y: 0, w: 496, h: 400, kind: 'inverted' },
      { id: 'nevoa-1', x: 700, y: 440, w: 120, h: 292, kind: 'macro_fog', fogMaxZoom: 2 },
    ],
    switches: [reatorA.switch, reatorB.switch],
    portal: { x: 760, y: 720, radius: 3.5, targetZoomMin: 12, targetZoomMax: 24 },
    hints: [
      { x: 600, y: 60, text: '← METADE', size: 18, maxZoom: 5 },
      { x: 900, y: 60, text: 'METADE →', size: 18, maxZoom: 5 },
      { x: 186, y: 350, text: '↓', size: 22, maxZoom: 5 },
      { x: 1303, y: 50, text: '↑', size: 22, maxZoom: 5 },
    ],
    overworldPos: nodePos(5, 5),
  },

  // ---------------------------------------------------------------- 6. HORIZONTE
  {
    id: '6-1',
    chapter: 6,
    indexInChapter: 1,
    name: 'Reação em Cadeia',
    subtitle: 'Quatro fisgas, quatro golpes, sem travar',
    start: { x: 90, y: 150, zoom: 1 },
    minZoom: 0.7,
    maxZoom: 8,
    parActions: 24,
    parTime: 17,
    // Two lanes joined at the right-hand end: out along the top, back along the bottom.
    walls: [
      ...room(0, 0, 1720, 620),
      solid('divisoria', 0, 300, 1440, 20),
      crystal('cristal-1', 560, 0, 24, 300, 1600),
      crystal('cristal-2', 1120, 0, 24, 300, 2200),
      crystal('cristal-3', 1240, 320, 24, 300, 2800),
      crystal('cristal-4', 640, 320, 24, 300, 3400),
    ],
    slingshots: [
      { id: 'fisga-1', x: 330, y: 150, radius: 45, boostMultiplier: 2 },
      { id: 'fisga-2', x: 890, y: 150, radius: 45, boostMultiplier: 2 },
      { id: 'fisga-3', x: 1480, y: 470, radius: 45, boostMultiplier: 2 },
      { id: 'fisga-4', x: 880, y: 470, radius: 45, boostMultiplier: 2 },
    ],
    portal: { x: 220, y: 470, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 160, y: 60, text: 'NÃO PARES', size: 20 },
    ],
    overworldPos: nodePos(6, 1),
  },
  {
    id: '6-2',
    chapter: 6,
    indexInChapter: 2,
    name: 'Fogo Cruzado',
    subtitle: 'Cinco olhos e nenhum ângulo morto',
    start: { x: 60, y: 45, zoom: 4 },
    minZoom: 0.6,
    maxZoom: 16,
    parActions: 53,
    parTime: 34,
    // A corridor and a shaft, 90 wide. Olho-2 watches both.
    walls: [
      ...room(0, 0, 1100, 560),
      solid('miolo', 0, 90, 1010, 470),
      crystal('cristal-1', 420, 0, 16, 90, 480),
      ...slit('passo-1', 760, 16, 0, 90, 20, 14),
      crystal('cristal-2', 1010, 230, 90, 16, 280),
      ...floorSlit('passo-2', 390, 16, 1010, 1100, 1080, 14),
    ],
    sentinels: [
      { id: 'olho-1', x: 300, y: -200, radius: 30, chargeTime: 1.8 },
      { id: 'olho-2', x: 610, y: 310, radius: 34, chargeTime: 1.8 },
      { id: 'olho-3', x: 800, y: -200, radius: 30, chargeTime: 1.8 },
      { id: 'olho-4', x: 1500, y: 180, radius: 30, chargeTime: 1.8 },
      { id: 'olho-5', x: 1500, y: 460, radius: 30, chargeTime: 1.8 },
    ],
    portal: { x: 1055, y: 500, radius: 18, targetZoomMin: 3.6, targetZoomMax: 6 },
    hints: [
      { x: 170, y: 14, text: 'NÃO OLHES PARA TRÁS', size: 6, minZoom: 1.5 },
    ],
    overworldPos: nodePos(6, 2),
  },
  {
    id: '6-3',
    chapter: 6,
    indexInChapter: 3,
    name: 'Última Boneca',
    subtitle: 'Uma chave dentro de outra, dentro de outra',
    start: { x: 120, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 320,
    parActions: 138,
    parTime: 85,
    // The first key opens the block, the second its inner door, the third the way out.
    // Mouths of 3, 0.75 and 0.375 units: zoom > 9.4, 37.4 and 74.7.
    walls: [
      ...room(0, 0, 1200, 400, ['bottom']),
      ...bonecaA.walls,
      ...slit('bloco-boca', 480, 20, 100, 300, 200, 10),
      door('porta-um', 486, 195, 6, 10, 'um'),
      solid('bloco-direita', 620, 100, 20, 200),
      ...bonecaB.walls,
      ...bonecaC.walls,
      door('porta-dois', 566, 170, 4, 60, 'dois'),
      door('porta-tres', 800, 0, 30, 400, 'tres'),
    ],
    switches: [bonecaA.switch, bonecaB.switch, bonecaC.switch],
    portal: { x: 1010, y: 200, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 246, y: 350, text: '↓', size: 22, maxZoom: 5 },
      { x: 430, y: 200, text: '→', size: 22, maxZoom: 5 },
      { x: 531.5, y: 226, text: '↓', size: 2, minZoom: 5 },
      { x: 596.75, y: 172, text: '↑', size: 1, minZoom: 10 },
    ],
    overworldPos: nodePos(6, 3),
  },
  {
    id: '6-4',
    chapter: 6,
    indexInChapter: 4,
    name: 'Magnetosfera',
    subtitle: 'Orbita os polos, resiste ao campo',
    start: { x: 110, y: 120, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 24,
    parActions: 50,
    parTime: 32,
    // Pins at every turn. Gap 8: zoom > 3.5.
    walls: [
      ...room(0, 0, 2000, 560),
      solid('polo-1', 320, 0, 40, 400),
      solid('polo-2', 640, 160, 40, 400),
      ...slit('cintura', 960, 30, 0, 560, 440, 8),
      ...slit('coroa', 1260, 30, 0, 560, 120, 8),
      crystal('cristal-1', 1640, 0, 24, 560, 2200),
    ],
    anchors: [
      { id: 'ancora-1', x: 340, y: 480, radius: 8, pullRadius: 60 },
      { id: 'ancora-2', x: 660, y: 80, radius: 8, pullRadius: 60 },
      { id: 'ancora-3', x: 1006, y: 440, radius: 6, pullRadius: 40 },
      { id: 'ancora-4', x: 1306, y: 120, radius: 6, pullRadius: 40 },
    ],
    zones: [
      { id: 'invertida-1', x: 340, y: 0, w: 320, h: 560, kind: 'inverted' },
      { id: 'invertida-2', x: 975, y: 0, w: 300, h: 560, kind: 'inverted' },
      { id: 'invertida-3', x: 1520, y: 0, w: 480, h: 560, kind: 'inverted' },
    ],
    slingshots: [{ id: 'fisga-1', x: 1440, y: 300, radius: 45, boostMultiplier: 2 }],
    portal: { x: 1830, y: 300, radius: 55, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 1440, y: 200, text: 'CARREGA FORA, PARTE DENTRO', size: 16 },
    ],
    overworldPos: nodePos(6, 4),
  },
  {
    id: '6-5',
    chapter: 6,
    indexInChapter: 5,
    name: 'Horizonte de Eventos',
    subtitle: 'Daqui já não se volta',
    start: { x: 80, y: 200, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 120,
    parActions: 113,
    parTime: 70,
    walls: [
      ...room(0, 0, 2446, 400),
      crystal('cristal-1', 560, 0, 24, 400, 1800),
      ...slit('espelho', 920, 30, 0, 400, 300, 10),
      crystal('cristal-2', 1240, 0, 24, 400, 1000),
      // Crossfire corridor, 120 tall, with half of the key in its floor and half in its ceiling.
      ...horizonteA.walls,
      ...horizonteB.walls,
      door('porta-a', 2240, 140, 24, 120, 'a'),
      // The collapse. Gaps 8, 3 and 1: zoom > 3.5, 9.4 and 28.
      ...slit('colapso-1', 2300, 16, 0, 400, 200, 8),
      solid('sala-1-topo', 2316, 0, 80, 170),
      solid('sala-1-base', 2316, 230, 80, 170),
      ...slit('colapso-2', 2396, 6, 0, 400, 215, 3),
      solid('sala-2-topo', 2402, 0, 30, 185),
      solid('sala-2-base', 2402, 218, 30, 182),
      ...slit('colapso-3', 2432, 2, 0, 400, 200, 1),
      solid('sala-3-topo', 2434, 0, 12, 195),
      solid('sala-3-base', 2434, 205, 12, 195),
    ],
    slingshots: [{ id: 'fisga-1', x: 320, y: 200, radius: 45, boostMultiplier: 2 }],
    anchors: [{ id: 'ancora-1', x: 966, y: 300, radius: 6, pullRadius: 40 }],
    zones: [
      { id: 'invertida-1', x: 720, y: 0, w: 420, h: 400, kind: 'inverted' },
      { id: 'nevoa-1', x: 2300, y: 0, w: 146, h: 400, kind: 'macro_fog', fogMaxZoom: 3 },
    ],
    sentinels: [
      { id: 'olho-1', x: 1800, y: -90, radius: 34, chargeTime: 2.2 },
      { id: 'olho-2', x: 2060, y: 490, radius: 34, chargeTime: 2.2 },
    ],
    switches: [horizonteA.switch, horizonteB.switch],
    portal: { x: 2441, y: 200, radius: 1.2, targetZoomMin: 24, targetZoomMax: 48 },
    hints: [
      { x: 1626, y: 244, text: '↓', size: 10, minZoom: 1.2, maxZoom: 9 },
      { x: 1983, y: 156, text: '↑', size: 10, minZoom: 1.2, maxZoom: 9 },
    ],
    overworldPos: nodePos(6, 5),
  },

  // ---------------------------------------------------------------- Sandbox
  {
    id: 'sandbox',
    chapter: SANDBOX_CHAPTER,
    indexInChapter: 1,
    name: 'Sandbox Livre',
    subtitle: 'Experimenta tudo, sem pressa',
    start: { x: 1100, y: 700, zoom: 1 },
    minZoom: 0.5,
    maxZoom: 80,
    parActions: 30,
    parTime: 60,
    walls: [
      ...room(0, 0, 4000, 1400, ['top']),
      ...livre.walls,
      // Crystal lane, top left; run it from right to left.
      solid('pista-base', 0, 320, 900, 30),
      crystal('cristal-1', 600, 0, 24, 320, 220),
      crystal('cristal-2', 360, 0, 24, 320, 320),
      crystal('cristal-3', 120, 0, 24, 320, 420),
      // Closet behind the locked door, next to the micro-lock.
      solid('cofre-base', 2100, 320, 460, 30),
      solid('cofre-direita', 2530, 0, 30, 320),
      door('porta-a', 2100, 0, 30, 320, 'a'),
      // Gaps of 40, 12 and 4 units, bottom middle.
      solid('fendas-topo', 1500, 1020, 424, 30),
      ...slit('fenda-larga', 1500, 24, 1050, 1400, 1225, 40),
      ...slit('fenda-media', 1700, 24, 1050, 1400, 1225, 12),
      ...slit('fenda-fina', 1900, 24, 1050, 1400, 1225, 4),
    ],
    slingshots: [{ id: 'fisga-1', x: 800, y: 170, radius: 45, boostMultiplier: 2 }],
    anchors: [
      { id: 'ancora-1', x: 300, y: 800, radius: 10, pullRadius: 90 },
      { id: 'ancora-2', x: 620, y: 1100, radius: 10, pullRadius: 90 },
    ],
    zones: [{ id: 'invertida-1', x: 1980, y: 560, w: 460, h: 380, kind: 'inverted' }],
    // Far enough east that no viewport up to 2560 wide shows it from the start.
    sentinels: [{ id: 'olho-1', x: 3860, y: 700, radius: 36, chargeTime: 5 }],
    switches: [livre.switch],
    portal: { x: 1100, y: 1250, radius: 60, targetZoomMin: 0.8, targetZoomMax: 1.6 },
    hints: [
      { x: 750, y: 290, text: 'CRISTAL', size: 20 },
      { x: 800, y: 60, text: 'FISGA', size: 20 },
      { x: 1906, y: 60, text: 'MICRO-FECHADURA ↑', size: 20, maxZoom: 6 },
      { x: 460, y: 950, text: 'ÂNCORAS', size: 20 },
      { x: 2210, y: 600, text: 'ZONA INVERTIDA', size: 20 },
      { x: 1712, y: 990, text: 'FENDAS', size: 20 },
      { x: 3000, y: 700, text: 'OLHO →', size: 24 },
      { x: 1100, y: 1140, text: 'PORTAL', size: 20 },
    ],
    overworldPos: { x: 0, y: 740 },
  },
];
