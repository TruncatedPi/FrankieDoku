import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CAMPAIGNS, CAMPAIGN_LEVELS, defineCampaign, type CampaignLevel } from '../src/data/levels';
import { PATTERN_MAPS } from '../src/data/patterns';
import { analyzePuzzleDifficulty, getPuzzleDifficultyInfo } from '../src/engine/difficulty';
import { newGame } from '../src/engine/game';
import { countDisjointRegions, createPRNG, generatePuzzle, generateValidQueens, hashString, shuffle } from '../src/engine/generator';
import { generateHint, getRegionCount, solvePuzzle, validatePuzzleIntegrity } from '../src/engine/solver';
import type { Coordinate, Puzzle, PuzzleTwist } from '../src/engine/types';
import { mapFingerprint } from './map-fingerprint';
import { validateMap } from './map-validator';

const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

const TWIST_NAME_PREFIX: Record<PuzzleTwist, string> = {
  equal_area: 'Fair Shares',
  symmetric: 'Mirror Craft',
  no_gimme: 'Pure Logic',
  labyrinth: 'Silk Maze',
  archipelago: 'Split Isles',
  pillars: 'Stone Pillars',
  anchors: 'Anchor Watch',
  twin_den: 'Twin Den',
  hidden_shape: 'Secret Shape',
};

// Exact counts: equal_area: 13, symmetric: 13, no_gimme: 13, labyrinth: 13,
//               archipelago: 12, pillars: 12, anchors: 12, twin_den: 12 (Total = 100)
export function buildTwistSchedule(): PuzzleTwist[] {
  const tier1: PuzzleTwist[] = [
    'equal_area',
    'symmetric',
    'pillars',
    'twin_den',
    'archipelago',
    'anchors',
    'labyrinth',
    'no_gimme',
    'equal_area',
    'symmetric',
  ];

  const remaining: Record<PuzzleTwist, number> = {
    equal_area: 11,
    symmetric: 11,
    no_gimme: 12,
    labyrinth: 12,
    archipelago: 11,
    pillars: 11,
    anchors: 11,
    twin_den: 11,
    hidden_shape: 0,
  };

  const order: PuzzleTwist[] = [
    'no_gimme',
    'pillars',
    'labyrinth',
    'twin_den',
    'equal_area',
    'archipelago',
    'symmetric',
    'anchors',
  ];

  const schedule: PuzzleTwist[] = [...tier1];
  let cursor = 0;
  while (schedule.length < 100) {
    const prev = schedule[schedule.length - 1];
    // Pick the twist with highest remaining count that differs from prev (breaking ties by rotating cursor)
    let best: PuzzleTwist | null = null;
    let bestScore = -1;
    for (let offset = 0; offset < order.length; offset++) {
      const twist = order[(cursor + offset) % order.length];
      if (remaining[twist] <= 0 || twist === prev) continue;
      // Reserve twin_den for level-900 finale if only 1 left near the end
      const reserve = twist === 'twin_den' && remaining[twist] === 1 && schedule.length < 99 ? -1 : 0;
      const score = remaining[twist] * 10 + reserve * 100 + (order.length - offset) * 0.01;
      if (score > bestScore) {
        bestScore = score;
        best = twist;
      }
    }
    if (!best) throw new Error('Failed to build twist schedule');
    schedule.push(best);
    remaining[best]--;
    cursor = (cursor + 1) % order.length;
  }
  return schedule;
}

type DifficultyBucket = 'normal' | 'hard' | 'super';

function buildDifficultyTargets(template: CampaignLevel[]): DifficultyBucket[] {
  // Per-size desired counts: [normal, hard, super] summing to exact size counts across 100 levels
  const quotas: Record<number, [number, number, number]> = {
    4: [3, 2, 0],
    5: [3, 2, 0],
    6: [4, 3, 1],
    7: [3, 3, 1],
    8: [9, 7, 2],
    9: [8, 6, 3],
    10: [10, 7, 3],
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
    const [nCnt, hCnt, sCnt] = quotas[size];
    // Spread normal, hard, super evenly across occurrences of this size
    const pool: DifficultyBucket[] = [];
    for (let i = 0; i < indices.length; i++) {
      if (i < nCnt) pool.push('normal');
      else if (i < nCnt + hCnt) pool.push('hard');
      else pool.push('super');
    }
    // Interleave so hard/super aren't all clustered at the end
    const interleaved: DifficultyBucket[] = [];
    const normals = pool.filter(b => b === 'normal');
    const hards = pool.filter(b => b === 'hard');
    const supers = pool.filter(b => b === 'super');
    while (interleaved.length < indices.length) {
      if (normals.length) interleaved.push(normals.shift()!);
      if (hards.length) interleaved.push(hards.shift()!);
      if (normals.length && hards.length < normals.length) interleaved.push(normals.shift()!);
      if (supers.length) interleaved.push(supers.shift()!);
    }
    indices.forEach((idx, k) => {
      buckets[idx] = interleaved[k];
    });
  }
  return buckets;
}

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

