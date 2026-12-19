import { BoardCell, Coordinate, Puzzle } from './types';
import { getRegionCount, getRegionNeeded, getPuzzleDoubleRegions, isDoubleRegion, isValidPlacement, solvePuzzle, hasValidPair } from './solver';
import { CAMPAIGNS, getCampaignForLevel } from '../data/levels';

export interface PuzzleDifficultyMetrics {
  size: number;
  minRegionSize: number;
  nakedSingleSteps: number;
  pointingClaimingSteps: number;
  directStarvationSteps: number;
  subsetParitySteps: number;
  maxSubsetSize: number;
  branchingLookaheadSteps: number;
  maxLookaheadTier: number;
  stepsBeforeFirstCat: number;
  oracleFallbackSteps: number;
  difficultyScore: number;
}

export interface LevelDifficultyInfo {
  levelId: string;
  levelNumber: number;
  campaignNumber: number;
  size: number;
  score: number;
  averageForSize: number;
  referenceAverageForSize: number;
  hardThresholdForSize: number;
  stdDevForSize: number;
  ratioToAverage: number;
  zScore: number;
  isHard: boolean;
  isSuperHard: boolean;
  superHardThresholdForSize: number;
  metrics: PuzzleDifficultyMetrics;
}

export interface CampaignSizeDifficultyStats {
  campaignId: string;
  campaignNumber: number;
  size: number;
  levelCount: number;
  averageScore: number;
  referenceAverageScore: number;
  hardThreshold: number;
  stdDev: number;
  minScore: number;
  maxScore: number;
  hardLevelIds: string[];
  byLevelId: Map<string, LevelDifficultyInfo>;
}

/**
 * Algorithmically scores the logical solving difficulty of a puzzle by simulating
 * a human player's deduction progression from easiest visual patterns to multi-branch lookahead:
 *  - Structural starting tightness (smallest territory size: 1-cell/2-cell anchors vs >=3 or >=4)
 *  - Naked Singles (1 open cell in a territory, row, or column) -> weight 1
 *  - Pointing & Claiming (line <-> territory single-unit confinement) -> weight 3
 *  - 1-Step Direct Starvation / Common Neighbor Aloof Overlap -> weight 4
 *  - Contiguous Subset Parity (k rows/cols containing or covered by k territories) -> weight 4 + 3*k
 *  - Multi-Branch / Lookahead Contradictions (when all direct pattern rules stall) -> weight 18..38
 */
const metricsCache = new WeakMap<Puzzle, PuzzleDifficultyMetrics>();

