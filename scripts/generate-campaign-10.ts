import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAMPAIGNS, defineCampaign, getTierForPosition, type CampaignLevel } from '../src/data/levels';
import { PATTERN_MAPS } from '../src/data/patterns';
import { analyzePuzzleDifficulty, getPuzzleDifficultyInfo } from '../src/engine/difficulty';
import { newGame } from '../src/engine/game';
import { countDisjointRegions, createPRNG, generateValidQueens, hashString, shuffle } from '../src/engine/generator';
import { generateHint, getPuzzleDoubleRegions, isValidPlacement, solvePuzzle, validatePuzzleIntegrity } from '../src/engine/solver';
import type { Coordinate, Puzzle, PuzzleTwist } from '../src/engine/types';
import { HIDDEN_SHAPES, getShapeCoords, gridContainsHiddenShape, type HiddenShapeTemplate } from './hidden-shapes';
import { mapFingerprint } from './map-fingerprint';
import { validateMap } from './map-validator';

const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

type DifficultyBucket = 'normal' | 'hard' | 'super';

interface LevelSpec {
  twists: PuzzleTwist[];
  targetBucket: DifficultyBucket;
  pillarCount?: number;
  disjointCount?: number;
  denCount?: number;
  anchorCount?: number;
  useHiddenShape?: boolean;
}

const TWIST_LABEL_WORD: Record<PuzzleTwist, string> = {
  equal_area: 'Fair',
  symmetric: 'Mirror',
  no_gimme: 'Pure',
  labyrinth: 'Maze',
  archipelago: 'Isles',
  pillars: 'Pillars',
  anchors: 'Anchor',
  twin_den: 'Dens',
  hidden_shape: 'Secret',
};

function isRegionConnected(grid: number[][], size: number, reg: number, blockedSet?: Set<number>): boolean {
  let start = -1;
  let count = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (blockedSet?.has(r * size + c)) continue;
      if (grid[r][c] === reg) {
        start = r * size + c;
        count++;
      }
    }
  }
  if (count === 0) return false;
  const seen = new Set<number>([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const r = Math.floor(queue[i] / size);
    const c = queue[i] % size;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      const key = nr * size + nc;
      if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet?.has(key) && grid[nr][nc] === reg && !seen.has(key)) {
        seen.add(key);
        queue.push(key);
      }
    }
  }
  return seen.size === count;
}

function countAllDisjoint(grid: number[][], size: number, blockedSet: Set<number>, regionCount: number): number {
  let disjoint = 0;
  for (let reg = 0; reg < regionCount; reg++) {
    if (!isRegionConnected(grid, size, reg, blockedSet)) disjoint++;
  }
  return disjoint;
}

function countMonochromatic2x2(grid: number[][], size: number, blockedSet?: Set<number>): number {
  let total = 0;
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      if (blockedSet && (
        blockedSet.has(r * size + c) || blockedSet.has(r * size + c + 1) ||
        blockedSet.has((r + 1) * size + c) || blockedSet.has((r + 1) * size + c + 1)
      )) continue;
      const v = grid[r][c];
      if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) total++;
    }
  }
  return total;
}

function creates2x2(grid: number[][], size: number, r: number, c: number, reg: number, blockedSet?: Set<number>): boolean {
  for (const [dr, dc] of [[-1, -1], [-1, 0], [0, -1], [0, 0]] as const) {
    const sr = r + dr;
    const sc = c + dc;
    if (sr < 0 || sc < 0 || sr + 1 >= size || sc + 1 >= size) continue;
    let match = true;
    for (const [or, oc] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      const rr = sr + or;
      const cc = sc + oc;
      if (blockedSet?.has(rr * size + cc)) { match = false; break; }
      const val = rr === r && cc === c ? reg : grid[rr][cc];
      if (val !== reg) { match = false; break; }
    }
    if (match) return true;
  }
  return false;
}

function findShortestPath(
  size: number,
  start: Coordinate,
  goal: Coordinate,
  forbidden: Set<number>
): Coordinate[] | null {
  const startKey = start.row * size + start.col;
  const goalKey = goal.row * size + goal.col;
  const parent = new Map<number, number>([[startKey, -1]]);
  const queue = [startKey];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (cur === goalKey) {
      const path: Coordinate[] = [];
      let p = cur;
      while (p !== -1) {
        path.push({ row: Math.floor(p / size), col: p % size });
        p = parent.get(p)!;
      }
      return path;
    }
    const r = Math.floor(cur / size);
    const c = cur % size;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      const nKey = nr * size + nc;
      if (nr >= 0 && nc >= 0 && nr < size && nc < size && !parent.has(nKey) && (!forbidden.has(nKey) || nKey === goalKey)) {
        parent.set(nKey, cur);
        queue.push(nKey);
      }
    }
  }
  return null;
}

/** Generate valid non-attacking queen placement respecting pre-placed queens and blocked cells. */
function completeQueens(
  size: number,
  blockedSet: Set<number>,
  prePlaced: Coordinate[],
  forbiddenForOthers: Set<number>,
  random: () => number,
  maxSteps = 4000
): Coordinate[] | null {
  const cols = new Array<number>(size).fill(-1);
  let usedCols = 0;
  for (const q of prePlaced) {
    if (cols[q.row] !== -1 || (usedCols & (1 << q.col)) !== 0) return null;
    if (blockedSet.has(q.row * size + q.col)) return null;
    cols[q.row] = q.col;
    usedCols |= 1 << q.col;
  }
  let steps = 0;
  const rowsTodo = shuffle(Array.from({ length: size }, (_, r) => r).filter(r => cols[r] === -1), random);
  const colOrder = Array.from({ length: size }, (_, c) => c);

  function backtrack(idx: number, used: number): boolean {
    if (++steps > maxSteps) return false;
    if (idx === rowsTodo.length) return true;
    const r = rowsTodo[idx];
    const cands = shuffle(colOrder, random);
    for (const c of cands) {
      if (used & (1 << c)) continue;
      const key = r * size + c;
      if (blockedSet.has(key) || forbiddenForOthers.has(key)) continue;
      if (r > 0 && cols[r - 1] >= 0 && Math.abs(cols[r - 1] - c) <= 1) continue;
      if (r + 1 < size && cols[r + 1] >= 0 && Math.abs(cols[r + 1] - c) <= 1) continue;
      cols[r] = c;
      if (backtrack(idx + 1, used | (1 << c))) return true;
      cols[r] = -1;
    }
    return false;
  }
  if (!backtrack(0, usedCols)) return null;
  return cols.map((col, row) => ({ row, col }));
}