export function countMonochromatic2x2(grid: number[][], size: number): number {
  let total = 0;
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) {
        total++;
      }
    }
  }
  return total;
}

function creates2x2(grid: number[][], size: number, r: number, c: number, reg: number): boolean {
  for (const [dr, dc] of [[-1, -1], [-1, 0], [0, -1], [0, 0]] as const) {
    const sr = r + dr;
    const sc = c + dc;
    if (sr < 0 || sc < 0 || sr + 1 >= size || sc + 1 >= size) continue;
    let match = true;
    for (const [or, oc] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      const rr = sr + or;
      const cc = sc + oc;
      const val = rr === r && cc === c ? reg : grid[rr][cc];
      if (val !== reg) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

export function computeSymmetryScore(grid: number[][], size: number): number {
  const transforms: Array<(r: number, c: number) => [number, number]> = [
    (r, c) => [size - 1 - r, size - 1 - c], // 180° rotational
    (r, c) => [r, size - 1 - c],            // vertical mirror
    (r, c) => [size - 1 - r, c],            // horizontal mirror
    (r, c) => [c, r],                       // main diagonal
  ];
  let best = 0;
  for (const tf of transforms) {
    const counts = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const [tr, tc] = tf(r, c);
        counts[grid[r][c]][grid[tr][tc]]++;
      }
    }
    // Greedy pairing of region -> mirrored region
    const usedT = new Set<number>();
    const pairs: Array<{ a: number; b: number; w: number }> = [];
    for (let a = 0; a < size; a++) {
      for (let b = 0; b < size; b++) {
        pairs.push({ a, b, w: counts[a][b] });
      }
    }
    pairs.sort((x, y) => y.w - x.w);
    const usedA = new Set<number>();
    let matched = 0;
    for (const p of pairs) {
      if (usedA.has(p.a) || usedT.has(p.b)) continue;
      usedA.add(p.a);
      usedT.add(p.b);
      matched += p.w;
    }
    best = Math.max(best, matched / (size * size));
  }
  return best;
}

function getRegionSizes(grid: number[][], size: number, regionCount: number, blockedSet?: Set<number>): number[] {
  const sizes = new Array<number>(regionCount).fill(0);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (blockedSet?.has(r * size + c)) continue;
      sizes[grid[r][c]]++;
    }
  }
  return sizes;
}

function buildEqualAreaPuzzle(size: number, seed: number): Puzzle | null {
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const background = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });
  const puzzle: Puzzle = { id: 'cand-equal', size, regions: grid, generatorVersion: 3 };
  const sz = getRegionSizes(grid, size, size);

  for (let round = 0; round < size * 2; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== background) {
          neighbors.add(grid[nr][nc]);
        }
      }
      const candidates = [...neighbors].sort((a, b) => sz[a] - sz[b] || (random() - 0.5));
      for (const reg of candidates) {
        if (sz[background] <= 1) break;
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background) && solvePuzzle(puzzle, 2).length === 1) {
          sz[reg]++;
          sz[background]--;
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  const maxDiff = size <= 5 ? 1 : size <= 8 ? 5 : size <= 10 ? size : size + 2;
  const variance = () => sz.reduce((acc, v) => acc + (v - size) ** 2, 0);
  for (let pass = 0; pass < size * 20; pass++) {
    if (Math.max(...sz) - Math.min(...sz) <= 1) break;
    const curVar = variance();
    let moved = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      const fromReg = grid[r][c];
      if (sz[fromReg] <= 1) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== fromReg) {
          neighbors.add(grid[nr][nc]);
        }
      }
      for (const toReg of shuffle([...neighbors], random)) {
        const nextVar = curVar - (sz[fromReg] - size) ** 2 - (sz[toReg] - size) ** 2 + (sz[fromReg] - 1 - size) ** 2 + (sz[toReg] + 1 - size) ** 2;
        if (nextVar > curVar) continue;
        if (nextVar === curVar && random() > 0.35) continue;
        grid[r][c] = toReg;
        if (isRegionConnected(grid, size, fromReg) && solvePuzzle(puzzle, 2).length === 1) {
          sz[fromReg]--;
          sz[toReg]++;
          moved = true;
          break;
        }
        grid[r][c] = fromReg;
      }
      if (moved) break;
    }
    if (!moved) break;
  }

  const sols = solvePuzzle(puzzle, 2);
  if (sols.length !== 1) return null;
  if (Math.max(...sz) - Math.min(...sz) > maxDiff) return null;
  puzzle.solution = sols[0];
  return puzzle;
}