export function analyzePuzzleDifficulty(puzzle: Puzzle): PuzzleDifficultyMetrics {
  const cached = metricsCache.get(puzzle);
  if (cached) return cached;
  const { size, regions, blockedCells, givenCats } = puzzle;
  const doubleRegion = getPuzzleDoubleRegions(puzzle);
  const regionCount = getRegionCount(size, doubleRegion);
  const blockedSet = new Set((blockedCells ?? []).map((b) => b.row * size + b.col));
  const givenSet = new Set((givenCats ?? []).map((g) => g.row * size + g.col));
  const cells: BoardCell[] = [];
  const regionSizes = new Array<number>(regionCount).fill(0);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const key = r * size + c;
      if (blockedSet.has(key)) {
        cells.push({
          row: r,
          col: c,
          region: regions[r][c],
          state: 'mark',
          hasConflict: false,
          isHinted: false,
          isBlocked: true,
        });
        continue;
      }
      regionSizes[regions[r][c]]++;
      cells.push({
        row: r,
        col: c,
        region: regions[r][c],
        state: givenSet.has(key) ? 'cat' : 'empty',
        hasConflict: false,
        isHinted: false,
        isLocked: givenSet.has(key) || undefined,
      });
    }
  }

  const minRegionSize = Math.min(
    ...regionSizes.map((cnt, reg) => (isDoubleRegion(reg, doubleRegion) ? Math.ceil(cnt / 2) : cnt))
  );

  let nakedSingleSteps = 0;
  let pointingClaimingSteps = 0;
  let directStarvationSteps = 0;
  let subsetParitySteps = 0;
  let maxSubsetSize = 0;
  let branchingLookaheadSteps = 0;
  let maxLookaheadTier = 0;
  let stepsBeforeFirstCat = 0;
  let firstCatPlaced = false;
  let score = 0;
  let oracleFallbackSteps = 0;

  // Structural starting complexity: puzzles with no tiny 1-2 cell regions lack an immediate starter anchor
  if (minRegionSize >= 4) score += 10;
  else if (minRegionSize === 3) score += 5;
  else if (minRegionSize === 2) score += 2;

  // Derive the witness: ratings must not change when stored answers are omitted or stale.
  const answer = solvePuzzle(puzzle, 1)[0];
  if (!answer) throw new Error('Cannot rate an unsolvable puzzle');
  const solSet = new Set(answer.map((s) => `${s.row},${s.col}`));

  for (let iter = 0; iter < 500; iter++) {
    const placedCats = cells.filter((c) => c.state === 'cat');
    if (placedCats.length === size) break;

    // Auto-cross any empty cells directly blocked by placed cats
    for (const c of cells) {
      if (!c.isBlocked && c.state === 'empty' && !isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion)) {
        c.state = 'mark';
      }
    }

    // 1. Naked Singles (in region, row, or col)
    let placedAnySingle = false;
    for (let reg = 0; reg < regionCount; reg++) {
      const needed = getRegionNeeded(reg, placedCats, regions, doubleRegion);
      if (needed <= 0) continue;
      const cand = cells.filter((item) => !item.isBlocked && regions[item.row][item.col] === reg && item.state === 'empty');
      if (needed === 1 && cand.length === 1) {
        cand[0].state = 'cat';
        nakedSingleSteps++;
        score += 1;
        firstCatPlaced = true;
        placedAnySingle = true;
        break;
      }
      if (needed === 2 && cand.length === 2 && hasValidPair(cand)) {
        cand[0].state = 'cat';
        cand[1].state = 'cat';
        nakedSingleSteps++;
        score += 1;
        firstCatPlaced = true;
        placedAnySingle = true;
        break;
      }
    }
    if (placedAnySingle) continue;

    for (let r = 0; r < size; r++) {
      if (placedCats.some((cat) => cat.row === r)) continue;
      const cand = cells.filter((c) => !c.isBlocked && c.row === r && c.state === 'empty');
      if (cand.length === 1) {
        cand[0].state = 'cat';
        nakedSingleSteps++;
        score += 1;
        firstCatPlaced = true;
        placedAnySingle = true;
        break;
      }
    }
    if (placedAnySingle) continue;

    for (let c = 0; c < size; c++) {
      if (placedCats.some((cat) => cat.col === c)) continue;
      const cand = cells.filter((item) => !item.isBlocked && item.col === c && item.state === 'empty');
      if (cand.length === 1) {
        cand[0].state = 'cat';
        nakedSingleSteps++;
        score += 1;
        firstCatPlaced = true;
        placedAnySingle = true;
        break;
      }
    }
    if (placedAnySingle) continue;

    if (!firstCatPlaced) stepsBeforeFirstCat++;

    // 2. Pointing & Claiming (single line <-> single territory reduction)
    let didPointing = false;
    for (let reg = 0; reg < regionCount; reg++) {
      if (getRegionNeeded(reg, placedCats, regions, doubleRegion) !== 1) continue;
      const regCells = cells.filter((c) => !c.isBlocked && c.state === 'empty' && regions[c.row][c.col] === reg);
      if (regCells.length === 0) continue;
      const r0 = regCells[0].row;
      if (regCells.every((c) => c.row === r0)) {
        const targets = cells.filter((c) => !c.isBlocked && c.state === 'empty' && c.row === r0 && regions[c.row][c.col] !== reg);
        if (targets.length > 0) {
          targets.forEach((t) => (t.state = 'mark'));
          pointingClaimingSteps++;
          score += 3;
          didPointing = true;
          break;
        }
      }
      const c0 = regCells[0].col;
      if (regCells.every((c) => c.col === c0)) {
        const targets = cells.filter((c) => !c.isBlocked && c.state === 'empty' && c.col === c0 && regions[c.row][c.col] !== reg);
        if (targets.length > 0) {
          targets.forEach((t) => (t.state = 'mark'));
          pointingClaimingSteps++;
          score += 3;
          didPointing = true;
          break;
        }
      }
    }
    if (didPointing) continue;

    for (let r = 0; r < size; r++) {
      if (placedCats.some((cat) => cat.row === r)) continue;
      const rCells = cells.filter((c) => !c.isBlocked && c.state === 'empty' && c.row === r);
      if (rCells.length === 0) continue;
      const reg0 = regions[r][rCells[0].col];
      if (getRegionNeeded(reg0, placedCats, regions, doubleRegion) === 1 && rCells.every((c) => regions[r][c.col] === reg0)) {
        const targets = cells.filter((c) => !c.isBlocked && c.state === 'empty' && regions[c.row][c.col] === reg0 && c.row !== r);
        if (targets.length > 0) {
          targets.forEach((t) => (t.state = 'mark'));
          pointingClaimingSteps++;
          score += 3;
          didPointing = true;
          break;
        }
      }
    }
    if (didPointing) continue;

    for (let c = 0; c < size; c++) {
      if (placedCats.some((cat) => cat.col === c)) continue;
      const cCells = cells.filter((item) => !item.isBlocked && item.state === 'empty' && item.col === c);
      if (cCells.length === 0) continue;
      const reg0 = regions[cCells[0].row][c];
      if (getRegionNeeded(reg0, placedCats, regions, doubleRegion) === 1 && cCells.every((item) => regions[item.row][c] === reg0)) {
        const targets = cells.filter((item) => !item.isBlocked && item.state === 'empty' && regions[item.row][item.col] === reg0 && item.col !== c);
        if (targets.length > 0) {
          targets.forEach((t) => (t.state = 'mark'));
          pointingClaimingSteps++;
          score += 3;
          didPointing = true;
          break;
        }
      }
    }
    if (didPointing) continue;

    // 3. 1-Step Direct Unit Starvation / Common Neighbor Aloof Overlap
    let didDirectStarvation = false;
    const emptyCellsNow = cells.filter((c) => !c.isBlocked && c.state === 'empty');
    for (let reg = 0; reg < regionCount; reg++) {
      if (getRegionNeeded(reg, placedCats, regions, doubleRegion) !== 1) continue;
      const uCells = emptyCellsNow.filter((c) => regions[c.row][c.col] === reg);
      if (uCells.length >= 2) {
        const wipers = emptyCellsNow.filter(
          (target) =>
            regions[target.row][target.col] !== reg &&
            uCells.every((u) => !isValidPlacement(target.row, target.col, [{ row: u.row, col: u.col }], regions, doubleRegion))
        );
        if (wipers.length > 0) {
          wipers.forEach((n) => (n.state = 'mark'));
          directStarvationSteps++;
          score += 4;
          didDirectStarvation = true;
          break;
        }
      }
    }
    if (didDirectStarvation) continue;

    for (let r = 0; r < size; r++) {
      if (placedCats.some((cat) => cat.row === r)) continue;
      const uCells = emptyCellsNow.filter((c) => c.row === r);
      if (uCells.length >= 2) {
        const wipers = emptyCellsNow.filter(
          (target) =>
            target.row !== r &&
            uCells.every((u) => !isValidPlacement(target.row, target.col, [{ row: u.row, col: u.col }], regions, doubleRegion))
        );
        if (wipers.length > 0) {
          wipers.forEach((n) => (n.state = 'mark'));
          directStarvationSteps++;
          score += 4;
          didDirectStarvation = true;
          break;
        }
      }
    }
    if (didDirectStarvation) continue;

    for (let c = 0; c < size; c++) {
      if (placedCats.some((cat) => cat.col === c)) continue;
      const uCells = emptyCellsNow.filter((item) => item.col === c);
      if (uCells.length >= 2) {
        const wipers = emptyCellsNow.filter(
          (target) =>
            target.col !== c &&
            uCells.every((u) => !isValidPlacement(target.row, target.col, [{ row: u.row, col: u.col }], regions, doubleRegion))
        );
        if (wipers.length > 0) {
          wipers.forEach((n) => (n.state = 'mark'));
          directStarvationSteps++;
          score += 4;
          didDirectStarvation = true;
          break;
        }
      }
    }
    if (didDirectStarvation) continue;

    // 4. Contiguous Subset Parity
    let didSubset = false;
    const rowHasCat = (r: number) => placedCats.some((c) => c.row === r);
    const colHasCat = (c: number) => placedCats.some((cat) => cat.col === c);
    const regNeeded = (reg: number) => getRegionNeeded(reg, placedCats, regions, doubleRegion);

    for (let k = 2; k < size && !didSubset; k++) {
      for (let rStart = 0; rStart <= size - k && !didSubset; rStart++) {
        const rEnd = rStart + k - 1;
        let openRows = 0;
        for (let r = rStart; r <= rEnd; r++) if (!rowHasCat(r)) openRows++;
        if (openRows === 0) continue;

        const contained: number[] = [];
        let containedCats = 0;
        for (let reg = 0; reg < regionCount; reg++) {
          const needed = regNeeded(reg);
          if (needed <= 0) continue;
          const v = emptyCellsNow.filter((c) => regions[c.row][c.col] === reg);
          if (v.length > 0 && v.every((c) => c.row >= rStart && c.row <= rEnd)) {
            contained.push(reg);
            containedCats += needed;
          }
        }
        if (containedCats === openRows) {
          const elim = emptyCellsNow.filter(
            (c) => c.row >= rStart && c.row <= rEnd && !contained.includes(regions[c.row][c.col])
          );
          if (elim.length > 0) {
            elim.forEach((e) => (e.state = 'mark'));
            subsetParitySteps++;
            maxSubsetSize = Math.max(maxSubsetSize, openRows);
            score += 4 + openRows * 3;
            didSubset = true;
            break;
          }
        }

        const bandCells = emptyCellsNow.filter((c) => c.row >= rStart && c.row <= rEnd);
        const covering = Array.from(new Set(bandCells.map((c) => regions[c.row][c.col])));
        const coveredCats = covering.reduce((sum, t) => sum + regNeeded(t), 0);
        if (coveredCats === openRows && covering.every((t) => regNeeded(t) > 0)) {
          const elim = emptyCellsNow.filter(
            (c) => (c.row < rStart || c.row > rEnd) && covering.includes(regions[c.row][c.col])
          );
          if (elim.length > 0) {
            elim.forEach((e) => (e.state = 'mark'));
            subsetParitySteps++;
            maxSubsetSize = Math.max(maxSubsetSize, openRows);
            score += 4 + openRows * 3;
            didSubset = true;
            break;
          }
        }
      }

      for (let cStart = 0; cStart <= size - k && !didSubset; cStart++) {
        const cEnd = cStart + k - 1;
        let openCols = 0;
        for (let c = cStart; c <= cEnd; c++) if (!colHasCat(c)) openCols++;
        if (openCols === 0) continue;

        const contained: number[] = [];
        let containedCats = 0;
        for (let reg = 0; reg < regionCount; reg++) {
          const needed = regNeeded(reg);
          if (needed <= 0) continue;
          const v = emptyCellsNow.filter((c) => regions[c.row][c.col] === reg);
          if (v.length > 0 && v.every((c) => c.col >= cStart && c.col <= cEnd)) {
            contained.push(reg);
            containedCats += needed;
          }
        }
        if (containedCats === openCols) {
          const elim = emptyCellsNow.filter(
            (c) => c.col >= cStart && c.col <= cEnd && !contained.includes(regions[c.row][c.col])
          );
          if (elim.length > 0) {
            elim.forEach((e) => (e.state = 'mark'));
            subsetParitySteps++;
            maxSubsetSize = Math.max(maxSubsetSize, openCols);
            score += 4 + openCols * 3;
            didSubset = true;
            break;
          }
        }

        const bandCells = emptyCellsNow.filter((c) => c.col >= cStart && c.col <= cEnd);
        const covering = Array.from(new Set(bandCells.map((c) => regions[c.row][c.col])));
        const coveredCats = covering.reduce((sum, t) => sum + regNeeded(t), 0);
        if (coveredCats === openCols && covering.every((t) => regNeeded(t) > 0)) {
          const elim = emptyCellsNow.filter(
            (c) => (c.col < cStart || c.col > cEnd) && covering.includes(regions[c.row][c.col])
          );
          if (elim.length > 0) {
            elim.forEach((e) => (e.state = 'mark'));
            subsetParitySteps++;
            maxSubsetSize = Math.max(maxSubsetSize, openCols);
            score += 4 + openCols * 3;
            didSubset = true;
            break;
          }
        }
      }
    }
    if (didSubset) continue;

    // 5. True Branching / Multi-Step Lookahead Contradiction!
    const nonSol = emptyCellsNow.filter((c) => !solSet.has(`${c.row},${c.col}`));
    if (nonSol.length === 0) break;

    const checkImmediateConflict = (hyp: Coordinate[], rem: BoardCell[]): boolean => {
      for (let r = 0; r < size; r++) if (!hyp.some((cat) => cat.row === r) && !rem.some((c) => c.row === r)) return true;
      for (let c = 0; c < size; c++) if (!hyp.some((cat) => cat.col === c) && !rem.some((item) => item.col === c)) return true;
      for (let reg = 0; reg < regionCount; reg++) {
        const needed = getRegionNeeded(reg, hyp, regions, doubleRegion);
        if (needed <= 0) continue;
        const tRem = rem.filter((item) => regions[item.row][item.col] === reg);
        if (tRem.length < needed || (needed === 2 && !hasValidPair(tRem))) return true;
      }

      const rowRegCounts = new Map<number, number>();
      for (let r = 0; r < size; r++) {
        if (hyp.some((cat) => cat.row === r)) continue;
        const rRem = rem.filter((c) => c.row === r);
        if (rRem.length > 0 && rRem.every((c) => regions[r][c.col] === regions[r][rRem[0].col])) {
          const rg = regions[r][rRem[0].col];
          const next = (rowRegCounts.get(rg) ?? 0) + 1;
          if (next > getRegionNeeded(rg, hyp, regions, doubleRegion)) return true;
          rowRegCounts.set(rg, next);
        }
      }
      const colRegCounts = new Map<number, number>();
      for (let c = 0; c < size; c++) {
        if (hyp.some((cat) => cat.col === c)) continue;
        const cRem = rem.filter((item) => item.col === c);
        if (cRem.length > 0 && cRem.every((item) => regions[item.row][c] === regions[cRem[0].row][c])) {
          const rg = regions[cRem[0].row][c];
          const next = (colRegCounts.get(rg) ?? 0) + 1;
          if (next > getRegionNeeded(rg, hyp, regions, doubleRegion)) return true;
          colRegCounts.set(rg, next);
        }
      }
      const regRows = new Set<number>();
      const regCols = new Set<number>();
      for (let reg = 0; reg < regionCount; reg++) {
        if (getRegionNeeded(reg, hyp, regions, doubleRegion) !== 1) continue;
        const tRem = rem.filter((item) => regions[item.row][item.col] === reg);
        if (tRem.length > 0 && tRem.every((item) => item.row === tRem[0].row)) {
          if (regRows.has(tRem[0].row)) return true;
          regRows.add(tRem[0].row);
        }
        if (tRem.length > 0 && tRem.every((item) => item.col === tRem[0].col)) {
          if (regCols.has(tRem[0].col)) return true;
          regCols.add(tRem[0].col);
        }
      }
      return false;
    };

    const getCandidateTier = (cand: BoardCell): number => {
      const hyp = [...placedCats, { row: cand.row, col: cand.col }];
      const rem = emptyCellsNow.filter((c) => isValidPlacement(c.row, c.col, hyp, regions, doubleRegion));
      if (checkImmediateConflict(hyp, rem)) return 2;

      for (let reg = 0; reg < regionCount; reg++) {
        if (getRegionNeeded(reg, hyp, regions, doubleRegion) !== 1) continue;
        const tRem = rem.filter((c) => regions[c.row][c.col] === reg);
        if (tRem.length === 1) {
          const nextHyp = [...hyp, { row: tRem[0].row, col: tRem[0].col }];
          const nextRem = rem.filter((c) => isValidPlacement(c.row, c.col, nextHyp, regions, doubleRegion));
          if (checkImmediateConflict(nextHyp, nextRem)) return 3;
        }
      }
      for (let r = 0; r < size; r++) {
        if (hyp.some((cat) => cat.row === r)) continue;
        const rRem = rem.filter((c) => c.row === r);
        if (rRem.length === 1) {
          const nextHyp = [...hyp, { row: rRem[0].row, col: rRem[0].col }];
          const nextRem = rem.filter((c) => isValidPlacement(c.row, c.col, nextHyp, regions, doubleRegion));
          if (checkImmediateConflict(nextHyp, nextRem)) return 3;
        }
      }
      for (let c = 0; c < size; c++) {
        if (hyp.some((cat) => cat.col === c)) continue;
        const cRem = rem.filter((item) => item.col === c);
        if (cRem.length === 1) {
          const nextHyp = [...hyp, { row: cRem[0].row, col: cRem[0].col }];
          const nextRem = rem.filter((item) => isValidPlacement(item.row, item.col, nextHyp, regions, doubleRegion));
          if (checkImmediateConflict(nextHyp, nextRem)) return 3;
        }
      }

      for (let reg = 0; reg < regionCount; reg++) {
        if (getRegionNeeded(reg, hyp, regions, doubleRegion) !== 1) continue;
        const tRem = rem.filter((c) => regions[c.row][c.col] === reg);
        if (tRem.length >= 2 && tRem.length <= 3) {
          if (
            tRem.every((opt) => {
              const nextHyp = [...hyp, { row: opt.row, col: opt.col }];
              const nextRem = rem.filter((c) => isValidPlacement(c.row, c.col, nextHyp, regions, doubleRegion));
              return checkImmediateConflict(nextHyp, nextRem);
            })
          ) {
            return 4;
          }
        }
      }
      return 5;
    };

    let bestTier = 6;
    let bestCell = nonSol[0];
    for (const cand of nonSol) {
      const t = getCandidateTier(cand);
      if (t < bestTier) {
        bestTier = t;
        bestCell = cand;
        if (bestTier === 2) break;
      }
    }

    const siblings = nonSol.filter(
      (s) =>
        s.row === bestCell.row &&
        regions[s.row][s.col] === regions[bestCell.row][bestCell.col] &&
        getCandidateTier(s) <= bestTier
    );
    for (const s of siblings) s.state = 'mark';

    if (bestTier === 5) oracleFallbackSteps++;
    branchingLookaheadSteps++;
    maxLookaheadTier = Math.max(maxLookaheadTier, bestTier);
    const tierWeights: Record<number, number> = { 2: 18, 3: 24, 4: 30, 5: 38 };
    score += tierWeights[bestTier] || 30;
  }

  const metrics = {
    size,
    minRegionSize,
    nakedSingleSteps,
    pointingClaimingSteps,
    directStarvationSteps,
    subsetParitySteps,
    maxSubsetSize,
    branchingLookaheadSteps,
    maxLookaheadTier,
    stepsBeforeFirstCat,
    oracleFallbackSteps,
    difficultyScore: score,
  };
  metricsCache.set(puzzle, metrics);
  return metrics;
}

