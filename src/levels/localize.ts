// English text for the campaign, which is written in Portuguese in levels.ts.
// LEVELS is never changed: names are looked up by id, and hints go into a copy.
import { getLang, t } from '../i18n';
import type { LevelDef } from '../types';
import { LEVELS } from './levels';

interface LevelTextEntry {
  name: string;
  subtitle: string;
  /** In the same order as the level's hints in levels.ts. */
  hints?: string[];
}

/** Level 1-1 has no hints here: they depend on the input device, so they live in i18n.ts. */
export const EN_LEVEL_TEXT: Record<string, LevelTextEntry> = {
  '1-1': { name: 'First Step', subtitle: 'Zoom is how you walk' },
  '1-2': { name: 'The Slit', subtitle: 'Up close, you are smaller', hints: ['ZOOM IN TO FIT', 'ZOOM OUT TO MATCH'] },
  '1-3': {
    name: 'Shatter',
    subtitle: 'Crystal only yields to speed',
    hints: ['FAR CURSOR = MORE SPEED', 'FASTER'],
  },
  '1-4': {
    name: 'The Descent',
    subtitle: 'Falling is progress too',
    hints: ['GO AROUND THE WALLS', 'BUILD MOMENTUM ↓', "SPIKES · DON'T TOUCH"],
  },
  '1-5': {
    name: 'Catapult',
    subtitle: 'The slingshot doubles your next push',
    hints: ['PASS THROUGH THE SLING', 'CHARGE AND FIRE'],
  },
  '2-1': {
    name: 'Blind Spot',
    subtitle: 'If it is on screen, it sees you',
    hints: ['IF YOU SEE IT, IT SEES YOU', 'STAY CLOSE TO KEEP IT OFF SCREEN'],
  },
  '2-2': { name: 'Watched Corridor', subtitle: 'Three eyes, one corridor', hints: ['CHASM · ZOOM OUT TO CROSS'] },
  '2-3': { name: 'Ambush', subtitle: 'Show yourself only to strike', hints: ['PULL BACK, BREAK, HIDE'] },
  '2-4': {
    name: 'Vertigo',
    subtitle: 'Two eyes, always falling',
    hints: ['NOW THEY LOOK SIDEWAYS', 'FOG · BIG = BLIND'],
  },
  '2-5': { name: 'The Patrol', subtitle: 'Go around without meeting its gaze', hints: ['IT SITS AT THE CENTER OF IT ALL'] },
  '3-1': { name: 'The Lock', subtitle: 'The key is inside the wall', hints: ['THERE IS A WORLD HERE ↓', 'ENTER'] },
  '3-2': { name: 'Twin Keys', subtitle: 'One below, one above', hints: ['↓', '↑'] },
  '3-3': { name: 'Microcosm', subtitle: 'A lock inside the lock', hints: ['→', '↓'] },
  '3-4': { name: 'Broken Key', subtitle: 'Two halves, a single door', hints: ['↓', '↑'] },
  '3-5': { name: 'The Abyss', subtitle: 'Each key lies deeper than the last', hints: ['↓', '↑', '↓', 'DEEPER'] },
  '4-1': { name: 'Orbit', subtitle: 'Anchors pull the cursor', hints: ['AIM AT THE ANCHOR'] },
  '4-2': { name: 'Mirror', subtitle: 'Here, pull means push', hints: ['ALL REVERSED'] },
  '4-3': { name: 'Pendulum', subtitle: 'Swing, charge, break', hints: ['CHARGE HERE'] },
  '4-4': { name: 'Quadrants', subtitle: 'Half the map is inside out', hints: ['INSIDE OUT', 'FOLLOW THE ANCHORS'] },
  '4-5': { name: 'Vortex', subtitle: 'Every turn tightens the noose' },
  '5-1': { name: 'Collapse', subtitle: 'Each room fits inside the last' },
  '5-2': { name: 'Guardians', subtitle: 'The key lies between the two eyes', hints: ['↓'] },
  '5-3': { name: 'The Singularity', subtitle: 'All you have learned, in one point', hints: ['↓'] },
  '5-4': { name: 'Big Bang', subtitle: 'From a single point to infinity', hints: ['GROW', 'INSIDE OUT'] },
  '5-5': { name: 'Reactor', subtitle: 'Two halves wake the core', hints: ['← HALF', 'HALF →', '↓', '↑'] },
  '6-1': { name: 'Chain Reaction', subtitle: 'Four slings, four strikes, no braking', hints: ["DON'T STOP"] },
  '6-2': { name: 'Crossfire', subtitle: 'Five eyes and not one blind spot', hints: ["DON'T LOOK BACK"] },
  '6-3': { name: 'The Last Doll', subtitle: 'A key within a key within a key', hints: ['↓', '→', '↓', '↑'] },
  '6-4': { name: 'Magnetosphere', subtitle: 'Orbit the poles, resist the field', hints: ['CHARGE OUTSIDE, BREAK INSIDE'] },
  '6-5': { name: 'Event Horizon', subtitle: 'There is no way back from here', hints: ['↓', '↑'] },
  sandbox: {
    name: 'Free Sandbox',
    subtitle: 'Try everything, no rush',
    hints: [
      'CRYSTAL',
      'SLINGSHOT',
      'MICRO-LOCK ↑',
      'ANCHORS',
      'INVERTED ZONE',
      'SLITS',
      'EYE →',
      'PORTAL',
      'CHASM',
      'FOG',
      'SPIKES',
    ],
  },
};

const english = (level: LevelDef): LevelTextEntry | undefined =>
  getLang() === 'en' ? EN_LEVEL_TEXT[level.id] : undefined;

/** Levels outside the campaign keep their author's words. */
export const levelName = (level: LevelDef): string => english(level)?.name ?? level.name;
export const levelSubtitle = (level: LevelDef): string => english(level)?.subtitle ?? level.subtitle;

/**
 * A campaign level with its hints in the current language; any other level as it is.
 * Always starts from LEVELS, so a copy made in one language can be translated again.
 */
export function localizeLevel(level: LevelDef, touch: boolean): LevelDef {
  const source = LEVELS.find((l) => l.id === level.id);
  if (!source) return level;
  // The first level teaches the controls, naming fingers on touch: pull, push, portal.
  const texts =
    source.id !== '1-1'
      ? english(source)?.hints
      : touch
        ? [t('introPullTouch'), t('introPushTouch'), t('introPortal')]
        : [t('introPullMouse'), t('introPushMouse'), t('introPortal')];
  if (!texts) return source;
  return { ...source, hints: source.hints?.map((hint, i) => ({ ...hint, text: texts[i] ?? hint.text })) };
}