function generateSymmetricQueens180(size: number, random: () => number): Coordinate[] | null {
  const halfRows = Math.floor(size / 2);
  const cols = new Array<number>(size).fill(-1);
  const usedCols = new Set<number>();
  if (size % 2 === 1) {
    const mid = halfRows;
    cols[mid] = mid;
    usedCols.add(mid);
  }
  function place(row: number): boolean {
    if (row === halfRows) {
      if (size % 2 === 1) {
        const mid = halfRows;
        if (Math.abs(cols[mid - 1] - mid) <= 1) return false;
      } else {
        if (Math.abs(cols[halfRows - 1] - cols[halfRows]) <= 1) return false;
      }
      return true;
    }
    const mirrorRow = size - 1 - row;
    for (const col of shuffle(Array.from({ length: size }, (_, i) => i), random)) {
      const mirrorCol = size - 1 - col;
      if (col === mirrorCol || usedCols.has(col) || usedCols.has(mirrorCol)) continue;
      if (row > 0 && Math.abs(cols[row - 1] - col) <= 1) continue;
      cols[row] = col;
      cols[mirrorRow] = mirrorCol;
      usedCols.add(col);
      usedCols.add(mirrorCol);
      if (place(row + 1)) return true;
      cols[row] = -1;
      cols[mirrorRow] = -1;
      usedCols.delete(col);
      usedCols.delete(mirrorCol);
    }
    return false;
  }
  if (!place(0)) return null;
  return cols.map((col, row) => ({ row, col }));
}