const campaignSizeCache = new Map<string, CampaignSizeDifficultyStats>();
const baselineSizeCache = new Map<
  number,
  { averageScore: number; stdDev: number; trimmedMean: number }
>([
  [4, { averageScore: 12.28, stdDev: 3.9011214947261394, trimmedMean: 12.28 }],
  [5, { averageScore: 17.48, stdDev: 8.604222871159404, trimmedMean: 17.48 }],
  [6, { averageScore: 33.425, stdDev: 20.78430688040914, trimmedMean: 28.257142857142856 }],
  [7, { averageScore: 37.91428571428571, stdDev: 23.429491543517727, trimmedMean: 29.96666666666666 }],
  [8, { averageScore: 42.044444444444444, stdDev: 29.005333531319856, trimmedMean: 36.635294117647064 }],
  [9, { averageScore: 47.56470588235294, stdDev: 33.990512908797925, trimmedMean: 40.4125 }],
  [10, { averageScore: 58.720000000000006, stdDev: 51.48301322823247, trimmedMean: 49.305263157894736 }],
  [11, { averageScore: 77.03999999999999, stdDev: 67.30852814439152, trimmedMean: 56.511111111111106 }],
  [12, { averageScore: 99.24, stdDev: 101.39545538161074, trimmedMean: 69.62222222222222 }],
]);
const puzzleDifficultyCache = new WeakMap<Puzzle, LevelDifficultyInfo>();