function buildDifficultyTargets(template: CampaignLevel[]): DifficultyBucket[] {
  const quotas: Record<number, [number, number, number]> = {
    4: [3, 2, 0],
    5: [3, 2, 0],
    6: [4, 3, 1],
    7: [3, 3, 1],
    8: [8, 7, 3],
    9: [7, 6, 4],
    10: [9, 7, 4],
    11: [5, 3, 2],
    12: [5, 3, 2],
  };
  const buckets: DifficultyBucket[] = new Array(template.length);
  const bySize = new Map<number, number[]>();
  template.forEach((lvl, idx) => {
    const arr = bySize.get(lvl.size) ?? [];
    arr.push(idx);
    bySize.set(lvl.size, arr);
  });
  for (const [size, indices] of bySize.entries()) {
    const [nCnt, hCnt] = quotas[size];
    const normals: DifficultyBucket[] = new Array(nCnt).fill('normal');
    const hards: DifficultyBucket[] = new Array(hCnt).fill('hard');
    const supers: DifficultyBucket[] = new Array(Math.max(0, indices.length - nCnt - hCnt)).fill('super');
    const interleaved: DifficultyBucket[] = [];
    while (interleaved.length < indices.length) {
      if (normals.length) interleaved.push(normals.shift()!);
      if (hards.length) interleaved.push(hards.shift()!);
      if (normals.length && hards.length < normals.length) interleaved.push(normals.shift()!);
      if (supers.length) interleaved.push(supers.shift()!);
    }
    indices.forEach((idx, k) => { buckets[idx] = interleaved[k]; });
  }
  return buckets;
}