function buildSymmetricPuzzle(size: number, seed: number): Puzzle | null {
  const random = createPRNG(seed);
  // Try true 180-degree symmetric queens + paired symmetric region growth first
  const queens = generateSymmetricQueens180(size, random);
  if (queens) {
    const halfRows = Math.floor(size / 2);
    const pairReg = new Array<number>(size);
    let bgReg = 0;
    if (size % 2 === 1) {
      bgReg = halfRows;
      pairReg[bgReg] = bgReg;
    } else {
      bgReg = Math.floor(random() * halfRows);
    }
    // Map each queen row r to its 180-mirrored queen row (size - 1 - r)
    for (let r = 0; r < size; r++) pairReg[r] = size - 1 - r;
    const backgroundA = bgReg;
    const backgroundB = pairReg[bgReg];

    const grid = Array.from({ length: size }, () => new Array<number>(size).fill(-1));
    const seeds = new Set(queens.map(q => q.row * size + q.col));
    queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] !== -1) continue;
        if (size % 2 === 1) {
          grid[r][c] = backgroundA;
        } else {
          // Split background symmetrically between top-half backgroundA and bottom-half backgroundB
          grid[r][c] = r < halfRows || (r === halfRows && c < size / 2) ? backgroundA : backgroundB;
        }
      }
    }
    const puzzle: Puzzle = { id: 'cand-sym', size, regions: grid, solution: queens, generatorVersion: 3 };
    // Ensure initial background is connected and unique; if not, keep growing symmetrically
    const checkAllConnected = () => {
      for (let reg = 0; reg < size; reg++) {
        if (!isRegionConnected(grid, size, reg)) return false;
      }
      return true;
    };

    if (checkAllConnected() && solvePuzzle(puzzle, 2).length === 1) {
      for (let round = 0; round < size; round++) {
        let changed = false;
        const keys = shuffle(Array.from({ length: size * size }, (_, i) => i), random);
        for (const key of keys) {
          const r = Math.floor(key / size);
          const c = key % size;
          const mr = size - 1 - r;
          const mc = size - 1 - c;
          const mKey = mr * size + mc;
          if (seeds.has(key) || seeds.has(mKey)) continue;
          const curA = grid[r][c];
          const curB = grid[mr][mc];
          if (curA !== backgroundA && curA !== backgroundB) continue;
          const neighbors = new Set<number>();
          for (const [dr, dc] of DIRS) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nc >= 0 && nr < size && nc < size) {
              const nReg = grid[nr][nc];
              if (nReg !== backgroundA && nReg !== backgroundB) neighbors.add(nReg);
            }
          }
          for (const reg of shuffle([...neighbors], random)) {
            const pReg = pairReg[reg];
            grid[r][c] = reg;
            grid[mr][mc] = pReg;
            if (
              isRegionConnected(grid, size, curA) &&
              (curB === curA || isRegionConnected(grid, size, curB)) &&
              isRegionConnected(grid, size, reg) &&
              (pReg === reg || isRegionConnected(grid, size, pReg)) &&
              solvePuzzle(puzzle, 2).length === 1
            ) {
              changed = true;
              break;
            }
            grid[r][c] = curA;
            grid[mr][mc] = curB;
          }
        }
        if (!changed) break;
      }
      if (checkAllConnected() && computeSymmetryScore(grid, size) >= 0.85 && solvePuzzle(puzzle, 2).length === 1) {
        return puzzle;
      }
    }
  }

  // Fallback: mirror-paired growth from any queens with minimal symmetry-breaking cells (>= 78% symmetric)
  const q2 = generateValidQueens(size, random);
  const bg = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(bg));
  const seeds = new Set(q2.map(q => q.row * size + q.col));
  q2.forEach((q, reg) => { grid[q.row][q.col] = reg; });
  const puzzle: Puzzle = { id: 'cand-sym2', size, regions: grid, solution: q2, generatorVersion: 3 };
  const tfType = Math.floor(random() * 3);
  const partner = (r: number, c: number): [number, number] =>
    tfType === 0 ? [size - 1 - r, size - 1 - c] : tfType === 1 ? [r, size - 1 - c] : [size - 1 - r, c];
  const regMap = Array.from({ length: size }, (_, reg) => {
    const [pr, pc] = partner(q2[reg].row, q2[reg].col);
    // Find nearest queen in transformed space
    let best = reg;
    let bestDist = Infinity;
    for (let i = 0; i < size; i++) {
      const d = Math.abs(q2[i].row - pr) + Math.abs(q2[i].col - pc);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  });

  for (let round = 0; round < size; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (seeds.has(key) || grid[r][c] !== bg) continue;
      const [pr, pc] = partner(r, c);
      const pKey = pr * size + pc;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== bg) neighbors.add(grid[nr][nc]);
      }
      for (const reg of shuffle([...neighbors], random)) {
        const pReg = regMap[reg];
        const prevP = grid[pr][pc];
        grid[r][c] = reg;
        const pairedOk = !seeds.has(pKey) && prevP === bg && pReg !== bg && isRegionConnected(grid, size, pReg);
        if (pairedOk) grid[pr][pc] = pReg;
        if (isRegionConnected(grid, size, bg) && isRegionConnected(grid, size, reg) && solvePuzzle(puzzle, 2).length === 1) {
          changed = true;
          break;
        }
        grid[r][c] = bg;
        if (pairedOk) grid[pr][pc] = prevP;
      }
    }
    if (!changed) break;
  }
  if (computeSymmetryScore(grid, size) >= 0.78 && solvePuzzle(puzzle, 2).length === 1) {
    return puzzle;
  }
  return null;
}

