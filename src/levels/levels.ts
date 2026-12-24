import type { LevelDef, Vec2 } from '../types';

/*
  Level geometry rules used below (player world radius = 14 / zoom):
  - A gap of G world units lets the player through once zoom > 28 / G.
  - An eye offset by D from the player is off-screen once zoom > halfViewportHeight / D.
    Offsets are 220+ (170 in 2-3), so zoom 3.3 (4.3 in 2-3) hides every eye at 2560x1440.
  - Portal radii exceed 14 / targetZoomMin, so the whole player fits inside.
  - Pars are about 1.4x the taps of a solver that plays with the default tuning.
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

/** Campaign nodes: a zigzag strip bent into an arc, about 250 units between neighbours. */
function nodePos(chapter: number, indexInChapter: number): Vec2 {
  const step = (chapter - 1) * 3 + (indexInChapter - 1) - 7;
  return {
    x: step * 122,
    y: Math.round((step % 2 === 0 ? -112 : 112) + step * step * 2.4 - 60),
  };
}

// Chapter 3 locks
const fechadura = lockWall('lock', 'a', { x: -T, y: 400, w: 900 + 2 * T, h: T }, 300, 'up');
const duplaA = lockWall('lock-a', 'a', { x: -T, y: 400, w: 1300 + 2 * T, h: T }, 240, 'up');
const duplaB = lockWall('lock-b', 'b', { x: -T, y: -T, w: 1300 + 2 * T, h: T }, 700, 'down');
// A quarter-scale lock in the floor of the small room inside the block.
const microcosmo = lockWall('inner-lock', 'dentro', { x: 380, y: 218, w: 60, h: 62 }, 396, 'up', 0.25);
// Chapter 5 and sandbox locks
const guardioes = lockWall('lock', 'a', { x: -T, y: 120, w: 1900 + 2 * T, h: T }, 800, 'up');
const singularidade = lockWall('lock', 'a', { x: 1300, y: 260, w: 900, h: 140 }, 1750, 'up');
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

  // ---------------------------------------------------------------- Sandbox
  {
    id: 'sandbox',
    chapter: 6,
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
    overworldPos: { x: 0, y: 300 },
  },
];