function getBaselineSizeBenchmark(size: number): {
  averageScore: number;
  stdDev: number;
  trimmedMean: number;
} {
  const cached = baselineSizeCache.get(size);
  if (cached) return cached;

  const baseCampaigns = CAMPAIGNS.slice(0, Math.min(5, CAMPAIGNS.length));
  let sumAvg = 0;
  let sumStd = 0;
  let sumTrim = 0;
  let count = 0;

  for (const c of baseCampaigns) {
    const lvls = c.levels.filter((lvl) => lvl.size === size);
    if (lvls.length === 0) continue;
    const scores = lvls.map((lvl) => analyzePuzzleDifficulty(lvl).difficultyScore);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const std = Math.sqrt(scores.reduce((a, b) => a + (b - avg) ** 2, 0) / scores.length);
    const sorted = [...scores].sort((a, b) => a - b);
    const trimmed = sorted.length >= 7 ? sorted.slice(0, -1) : sorted;
    const trimMean = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
    sumAvg += avg;
    sumStd += std;
    sumTrim += trimMean;
    count++;
  }

  const res =
    count > 0
      ? {
          averageScore: sumAvg / count,
          stdDev: sumStd / count,
          trimmedMean: sumTrim / count,
        }
      : { averageScore: 0, stdDev: 0, trimmedMean: 0 };

  baselineSizeCache.set(size, res);
  return res;
}