function buildNoGimmePuzzle(size: number, seed: number): Puzzle | null {
  const minTarget = size <= 5 ? 2 : 3;
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const background = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  const seeds = new Set(queens.map(q => q.row * size + q.col));
  queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });
  const puzzle: Puzzle = { id: 'cand-nogimme', size, regions: grid, solution: queens, generatorVersion: 3 };
  const regSizes = getRegionSizes(grid, size, size);

  for (let round = 0; round < size * 2; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (seeds.has(key) || grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== background) neighbors.add(grid[nr][nc]);
      }
      const candidates = [...neighbors].sort((a, b) => {
        const aNeed = regSizes[a] < minTarget ? 0 : 1;
        const bNeed = regSizes[b] < minTarget ? 0 : 1;
        if (aNeed !== bNeed) return aNeed - bNeed;
        return regSizes[a] - regSizes[b];
      });
      for (const reg of candidates) {
        if (regSizes[background] - 1 < minTarget) break;
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background) && solvePuzzle(puzzle, 2).length === 1) {
          regSizes[reg]++;
          regSizes[background]--;
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  // Rescue any remaining small regions by stealing from larger neighbors
  for (let pass = 0; pass < size * 3; pass++) {
    if (Math.min(...regSizes) >= minTarget) break;
    let moved = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (seeds.has(key)) continue;
      const fromReg = grid[r][c];
      if (regSizes[fromReg] <= minTarget) continue;
      for (const [dr, dc] of shuffle([...DIRS], random)) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
        const toReg = grid[nr][nc];
        if (toReg === fromReg || regSizes[toReg] >= minTarget) continue;
        grid[r][c] = toReg;
        if (isRegionConnected(grid, size, fromReg) && solvePuzzle(puzzle, 2).length === 1) {
          regSizes[fromReg]--;
          regSizes[toReg]++;
          moved = true;
          break;
        }
        grid[r][c] = fromReg;
      }
      if (moved) break;
    }
    if (!moved) break;
  }

  if (Math.min(...regSizes) < minTarget) return null;
  if (solvePuzzle(puzzle, 2).length !== 1) return null;
  if (analyzePuzzleDifficulty(puzzle).stepsBeforeFirstCat < 1) return null;
  return puzzle;
}

function buildLabyrinthPuzzle(size: number, seed: number): Puzzle | null {
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const background = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  const seeds = new Set(queens.map(q => q.row * size + q.col));
  queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });
  const puzzle: Puzzle = { id: 'cand-labyrinth', size, regions: grid, solution: queens, generatorVersion: 3 };

  const countAdj = (r: number, c: number, reg: number) => {
    let cnt = 0;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] === reg) cnt++;
    }
    return cnt;
  };

  for (let round = 0; round < size + 2; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (seeds.has(key) || grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== background) neighbors.add(grid[nr][nc]);
      }
      // Prefer 1-neighbor ribbon extensions that do not create 2x2 blocks
      const candidates = [...neighbors]
        .filter(reg => !creates2x2(grid, size, r, c, reg))
        .sort((a, b) => countAdj(r, c, a) - countAdj(r, c, b));
      for (const reg of candidates) {
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background) && solvePuzzle(puzzle, 2).length === 1) {
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  // Break any remaining 2x2 blocks inside background by transferring one corner outward
  for (let pass = 0; pass < size * 3; pass++) {
    let fixed = false;
    for (let r = 0; r < size - 1 && !fixed; r++) {
      for (let c = 0; c < size - 1 && !fixed; c++) {
        const v = grid[r][c];
        if (grid[r][c + 1] !== v || grid[r + 1][c] !== v || grid[r + 1][c + 1] !== v) continue;
        for (const [cr, cc] of shuffle([[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]] as const, random)) {
          if (seeds.has(cr * size + cc)) continue;
          for (const [dr, dc] of DIRS) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
            const toReg = grid[nr][nc];
            if (toReg === v || creates2x2(grid, size, cr, cc, toReg)) continue;
            grid[cr][cc] = toReg;
            if (isRegionConnected(grid, size, v) && solvePuzzle(puzzle, 2).length === 1) {
              fixed = true;
              break;
            }
            grid[cr][cc] = v;
          }
          if (fixed) break;
        }
      }
    }
    if (!fixed) break;
  }

  const maxBlocks = size <= 6 ? 0 : Math.max(1, Math.floor((size - 1) * (size - 1) * 0.12));
  if (countMonochromatic2x2(grid, size) > maxBlocks) return null;
  if (solvePuzzle(puzzle, 2).length !== 1) return null;
  return puzzle;
}

function buildArchipelagoPuzzle(size: number, seed: number): Puzzle | null {
  const disjointCount = size <= 5 ? 1 : size <= 7 ? 2 : size <= 9 ? 2 + (seed % 2) : 3 + (seed % 2);
  try {
    const p = generatePuzzle(size, seed, 60, Math.min(disjointCount, size - 1));
    if (countDisjointRegions(p.regions, size) < (size <= 5 ? 1 : 2)) return null;
    return p;
  } catch {
    return null;
  }
}