function buildCampaign10Specs(template: CampaignLevel[]): LevelSpec[] {
  const targets = buildDifficultyTargets(template);
  // Pick 6 SUPER-HARD indices across sizes 8..12 for sparse anchor cats (3 with 1 anchor, 3 with 2 anchors).
  const superIndicesBySize = new Map<number, number[]>();
  template.forEach((lvl, idx) => {
    if (targets[idx] === 'super' && lvl.size >= 8) {
      const arr = superIndicesBySize.get(lvl.size) ?? [];
      arr.push(idx);
      superIndicesBySize.set(lvl.size, arr);
    }
  });
  const anchorPositions: number[] = [];
  for (const sz of [8, 9, 10, 11, 12]) {
    const arr = superIndicesBySize.get(sz) ?? [];
    if (arr.length) anchorPositions.push(arr[0]);
  }
  const extra9 = (superIndicesBySize.get(9) ?? [])[1];
  const extra10 = (superIndicesBySize.get(10) ?? [])[1];
  if (extra9 !== undefined) anchorPositions.push(extra9);
  else if (extra10 !== undefined) anchorPositions.push(extra10);
  const anchorMap = new Map<number, number>();
  anchorPositions.slice(0, 6).forEach((idx) => {
    const sz = template[idx].size;
    anchorMap.set(idx, sz >= 10 ? 2 : 1);
  });

  // Pillar count pools by size (wide variation, never capped at 2)
  const pillarCountsBySize: Record<number, number[]> = {
    4: [1, 2],
    5: [1, 2, 3],
    6: [2, 3, 4, 5],
    7: [2, 3, 4, 5],
    8: [3, 4, 5, 6, 7],
    9: [3, 4, 5, 6, 7],
    10: [3, 5, 6, 8, 9, 10],
    11: [4, 6, 7, 8, 10],
    12: [4, 6, 8, 9, 10],
  };
  const splitCountsBySize: Record<number, number[]> = {
    4: [1, 2],
    5: [1, 2, 3],
    6: [2, 3, 4],
    7: [2, 3, 4],
    8: [2, 3, 4, 5, 6],
    9: [3, 4, 5, 6],
    10: [3, 4, 5, 6, 7, 8],
    11: [3, 5, 6, 7, 8],
    12: [4, 5, 6, 7, 8],
  };
  const denCountsBySize: Record<number, number[]> = {
    4: [1, 2],
    5: [1, 2],
    6: [1, 2, 3],
    7: [1, 2, 3],
    8: [1, 2, 3, 4],
    9: [1, 2, 3, 4],
    10: [2, 3, 4],
    11: [2, 3, 4],
    12: [2, 3, 4],
  };

  // Rotating combo/single patterns (NO anchors here — anchors are handled exclusively by anchorMap).
  const patternsSmall: PuzzleTwist[][] = [
    ['pillars', 'twin_den'],
    ['archipelago', 'pillars'],
    ['equal_area'],
    ['hidden_shape'],
    ['archipelago', 'twin_den'],
    ['pillars'],
    ['labyrinth'],
    ['twin_den', 'pillars'],
    ['symmetric'],
    ['twin_den'],
  ];

  const patternsMain: PuzzleTwist[][] = [
    ['hidden_shape'],
    ['pillars', 'twin_den'],
    ['archipelago', 'pillars'],
    ['hidden_shape', 'pillars'],
    ['archipelago', 'twin_den'],
    ['no_gimme', 'pillars'],
    ['hidden_shape', 'twin_den'],
    ['archipelago', 'pillars', 'twin_den'],
    ['labyrinth', 'pillars'],
    ['twin_den'],
    ['hidden_shape', 'archipelago'],
    ['equal_area', 'pillars'],
    ['labyrinth', 'twin_den'],
    ['no_gimme', 'twin_den'],
    ['archipelago'],
    ['pillars'],
    ['hidden_shape', 'pillars'],
    ['equal_area', 'archipelago'],
    ['no_gimme', 'archipelago'],
    ['symmetric', 'pillars'],
    ['archipelago', 'pillars', 'twin_den'],
    ['hidden_shape'],
    ['pillars', 'twin_den'],
    ['no_gimme'],
    ['labyrinth'],
  ];

  let pCursor = 0;
  let sCursor = 0;
  let dCursor = 0;
  let smallIdx = 0;
  let mainIdx = 0;

  const anchorCombos: PuzzleTwist[][] = [
    ['anchors'],
    ['anchors', 'pillars'],
    ['anchors', 'twin_den'],
    ['anchors', 'archipelago'],
    ['anchors', 'pillars'],
    ['anchors'],
  ];
  let anchorIdx = 0;

  const specs: LevelSpec[] = [];
  for (let pos = 0; pos < template.length; pos++) {
    const size = template[pos].size;
    const targetBucket = targets[pos];

    if (anchorMap.has(pos)) {
      const twists = anchorCombos[anchorIdx % anchorCombos.length];
      anchorIdx++;
      specs.push({
        twists,
        targetBucket: 'super',
        anchorCount: anchorMap.get(pos)!,
        ...(twists.includes('pillars') ? { pillarCount: size >= 10 ? 3 : 2 } : {}),
        ...(twists.includes('archipelago') ? { disjointCount: Math.min(4, splitCountsBySize[size][1] ?? 3) } : {}),
        ...(twists.includes('twin_den') ? { denCount: 2 } : {}),
      });
      continue;
    }

    let twists: PuzzleTwist[];
    if (size <= 5) {
      twists = patternsSmall[smallIdx % patternsSmall.length];
      smallIdx++;
      if (size === 4 && twists.includes('hidden_shape')) twists = ['twin_den', 'pillars'];
      if (size === 4 && twists.includes('symmetric')) twists = ['equal_area'];
    } else {
      twists = patternsMain[mainIdx % patternsMain.length];
      mainIdx++;
    }

    // Reserve grand finale level 1000 for hidden_shape + pillars + twin_den (with Christmas Tree / Heart!)
    if (pos === 99) {
      twists = ['hidden_shape', 'pillars', 'twin_den'];
    }

    // Prevent exact consecutive combo repeats
    if (pos > 0 && specs[pos - 1].twists.join('+') === twists.join('+')) {
      twists = size <= 5 ? ['equal_area'] : ['archipelago', 'twin_den'];
    }

    // Ensure max pillar/split/den counts hit wide range on bigger boards
    let pillarCount: number | undefined;
    if (twists.includes('pillars')) {
      const pool = pillarCountsBySize[size];
      pillarCount = pos === 99 ? 8 : pool[pCursor % pool.length];
      if (twists.includes('hidden_shape') && size <= 7) {
        pillarCount = Math.min(pillarCount, 2);
      }
      if (twists.includes('symmetric') && pillarCount % 2 === 1) {
        pillarCount = Math.min(10, pillarCount + 1);
      }
      pCursor++;
    }
    let disjointCount: number | undefined;
    if (twists.includes('archipelago')) {
      const pool = splitCountsBySize[size];
      disjointCount = pool[sCursor % pool.length];
      sCursor++;
    }
    let denCount: number | undefined;
    if (twists.includes('twin_den')) {
      const pool = denCountsBySize[size];
      denCount = pos === 99 ? 3 : pool[dCursor % pool.length];
      dCursor++;
      if (twists.includes('hidden_shape')) {
        if (size <= 6) denCount = 1;
        else if (size <= 8) denCount = Math.min(denCount, 2);
        else denCount = Math.min(denCount, 3);
      }
    }

    specs.push({
      twists,
      targetBucket,
      pillarCount,
      disjointCount,
      denCount,
      useHiddenShape: twists.includes('hidden_shape'),
    });
  }
  return specs;
}

function pickPillars(
  size: number,
  targetCount: number,
  forbidden: Set<number>,
  random: () => number,
  preferSymmetric = false
): Coordinate[] | null {
  const chosen: Coordinate[] = [];
  const chosenKeys = new Set<number>();

  const canAdd = (r: number, c: number) => {
    const key = r * size + c;
    return r >= 0 && c >= 0 && r < size && c < size && !forbidden.has(key) && !chosenKeys.has(key);
  };

  // Try symmetric 180-degree pairs first
  const pairs: Array<[Coordinate, Coordinate]> = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const mr = size - 1 - r;
      const mc = size - 1 - c;
      if (r * size + c < mr * size + mc && canAdd(r, c) && canAdd(mr, mc)) {
        pairs.push([{ row: r, col: c }, { row: mr, col: mc }]);
      }
    }
  }
  for (const [a, b] of shuffle(pairs, random)) {
    if (chosen.length + 2 > targetCount) break;
    if (chosenKeys.has(a.row * size + a.col) || chosenKeys.has(b.row * size + b.col)) continue;
    chosen.push(a, b);
    chosenKeys.add(a.row * size + a.col);
    chosenKeys.add(b.row * size + b.col);
  }

  // If odd target or not enough pairs (and not strict symmetric), fill remainder
  if (chosen.length < targetCount && !preferSymmetric) {
    const singles = shuffle(
      Array.from({ length: size * size }, (_, i) => ({ row: Math.floor(i / size), col: i % size })),
      random
    );
    for (const p of singles) {
      if (chosen.length >= targetCount) break;
      if (!canAdd(p.row, p.col)) continue;
      chosen.push(p);
      chosenKeys.add(p.row * size + p.col);
    }
  }
  if (chosen.length !== targetCount) return null;

  // Ensure non-blocked board remains orthogonally connected
  const dummy = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  if (!isRegionConnected(dummy, size, 0, chosenKeys)) return null;
  return chosen;
}