/**
 * Computes and caches difficulty statistics for all levels of a given map size within a campaign.
 * A level is flagged as `isHard` when its difficulty score is significantly above the reference
 * average for that map size (anchored by the current campaign's average or the Campaigns 1–5
 * baseline average so harder endgame campaigns can have more levels qualify as HARD).
 */
export function getCampaignSizeDifficultyStats(
  campaignId: string,
  size: number
): CampaignSizeDifficultyStats | null {
  const key = `${campaignId}:${size}`;
  const cached = campaignSizeCache.get(key);
  if (cached) return cached;

  const campaign = CAMPAIGNS.find((c) => c.id === campaignId);
  if (!campaign) return null;

  const groupLevels = campaign.levels.filter((lvl) => lvl.size === size);
  if (groupLevels.length === 0) return null;

  const evaluated = groupLevels.map((lvl) => ({
    level: lvl,
    metrics: analyzePuzzleDifficulty(lvl),
  }));

  const scores = evaluated.map((e) => e.metrics.difficultyScore);
  const averageScore = scores.reduce((a, b) => a + b, 0) / scores.length;
  const variance = scores.reduce((a, b) => a + (b - averageScore) ** 2, 0) / scores.length;
  const stdDev = Math.sqrt(variance);
  const minScore = Math.min(...scores);
  const maxScore = Math.max(...scores);

  // Trimmed mean (excluding the single max value when n >= 7) prevents a single extreme outlier
  // from masking another level that is ~2x+ harder than the rest of the campaign's maps of that size.
  const sorted = [...scores].sort((a, b) => a - b);
  const trimmed = sorted.length >= 7 ? sorted.slice(0, -1) : sorted;
  const trimmedMean = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;

  const baseline = campaign.number > 5 ? getBaselineSizeBenchmark(size) : null;
  const refAvg = baseline ? Math.min(averageScore, baseline.averageScore) : averageScore;
  const refStdDev = baseline ? Math.min(stdDev, baseline.stdDev) : stdDev;
  const refTrimmed = baseline ? Math.min(trimmedMean, baseline.trimmedMean) : trimmedMean;

  const hardThreshold = Math.ceil(
    Math.max(refAvg * 1.35, refAvg + 12, Math.min(refAvg + 0.75 * refStdDev, refAvg * 1.75))
  );

  const superHardThreshold = Math.ceil(Math.max(hardThreshold + 25, refAvg * 2.25, refAvg + 1.75 * refStdDev, refAvg + 40));
  const byLevelId = new Map<string, LevelDifficultyInfo>();
  const hardLevelIds: string[] = [];

  for (const { level, metrics } of evaluated) {
    const score = metrics.difficultyScore;
    const ratioToAverage = averageScore > 0 ? score / averageScore : 1;
    const zScore = stdDev > 0 ? (score - averageScore) / stdDev : 0;

    const isHard =
      score > refAvg &&
      ((score >= refAvg * 1.35 &&
        score - refAvg >= 12 &&
        (score >= refAvg + 0.75 * refStdDev || score >= refAvg * 1.75)) ||
        (score >= refTrimmed * 1.85 &&
          score - refTrimmed >= 25 &&
          metrics.branchingLookaheadSteps > 0));

    if (isHard) {
      hardLevelIds.push(level.id);
    }

    byLevelId.set(level.id, {
      levelId: level.id,
      levelNumber: level.levelNumber,
      campaignNumber: campaign.number,
      size: level.size,
      score,
      averageForSize: averageScore,
      referenceAverageForSize: refAvg,
      hardThresholdForSize: hardThreshold,
      stdDevForSize: stdDev,
      ratioToAverage,
      zScore,
      isHard,
      superHardThresholdForSize: superHardThreshold,
      isSuperHard: isHard && metrics.branchingLookaheadSteps >= 3 && score >= superHardThreshold,
      metrics,
    });
  }

  const stats: CampaignSizeDifficultyStats = {
    campaignId: campaign.id,
    campaignNumber: campaign.number,
    size,
    levelCount: groupLevels.length,
    averageScore,
    referenceAverageScore: refAvg,
    hardThreshold,
    stdDev,
    minScore,
    maxScore,
    hardLevelIds,
    byLevelId,
  };

  campaignSizeCache.set(key, stats);
  return stats;
}