function pickPillarLayout(size: number, seed: number, queens: Coordinate[]): Coordinate[] {
  const queenSet = new Set(queens.map(q => q.row * size + q.col));
  const candidates: Coordinate[][] = [];
  const mid = Math.floor(size / 2);

  if (size === 4) {
    for (const [r, c] of [[0, 0], [0, 3], [3, 0], [3, 3], [1, 1], [1, 2], [2, 1], [2, 2]]) {
      candidates.push([{ row: r, col: c }]);
    }
  } else {
    // Symmetric 180-degree pairs
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const mr = size - 1 - r;
        const mc = size - 1 - c;
        if (r * size + c >= mr * size + mc) continue;
        candidates.push([{ row: r, col: c }, { row: mr, col: mc }]);
      }
    }
    if (size >= 7) {
      candidates.push([
        { row: 1, col: 1 },
        { row: 1, col: size - 2 },
        { row: size - 2, col: 1 },
        { row: size - 2, col: size - 2 },
      ]);
      candidates.push([
        { row: 0, col: mid },
        { row: size - 1, col: mid },
        { row: mid, col: 0 },
        { row: mid, col: size - 1 },
      ]);
    }
    if (size >= 10) {
      candidates.push([
        { row: 1, col: 1 },
        { row: 1, col: size - 2 },
        { row: size - 2, col: 1 },
        { row: size - 2, col: size - 2 },
        { row: mid, col: mid },
        { row: mid - 1, col: mid - 1 },
      ]);
    }
  }

  const random = createPRNG(seed);
  for (const layout of shuffle(candidates, random)) {
    if (layout.some(p => queenSet.has(p.row * size + p.col))) continue;
    // Ensure non-blocked grid is connected so background stays connected
    const blockedSet = new Set(layout.map(p => p.row * size + p.col));
    const dummyGrid = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    if (isRegionConnected(dummyGrid, size, 0, blockedSet)) return layout;
  }
  return [];
}

function buildPillarsPuzzle(size: number, seed: number): Puzzle | null {
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const blockedCells = pickPillarLayout(size, seed, queens);
  if (blockedCells.length === 0) return null;

  const blockedSet = new Set(blockedCells.map(b => b.row * size + b.col));
  const background = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  const seeds = new Set(queens.map(q => q.row * size + q.col));
  queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });

  const puzzle: Puzzle = {
    id: 'cand-pillars',
    size,
    regions: grid,
    solution: queens,
    blockedCells,
    generatorVersion: 3,
  };

  for (let round = 0; round < size; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (blockedSet.has(key) || seeds.has(key) || grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && !blockedSet.has(nr * size + nc) && grid[nr][nc] !== background) {
          neighbors.add(grid[nr][nc]);
        }
      }
      for (const reg of shuffle([...neighbors], random)) {
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background, blockedSet) && solvePuzzle(puzzle, 2).length === 1) {
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  if (!validatePuzzleIntegrity(puzzle).valid) return null;
  return puzzle;
}