function buildSymmetricBase(size: number, seed: number): Puzzle | null {
  const random = createPRNG(seed);
  const mode = seed % 2; // 0 = 180° rotational, 1 = vertical mirror
  const mirror = (r: number, c: number): [number, number] =>
    mode === 0 ? [size - 1 - r, size - 1 - c] : [r, size - 1 - c];
  const queens = generateValidQueens(size, random);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(-1));
  const used = new Set<number>();
  queens.forEach((q, reg) => {
    grid[q.row][q.col] = reg;
    used.add(q.row * size + q.col);
  });
  const bgA = Math.floor(random() * size);
  const bgB = (bgA + 1) % size;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] !== -1) continue;
      const [mr, mc] = mirror(r, c);
      grid[r][c] = r * size + c <= mr * size + mc ? bgA : bgB;
    }
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const [mr, mc] = mirror(r, c);
      if (r * size + c > mr * size + mc) continue;
      if (used.has(r * size + c) || used.has(mr * size + mc)) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] >= 0) neighbors.add(grid[nr][nc]);
      }
      const choices = shuffle([...neighbors], random);
      if (choices.length) {
        grid[r][c] = choices[0];
        const mReg = grid[mr][mc];
        if (mReg === bgB) {
          // Pair with nearest neighbor of mirrored cell to keep symmetry nice
          const mNeighbors: number[] = [];
          for (const [dr, dc] of DIRS) {
            const nr = mr + dr, nc = mc + dc;
            if (nr >= 0 && nc >= 0 && nr < size && nc < size) mNeighbors.push(grid[nr][nc]);
          }
          grid[mr][mc] = mNeighbors.length ? mNeighbors[Math.floor(random() * mNeighbors.length)] : bgB;
        }
      }
    }
  }
  const p: Puzzle = { id: 'cand-sym', size, regions: grid, solution: queens, generatorVersion: 4 };
  if (solvePuzzle(p, 2).length !== 1) return null;
  return p;
}

