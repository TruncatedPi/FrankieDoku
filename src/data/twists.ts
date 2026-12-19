import type { Puzzle, PuzzleTwist } from '../engine/types';

export interface TwistBadgeMeta {
  label: string;
  title: string;
  badgeClass: string;
}

export const TWIST_BADGE_META: Record<PuzzleTwist, TwistBadgeMeta> = {
  equal_area: {
    label: 'EQUAL',
    title: 'Equal-Area Territories: balanced square counts across territories',
    badgeClass: 'bg-sky-100 dark:bg-sky-950/75 text-sky-800 dark:text-sky-200 border-sky-300/70 dark:border-sky-700/60',
  },
  symmetric: {
    label: 'MIRROR',
    title: 'Symmetric / Geometric Board: mirror, rotational, or ring layout',
    badgeClass: 'bg-indigo-100 dark:bg-indigo-950/75 text-indigo-800 dark:text-indigo-200 border-indigo-300/70 dark:border-indigo-700/60',
  },
  no_gimme: {
    label: 'PURE',
    title: 'Pure Deduction: no 1-cell gimmes or trivial first-move single',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/75 text-emerald-800 dark:text-emerald-200 border-emerald-300/70 dark:border-emerald-700/60',
  },
  labyrinth: {
    label: 'MAZE',
    title: 'Labyrinth Corridors: winding 1-cell-wide ribbon territories',
    badgeClass: 'bg-teal-100 dark:bg-teal-950/75 text-teal-800 dark:text-teal-200 border-teal-300/70 dark:border-teal-700/60',
  },
  archipelago: {
    label: 'SPLIT',
    title: 'Escalating Archipelago: contains split (disjointed island) territories',
    badgeClass: 'bg-violet-100 dark:bg-violet-950/75 text-violet-800 dark:text-violet-200 border-violet-300/70 dark:border-violet-700/60',
  },
  pillars: {
    label: 'PILLARS',
    title: 'Stone Pillars: impassable cushion blocks occupy board squares',
    badgeClass: 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-400/70 dark:border-slate-600/70',
  },
  anchors: {
    label: 'ANCHOR',
    title: 'Anchor Cats: starts with essential pre-placed locked cats',
    badgeClass: 'bg-amber-100 dark:bg-amber-950/75 text-amber-900 dark:text-amber-200 border-amber-400/70 dark:border-amber-700/60',
  },
  twin_den: {
    label: '2× DEN',
    title: 'Twin Den: gold-rimmed territory holds 2 non-touching cats',
    badgeClass: 'bg-yellow-100 dark:bg-yellow-950/75 text-yellow-900 dark:text-yellow-200 border-yellow-400/80 dark:border-yellow-600/70',
  },
  hidden_shape: {
    label: 'SHAPE',
    title: 'Hidden Shape: a recognizable shape is secretly tucked inside the territory layout!',
    badgeClass: 'bg-pink-100 dark:bg-pink-950/75 text-pink-800 dark:text-pink-200 border-pink-300/70 dark:border-pink-700/60',
  },
};

export function getPuzzleTwists(puzzle: Pick<Puzzle, 'twist' | 'twists'>): PuzzleTwist[] {
  if (puzzle.twists && puzzle.twists.length > 0) return puzzle.twists;
  return puzzle.twist ? [puzzle.twist] : [];
}

export function getTwistBadgeLabel(twist: PuzzleTwist, doubleDenCount = 1): string {
  if (twist === 'twin_den' && doubleDenCount > 1) return `${doubleDenCount} DENS`;
  return TWIST_BADGE_META[twist].label;
}

export function getTwistBadgeTitle(twist: PuzzleTwist, doubleDenCount = 1): string {
  if (twist === 'twin_den' && doubleDenCount > 1) {
    return `${doubleDenCount} Twin Dens: each gold-rimmed territory holds 2 non-touching cats`;
  }
  return TWIST_BADGE_META[twist].title;
}