function buildAnchorsPuzzle(size: number, seed: number, pos: number): Puzzle | null {
  if (size < 5) return null;
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const anchorCount = size <= 8 ? 1 : pos % 2 === 0 ? 2 : 1;
  const shuffledQueens = shuffle([...queens], random);
  const givenCats = shuffledQueens.slice(0, anchorCount).sort((a, b) => a.row - b.row);

  const background = Math.floor(random() * size);
  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  const seeds = new Set(queens.map(q => q.row * size + q.col));
  queens.forEach((q, reg) => { grid[q.row][q.col] = reg; });

  const puzzle: Puzzle = {
    id: 'cand-anchors',
    size,
    regions: grid,
    solution: queens,
    givenCats,
    generatorVersion: 3,
  };

  for (let round = 0; round < size; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (seeds.has(key) || grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== background) neighbors.add(grid[nr][nc]);
      }
      for (const reg of shuffle([...neighbors], random)) {
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background) && solvePuzzle(puzzle, 2).length === 1) {
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  // Ensure every anchor cat is mathematically essential:
  // removing ANY single givenCat must allow >= 2 solutions, while keeping all givenCats has === 1 solution.
  const allEssential = () =>
    givenCats.every((_, idx) => {
      const subset = givenCats.filter((__, j) => j !== idx);
      return solvePuzzle({ ...puzzle, givenCats: subset.length ? subset : undefined }, 2).length >= 2;
    });

  if (!allEssential()) {
    // Relax 1..3 non-seed cells around givenCats' rows/cols into neighboring regions to create an alternate global solution that only the anchors rule out
    for (let pass = 0; pass < size * 3; pass++) {
      if (allEssential()) break;
      let relaxed = false;
      for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
        const r = Math.floor(key / size);
        const c = key % size;
        if (seeds.has(key)) continue;
        const fromReg = grid[r][c];
        const neighbors = new Set<number>();
        for (const [dr, dc] of DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== fromReg) neighbors.add(grid[nr][nc]);
        }
        for (const toReg of shuffle([...neighbors], random)) {
          grid[r][c] = toReg;
          if (isRegionConnected(grid, size, fromReg) && solvePuzzle(puzzle, 2).length === 1) {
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

  if (!allEssential() || !validatePuzzleIntegrity(puzzle).valid) return null;
  return puzzle;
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

function buildTwinDenPuzzle(size: number, seed: number, pos: number): Puzzle | null {
  const random = createPRNG(seed);
  const queens = generateValidQueens(size, random);
  const regionCount = size - 1;
  const doubleRegion = pos % regionCount;

  // Pick two queens to share doubleRegion, preferring nearby pairs so the Twin Den path stays compact
  const order = shuffle([...queens], random);
  let pairA = order[0];
  let pairB = order[1];
  let bestPath: Coordinate[] | null = null;
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      const others = new Set(
        order.filter((_, k) => k !== i && k !== j).map(q => q.row * size + q.col)
      );
      const path = findShortestPath(size, order[i], order[j], others);
      if (path && (!bestPath || path.length < bestPath.length)) {
        bestPath = path;
        pairA = order[i];
        pairB = order[j];
      }
    }
  }
  if (!bestPath) return null;

  const remainingQueens = queens.filter(
    q => !(q.row === pairA.row && q.col === pairA.col) && !(q.row === pairB.row && q.col === pairB.col)
  );
  const singleRegs = Array.from({ length: regionCount }, (_, i) => i).filter(r => r !== doubleRegion);
  const background = singleRegs[Math.floor(random() * singleRegs.length)];

  const grid = Array.from({ length: size }, () => new Array<number>(size).fill(background));
  const protectedKeys = new Set<number>();
  for (const cell of bestPath) {
    grid[cell.row][cell.col] = doubleRegion;
    protectedKeys.add(cell.row * size + cell.col);
  }
  remainingQueens.forEach((q, idx) => {
    grid[q.row][q.col] = singleRegs[idx];
    protectedKeys.add(q.row * size + q.col);
  });

  if (!isRegionConnected(grid, size, background)) return null;

  const puzzle: Puzzle = {
    id: 'cand-twinden',
    size,
    regions: grid,
    solution: queens,
    doubleRegion,
    generatorVersion: 3,
  };

  for (let round = 0; round < size; round++) {
    let changed = false;
    for (const key of shuffle(Array.from({ length: size * size }, (_, i) => i), random)) {
      const r = Math.floor(key / size);
      const c = key % size;
      if (protectedKeys.has(key) || grid[r][c] !== background) continue;
      const neighbors = new Set<number>();
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] !== background) neighbors.add(grid[nr][nc]);
      }
      for (const reg of shuffle([...neighbors], random)) {
        grid[r][c] = reg;
        if (isRegionConnected(grid, size, background) && solvePuzzle(puzzle, 2).length === 1) {
          changed = true;
          break;
        }
        grid[r][c] = background;
      }
    }
    if (!changed) break;
  }

  if (!validatePuzzleIntegrity(puzzle).valid) return null;
  return puzzle;
}

function buildCandidateForTwist(twist: PuzzleTwist, size: number, seed: number, pos: number): Puzzle | null {
  switch (twist) {
    case 'equal_area':
      return buildEqualAreaPuzzle(size, seed);
    case 'symmetric':
      return buildSymmetricPuzzle(size, seed);
    case 'no_gimme':
      return buildNoGimmePuzzle(size, seed);
    case 'labyrinth':
      return buildLabyrinthPuzzle(size, seed);
    case 'archipelago':
      return buildArchipelagoPuzzle(size, seed);
    case 'pillars':
      return buildPillarsPuzzle(size, seed);
    case 'anchors':
      return buildAnchorsPuzzle(size, seed, pos);
    case 'twin_den':
      return buildTwinDenPuzzle(size, seed, pos);
    default:
      return null;
  }
}