function buildCompositeCandidate(spec: LevelSpec, size: number, seed: number, pos: number, shapePoolIdx: number): Puzzle | null {
  const random = createPRNG(seed);
  const wantShape = spec.twists.includes('hidden_shape');
  const wantPillars = spec.twists.includes('pillars');
  const wantDen = spec.twists.includes('twin_den');
  const wantArch = spec.twists.includes('archipelago');
  const wantLab = spec.twists.includes('labyrinth');
  const wantEqual = spec.twists.includes('equal_area');
  const wantNoGimme = spec.twists.includes('no_gimme');
  const wantSym = spec.twists.includes('symmetric');
  const wantAnchors = spec.twists.includes('anchors');

  if (wantSym && !wantPillars && !wantDen && !wantShape && !wantArch) {
    const sym = buildSymmetricBase(size, seed);
    if (sym && validatePuzzleIntegrity(sym).valid) return sym;
  }

  let shapeTemplate: HiddenShapeTemplate | null = null;
  let shapeCoords: Coordinate[] = [];
  const shapeKeySet = new Set<number>();

  if (wantShape) {
    const maxShapeCells = Math.max(
      11,
      Math.floor(size * size * (wantDen || wantPillars ? 0.48 : 0.55)) - (wantPillars ? (spec.pillarCount ?? 2) : 0)
    );
    const eligible = HIDDEN_SHAPES.filter(s => {
      if (size < s.minSize || size > s.maxSize) return false;
      const cellCount = getShapeCoords(s).length;
      if (cellCount > maxShapeCells) return false;
      if (!wantArch && s.disjoint) return false;
      return true;
    });
    if (eligible.length === 0) return null;
    // Prefer Christmas Tree / Heart for finale level 1000
    if (pos === 99) {
      shapeTemplate = eligible.find(s => s.name === 'Christmas Tree') ?? eligible[0];
    } else {
      shapeTemplate = eligible[(shapePoolIdx + Math.floor(random() * eligible.length)) % eligible.length];
    }
    const maxR = Math.max(...getShapeCoords(shapeTemplate).map(c => c.row));
    const maxC = Math.max(...getShapeCoords(shapeTemplate).map(c => c.col));
    const offR = Math.floor(random() * Math.max(1, size - maxR));
    const offC = Math.floor(random() * Math.max(1, size - maxC));
    shapeCoords = getShapeCoords(shapeTemplate).map(p => ({ row: p.row + offR, col: p.col + offC }));
    for (const p of shapeCoords) shapeKeySet.add(p.row * size + p.col);
  }

  // Determine how many twin dens (1..4, bounded by size)
  const targetDens = wantDen ? Math.min(spec.denCount ?? 1, Math.floor(size / 2)) : 0;
  const regionCount = size - targetDens;

  // Choose shape queens first if using hidden shape
  const preQueens: Coordinate[] = [];
  const shapeQueens: Coordinate[] = [];
  const shapeIsDouble = Boolean(shapeTemplate && wantDen && shapeCoords.length >= 11 && targetDens >= 1);

  if (shapeTemplate) {
    const shuffledShape = shuffle([...shapeCoords], random);
    if (shapeIsDouble) {
      let foundPair = false;
      for (let i = 0; i < shuffledShape.length && !foundPair; i++) {
        for (let j = i + 1; j < shuffledShape.length; j++) {
          const a = shuffledShape[i], b = shuffledShape[j];
          if (a.row !== b.row && a.col !== b.col && (Math.abs(a.row - b.row) > 1 || Math.abs(a.col - b.col) > 1)) {
            shapeQueens.push(a, b);
            preQueens.push(a, b);
            foundPair = true;
            break;
          }
        }
      }
      if (!foundPair) return null;
    } else {
      shapeQueens.push(shuffledShape[0]);
      preQueens.push(shuffledShape[0]);
    }
  }

  // Pick pillars (avoiding shape cells & pre-placed shape queens)
  let blockedCells: Coordinate[] = [];
  const blockedSet = new Set<number>();
  if (wantPillars) {
    const targetPillars = spec.pillarCount ?? 2;
    const forbidden = new Set<number>([...shapeKeySet, ...preQueens.map(q => q.row * size + q.col)]);
    const picked = pickPillars(size, targetPillars, forbidden, random, wantSym);
    if (!picked) return null;
    blockedCells = picked;
    for (const b of blockedCells) blockedSet.add(b.row * size + b.col);
  }

  // Complete full valid queen set (remaining queens must NOT land in shapeKeySet or blockedSet)
  const queens = preQueens.length > 0
    ? completeQueens(size, blockedSet, preQueens, shapeKeySet, random)
    : completeQueens(size, blockedSet, [], new Set<number>(), random);
  if (!queens) return null;

  // Assign regions to queens (handling multiple Twin Dens cleanly)
  const doubleRegionsList: number[] = [];
  const protectedKeys = new Set<number>([...blockedSet, ...shapeKeySet]);
  const nonShapeQueens = queens.filter(q => !shapeKeySet.has(q.row * size + q.col));
  const usedQueenKeys = new Set<number>();
  const regIndices = shuffle(Array.from({ length: regionCount }, (_, i) => i), random);
  let nextRegIdx = 0;

  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(-1));
  const shapeReg = shapeTemplate ? regIndices[nextRegIdx++] : -1;
  if (shapeTemplate) {
    for (const p of shapeCoords) {
      grid[p.row][p.col] = shapeReg;
      protectedKeys.add(p.row * size + p.col);
    }
    for (const q of shapeQueens) usedQueenKeys.add(q.row * size + q.col);
    if (shapeIsDouble) doubleRegionsList.push(shapeReg);
  }

  const remainingDensToBuild = targetDens - doubleRegionsList.length;
  const denPaths: Array<{ reg: number; path: Coordinate[]; a: Coordinate; b: Coordinate }> = [];
  const forbiddenPaths = new Set<number>([...protectedKeys, ...nonShapeQueens.map(q => q.row * size + q.col)]);

  for (let d = 0; d < remainingDensToBuild; d++) {
    const avail = nonShapeQueens.filter(q => !usedQueenKeys.has(q.row * size + q.col));
    if (avail.length < 2) return null;
    const shuffledAvail = shuffle(avail, random);
    let best: { a: Coordinate; b: Coordinate; path: Coordinate[] } | null = null;
    for (let i = 0; i < shuffledAvail.length; i++) {
      for (let j = i + 1; j < shuffledAvail.length; j++) {
        const a = shuffledAvail[i], b = shuffledAvail[j];
        const block = new Set(forbiddenPaths);
        block.delete(a.row * size + a.col);
        block.delete(b.row * size + b.col);
        const path = findShortestPath(size, a, b, block);
        if (path && (!best || path.length < best.path.length)) {
          best = { a, b, path };
        }
      }
    }
    if (!best) return null;
    const reg = regIndices[nextRegIdx++];
    doubleRegionsList.push(reg);
    denPaths.push({ reg, path: best.path, a: best.a, b: best.b });
    for (const cell of best.path) {
      grid[cell.row][cell.col] = reg;
      protectedKeys.add(cell.row * size + cell.col);
      forbiddenPaths.add(cell.row * size + cell.col);
    }
    usedQueenKeys.add(best.a.row * size + best.a.col);
    usedQueenKeys.add(best.b.row * size + best.b.col);
  }

  // Assign single-queen regions
  const singleRegs: number[] = [];
  for (const q of nonShapeQueens) {
    if (usedQueenKeys.has(q.row * size + q.col)) continue;
    const reg = regIndices[nextRegIdx++];
    singleRegs.push(reg);
    grid[q.row][q.col] = reg;
    protectedKeys.add(q.row * size + q.col);
    usedQueenKeys.add(q.row * size + q.col);
  }

  // Pick a background region among non-shape regions so unassigned cells fill seamlessly.
  // Prefer a single-cat region; fallback to any non-shape region.
  const background = singleRegs.length > 0
    ? singleRegs[Math.floor(random() * singleRegs.length)]
    : denPaths.length > 0
    ? denPaths[0].reg
    : shapeReg;

  if (background === -1) return null;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === -1) grid[r][c] = background;
    }
  }

  // If background is disconnected due to shape/pillars/denPaths, grow unassigned cells via BFS from non-blocked seeds instead
  if (!isRegionConnected(grid, size, background, blockedSet)) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!blockedSet.has(r * size + c) && !protectedKeys.has(r * size + c)) grid[r][c] = -1;
      }
    }
    const growableRegs = new Set<number>([...singleRegs, ...denPaths.map(dp => dp.reg)]);
    if (growableRegs.size === 0) return null;
    const frontier = shuffle(Array.from({ length: size * size }, (_, i) => i), random);
    let progress = true;
    while (progress) {
      progress = false;
      for (const key of frontier) {
        const r = Math.floor(key / size), c = key % size;
        if (blockedSet.has(key) || grid[r][c] !== -1) continue;
        const adj = new Set<number>();
        for (const [dr, dc] of DIRS) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet.has(nr * size + nc) && growableRegs.has(grid[nr][nc])) {
            adj.add(grid[nr][nc]);
          }
        }
        if (adj.size > 0) {
          const choices = shuffle([...adj], random);
          grid[r][c] = choices[0];
          progress = true;
        }
      }
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (blockedSet.has(r * size + c) && grid[r][c] === -1) grid[r][c] = background;
        if (!blockedSet.has(r * size + c) && grid[r][c] === -1) return null;
      }
    }
  }

  // Build puzzle object (normalize doubleRegion vs doubleRegions)
  const doubleSorted = [...doubleRegionsList].sort((a, b) => a - b);
  let givenCats: Coordinate[] | undefined;
  if (wantAnchors) {
    const anchorCount = spec.anchorCount ?? 1;
    // Prefer picking queens NOT inside shape or protected dens
    const pool = shuffle([...queens], random);
    givenCats = pool.slice(0, anchorCount).sort((a, b) => a.row - b.row);
  }

  const allowDisjoint = Boolean(wantArch || shapeTemplate?.disjoint);
  const puzzle: Puzzle = {
    id: 'cand-c10',
    size,
    regions: grid,
    solution: queens,
    generatorVersion: 4,
    ...(allowDisjoint ? { allowDisjointRegions: true } : {}),
    ...(blockedCells.length > 0 ? { blockedCells } : {}),
    ...(givenCats ? { givenCats } : {}),
    ...(doubleSorted.length === 1 ? { doubleRegion: doubleSorted[0] } : {}),
    ...(doubleSorted.length >= 2 ? { doubleRegions: doubleSorted } : {}),
    ...(shapeTemplate ? { hiddenShape: shapeTemplate.name } : {}),
  };

  // Ensure initial puzzle has a unique solution (or relax toward unique solution if starting from BFS fill)
  const isAlreadyUnique = () => solvePuzzle(puzzle, 2).length === 1;
  if (!isAlreadyUnique()) return null;

  // Never grow into shapeReg if shapeTemplate is set
  const mutableRegs = new Set<number>(Array.from({ length: regionCount }, (_, i) => i).filter(r => r !== shapeReg));
  const regSizes = new Array<number>(regionCount).fill(0);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!blockedSet.has(r * size + c)) regSizes[grid[r][c]]++;
    }
  }

  // Grow & shape territories while preserving uniqueness & protected cells
  const rounds = wantLab ? size + 2 : wantEqual ? size + 2 : size;
  for (let round = 0; round < rounds; round++) {
    let changed = false;
    const keys = shuffle(Array.from({ length: size * size }, (_, i) => i), random);
    for (const key of keys) {
      const r = Math.floor(key / size), c = key % size;
      if (blockedSet.has(key) || protectedKeys.has(key)) continue;
      const fromReg = grid[r][c];
      if (!mutableRegs.has(fromReg) || regSizes[fromReg] <= 1) continue;

      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet.has(nr * size + nc)) {
          const toReg = grid[nr][nc];
          if (toReg !== fromReg && mutableRegs.has(toReg)) neighbors.add(toReg);
        }
      }
      if (neighbors.size === 0) continue;

      let cands = [...neighbors];
      if (wantLab) {
        cands = cands.filter(toReg => !creates2x2(grid, size, r, c, toReg, blockedSet));
        if (cands.length === 0) continue;
      } else if (wantEqual) {
        cands.sort((a, b) => regSizes[a] - regSizes[b]);
        if (regSizes[cands[0]] >= regSizes[fromReg]) continue;
      } else if (wantNoGimme || wantAnchors) {
        // Favor shifting from bigger regions to smaller regions so fewer trivial singles remain
        cands.sort((a, b) => regSizes[a] - regSizes[b]);
        if (regSizes[cands[0]] >= regSizes[fromReg] && regSizes[fromReg] <= 3) continue;
      } else {
        cands = shuffle(cands, random);
      }

      for (const toReg of cands) {
        grid[r][c] = toReg;
        if ((allowDisjoint || isRegionConnected(grid, size, fromReg, blockedSet)) && solvePuzzle(puzzle, 2).length === 1) {
          regSizes[fromReg]--;
          regSizes[toReg]++;
          changed = true;
          break;
        }
        grid[r][c] = fromReg;
      }
    }
    if (!changed) break;
  }

  // If archipelago is requested, explicitly carve split island territories up to target disjointCount
  if (wantArch) {
    const targetDisjoint = Math.min(spec.disjointCount ?? 2, regionCount - (shapeTemplate ? 1 : 0));
    const maxAttempts = size * size * 4;
    for (let step = 0; step < maxAttempts; step++) {
      const curDis = countAllDisjoint(grid, size, blockedSet, regionCount);
      if (curDis >= targetDisjoint) break;
      const nonSplitRegs = shuffle(
        [...mutableRegs].filter(reg => isRegionConnected(grid, size, reg, blockedSet)),
        random
      );
      if (nonSplitRegs.length === 0) break;
      const targetReg = nonSplitRegs[0];
      const candidates = shuffle(Array.from({ length: size * size }, (_, i) => i), random);
      for (const key of candidates) {
        const r = Math.floor(key / size), c = key % size;
        if (blockedSet.has(key) || protectedKeys.has(key)) continue;
        const fromReg = grid[r][c];
        if (fromReg === targetReg || !mutableRegs.has(fromReg) || regSizes[fromReg] <= 1) continue;
        // Must NOT touch targetReg orthogonally -> creates a genuine disjoint island!
        let touchesTarget = false;
        for (const [dr, dc] of DIRS) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet.has(nr * size + nc) && grid[nr][nc] === targetReg) {
            touchesTarget = true;
            break;
          }
        }
        if (touchesTarget) continue;
        grid[r][c] = targetReg;
        if (solvePuzzle(puzzle, 2).length === 1) {
          regSizes[fromReg]--;
          regSizes[targetReg]++;
          break;
        }
        grid[r][c] = fromReg;
      }
    }
    const minDis = shapeTemplate?.disjoint ? 1 : Math.min(targetDisjoint, size <= 5 ? 1 : 2);
    if (countAllDisjoint(grid, size, blockedSet, regionCount) < minDis) return null;
  }

  // If labyrinth is requested, enforce low 2x2 block count
  if (wantLab) {
    const maxBlocks = size <= 6 ? 1 : Math.max(2, Math.floor((size - 1) * (size - 1) * 0.14));
    if (countMonochromatic2x2(grid, size, blockedSet) > maxBlocks) return null;
  }

  // If no_gimme is requested, ensure no 1-cell regions and logic needed before first cat
  if (wantNoGimme) {
    const minTarget = size <= 5 ? 2 : 3;
    if (Math.min(...regSizes) < minTarget) return null;
    if (analyzePuzzleDifficulty(puzzle).stepsBeforeFirstCat < 1) return null;
  }

  // If anchors requested, relax non-protected cells to make EVERY anchor cat strictly essential
  if (wantAnchors && givenCats && givenCats.length > 0) {
    const allEssential = () =>
      givenCats!.every((_, idx) => {
        const subset = givenCats!.filter((__, j) => j !== idx);
        return solvePuzzle({ ...puzzle, givenCats: subset.length ? subset : undefined }, 2).length >= 2;
      });

    if (!allEssential()) {
      for (let pass = 0; pass < size * 4; pass++) {
        if (allEssential()) break;
        let relaxed = false;
        for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
          const r = Math.floor(key / size), c = key % size;
          if (blockedSet.has(key) || protectedKeys.has(key)) continue;
          const fromReg = grid[r][c];
          if (!mutableRegs.has(fromReg) || regSizes[fromReg] <= 1) continue;
          const neighbors = new Set<number>();
          for (const [dr, dc] of DIRS) {
            const nr = r + dr, nc = c + dc;
            if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet.has(nr * size + nc)) {
              const toReg = grid[nr][nc];
              if (toReg !== fromReg && mutableRegs.has(toReg)) neighbors.add(toReg);
            }
          }
          for (const toReg of shuffle([...neighbors], random)) {
            if (regSizes[fromReg] <= 2 && Math.max(...regSizes) >= 4) continue;
            grid[r][c] = toReg;
            if ((allowDisjoint || isRegionConnected(grid, size, fromReg, blockedSet)) && solvePuzzle(puzzle, 2).length === 1) {
              regSizes[fromReg]--;
              regSizes[toReg]++;
              relaxed = true;
              break;
            }
            grid[r][c] = fromReg;
          }
          if (relaxed && allEssential()) break;
        }
        if (!relaxed) break;
      }
    }
    if (!allEssential()) return null;
  }

  // Verify hidden shape survived untouched
  if (shapeTemplate && !gridContainsHiddenShape(grid, size, shapeTemplate.name, blockedCells)) {
    return null;
  }

  // Ensure exact uniqueness & integrity
  if (!validatePuzzleIntegrity(puzzle).valid) return null;
  return puzzle;
}