/**
 * Returns the difficulty info (including `isHard` relative to the current campaign's same map size)
 * for a specific campaign level ID.
 */
export function getLevelDifficultyInfo(levelId: string): LevelDifficultyInfo | null {
  const campaign = getCampaignForLevel(levelId);
  if (!campaign) return null;
  const level = campaign.levels.find((l) => l.id === levelId);
  if (!level) return null;
  const stats = getCampaignSizeDifficultyStats(campaign.id, level.size);
  return stats?.byLevelId.get(levelId) ?? null;
}

/**
 * Evaluates difficulty info (including `isHard` and `isSuperHard`) for any puzzle,
 * including Free Play generated maps and pattern maps.
 */
export function getPuzzleDifficultyInfo(puzzle: Puzzle): LevelDifficultyInfo {
  const campaignInfo = getLevelDifficultyInfo(puzzle.id);
  if (campaignInfo) return campaignInfo;

  const cached = puzzleDifficultyCache.get(puzzle);
  if (cached) return cached;

  const metrics = analyzePuzzleDifficulty(puzzle);
  const size = puzzle.size;
  const baseline = getBaselineSizeBenchmark(size);
  const refAvg = baseline.averageScore;
  const refStdDev = baseline.stdDev;
  const refTrimmed = baseline.trimmedMean;

  const hardThreshold = Math.ceil(
    Math.max(refAvg * 1.35, refAvg + 12, Math.min(refAvg + 0.75 * refStdDev, refAvg * 1.75))
  );
  const superHardThreshold = Math.ceil(
    Math.max(hardThreshold + 25, refAvg * 2.25, refAvg + 1.75 * refStdDev, refAvg + 40)
  );

  const score = metrics.difficultyScore;
  const ratioToAverage = refAvg > 0 ? score / refAvg : 1;
  const zScore = refStdDev > 0 ? (score - refAvg) / refStdDev : 0;

  const isHard =
    score > refAvg &&
    ((score >= refAvg * 1.35 &&
      score - refAvg >= 12 &&
      (score >= refAvg + 0.75 * refStdDev || score >= refAvg * 1.75)) ||
      (score >= refTrimmed * 1.85 &&
        score - refTrimmed >= 25 &&
        metrics.branchingLookaheadSteps > 0));

  const info: LevelDifficultyInfo = {
    levelId: puzzle.id,
    levelNumber: 0,
    campaignNumber: 0,
    size,
    score,
    averageForSize: refAvg,
    referenceAverageForSize: refAvg,
    hardThresholdForSize: hardThreshold,
    stdDevForSize: refStdDev,
    ratioToAverage,
    zScore,
    isHard,
    superHardThresholdForSize: superHardThreshold,
    isSuperHard: isHard && metrics.branchingLookaheadSteps >= 3 && score >= superHardThreshold,
    metrics,
  };

  puzzleDifficultyCache.set(puzzle, info);
  return info;
}