function main() {
  const existing = CAMPAIGNS.filter(c => c.number < 9).flatMap(c => c.levels);
  const template = CAMPAIGNS[0].levels;
  const fingerprints = new Set<string>([
    ...existing.map(mapFingerprint),
    ...PATTERN_MAPS.map(mapFingerprint),
  ]);

  const schedule = buildTwistSchedule();
  const targets = buildDifficultyTargets(template);
  const levels: CampaignLevel[] = [];

  for (let pos = 0; pos < template.length; pos++) {
    const orig = template[pos];
    const levelNumber = 801 + pos;
    const twist = schedule[pos];
    const targetBucket = targets[pos];
    const size = orig.size;

    let bestCandidate: { puzzle: Puzzle; score: number; bucket: DifficultyBucket } | null = null;
    const maxAttempts = size <= 8 ? 140 : size <= 10 ? 110 : 75;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const seed = hashString(`FrankieDoku:campaign-9:${levelNumber}:${twist}:${attempt}`);
      const candidate = buildCandidateForTwist(twist, size, seed, pos);
      if (!candidate) continue;

      const fp = mapFingerprint(candidate);
      if (fingerprints.has(fp)) continue;

      const integrity = validatePuzzleIntegrity(candidate);
      if (!integrity.valid) continue;

      const independent = validateMap(candidate);
      if (!independent.valid) continue;

      const prodSols = solvePuzzle(candidate, 2);
      if (JSON.stringify(prodSols) !== JSON.stringify(independent.solutions)) continue;

      const initialGame = newGame(candidate, 'campaign');
      const hint = generateHint(candidate, initialGame.cells);
      if (!hint) continue;

      const diff = getPuzzleDifficultyInfo(candidate);
      const bucket: DifficultyBucket = diff.isSuperHard ? 'super' : diff.isHard ? 'hard' : 'normal';

      if (bucket === targetBucket) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket };
        break;
      }

      if (!bestCandidate) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket };
      } else if (targetBucket === 'super' && diff.score > bestCandidate.score) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket };
      } else if (targetBucket === 'hard') {
        const bestIsSuper = bestCandidate.bucket === 'super';
        if (bestIsSuper && bucket !== 'super') bestCandidate = { puzzle: candidate, score: diff.score, bucket };
        else if (diff.score > bestCandidate.score && bucket !== 'super') bestCandidate = { puzzle: candidate, score: diff.score, bucket };
      } else if (targetBucket === 'normal' && diff.score < bestCandidate.score) {
        bestCandidate = { puzzle: candidate, score: diff.score, bucket };
      }
    }

    if (!bestCandidate) {
      throw new Error(`Failed to generate level-${levelNumber} (${size}x${size}, ${twist})`);
    }

    const chosen = bestCandidate.puzzle;
    fingerprints.add(mapFingerprint(chosen));

    const level: CampaignLevel = {
      id: `level-${levelNumber}`,
      size: chosen.size,
      regions: chosen.regions,
      solution: chosen.solution,
      generatorVersion: chosen.generatorVersion ?? 3,
      name: `${TWIST_NAME_PREFIX[twist]} #${pos + 1} · Campaign 9`,
      difficulty: orig.difficulty,
      ...(chosen.allowDisjointRegions ? { allowDisjointRegions: true } : {}),
      ...(chosen.blockedCells ? { blockedCells: chosen.blockedCells } : {}),
      ...(chosen.givenCats ? { givenCats: chosen.givenCats } : {}),
      ...(chosen.doubleRegion !== undefined ? { doubleRegion: chosen.doubleRegion } : {}),
      twist,
      levelNumber,
      tier: orig.tier,
      mirrorsLevelId: orig.id,
    };
    levels.push(level);

    if ((pos + 1) % 10 === 0 || pos === template.length - 1) {
      const hardSoFar = levels.filter(l => {
        const d = getPuzzleDifficultyInfo(l);
        return d.isHard;
      }).length;
      const superSoFar = levels.filter(l => getPuzzleDifficultyInfo(l).isSuperHard).length;
      console.log(
        `Generated ${pos + 1}/100 (latest: level-${levelNumber} ${size}x${size} ${twist}, score=${bestCandidate.score} [${bestCandidate.bucket}], totalHard=${hardSoFar}, super=${superSoFar})`
      );
    }
  }

  defineCampaign(9, levels);

  const outPath = resolve('src/data/campaigns/campaign-9.ts');
  const rows = levels.map(level => '  ' + JSON.stringify(level)).join(',\n');
  writeFileSync(
    outPath,
    `import type { CampaignLevel } from '../campaign-types';\n\n// Fixed, independently verified maps featuring a balanced mixture of 8 twists and difficulties.\nexport const CAMPAIGN_9_LEVELS: CampaignLevel[] = [\n${rows}\n];\n`
  );
  console.log(`Successfully wrote ${levels.length} Campaign 9 levels to ${outPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