function main() {
  const existing = CAMPAIGNS.filter(c => c.number < 10).flatMap(c => c.levels);
  const template = CAMPAIGNS[0].levels;
  const fingerprints = new Set<string>([
    ...existing.map(mapFingerprint),
    ...PATTERN_MAPS.map(mapFingerprint),
  ]);

  const specs = buildCampaign10Specs(template);
  const levels: CampaignLevel[] = [];
  let shapePoolIdx = 0;

  for (let pos = 0; pos < template.length; pos++) {
    const orig = template[pos];
    const levelNumber = 901 + pos;
    const spec = specs[pos];
    const size = orig.size;

    let bestCandidate: { puzzle: Puzzle; score: number; bucket: DifficultyBucket; disjoint: number } | null = null;
    const isAnchorLevel = spec.twists.includes('anchors');
    const maxAttempts = isAnchorLevel ? 1200 : size <= 7 ? 180 : size <= 10 ? 150 : 120;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const seed = hashString(`FrankieDoku:campaign-10:${levelNumber}:${spec.twists.join('+')}:${attempt}`);
      const candidate = buildCompositeCandidate(spec, size, seed, pos, shapePoolIdx + attempt);
      if (!candidate) continue;

      const fp = mapFingerprint(candidate);
      if (fingerprints.has(fp)) continue;

      const integrity = validatePuzzleIntegrity(candidate);
      if (!integrity.valid) continue;

      const independent = validateMap(candidate);
      if (!independent.valid) continue;

      const prodSols = solvePuzzle(candidate, 2);
      if (JSON.stringify(prodSols) !== JSON.stringify(independent.solutions)) continue;

      // Verify hints work with BOTH autoCross=false and autoCross=true
      const hintManual = generateHint(candidate, newGame(candidate, 'campaign', null, false).cells);
      const hintAuto = generateHint(candidate, newGame(candidate, 'campaign', null, true).cells);
      if (!hintManual || !hintAuto) continue;

      const diff = getPuzzleDifficultyInfo(candidate);
      const bucket: DifficultyBucket = diff.isSuperHard ? 'super' : diff.isHard ? 'hard' : 'normal';

      // Sparse anchor levels MUST be SUPER-HARD
      if (isAnchorLevel && bucket !== 'super') continue;

      const bSet = new Set((candidate.blockedCells ?? []).map(b => b.row * size + b.col));
      const doubleSpec = getPuzzleDoubleRegions(candidate);
      const regCnt = doubleSpec === undefined ? size : size - (Array.isArray(doubleSpec) ? doubleSpec.length : 1);
      const dis = countAllDisjoint(candidate.regions, size, bSet, regCnt);

      if (bucket === spec.targetBucket) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
        break;
      }

      if (!bestCandidate) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
      } else if (spec.targetBucket === 'super' && diff.score > bestCandidate.score) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
      } else if (spec.targetBucket === 'hard') {
        const bestIsSuper = bestCandidate.bucket === 'super';
        if (bestIsSuper && bucket !== 'super') bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
        else if (diff.score > bestCandidate.score && bucket !== 'super') bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
      } else if (spec.targetBucket === 'normal' && diff.score < bestCandidate.score) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket, disjoint: dis };
      }
    }

    if (!bestCandidate) {
      throw new Error(`Failed to generate level-${levelNumber} (${size}x${size}, [${spec.twists.join('+')}], target=${spec.targetBucket})`);
    }

    if (spec.useHiddenShape) shapePoolIdx++;
    const chosen = bestCandidate.puzzle;
    fingerprints.add(mapFingerprint(chosen));

    const namePrefix = spec.twists.map(t => TWIST_LABEL_WORD[t]).join(' + ');

    const level: CampaignLevel = {
      id: `level-${levelNumber}`,
      size: chosen.size,
      regions: chosen.regions,
      solution: chosen.solution,
      generatorVersion: 4,
      name: `${namePrefix} #${pos + 1} · C10`,
      difficulty: orig.difficulty,
      ...(chosen.allowDisjointRegions ? { allowDisjointRegions: true } : {}),
      ...(chosen.blockedCells ? { blockedCells: chosen.blockedCells } : {}),
      ...(chosen.givenCats ? { givenCats: chosen.givenCats } : {}),
      ...(chosen.doubleRegion !== undefined ? { doubleRegion: chosen.doubleRegion } : {}),
      ...(chosen.doubleRegions !== undefined ? { doubleRegions: chosen.doubleRegions } : {}),
      ...(chosen.hiddenShape ? { hiddenShape: chosen.hiddenShape } : {}),
      twist: spec.twists[0],
      ...(spec.twists.length > 1 ? { twists: spec.twists } : {}),
      levelNumber,
      tier: getTierForPosition(pos + 1).name,
      mirrorsLevelId: orig.id,
    };
    levels.push(level);

    if ((pos + 1) % 10 === 0 || pos === template.length - 1) {
      const hardCnt = levels.filter(l => getPuzzleDifficultyInfo(l).isHard).length;
      const superCnt = levels.filter(l => getPuzzleDifficultyInfo(l).isSuperHard).length;
      const shapeCnt = levels.filter(l => Boolean(l.hiddenShape)).length;
      const comboCnt = levels.filter(l => (l.twists?.length ?? 0) >= 2).length;
      console.log(
        `Generated ${pos + 1}/100 (latest: level-${levelNumber} ${size}x${size} [${spec.twists.join('+')}], score=${bestCandidate.score} [${bestCandidate.bucket}], hard=${hardCnt}, super=${superCnt}, shapes=${shapeCnt}, combos=${comboCnt})`
      );
    }
  }

  // Summary stats
  const pillarCounts = new Map<number, number>();
  const splitCounts = new Map<number, number>();
  const denCounts = new Map<number, number>();
  let anchorLevels = 0;
  let normal = 0, hard = 0, sup = 0;
  let combos = 0, shapes = 0;
  for (const lvl of levels) {
    const info = getPuzzleDifficultyInfo(lvl);
    if (info.isSuperHard) { sup++; hard++; }
    else if (info.isHard) hard++;
    else normal++;
    if ((lvl.twists?.length ?? 0) >= 2) combos++;
    if (lvl.hiddenShape) shapes++;
    if (lvl.givenCats?.length) anchorLevels++;
    if (lvl.blockedCells?.length) pillarCounts.set(lvl.blockedCells.length, (pillarCounts.get(lvl.blockedCells.length) ?? 0) + 1);
    const dCnt = lvl.doubleRegions?.length ?? (lvl.doubleRegion !== undefined ? 1 : 0);
    if (dCnt > 0) denCounts.set(dCnt, (denCounts.get(dCnt) ?? 0) + 1);
    if (lvl.allowDisjointRegions) {
      const bSet = new Set((lvl.blockedCells ?? []).map(b => b.row * lvl.size + b.col));
      const d = countAllDisjoint(lvl.regions, lvl.size, bSet, lvl.size - dCnt);
      splitCounts.set(d, (splitCounts.get(d) ?? 0) + 1);
    }
  }
  console.log('--- Campaign 10 Summary ---');
  console.log(`Difficulty: Normal=${normal}, HARD+SUPER=${hard} (SUPER=${sup})`);
  console.log(`Combos (>=2 features): ${combos}, Hidden Shapes: ${shapes}, Anchor Levels: ${anchorLevels}`);
  console.log('Pillar counts:', Object.fromEntries([...pillarCounts.entries()].sort((a, b) => a[0] - b[0])));
  console.log('Split counts:', Object.fromEntries([...splitCounts.entries()].sort((a, b) => a[0] - b[0])));
  console.log('Twin Den counts:', Object.fromEntries([...denCounts.entries()].sort((a, b) => a[0] - b[0])));

  defineCampaign(10, levels);

  const outPath = resolve('src/data/campaigns/campaign-10.ts');
  const rows = levels.map(level => '  ' + JSON.stringify(level)).join(',\n');
  writeFileSync(
    outPath,
    `import type { CampaignLevel } from '../campaign-types';\n\n// Fixed, independently verified maps with wide feature counts, combos, hidden shapes, and sparse super-hard anchors.\nexport const CAMPAIGN_10_LEVELS: CampaignLevel[] = [\n${rows}\n];\n`
  );
  console.log(`Successfully wrote ${levels.length} Campaign 10 levels to ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
