import { Coordinate, Puzzle, BoardCell, HintResult, HintInvolvedCell, ThemePalette } from './types';
import { assertBoardSize, MIN_SIZE, MAX_SIZE } from './constants';
import { formatTerritoryTag } from './palettes';

export type DoubleRegionSpec = number | readonly number[] | undefined;

export function normalizeDoubleRegions(spec?: DoubleRegionSpec): readonly number[] {
  if (spec === undefined) return [];
  if (typeof spec === 'number') return [spec];
  return spec;
}

export function getPuzzleDoubleRegions(
  puzzle: Pick<Puzzle, 'doubleRegion' | 'doubleRegions'>
): DoubleRegionSpec {
  if (puzzle.doubleRegions !== undefined && puzzle.doubleRegions.length > 0) {
    return puzzle.doubleRegions;
  }
  return puzzle.doubleRegion;
}

export function isDoubleRegion(reg: number, spec?: DoubleRegionSpec): boolean {
  if (spec === undefined) return false;
  if (typeof spec === 'number') return reg === spec;
  return spec.includes(reg);
}

export function getRegionCount(size: number, doubleRegion?: DoubleRegionSpec): number {
  return size - normalizeDoubleRegions(doubleRegion).length;
}

export function getRegionTarget(reg: number, doubleRegion?: DoubleRegionSpec): number {
  return isDoubleRegion(reg, doubleRegion) ? 2 : 1;
}

export function getRegionNeeded(
  reg: number,
  cats: Coordinate[],
  regions: number[][],
  doubleRegion?: DoubleRegionSpec
): number {
  let placed = 0;
  for (const q of cats) {
    if (regions[q.row][q.col] === reg) placed++;
  }
  return getRegionTarget(reg, doubleRegion) - placed;
}

export function hasValidPair(cells: Coordinate[]): boolean {
  for (let i = 0; i < cells.length; i++) {
    const a = cells[i];
    for (let j = i + 1; j < cells.length; j++) {
      const b = cells[j];
      if (a.row !== b.row && a.col !== b.col && (Math.abs(a.row - b.row) > 1 || Math.abs(a.col - b.col) > 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Checks if placing a cat at (row, col) is valid given existing placed cats.
 */
export function isValidPlacement(
  row: number,
  col: number,
  queens: Coordinate[],
  regions: number[][],
  doubleRegion?: DoubleRegionSpec
): boolean {
  const targetRegion = regions[row][col];
  let sameRegCount = 0;

  for (const q of queens) {
    // Same row
    if (q.row === row) return false;
    // Same column
    if (q.col === col) return false;
    // Same region
    if (regions[q.row][q.col] === targetRegion) {
      sameRegCount++;
      if (sameRegCount >= getRegionTarget(targetRegion, doubleRegion)) return false;
    }
    // Aloof rule: touching horizontally, vertically, or diagonally
    if (Math.abs(q.row - row) <= 1 && Math.abs(q.col - col) <= 1) {
      return false;
    }
  }

  return true;
}

/**
 * Backtracking solver that counts solutions up to maxSolutions.
 * Returns array of solutions, each solution being an array of Coordinates.
 */
export function solvePuzzle(
  puzzle: Puzzle,
  maxSolutions = 2
): Coordinate[][] {
  const { size, regions, blockedCells, givenCats } = puzzle;
  const doubleRegion = getPuzzleDoubleRegions(puzzle);
  assertBoardSize(size);
  if (!Number.isInteger(maxSolutions) || maxSolutions < 1) throw new RangeError('Solution limit must be a positive integer');
  const regionCount = getRegionCount(size, doubleRegion);
  const blockedSet = new Set<number>();
  if (blockedCells) {
    for (const b of blockedCells) {
      if (b.row >= 0 && b.row < size && b.col >= 0 && b.col < size) {
        blockedSet.add(b.row * size + b.col);
      }
    }
  }

  const solutions: Coordinate[][] = [];
  const cols = new Array<number>(size).fill(-1);
  const regRemaining = Array.from({ length: regionCount }, (_, r) => getRegionTarget(r, doubleRegion));
  let startRows = 0;
  let startCols = 0;

  if (givenCats) {
    for (const g of givenCats) {
      if (!Number.isInteger(g.row) || !Number.isInteger(g.col) || g.row < 0 || g.row >= size || g.col < 0 || g.col >= size) {
        return [];
      }
      if (blockedSet.has(g.row * size + g.col)) return [];
      if ((startRows & (1 << g.row)) || (startCols & (1 << g.col))) return [];
      const reg = regions[g.row][g.col];
      if (!Number.isInteger(reg) || reg < 0 || reg >= regionCount || regRemaining[reg] <= 0) return [];
      for (let r = 0; r < size; r++) {
        if (cols[r] >= 0 && Math.abs(r - g.row) <= 1 && Math.abs(cols[r] - g.col) <= 1) return [];
      }
      cols[g.row] = g.col;
      startRows |= 1 << g.row;
      startCols |= 1 << g.col;
      regRemaining[reg]--;
    }
  }

  const all = (1 << size) - 1;
  function search(rows: number, usedCols: number) {
    if (solutions.length >= maxSolutions) return;
    if (rows === all) {
      solutions.push(cols.map((col, row) => ({ row, col })));
      return;
    }
    let choices: Coordinate[] | undefined;
    const byRegion: Coordinate[][] = Array.from({ length: regionCount }, () => []);
    for (let row = 0; row < size; row++) {
      if (rows & (1 << row)) continue;
      const available: Coordinate[] = [];
      for (let col = 0; col < size; col++) {
        if ((usedCols & (1 << col)) || blockedSet.has(row * size + col)) continue;
        const reg = regions[row][col];
        if (reg < 0 || reg >= regionCount || regRemaining[reg] <= 0) continue;
        if (row > 0 && cols[row - 1] >= 0 && Math.abs(cols[row - 1] - col) <= 1) continue;
        if (row + 1 < size && cols[row + 1] >= 0 && Math.abs(cols[row + 1] - col) <= 1) continue;
        const q = { row, col };
        available.push(q);
        byRegion[reg].push(q);
      }
      if (!available.length) return;
      if (!choices || available.length < choices.length) choices = available;
    }
    for (let reg = 0; reg < regionCount; reg++) {
      const remNeeded = regRemaining[reg];
      if (remNeeded <= 0) continue;
      if (byRegion[reg].length < remNeeded) return;
      if (remNeeded === 2 && !hasValidPair(byRegion[reg])) return;
      if (remNeeded === 1 && byRegion[reg].length < choices!.length) choices = byRegion[reg];
    }
    for (const { row, col } of choices!) {
      const reg = regions[row][col];
      cols[row] = col;
      regRemaining[reg]--;
      search(rows | (1 << row), usedCols | (1 << col));
      regRemaining[reg]++;
      cols[row] = -1;
      if (solutions.length >= maxSolutions) break;
    }
  }
  search(startRows, startCols);
  return solutions;
}

/**
 * Validates whether a puzzle has EXACTLY ONE unique solution.
 */
export function isPuzzleUnique(puzzle: Puzzle): boolean {
  const solutions = solvePuzzle(puzzle, 2);
  return solutions.length === 1;
}

/**
 * Checks conflict status for all cells on the board currently.
 * Returns a Set of "row,col" keys that are in conflict.
 */
export function findConflicts(
  cells: BoardCell[],
  _size: number,
  regions: number[][],
  solution?: Coordinate[],
  doubleRegion?: DoubleRegionSpec
): Set<string> {
  const conflicts = new Set<string>();
  const catPositions: Coordinate[] = [];

  for (const cell of cells) {
    if (cell.state === 'cat') {
      catPositions.push({ row: cell.row, col: cell.col });
    }
  }

  // Check pairwise conflicts between placed cats
  const regCounts = new Map<number, Coordinate[]>();
  for (const cat of catPositions) {
    const reg = regions[cat.row][cat.col];
    const list = regCounts.get(reg) ?? [];
    list.push(cat);
    regCounts.set(reg, list);
  }
  for (const [reg, list] of regCounts.entries()) {
    if (list.length > getRegionTarget(reg, doubleRegion)) {
      for (const c of list) conflicts.add(`${c.row},${c.col}`);
    }
  }

  for (let i = 0; i < catPositions.length; i++) {
    for (let j = i + 1; j < catPositions.length; j++) {
      const a = catPositions[i];
      const b = catPositions[j];

      const sameRow = a.row === b.row;
      const sameCol = a.col === b.col;
      const sameRegion = regions[a.row][a.col] === regions[b.row][b.col] && !isDoubleRegion(regions[a.row][a.col], doubleRegion);
      const touching = Math.abs(a.row - b.row) <= 1 && Math.abs(a.col - b.col) <= 1;

      if (sameRow || sameCol || sameRegion || touching) {
        conflicts.add(`${a.row},${a.col}`);
        conflicts.add(`${b.row},${b.col}`);
      }
    }
  }

  // If known solution is provided, flag any placed cat that is not part of the unique solution
  if (solution && solution.length > 0) {
    const solSet = new Set(solution.map((s) => `${s.row},${s.col}`));
    for (const cat of catPositions) {
      if (!solSet.has(`${cat.row},${cat.col}`)) {
        conflicts.add(`${cat.row},${cat.col}`);
      }
    }
  }

  return conflicts;
}

/**
 * Determines cells that should be automatically crossed out ('X')
 * when a cat is placed at (row, col).
 */
export function getAutoCrossCells(
  placedRow: number,
  placedCol: number,
  _size: number,
  regions: number[][],
  currentCells: BoardCell[],
  doubleRegion?: DoubleRegionSpec
): Coordinate[] {
  const targetRegion = regions[placedRow][placedCol];
  let existingInReg = 0;
  for (const cell of currentCells) {
    if (cell.state === 'cat' && regions[cell.row][cell.col] === targetRegion && !(cell.row === placedRow && cell.col === placedCol)) {
      existingInReg++;
    }
  }
  const regionFull = existingInReg + 1 >= getRegionTarget(targetRegion, doubleRegion);
  return currentCells.filter(cell => cell.state === 'empty' && !cell.isBlocked &&
    !(cell.row === placedRow && cell.col === placedCol) &&
    (cell.row === placedRow || cell.col === placedCol || (regionFull && regions[cell.row][cell.col] === targetRegion) ||
      (Math.abs(cell.row - placedRow) <= 1 && Math.abs(cell.col - placedCol) <= 1)))
    .map(({ row, col }) => ({ row, col }));
}

/**
 * Returns which rows, cols, and regions are already satisfied (have their required cats).
 */
export function getSatisfiedUnits(
  cells: BoardCell[],
  size: number,
  regions: number[][],
  doubleRegion?: DoubleRegionSpec
): {
  rows: Set<number>;
  cols: Set<number>;
  regions: Set<number>;
} {
  const regionCount = getRegionCount(size, doubleRegion);
  const rowCount = new Array(size).fill(0);
  const colCount = new Array(size).fill(0);
  const regCount = new Array(regionCount).fill(0);

  for (const cell of cells) {
    if (cell.state === 'cat') {
      rowCount[cell.row]++;
      colCount[cell.col]++;
      const reg = regions[cell.row][cell.col];
      if (reg >= 0 && reg < regionCount) regCount[reg]++;
    }
  }

  const satisfiedRows = new Set<number>();
  const satisfiedCols = new Set<number>();
  const satisfiedRegions = new Set<number>();

  for (let i = 0; i < size; i++) {
    if (rowCount[i] === 1) satisfiedRows.add(i);
    if (colCount[i] === 1) satisfiedCols.add(i);
  }
  for (let i = 0; i < regionCount; i++) {
    if (regCount[i] === getRegionTarget(i, doubleRegion)) satisfiedRegions.add(i);
  }

  return {
    rows: satisfiedRows,
    cols: satisfiedCols,
    regions: satisfiedRegions,
  };
}

function describeCatConflict(
  a: Coordinate,
  b: Coordinate,
  regions: number[][],
  theme: ThemePalette = 'cozy'
): string {
  const parts: string[] = [];
  if (Math.abs(a.row - b.row) <= 1 && Math.abs(a.col - b.col) <= 1) parts.push('touching');
  else if (a.row === b.row) parts.push('same row');
  else if (a.col === b.col) parts.push('same column');
  else if (regions[a.row][a.col] === regions[b.row][b.col]) {
    parts.push(`same ${formatTerritoryTag(regions[a.row][a.col], theme)}`);
  }
  return parts.length > 0 ? parts.join(' and ') : 'rule violation';
}

/**
 * Smart logical hint deduction engine:
 * Explains HOW a cell causes a contradiction or constraint issue,
 * returns involved cells with faded state and highlighting.
 */
function cellName(row: number, col: number): string {
  return `Row ${row + 1}, Column ${col + 1}`;
}

function shortCoord(row: number, col: number): string {
  return `R${row + 1}C${col + 1}`;
}

function formatOrList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`;
}

/**
 * Searches for Pointing and Claiming reductions between Lines and Territories.
 */
function findLineRegionReduction(
  size: number,
  regions: number[][],
  cells: BoardCell[],
  placedCats: Coordinate[],
  theme: ThemePalette = 'cozy',
  doubleRegion?: DoubleRegionSpec
): HintResult | null {
  const regionCount = getRegionCount(size, doubleRegion);
  const validCells = cells.filter(
    (c) => !c.isBlocked && c.state === 'empty' && isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion)
  );

  // 1. Pointing: In Territory reg (needing 1 cat), all remaining valid cells lie within a single row or column
  for (let reg = 0; reg < regionCount; reg++) {
    if (getRegionNeeded(reg, placedCats, regions, doubleRegion) !== 1) continue;
    const regValid = validCells.filter((c) => regions[c.row][c.col] === reg);
    if (regValid.length === 0) continue;

    const firstRow = regValid[0].row;
    if (regValid.every((c) => c.row === firstRow)) {
      const target = validCells.find((c) => c.row === firstRow && regions[c.row][c.col] !== reg);
      if (target) {
        return {
          type: 'elimination',
          row: target.row,
          col: target.col,
          explanation: `All open squares for ${formatTerritoryTag(reg, theme)} lie in Row ${firstRow + 1}. Mark ${cellName(target.row, target.col)} with an ❌.`,
          steps: [
            `In ${formatTerritoryTag(reg, theme)}, all remaining open squares lie exclusively in Row ${firstRow + 1}.`,
            `Because ${formatTerritoryTag(reg, theme)} must contain a cat, that cat must be placed in Row ${firstRow + 1}.`,
            `Therefore, no other square in Row ${firstRow + 1} outside ${formatTerritoryTag(reg, theme)} can contain a cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...regValid.map((c) => ({ row: c.row, col: c.col, highlight: true, reason: 'caused_by' as const })),
          ],
        };
      }
    }

    const firstCol = regValid[0].col;
    if (regValid.every((c) => c.col === firstCol)) {
      const target = validCells.find((c) => c.col === firstCol && regions[c.row][c.col] !== reg);
      if (target) {
        return {
          type: 'elimination',
          row: target.row,
          col: target.col,
          explanation: `All open squares for ${formatTerritoryTag(reg, theme)} lie in Column ${firstCol + 1}. Mark ${cellName(target.row, target.col)} with an ❌.`,
          steps: [
            `In ${formatTerritoryTag(reg, theme)}, all remaining open squares lie exclusively in Column ${firstCol + 1}.`,
            `Because ${formatTerritoryTag(reg, theme)} must contain a cat, that cat must be placed in Column ${firstCol + 1}.`,
            `Therefore, no other square in Column ${firstCol + 1} outside ${formatTerritoryTag(reg, theme)} can contain a cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...regValid.map((c) => ({ row: c.row, col: c.col, highlight: true, reason: 'caused_by' as const })),
          ],
        };
      }
    }
  }

  // 2. Claiming: In Row r or Column c, all remaining valid cells lie within a single Territory (needing 1 cat)
  for (let r = 0; r < size; r++) {
    if (placedCats.some((cat) => cat.row === r)) continue;
    const rowValid = validCells.filter((c) => c.row === r);
    if (rowValid.length === 0) continue;

    const firstReg = regions[r][rowValid[0].col];
    if (getRegionNeeded(firstReg, placedCats, regions, doubleRegion) === 1 && rowValid.every((c) => regions[r][c.col] === firstReg)) {
      const target = validCells.find((c) => regions[c.row][c.col] === firstReg && c.row !== r);
      if (target) {
        return {
          type: 'elimination',
          row: target.row,
          col: target.col,
          explanation: `All open squares in Row ${r + 1} lie in ${formatTerritoryTag(firstReg, theme)}. Mark ${cellName(target.row, target.col)} with an ❌.`,
          steps: [
            `In Row ${r + 1}, all remaining open squares lie exclusively within ${formatTerritoryTag(firstReg, theme)}.`,
            `Because Row ${r + 1} must contain a cat, that cat will be located in ${formatTerritoryTag(firstReg, theme)}.`,
            `Therefore, no other square in ${formatTerritoryTag(firstReg, theme)} outside Row ${r + 1} can contain a cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...rowValid.map((c) => ({ row: c.row, col: c.col, highlight: true, reason: 'caused_by' as const })),
          ],
        };
      }
    }
  }

  for (let c = 0; c < size; c++) {
    if (placedCats.some((cat) => cat.col === c)) continue;
    const colValid = validCells.filter((item) => item.col === c);
    if (colValid.length === 0) continue;

    const firstReg = regions[colValid[0].row][c];
    if (getRegionNeeded(firstReg, placedCats, regions, doubleRegion) === 1 && colValid.every((item) => regions[item.row][c] === firstReg)) {
      const target = validCells.find((item) => regions[item.row][item.col] === firstReg && item.col !== c);
      if (target) {
        return {
          type: 'elimination',
          row: target.row,
          col: target.col,
          explanation: `All open squares in Column ${c + 1} lie in ${formatTerritoryTag(firstReg, theme)}. Mark ${cellName(target.row, target.col)} with an ❌.`,
          steps: [
            `In Column ${c + 1}, all remaining open squares lie exclusively within ${formatTerritoryTag(firstReg, theme)}.`,
            `Because Column ${c + 1} must contain a cat, that cat will be located in ${formatTerritoryTag(firstReg, theme)}.`,
            `Therefore, no other square in ${formatTerritoryTag(firstReg, theme)} outside Column ${c + 1} can contain a cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...colValid.map((item) => ({ row: item.row, col: item.col, highlight: true, reason: 'caused_by' as const })),
          ],
        };
      }
    }
  }

  return null;
}

/**
 * Searches for Subset Parity (Contained/Covered Territories) reductions:
 * When k rows (or k columns) fully contain k territories, those k territories
 * consume all k cats available in those lines. Therefore, any cell in those
 * lines belonging to any other territory cannot contain a cat.
 * Also checks the dual (when k lines are covered only by k territories).
 */
function findSubsetParityReduction(
  size: number,
  regions: number[][],
  cells: BoardCell[],
  placedCats: Coordinate[],
  theme: ThemePalette = 'cozy',
  doubleRegion?: DoubleRegionSpec
): HintResult | null {
  const regionCount = getRegionCount(size, doubleRegion);
  const validCells = cells.filter(
    (c) => !c.isBlocked && c.state === 'empty' && isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion)
  );

  const rowHasCat = (r: number) => placedCats.some((c) => c.row === r);
  const colHasCat = (c: number) => placedCats.some((cat) => cat.col === c);
  const regNeeded = (reg: number) => getRegionNeeded(reg, placedCats, regions, doubleRegion);

  const regValidCells = (reg: number) => validCells.filter((c) => regions[c.row][c.col] === reg);

  // 1. Contiguous Row Bands [rStart..rEnd] containing openRows cats worth of unplaced territories
  for (let k = 2; k < size; k++) {
    for (let rStart = 0; rStart <= size - k; rStart++) {
      const rEnd = rStart + k - 1;

      let openRows = 0;
      for (let r = rStart; r <= rEnd; r++) {
        if (!rowHasCat(r)) openRows++;
      }
      if (openRows === 0) continue;

      const containedTerritories: number[] = [];
      let containedCats = 0;
      for (let reg = 0; reg < regionCount; reg++) {
        const needed = regNeeded(reg);
        if (needed <= 0) continue;
        const vCells = regValidCells(reg);
        if (vCells.length > 0 && vCells.every((c) => c.row >= rStart && c.row <= rEnd)) {
          containedTerritories.push(reg);
          containedCats += needed;
        }
      }

      if (containedCats === openRows) {
        const elimCells = validCells.filter(
          (c) => c.row >= rStart && c.row <= rEnd && !containedTerritories.includes(regions[c.row][c.col])
        );

        if (elimCells.length > 0) {
          const counts = new Map<number, number>();
          for (const c of elimCells) {
            const reg = regions[c.row][c.col];
            counts.set(reg, (counts.get(reg) || 0) + 1);
          }
          elimCells.sort((a, b) => {
            const diff = (counts.get(regions[b.row][b.col]) || 0) - (counts.get(regions[a.row][a.col]) || 0);
            if (diff !== 0) return diff;
            return a.row === b.row ? a.col - b.col : a.row - b.row;
          });

          const target = elimCells[0];
          const targetReg = regions[target.row][target.col];
          const targetRegElim = elimCells.filter((c) => regions[c.row][c.col] === targetReg);

          const containedCells = validCells.filter(
            (c) => c.row >= rStart && c.row <= rEnd && containedTerritories.includes(regions[c.row][c.col])
          );

          const rowDesc = rStart === rEnd ? `Row ${rStart + 1}` : `Rows ${rStart + 1}–${rEnd + 1}`;
          const rowLongDesc = rStart === rEnd ? `Row ${rStart + 1}` : `Rows ${rStart + 1} to ${rEnd + 1}`;

          return {
            type: 'elimination',
            row: target.row,
            col: target.col,
            explanation: containedTerritories.length === openRows
              ? `${rowDesc} (${openRows} rows) fully contain ${openRows} territories. Squares for ${formatTerritoryTag(targetReg, theme)} in these rows cannot contain a cat! Mark ${cellName(target.row, target.col)} with an ❌.`
              : `${rowDesc} (${openRows} rows) fully contain ${containedTerritories.length} ${containedTerritories.length === 1 ? 'territory' : 'territories'} needing ${openRows} cats. Squares for ${formatTerritoryTag(targetReg, theme)} in these rows cannot contain a cat! Mark ${cellName(target.row, target.col)} with an ❌.`,
            steps: [
              `${rowLongDesc} (${openRows} rows in total) can contain at most ${openRows} cats (1 cat per row).`,
              `These rows fully contain ${containedTerritories.length === openRows ? `${openRows} entire territories` : `${containedTerritories.length === 1 ? 'a territory' : 'territories'} needing ${openRows} cats total`}: ${containedTerritories.map((t) => formatTerritoryTag(t, theme)).join(', ')}.`,
              `Because ${containedTerritories.length === 1 ? 'this territory requires' : 'these territories require'} ${openRows} cats, ${containedTerritories.length === 1 ? 'it consumes' : 'they consume'} all ${openRows} cats available in ${rowLongDesc}.`,
              `Therefore, no other territory (such as ${formatTerritoryTag(targetReg, theme)}) can place a cat in ${rowLongDesc}.`,
            ],
            involvedCells: [
              ...targetRegElim.map((c) => ({
                row: c.row,
                col: c.col,
                fadedState: 'mark' as const,
                highlight: true,
                reason: 'forced_empty' as const,
              })),
              ...containedCells.map((c) => ({
                row: c.row,
                col: c.col,
                highlight: true,
                reason: 'caused_by' as const,
              })),
            ],
          };
        }
      }
    }
  }

  // 2. Contiguous Column Bands [cStart..cEnd] containing openCols cats worth of unplaced territories
  for (let k = 2; k < size; k++) {
    for (let cStart = 0; cStart <= size - k; cStart++) {
      const cEnd = cStart + k - 1;

      let openCols = 0;
      for (let c = cStart; c <= cEnd; c++) {
        if (!colHasCat(c)) openCols++;
      }
      if (openCols === 0) continue;

      const containedTerritories: number[] = [];
      let containedCats = 0;
      for (let reg = 0; reg < regionCount; reg++) {
        const needed = regNeeded(reg);
        if (needed <= 0) continue;
        const vCells = regValidCells(reg);
        if (vCells.length > 0 && vCells.every((item) => item.col >= cStart && item.col <= cEnd)) {
          containedTerritories.push(reg);
          containedCats += needed;
        }
      }

      if (containedCats === openCols) {
        const elimCells = validCells.filter(
          (item) => item.col >= cStart && item.col <= cEnd && !containedTerritories.includes(regions[item.row][item.col])
        );

        if (elimCells.length > 0) {
          const counts = new Map<number, number>();
          for (const item of elimCells) {
            const reg = regions[item.row][item.col];
            counts.set(reg, (counts.get(reg) || 0) + 1);
          }
          elimCells.sort((a, b) => {
            const diff = (counts.get(regions[b.row][b.col]) || 0) - (counts.get(regions[a.row][a.col]) || 0);
            if (diff !== 0) return diff;
            return a.col === b.col ? a.row - b.row : a.col - b.col;
          });

          const target = elimCells[0];
          const targetReg = regions[target.row][target.col];
          const targetRegElim = elimCells.filter((item) => regions[item.row][item.col] === targetReg);

          const containedCells = validCells.filter(
            (item) => item.col >= cStart && item.col <= cEnd && containedTerritories.includes(regions[item.row][item.col])
          );

          const colDesc = cStart === cEnd ? `Column ${cStart + 1}` : `Columns ${cStart + 1}–${cEnd + 1}`;
          const colLongDesc = cStart === cEnd ? `Column ${cStart + 1}` : `Columns ${cStart + 1} to ${cEnd + 1}`;

          return {
            type: 'elimination',
            row: target.row,
            col: target.col,
            explanation: containedTerritories.length === openCols
              ? `${colDesc} (${openCols} columns) fully contain ${openCols} territories. Squares for ${formatTerritoryTag(targetReg, theme)} in these columns cannot contain a cat! Mark ${cellName(target.row, target.col)} with an ❌.`
              : `${colDesc} (${openCols} columns) fully contain ${containedTerritories.length} ${containedTerritories.length === 1 ? 'territory' : 'territories'} needing ${openCols} cats. Squares for ${formatTerritoryTag(targetReg, theme)} in these columns cannot contain a cat! Mark ${cellName(target.row, target.col)} with an ❌.`,
            steps: [
              `${colLongDesc} (${openCols} columns in total) can contain at most ${openCols} cats (1 cat per column).`,
              `These columns fully contain ${containedTerritories.length === openCols ? `${openCols} entire territories` : `${containedTerritories.length === 1 ? 'a territory' : 'territories'} needing ${openCols} cats total`}: ${containedTerritories.map((t) => formatTerritoryTag(t, theme)).join(', ')}.`,
              `Because ${containedTerritories.length === 1 ? 'this territory requires' : 'these territories require'} ${openCols} cats, ${containedTerritories.length === 1 ? 'it consumes' : 'they consume'} all ${openCols} cats available in ${colLongDesc}.`,
              `Therefore, no other territory (such as ${formatTerritoryTag(targetReg, theme)}) can place a cat in ${colLongDesc}.`,
            ],
            involvedCells: [
              ...targetRegElim.map((item) => ({
                row: item.row,
                col: item.col,
                fadedState: 'mark' as const,
                highlight: true,
                reason: 'forced_empty' as const,
              })),
              ...containedCells.map((item) => ({
                row: item.row,
                col: item.col,
                highlight: true,
                reason: 'caused_by' as const,
              })),
            ],
          };
        }
      }
    }
  }

  // 3. Covered Row Bands: when all open cells in [rStart..rEnd] belong to territories needing exactly openRows cats
  for (let k = 2; k < size; k++) {
    for (let rStart = 0; rStart <= size - k; rStart++) {
      const rEnd = rStart + k - 1;

      let openRows = 0;
      for (let r = rStart; r <= rEnd; r++) {
        if (!rowHasCat(r)) openRows++;
      }
      if (openRows === 0) continue;

      const bandCells = validCells.filter((c) => c.row >= rStart && c.row <= rEnd);
      if (bandCells.length === 0) continue;

      const coveringTerritories = Array.from(new Set(bandCells.map((c) => regions[c.row][c.col])));
      const coveredCats = coveringTerritories.reduce((sum, t) => sum + regNeeded(t), 0);
      if (coveredCats === openRows && coveringTerritories.every((t) => regNeeded(t) > 0)) {
        const elimCells = validCells.filter(
          (c) => (c.row < rStart || c.row > rEnd) && coveringTerritories.includes(regions[c.row][c.col])
        );

        if (elimCells.length > 0) {
          const target = elimCells[0];
          const targetReg = regions[target.row][target.col];
          const rowDesc = rStart === rEnd ? `Row ${rStart + 1}` : `Rows ${rStart + 1}–${rEnd + 1}`;
          const rowLongDesc = rStart === rEnd ? `Row ${rStart + 1}` : `Rows ${rStart + 1} to ${rEnd + 1}`;

          return {
            type: 'elimination',
            row: target.row,
            col: target.col,
            explanation: `${rowDesc} only contain squares from ${coveringTerritories.length} ${coveringTerritories.length === 1 ? 'territory' : 'territories'} needing ${openRows} cats. Mark ${cellName(target.row, target.col)} in ${formatTerritoryTag(targetReg, theme)} outside these rows with an ❌.`,
            steps: [
              `${rowLongDesc} (${openRows} rows) only contain squares from ${coveringTerritories.map((t) => formatTerritoryTag(t, theme)).join(', ')}.`,
              `Because these ${openRows} rows require ${openRows} cats, ${coveringTerritories.length === 1 ? 'that territory must place all' : 'those territories must place all'} ${openRows} of ${coveringTerritories.length === 1 ? 'its' : 'their'} cats within ${rowLongDesc}.`,
              `Therefore, squares for ${formatTerritoryTag(targetReg, theme)} outside ${rowLongDesc} cannot contain a cat.`,
            ],
            involvedCells: [
              { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
              ...bandCells.map((c) => ({ row: c.row, col: c.col, highlight: true, reason: 'caused_by' as const })),
            ],
          };
        }
      }
    }
  }

  // 4. Covered Column Bands: when all open cells in [cStart..cEnd] belong to territories needing exactly openCols cats
  for (let k = 2; k < size; k++) {
    for (let cStart = 0; cStart <= size - k; cStart++) {
      const cEnd = cStart + k - 1;

      let openCols = 0;
      for (let c = cStart; c <= cEnd; c++) {
        if (!colHasCat(c)) openCols++;
      }
      if (openCols === 0) continue;

      const bandCells = validCells.filter((item) => item.col >= cStart && item.col <= cEnd);
      if (bandCells.length === 0) continue;

      const coveringTerritories = Array.from(new Set(bandCells.map((item) => regions[item.row][item.col])));
      const coveredCats = coveringTerritories.reduce((sum, t) => sum + regNeeded(t), 0);
      if (coveredCats === openCols && coveringTerritories.every((t) => regNeeded(t) > 0)) {
        const elimCells = validCells.filter(
          (item) => (item.col < cStart || item.col > cEnd) && coveringTerritories.includes(regions[item.row][item.col])
        );

        if (elimCells.length > 0) {
          const target = elimCells[0];
          const targetReg = regions[target.row][target.col];
          const colDesc = cStart === cEnd ? `Column ${cStart + 1}` : `Columns ${cStart + 1}–${cEnd + 1}`;
          const colLongDesc = cStart === cEnd ? `Column ${cStart + 1}` : `Columns ${cStart + 1} to ${cEnd + 1}`;

          return {
            type: 'elimination',
            row: target.row,
            col: target.col,
            explanation: `${colDesc} only contain squares from ${coveringTerritories.length} ${coveringTerritories.length === 1 ? 'territory' : 'territories'} needing ${openCols} cats. Mark ${cellName(target.row, target.col)} in ${formatTerritoryTag(targetReg, theme)} outside these columns with an ❌.`,
            steps: [
              `${colLongDesc} (${openCols} columns) only contain squares from ${coveringTerritories.map((t) => formatTerritoryTag(t, theme)).join(', ')}.`,
              `Because these ${openCols} columns require ${openCols} cats, ${coveringTerritories.length === 1 ? 'that territory must place all' : 'those territories must place all'} ${openCols} of ${coveringTerritories.length === 1 ? 'its' : 'their'} cats within ${colLongDesc}.`,
              `Therefore, squares for ${formatTerritoryTag(targetReg, theme)} outside ${colLongDesc} cannot contain a cat.`,
            ],
            involvedCells: [
              { row: target.row, col: target.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
              ...bandCells.map((item) => ({ row: item.row, col: item.col, highlight: true, reason: 'caused_by' as const })),
            ],
          };
        }
      }
    }
  }

  return null;
}

/**
 * Checks if a set of hypothetical cats causes an immediate unit starvation OR a shared-unit conflict.
 * Returns a human-readable description and involved cells if so.
 */
function findImmediateContradictionReason(
  size: number,
  regions: number[][],
  remCells: BoardCell[],
  hypotheticalCats: Coordinate[],
  theme: ThemePalette,
  doubleRegion?: DoubleRegionSpec
): {
  kind: 'starved' | 'shared_unit';
  summary: string;
  detail: string;
  targetUnitDesc: string;
  involved: BoardCell[];
} | null {
  const regionCount = getRegionCount(size, doubleRegion);
  // 1. Starved row
  for (let r = 0; r < size; r++) {
    if (hypotheticalCats.some((cat) => cat.row === r)) continue;
    const rRem = remCells.filter((c) => c.row === r);
    if (rRem.length === 0) {
      return {
        kind: 'starved',
        summary: `leaves Row ${r + 1} with no valid squares`,
        detail: `blocks all other Row ${r + 1} possibilities`,
        targetUnitDesc: `Row ${r + 1}`,
        involved: [],
      };
    }
  }
  // 2. Starved column
  for (let c = 0; c < size; c++) {
    if (hypotheticalCats.some((cat) => cat.col === c)) continue;
    const cRem = remCells.filter((item) => item.col === c);
    if (cRem.length === 0) {
      return {
        kind: 'starved',
        summary: `leaves Column ${c + 1} with no valid squares`,
        detail: `blocks all other Column ${c + 1} possibilities`,
        targetUnitDesc: `Column ${c + 1}`,
        involved: [],
      };
    }
  }
  // 3. Starved territory
  for (let reg = 0; reg < regionCount; reg++) {
    const needed = getRegionNeeded(reg, hypotheticalCats, regions, doubleRegion);
    if (needed <= 0) continue;
    const tRem = remCells.filter((item) => regions[item.row][item.col] === reg);
    if (tRem.length < needed || (needed === 2 && !hasValidPair(tRem))) {
      return {
        kind: 'starved',
        summary: needed === 2
          ? `leaves ${formatTerritoryTag(reg, theme)} without 2 valid non-touching squares`
          : `leaves ${formatTerritoryTag(reg, theme)} with no valid squares`,
        detail: needed === 2
          ? `prevents ${formatTerritoryTag(reg, theme)} from holding 2 cats`
          : `blocks all other ${formatTerritoryTag(reg, theme)} possibilities`,
        targetUnitDesc: formatTerritoryTag(reg, theme),
        involved: [],
      };
    }
  }

  // 4. Two rows forced into same territory (or more rows than cats needed)
  const rowsByReg = new Map<number, { row: number; cells: BoardCell[] }[]>();
  for (let r = 0; r < size; r++) {
    if (hypotheticalCats.some((cat) => cat.row === r)) continue;
    const rRem = remCells.filter((c) => c.row === r);
    const reg0 = regions[r][rRem[0].col];
    if (rRem.every((c) => regions[r][c.col] === reg0)) {
      const list = rowsByReg.get(reg0) || [];
      list.push({ row: r, cells: rRem });
      rowsByReg.set(reg0, list);
    }
  }
  for (const [sharedReg, entries] of rowsByReg.entries()) {
    const sharedNeeded = getRegionNeeded(sharedReg, hypotheticalCats, regions, doubleRegion);
    if (entries.length > sharedNeeded && entries.length >= 2) {
      const [a, b] = entries;
      const aCoords = a.cells.map((c) => shortCoord(c.row, c.col)).join(', ');
      const bCoords = b.cells.map((c) => shortCoord(c.row, c.col)).join(', ');
      return {
        kind: 'shared_unit',
        summary: `only allows for a cat in ${formatTerritoryTag(sharedReg, theme)} for both Row ${a.row + 1} (${aCoords}) and Row ${b.row + 1} (${bCoords})`,
        detail: `forces both Row ${a.row + 1} (${aCoords}) and Row ${b.row + 1} (${bCoords}) into ${formatTerritoryTag(sharedReg, theme)}`,
        targetUnitDesc: `Row ${a.row + 1} and Row ${b.row + 1}`,
        involved: [...a.cells, ...b.cells],
      };
    }
  }

  // 5. Two columns forced into same territory (or more cols than cats needed)
  const colsByReg = new Map<number, { col: number; cells: BoardCell[] }[]>();
  for (let c = 0; c < size; c++) {
    if (hypotheticalCats.some((cat) => cat.col === c)) continue;
    const cRem = remCells.filter((item) => item.col === c);
    const reg0 = regions[cRem[0].row][c];
    if (cRem.every((item) => regions[item.row][c] === reg0)) {
      const list = colsByReg.get(reg0) || [];
      list.push({ col: c, cells: cRem });
      colsByReg.set(reg0, list);
    }
  }
  for (const [sharedReg, entries] of colsByReg.entries()) {
    const sharedNeeded = getRegionNeeded(sharedReg, hypotheticalCats, regions, doubleRegion);
    if (entries.length > sharedNeeded && entries.length >= 2) {
      const [a, b] = entries;
      const aCoords = a.cells.map((c) => shortCoord(c.row, c.col)).join(', ');
      const bCoords = b.cells.map((c) => shortCoord(c.row, c.col)).join(', ');
      return {
        kind: 'shared_unit',
        summary: `only allows for a cat in ${formatTerritoryTag(sharedReg, theme)} for both Column ${a.col + 1} (${aCoords}) and Column ${b.col + 1} (${bCoords})`,
        detail: `forces both Column ${a.col + 1} (${aCoords}) and Column ${b.col + 1} (${bCoords}) into ${formatTerritoryTag(sharedReg, theme)}`,
        targetUnitDesc: `Column ${a.col + 1} and Column ${b.col + 1}`,
        involved: [...a.cells, ...b.cells],
      };
    }
  }

  // 6. Two territories forced into same row or column
  const regsByRow = new Map<number, { reg: number; cells: BoardCell[] }[]>();
  const regsByCol = new Map<number, { reg: number; cells: BoardCell[] }[]>();
  for (let reg = 0; reg < regionCount; reg++) {
    if (getRegionNeeded(reg, hypotheticalCats, regions, doubleRegion) !== 1) continue;
    const tRem = remCells.filter((item) => regions[item.row][item.col] === reg);
    if (tRem.length === 0) continue;
    const r0 = tRem[0].row;
    if (tRem.every((item) => item.row === r0)) {
      const list = regsByRow.get(r0) || [];
      list.push({ reg, cells: tRem });
      regsByRow.set(r0, list);
    }
    const c0 = tRem[0].col;
    if (tRem.every((item) => item.col === c0)) {
      const list = regsByCol.get(c0) || [];
      list.push({ reg, cells: tRem });
      regsByCol.set(c0, list);
    }
  }
  for (const [sharedRow, entries] of regsByRow.entries()) {
    if (entries.length >= 2) {
      const [a, b] = entries;
      return {
        kind: 'shared_unit',
        summary: `only allows for a cat in Row ${sharedRow + 1} for both ${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)}`,
        detail: `forces both ${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)} into Row ${sharedRow + 1}`,
        targetUnitDesc: `${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)}`,
        involved: [...a.cells, ...b.cells],
      };
    }
  }
  for (const [sharedCol, entries] of regsByCol.entries()) {
    if (entries.length >= 2) {
      const [a, b] = entries;
      return {
        kind: 'shared_unit',
        summary: `only allows for a cat in Column ${sharedCol + 1} for both ${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)}`,
        detail: `forces both ${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)} into Column ${sharedCol + 1}`,
        targetUnitDesc: `${formatTerritoryTag(a.reg, theme)} and ${formatTerritoryTag(b.reg, theme)}`,
        involved: [...a.cells, ...b.cells],
      };
    }
  }

  return null;
}

/**
 * Evaluates why placing a cat at a specific empty cell causes a logical contradiction.
 * Returns a scored HintResult (lower score = simpler, more direct deduction).
 */
function evaluateCellContradiction(
  size: number,
  regions: number[][],
  _cells: BoardCell[],
  validEmpty: BoardCell[],
  placedCats: Coordinate[],
  cell: BoardCell,
  theme: ThemePalette = 'cozy',
  doubleRegion?: DoubleRegionSpec
): { score: number; hint: HintResult } | null {
  const regionCount = getRegionCount(size, doubleRegion);
  const hypotheticalCats = [...placedCats, { row: cell.row, col: cell.col }];
  const cellReg = regions[cell.row][cell.col];
  const sc = shortCoord(cell.row, cell.col);

  // Tier 1 (score 10): 1-Step Direct Unit Starvation (Row, Column, or Territory has too few valid spots left)
  for (let r = 0; r < size; r++) {
    if (hypotheticalCats.some((cat) => cat.row === r)) continue;
    const remaining = validEmpty.filter((c) => c.row === r && isValidPlacement(c.row, c.col, hypotheticalCats, regions, doubleRegion));
    if (remaining.length === 0) {
      const wiped = validEmpty.filter(
        (c) => c.row === r && !isValidPlacement(c.row, c.col, [{ row: cell.row, col: cell.col }], regions, doubleRegion)
      );
      return {
        score: 10,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `Placing a cat at ${cellName(cell.row, cell.col)} (${sc}) eliminates all valid spots in Row ${r + 1}! Mark this square with an ❌.`,
          steps: [
            `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}).`,
            `That cat eliminates all remaining open spots in Row ${r + 1} (${wiped.map((w) => shortCoord(w.row, w.col)).join(', ')}).`,
            `Every row must contain exactly one cat, so leaving Row ${r + 1} with 0 valid squares is impossible.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
          ],
        },
      };
    }
  }

  for (let c = 0; c < size; c++) {
    if (hypotheticalCats.some((cat) => cat.col === c)) continue;
    const remaining = validEmpty.filter((item) => item.col === c && isValidPlacement(item.row, item.col, hypotheticalCats, regions, doubleRegion));
    if (remaining.length === 0) {
      const wiped = validEmpty.filter(
        (item) => item.col === c && !isValidPlacement(item.row, item.col, [{ row: cell.row, col: cell.col }], regions, doubleRegion)
      );
      return {
        score: 10,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `Placing a cat at ${cellName(cell.row, cell.col)} (${sc}) eliminates all valid spots in Column ${c + 1}! Mark this square with an ❌.`,
          steps: [
            `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}).`,
            `That cat eliminates all remaining open spots in Column ${c + 1} (${wiped.map((w) => shortCoord(w.row, w.col)).join(', ')}).`,
            `Every column must contain exactly one cat, so leaving Column ${c + 1} with 0 valid squares is impossible.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
          ],
        },
      };
    }
  }

  for (let reg = 0; reg < regionCount; reg++) {
    const needed = getRegionNeeded(reg, hypotheticalCats, regions, doubleRegion);
    if (needed <= 0) continue;
    const remaining = validEmpty.filter(
      (item) => regions[item.row][item.col] === reg && isValidPlacement(item.row, item.col, hypotheticalCats, regions, doubleRegion)
    );
    if (remaining.length < needed || (needed === 2 && !hasValidPair(remaining))) {
      const wiped = validEmpty.filter(
        (item) => regions[item.row][item.col] === reg && !isValidPlacement(item.row, item.col, [{ row: cell.row, col: cell.col }], regions, doubleRegion)
      );
      return {
        score: 10,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: needed === 2
            ? `Placing a cat at ${cellName(cell.row, cell.col)} (${sc}) leaves ${formatTerritoryTag(reg, theme)} without 2 non-touching spots! Mark this square with an ❌.`
            : `Placing a cat at ${cellName(cell.row, cell.col)} (${sc}) eliminates all valid spots in ${formatTerritoryTag(reg, theme)}! Mark this square with an ❌.`,
          steps: [
            `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}).`,
            `That cat leaves ${formatTerritoryTag(reg, theme)} unable to place ${needed === 2 ? 'its 2 non-touching cats' : 'a cat'}.`,
            `Every territory must contain its required cat${needed === 2 ? 's' : ''}, so this placement is impossible.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
          ],
        },
      };
    }
  }

  const remAfterCell = validEmpty.filter((c) => isValidPlacement(c.row, c.col, hypotheticalCats, regions, doubleRegion));

  // Tier 2 (score 20): 1-Step Shared-Unit Conflict
  const immShared = findImmediateContradictionReason(size, regions, remAfterCell, hypotheticalCats, theme, doubleRegion);
  if (immShared) {
    return {
      score: 20,
      hint: {
        type: 'elimination',
        row: cell.row,
        col: cell.col,
        explanation: `Placing a cat on ${sc} (${cellName(cell.row, cell.col)}) of ${formatTerritoryTag(cellReg, theme)} ${immShared.summary}. So ${sc} cannot be a cat — mark with an ❌!`,
        steps: [
          `Suppose a cat is placed on ${sc} (${cellName(cell.row, cell.col)}) of ${formatTerritoryTag(cellReg, theme)}.`,
          `This ${immShared.summary}.`,
          `Because units have fixed cat limits, ${immShared.targetUnitDesc} cannot all be satisfied.`,
        ],
        involvedCells: [
          { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
          ...immShared.involved.map((inv) => ({ row: inv.row, col: inv.col, highlight: true, reason: 'caused_by' as const })),
        ],
      },
    };
  }

  // Tier 3 (score 30): 1-Step Forced Single in any Territory, Row, or Column that causes an immediate contradiction
  const singleUnits: { unitDesc: string; forced: BoardCell }[] = [];
  for (let reg = 0; reg < regionCount; reg++) {
    if (getRegionNeeded(reg, hypotheticalCats, regions, doubleRegion) !== 1) continue;
    const cand = remAfterCell.filter((item) => regions[item.row][item.col] === reg);
    if (cand.length === 1) singleUnits.push({ unitDesc: formatTerritoryTag(reg, theme), forced: cand[0] });
  }
  for (let r = 0; r < size; r++) {
    if (hypotheticalCats.some((cat) => cat.row === r)) continue;
    const cand = remAfterCell.filter((item) => item.row === r);
    if (cand.length === 1) singleUnits.push({ unitDesc: `Row ${r + 1}`, forced: cand[0] });
  }
  for (let c = 0; c < size; c++) {
    if (hypotheticalCats.some((cat) => cat.col === c)) continue;
    const cand = remAfterCell.filter((item) => item.col === c);
    if (cand.length === 1) singleUnits.push({ unitDesc: `Column ${c + 1}`, forced: cand[0] });
  }

  for (const { unitDesc, forced } of singleUnits) {
    const nextCats = [...hypotheticalCats, { row: forced.row, col: forced.col }];
    const nextRem = remAfterCell.filter((item) => isValidPlacement(item.row, item.col, nextCats, regions, doubleRegion));
    const imm = findImmediateContradictionReason(size, regions, nextRem, nextCats, theme, doubleRegion);
    if (imm) {
      const fsc = shortCoord(forced.row, forced.col);
      return {
        score: 30,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `Placing a cat on ${sc} (${cellName(cell.row, cell.col)}) of ${formatTerritoryTag(cellReg, theme)} only allows ${fsc} in ${unitDesc}, which ${imm.summary}! Mark ${sc} with an ❌.`,
          steps: [
            `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}) in ${formatTerritoryTag(cellReg, theme)}.`,
            `In ${unitDesc}, this leaves only ${cellName(forced.row, forced.col)} (${fsc}) open, forcing a cat there.`,
            `Placing that forced cat ${imm.summary}!`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            { row: forced.row, col: forced.col, highlight: true, reason: 'caused_by' },
            ...imm.involved.map((inv) => ({ row: inv.row, col: inv.col, highlight: true, reason: 'caused_by' as const })),
          ],
        },
      };
    }
  }

  // Tier 4 (score 40): Multi-Option Branching in a Territory, Row, or Column
  const branchUnits: { unitDesc: string; options: BoardCell[] }[] = [];
  for (let reg = 0; reg < regionCount; reg++) {
    if (getRegionNeeded(reg, hypotheticalCats, regions, doubleRegion) !== 1) continue;
    const cand = remAfterCell.filter((item) => regions[item.row][item.col] === reg);
    if (cand.length >= 2 && cand.length <= 3) branchUnits.push({ unitDesc: formatTerritoryTag(reg, theme), options: cand });
  }
  for (let r = 0; r < size; r++) {
    if (hypotheticalCats.some((cat) => cat.row === r)) continue;
    const cand = remAfterCell.filter((item) => item.row === r);
    if (cand.length >= 2 && cand.length <= 3) branchUnits.push({ unitDesc: `Row ${r + 1}`, options: cand });
  }
  for (let c = 0; c < size; c++) {
    if (hypotheticalCats.some((cat) => cat.col === c)) continue;
    const cand = remAfterCell.filter((item) => item.col === c);
    if (cand.length >= 2 && cand.length <= 3) branchUnits.push({ unitDesc: `Column ${c + 1}`, options: cand });
  }

  for (const { unitDesc, options } of branchUnits) {
    const optionSteps: string[] = [];
    const targetUnits: string[] = [];
    const extraInvolved: BoardCell[] = [];
    let allFail = true;

    for (const opt of options) {
      const nextCats = [...hypotheticalCats, { row: opt.row, col: opt.col }];
      const nextRem = remAfterCell.filter((item) => isValidPlacement(item.row, item.col, nextCats, regions, doubleRegion));
      const imm = findImmediateContradictionReason(size, regions, nextRem, nextCats, theme, doubleRegion);
      if (!imm) {
        allFail = false;
        break;
      }
      optionSteps.push(`Placing a cat at ${shortCoord(opt.row, opt.col)} (Row ${opt.row + 1}, Column ${opt.col + 1}) ${imm.detail}.`);
      if (!targetUnits.includes(imm.targetUnitDesc)) {
        targetUnits.push(imm.targetUnitDesc);
      }
      extraInvolved.push(...imm.involved);
    }

    if (allFail) {
      const siblings = validEmpty.filter(
        (s) => s.row === cell.row && regions[s.row][s.col] === cellReg
      );
      const groupCoords =
        siblings.length > 1
          ? `either ${formatOrList(siblings.map((s) => shortCoord(s.row, s.col)))}`
          : `${sc} (${cellName(cell.row, cell.col)})`;
      const optDesc = formatOrList(
        options.map((o) => `Row ${o.row + 1} (${shortCoord(o.row, o.col)})`)
      );
      const bothOrAll = options.length === 2 ? 'Both options' : 'All options';
      const blockedTargets = formatOrList(targetUnits);

      return {
        score: 40 + options.length,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `Placing a cat on ${groupCoords} in ${formatTerritoryTag(cellReg, theme)} only allows for a cat in ${unitDesc} for either ${optDesc}. ${bothOrAll} block all other ${blockedTargets} possibilities! Mark ${sc} with an ❌.`,
          steps: [
            `Suppose a cat is placed on ${groupCoords} in ${formatTerritoryTag(cellReg, theme)}.`,
            `This only allows for a cat in ${unitDesc} for either ${optDesc}.`,
            ...optionSteps,
          ],
          involvedCells: [
            ...siblings.map((s) => ({
              row: s.row,
              col: s.col,
              fadedState: 'mark' as const,
              highlight: true,
              reason: 'forced_empty' as const,
            })),
            ...options.map((o) => ({
              row: o.row,
              col: o.col,
              highlight: true,
              reason: 'caused_by' as const,
            })),
            ...extraInvolved.map((inv) => ({
              row: inv.row,
              col: inv.col,
              highlight: true,
              reason: 'caused_by' as const,
            })),
          ],
        },
      };
    }
  }

  // Tier 5 (score 50 + depth): Iterative Propagation Chain (multi-step forced moves + branching)
  const cats: Coordinate[] = [...hypotheticalCats];
  const chainSteps: string[] = [];
  const chainInvolved: HintInvolvedCell[] = [
    { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
  ];

  for (let depth = 0; depth < size; depth++) {
    const rem = validEmpty.filter((c) => isValidPlacement(c.row, c.col, cats, regions, doubleRegion));
    const immediate = findImmediateContradictionReason(size, regions, rem, cats, theme, doubleRegion);
    if (immediate) {
      for (const inv of immediate.involved) {
        if (!chainInvolved.some((x) => x.row === inv.row && x.col === inv.col)) {
          chainInvolved.push({ row: inv.row, col: inv.col, highlight: true, reason: 'caused_by' });
        }
      }
      return {
        score: 50 + chainSteps.length,
        hint: {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `Placing a cat on ${sc} (${cellName(cell.row, cell.col)}) of ${formatTerritoryTag(cellReg, theme)} forces a chain of placements that ${immediate.summary}. Mark ${sc} with an ❌!`,
          steps: [
            `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}) of ${formatTerritoryTag(cellReg, theme)}.`,
            ...chainSteps,
            `This ${immediate.summary}, which is impossible.`,
          ],
          involvedCells: chainInvolved,
        },
      };
    }

    // Find next forced single (or twin pair) in any territory, row, or column
    let forced: { cells: BoardCell[]; unitDesc: string } | null = null;
    for (let reg = 0; reg < regionCount; reg++) {
      const needed = getRegionNeeded(reg, cats, regions, doubleRegion);
      if (needed <= 0) continue;
      const tRem = rem.filter((c) => regions[c.row][c.col] === reg);
      if (tRem.length === needed && (needed === 1 || hasValidPair(tRem))) {
        forced = { cells: tRem, unitDesc: formatTerritoryTag(reg, theme) };
        break;
      }
    }
    if (!forced) {
      for (let r = 0; r < size; r++) {
        if (cats.some((cat) => cat.row === r)) continue;
        const rRem = rem.filter((c) => c.row === r);
        if (rRem.length === 1) {
          forced = { cells: [rRem[0]], unitDesc: `Row ${r + 1}` };
          break;
        }
      }
    }
    if (!forced) {
      for (let c = 0; c < size; c++) {
        if (cats.some((cat) => cat.col === c)) continue;
        const cRem = rem.filter((item) => item.col === c);
        if (cRem.length === 1) {
          forced = { cells: [cRem[0]], unitDesc: `Column ${c + 1}` };
          break;
        }
      }
    }

    if (forced) {
      for (const fc of forced.cells) {
        cats.push({ row: fc.row, col: fc.col });
        chainInvolved.push({ row: fc.row, col: fc.col, highlight: true, reason: 'caused_by' });
      }
      if (forced.cells.length === 2) {
        chainSteps.push(`In ${forced.unitDesc}, only ${shortCoord(forced.cells[0].row, forced.cells[0].col)} and ${shortCoord(forced.cells[1].row, forced.cells[1].col)} remain open, forcing both cats there.`);
      } else {
        chainSteps.push(`In ${forced.unitDesc}, this leaves only ${shortCoord(forced.cells[0].row, forced.cells[0].col)} open, forcing a cat there.`);
      }
      continue;
    }

    // Check 2-3 option branching after the chain
    for (let reg = 0; reg < regionCount; reg++) {
      if (getRegionNeeded(reg, cats, regions, doubleRegion) !== 1) continue;
      const tRem = rem.filter((c) => regions[c.row][c.col] === reg);
      if (tRem.length >= 2 && tRem.length <= 3) {
        const optionReasons: string[] = [];
        const targetUnits: string[] = [];
        let allFail = true;
        for (const opt of tRem) {
          const nextCats = [...cats, { row: opt.row, col: opt.col }];
          const nextRem = rem.filter((c) => isValidPlacement(c.row, c.col, nextCats, regions, doubleRegion));
          const imm = findImmediateContradictionReason(size, regions, nextRem, nextCats, theme, doubleRegion);
          if (!imm) {
            allFail = false;
            break;
          }
          optionReasons.push(`Placing a cat at ${shortCoord(opt.row, opt.col)} (Row ${opt.row + 1}) ${imm.detail}.`);
          if (!targetUnits.includes(imm.targetUnitDesc)) targetUnits.push(imm.targetUnitDesc);
        }
        if (allFail) {
          const optCoords = formatOrList(tRem.map((c) => `Row ${c.row + 1} (${shortCoord(c.row, c.col)})`));
          for (const opt of tRem) {
            chainInvolved.push({ row: opt.row, col: opt.col, highlight: true, reason: 'caused_by' });
          }
          return {
            score: 60 + chainSteps.length + tRem.length,
            hint: {
              type: 'elimination',
              row: cell.row,
              col: cell.col,
              explanation: `Placing a cat on ${sc} in ${formatTerritoryTag(cellReg, theme)} only allows for a cat in ${formatTerritoryTag(reg, theme)} for either ${optCoords}, and both options block all other ${formatOrList(targetUnits)} possibilities! Mark ${sc} with an ❌.`,
              steps: [
                `Suppose a cat is placed at ${cellName(cell.row, cell.col)} (${sc}) in ${formatTerritoryTag(cellReg, theme)}.`,
                ...chainSteps,
                `This only allows for a cat in ${formatTerritoryTag(reg, theme)} for either ${optCoords}.`,
                ...optionReasons,
              ],
              involvedCells: chainInvolved,
            },
          };
        }
      }
    }

    break;
  }

  return null;
}

/**
 * Public helper to explain why a specific non-solution cell cannot contain a cat.
 */
export function explainCellContradiction(
  puzzle: Puzzle,
  cells: BoardCell[],
  row: number,
  col: number,
  theme: ThemePalette = 'cozy'
): HintResult | null {
  const doubleSpec = getPuzzleDoubleRegions(puzzle);
  const placedCats = cells.filter((c) => c.state === 'cat');
  const validEmpty = cells.filter(
    (c) => !c.isBlocked && c.state === 'empty' && isValidPlacement(c.row, c.col, placedCats, puzzle.regions, doubleSpec)
  );
  const target = validEmpty.find((c) => c.row === row && c.col === col);
  if (!target) return null;
  const res = evaluateCellContradiction(puzzle.size, puzzle.regions, cells, validEmpty, placedCats, target, theme, doubleSpec);
  return res ? res.hint : null;
}

/**
 * Lookahead contradiction deduction:
 * Tests placing a hypothetical cat at each non-solution empty cell.
 * Selects the simplest, most direct logical contradiction (1-step starvation,
 * 1-step shared-unit conflict, 1-step forced single, 2-option branching, or short propagation chain).
 */
function findLookaheadContradiction(
  size: number,
  regions: number[][],
  cells: BoardCell[],
  placedCats: Coordinate[],
  solutionSet: Set<string>,
  theme: ThemePalette = 'cozy',
  doubleRegion?: DoubleRegionSpec
): HintResult | null {
  const validEmpty = cells.filter(
    (c) => !c.isBlocked && c.state === 'empty' && isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion)
  );
  const emptyNonSol = validEmpty.filter((c) => !solutionSet.has(`${c.row},${c.col}`));

  let best: { score: number; hint: HintResult } | null = null;
  for (const cell of emptyNonSol) {
    const evaluated = evaluateCellContradiction(size, regions, cells, validEmpty, placedCats, cell, theme, doubleRegion);
    if (evaluated && (!best || evaluated.score < best.score)) {
      best = evaluated;
      if (best.score === 10) break; // Fastest possible 1-step direct starvation
    }
  }

  return best ? best.hint : null;
}

/**
 * Smart logical hint deduction engine:
 * Explains HOW a cell causes a contradiction or constraint issue,
 * provides explicit numbered deduction steps, and returns involved
 * cells with faded states and highlights.
 */
export function generateHint(
  puzzle: Puzzle,
  cells: BoardCell[],
  theme: ThemePalette = 'cozy'
): HintResult | null {
  const size = puzzle.size;
  const regions = puzzle.regions;
  const doubleRegion = getPuzzleDoubleRegions(puzzle);
  const regionCount = getRegionCount(size, doubleRegion);
  const solutions = puzzle.solution ? [puzzle.solution] : solvePuzzle(puzzle, 1);

  if (solutions.length === 0) return null;
  const solution = solutions[0];
  const solutionSet = new Set(solution.map((s) => `${s.row},${s.col}`));
  const placedCats = cells.filter((c) => c.state === 'cat');

  // 1. FIRST: Check if the player has placed any INCORRECT cats!
  for (const cell of cells) {
    if (cell.state === 'cat' && !solutionSet.has(`${cell.row},${cell.col}`)) {
      // 1A. Check for direct conflict with another placed cat
      const conflictingCat = placedCats.find(
        (c) => !(c.row === cell.row && c.col === cell.col) && !isValidPlacement(cell.row, cell.col, [c], regions, doubleRegion)
      );
      if (conflictingCat) {
        const relation = describeCatConflict(cell, conflictingCat, regions, theme);
        return {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `The cat in ${cellName(cell.row, cell.col)} doesn't belong here! It conflicts with the cat in ${cellName(conflictingCat.row, conflictingCat.col)} (${relation}). Remove it to clear the contradiction. 😿`,
          steps: [
            `The cat at ${cellName(cell.row, cell.col)} conflicts with the cat at ${cellName(conflictingCat.row, conflictingCat.col)} (${relation}).`,
            `Cats cannot share the same row, column, or single-cat territory, nor touch even diagonally.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
            { row: conflictingCat.row, col: conflictingCat.col, highlight: true, reason: 'conflict' },
          ],
        };
      }

      const cellReg = regions[cell.row][cell.col];
      const sameRegCats = placedCats.filter((c) => regions[c.row][c.col] === cellReg && !(c.row === cell.row && c.col === cell.col));
      if (sameRegCats.length >= getRegionTarget(cellReg, doubleRegion)) {
        return {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `The cat in ${cellName(cell.row, cell.col)} puts too many cats in ${formatTerritoryTag(cellReg, theme)}! Remove it to clear the contradiction. 😿`,
          steps: [
            `${formatTerritoryTag(cellReg, theme)} can only hold ${getRegionTarget(cellReg, doubleRegion)} cat${getRegionTarget(cellReg, doubleRegion) === 2 ? 's' : ''}.`,
            `Remove the extra cat at ${cellName(cell.row, cell.col)}.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
            ...sameRegCats.map((c) => ({ row: c.row, col: c.col, highlight: true, reason: 'conflict' as const })),
          ],
        };
      }

      // 1B. Check if this cat starves another row, column, or region
      for (let r = 0; r < size; r++) {
        if (placedCats.some((c) => c.row === r)) continue;
        const remaining = cells.filter(
          (c) => !c.isBlocked && c.row === r && c.state !== 'mark' && isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion)
        );
        if (remaining.length === 0) {
          const wiped = cells.filter(
            (c) => !c.isBlocked && c.row === r && c.state === 'empty' && !isValidPlacement(c.row, c.col, [cell], regions, doubleRegion)
          );
          return {
            type: 'elimination',
            row: cell.row,
            col: cell.col,
            explanation: `The cat in ${cellName(cell.row, cell.col)} doesn't belong here! It eliminates all open squares in Row ${r + 1}. Remove it to clear the contradiction. 😿`,
            steps: [
              `The cat placed at ${cellName(cell.row, cell.col)} eliminates all open squares in Row ${r + 1}.`,
              `Row ${r + 1} must contain exactly one cat, but now has 0 valid squares available.`,
            ],
            involvedCells: [
              { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
              ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
            ],
          };
        }
      }

      for (let c = 0; c < size; c++) {
        if (placedCats.some((cat) => cat.col === c)) continue;
        const remaining = cells.filter(
          (item) => !item.isBlocked && item.col === c && item.state !== 'mark' && isValidPlacement(item.row, item.col, placedCats, regions, doubleRegion)
        );
        if (remaining.length === 0) {
          const wiped = cells.filter(
            (item) => !item.isBlocked && item.col === c && item.state === 'empty' && !isValidPlacement(item.row, item.col, [cell], regions, doubleRegion)
          );
          return {
            type: 'elimination',
            row: cell.row,
            col: cell.col,
            explanation: `The cat in ${cellName(cell.row, cell.col)} doesn't belong here! It eliminates all open squares in Column ${c + 1}. Remove it to clear the contradiction. 😿`,
            steps: [
              `The cat placed at ${cellName(cell.row, cell.col)} eliminates all open squares in Column ${c + 1}.`,
              `Column ${c + 1} must contain exactly one cat, but now has 0 valid squares available.`,
            ],
            involvedCells: [
              { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
              ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
            ],
          };
        }
      }

      for (let reg = 0; reg < regionCount; reg++) {
        const needed = getRegionNeeded(reg, placedCats, regions, doubleRegion);
        if (needed <= 0) continue;
        const remaining = cells.filter(
          (item) => !item.isBlocked && regions[item.row][item.col] === reg && item.state !== 'mark' && isValidPlacement(item.row, item.col, placedCats, regions, doubleRegion)
        );
        if (remaining.length < needed || (needed === 2 && !hasValidPair(remaining))) {
          const wiped = cells.filter(
            (item) => !item.isBlocked && regions[item.row][item.col] === reg && item.state === 'empty' && !isValidPlacement(item.row, item.col, [cell], regions, doubleRegion)
          );
          return {
            type: 'elimination',
            row: cell.row,
            col: cell.col,
            explanation: `The cat in ${cellName(cell.row, cell.col)} doesn't belong here! It leaves ${formatTerritoryTag(reg, theme)} without enough valid squares. Remove it to clear the contradiction. 😿`,
            steps: [
              `The cat placed at ${cellName(cell.row, cell.col)} eliminates key open squares in ${formatTerritoryTag(reg, theme)}.`,
              `${formatTerritoryTag(reg, theme)} needs ${needed} cat${needed === 2 ? 's' : ''}, but can no longer fit ${needed === 2 ? '2 non-touching cats' : 'one'}.`,
            ],
            involvedCells: [
              { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
              ...wiped.map((w) => ({ row: w.row, col: w.col, fadedState: 'mark' as const, highlight: true, reason: 'starved_unit' as const })),
            ],
          };
        }
      }

      // 1C. Fallback off-solution placed cat
      const solCat = solution.find((s) => s.row === cell.row);
      return {
        type: 'elimination',
        row: cell.row,
        col: cell.col,
        explanation: `The cat in ${cellName(cell.row, cell.col)} doesn't belong here! Remove it to clear the contradiction. 😿`,
        steps: [
          `The cat at ${cellName(cell.row, cell.col)} prevents the rest of the board from completing cleanly.`,
          `Every row, column, and territory requires a unique solution.`,
        ],
        involvedCells: [
          { row: cell.row, col: cell.col, highlight: true, reason: 'conflict' },
          ...(solCat ? [{ row: solCat.row, col: solCat.col, fadedState: 'cat' as const, highlight: true, reason: 'caused_by' as const }] : []),
        ],
      };
    }
  }

  // 2. SECOND: Check if the player accidentally marked a TRUE CAT spot with an 'X'!
  for (const sol of solution) {
    const cell = cells.find((c) => c.row === sol.row && c.col === sol.col);
    if (cell && !cell.isBlocked && cell.state === 'mark') {
      const reg = regions[sol.row][sol.col];
      const otherRegCells = cells.filter(
        (c) => !c.isBlocked && regions[c.row][c.col] === reg && !(c.row === sol.row && c.col === sol.col)
      );
      return {
        type: 'placement',
        row: sol.row,
        col: sol.col,
        explanation: `The ❌ in ${cellName(sol.row, sol.col)} was placed by mistake! A happy cat belongs here. 🐱`,
        steps: [
          `The square at ${cellName(sol.row, sol.col)} was marked with an ❌ by mistake.`,
          `Without this square, ${formatTerritoryTag(reg, theme)} has no remaining valid squares that complete the puzzle.`,
        ],
        involvedCells: [
          { row: sol.row, col: sol.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
          ...otherRegCells.slice(0, 4).map((c) => ({
            row: c.row,
            col: c.col,
            fadedState: c.state === 'empty' ? ('mark' as const) : undefined,
            highlight: true,
            reason: 'forced_empty' as const,
          })),
        ],
      };
    }
  }

  // 3. Direct rule eliminations on empty cells before consulting answer
  for (const cell of cells) {
    if (cell.state !== 'empty' || cell.isBlocked) continue;
    if (!isValidPlacement(cell.row, cell.col, placedCats, regions, doubleRegion)) {
      const blocker = placedCats.find((cat) => !isValidPlacement(cell.row, cell.col, [cat], regions, doubleRegion));
      if (blocker) {
        const relation = describeCatConflict(cell, blocker, regions, theme);
        return {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `A cat here would conflict (${relation}) with the cat at ${cellName(blocker.row, blocker.col)}. Mark this square with an ❌.`,
          steps: [
            `A cat is already placed at ${cellName(blocker.row, blocker.col)}.`,
            `Rules state cats cannot share the same row, column, single-cat territory, or touch (${relation}).`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            { row: blocker.row, col: blocker.col, highlight: true, reason: 'conflict' },
          ],
        };
      }
      const reg = regions[cell.row][cell.col];
      const denCats = placedCats.filter((cat) => regions[cat.row][cat.col] === reg);
      if (denCats.length >= 2) {
        return {
          type: 'elimination',
          row: cell.row,
          col: cell.col,
          explanation: `${formatTerritoryTag(reg, theme)} (2× Den) already has both of its 2 cats! Mark this square with an ❌.`,
          steps: [
            `Two cats are already placed inside ${formatTerritoryTag(reg, theme)}.`,
            `This Twin Den territory is complete, so remaining open squares in it cannot hold a cat.`,
          ],
          involvedCells: [
            { row: cell.row, col: cell.col, fadedState: 'mark', highlight: true, reason: 'forced_empty' },
            ...denCats.map((cat) => ({ row: cat.row, col: cat.col, highlight: true, reason: 'conflict' as const })),
          ],
        };
      }
    }
  }

  // 4. Forced moves in rows (Naked Single)
  for (let r = 0; r < size; r++) {
    const rowCells = cells.filter((c) => c.row === r && !c.isBlocked);
    const hasCat = rowCells.some((c) => c.state === 'cat');
    if (!hasCat) {
      const candidates = rowCells.filter((c) => c.state === 'empty' && isValidPlacement(c.row, c.col, placedCats, regions, doubleRegion));
      if (candidates.length === 1 && solutionSet.has(`${candidates[0].row},${candidates[0].col}`)) {
        const target = candidates[0];
        const others = rowCells.filter((c) => !(c.row === target.row && c.col === target.col));
        return {
          type: 'placement',
          row: target.row,
          col: target.col,
          explanation: `In Row ${r + 1}, all other squares are blocked or eliminated. Only this square remains open for a cat!`,
          steps: [
            `Inspect Row ${r + 1}: all other squares are marked with ❌ or blocked by existing rules.`,
            `Every row must contain exactly one cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
            ...others.map((o) => ({
              row: o.row,
              col: o.col,
              fadedState: o.state === 'empty' ? ('mark' as const) : undefined,
              highlight: true,
              reason: 'forced_empty' as const,
            })),
          ],
        };
      }
    }
  }

  // 5. Forced moves in columns (Naked Single)
  for (let c = 0; c < size; c++) {
    const colCells = cells.filter((item) => item.col === c && !item.isBlocked);
    const hasCat = colCells.some((item) => item.state === 'cat');
    if (!hasCat) {
      const candidates = colCells.filter((item) => item.state === 'empty' && isValidPlacement(item.row, item.col, placedCats, regions, doubleRegion));
      if (candidates.length === 1 && solutionSet.has(`${candidates[0].row},${candidates[0].col}`)) {
        const target = candidates[0];
        const others = colCells.filter((item) => !(item.row === target.row && item.col === target.col));
        return {
          type: 'placement',
          row: target.row,
          col: target.col,
          explanation: `In Column ${c + 1}, all other squares are blocked or eliminated. Only this square remains open for a cat!`,
          steps: [
            `Inspect Column ${c + 1}: all other squares are marked with ❌ or blocked by existing rules.`,
            `Every column must contain exactly one cat.`,
          ],
          involvedCells: [
            { row: target.row, col: target.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
            ...others.map((o) => ({
              row: o.row,
              col: o.col,
              fadedState: o.state === 'empty' ? ('mark' as const) : undefined,
              highlight: true,
              reason: 'forced_empty' as const,
            })),
          ],
        };
      }
    }
  }

  // 6. Forced moves in regions (Naked Single or forced Twin Den pair)
  for (let reg = 0; reg < regionCount; reg++) {
    const needed = getRegionNeeded(reg, placedCats, regions, doubleRegion);
    if (needed <= 0) continue;
    const regCells = cells.filter((item) => !item.isBlocked && regions[item.row][item.col] === reg);
    const candidates = regCells.filter((item) => item.state === 'empty' && isValidPlacement(item.row, item.col, placedCats, regions, doubleRegion));
    if (needed === 1 && candidates.length === 1 && solutionSet.has(`${candidates[0].row},${candidates[0].col}`)) {
      const target = candidates[0];
      const others = regCells.filter((item) => !(item.row === target.row && item.col === target.col));
      return {
        type: 'placement',
        row: target.row,
        col: target.col,
        explanation: `In ${formatTerritoryTag(reg, theme)}, all other squares are blocked or eliminated. Only this square remains open for a cat!`,
        steps: [
          `Inspect ${formatTerritoryTag(reg, theme)}: all other squares are marked with ❌ or blocked by existing rules.`,
          `This territory still needs 1 cat.`,
        ],
        involvedCells: [
          { row: target.row, col: target.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
          ...others.map((o) => ({
            row: o.row,
            col: o.col,
            fadedState: o.state === 'empty' ? ('mark' as const) : undefined,
            highlight: true,
            reason: 'forced_empty' as const,
          })),
        ],
      };
    }
    if (
      needed === 2 &&
      candidates.length === 2 &&
      candidates.every((c) => solutionSet.has(`${c.row},${c.col}`)) &&
      isValidPlacement(candidates[0].row, candidates[0].col, [candidates[1]], regions, doubleRegion)
    ) {
      const target = candidates[0];
      const partner = candidates[1];
      const others = regCells.filter(
        (item) => !(item.row === target.row && item.col === target.col) && !(item.row === partner.row && item.col === partner.col)
      );
      return {
        type: 'placement',
        row: target.row,
        col: target.col,
        explanation: `${formatTerritoryTag(reg, theme)} (2× Den) needs 2 cats and only ${shortCoord(target.row, target.col)} and ${shortCoord(partner.row, partner.col)} remain open!`,
        steps: [
          `${formatTerritoryTag(reg, theme)} is a Twin Den requiring 2 non-touching cats.`,
          `Only two valid squares remain open in this territory, so both must contain cats.`,
        ],
        involvedCells: [
          { row: target.row, col: target.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
          { row: partner.row, col: partner.col, fadedState: 'cat', highlight: true, reason: 'caused_by' },
          ...others.map((o) => ({
            row: o.row,
            col: o.col,
            fadedState: o.state === 'empty' ? ('mark' as const) : undefined,
            highlight: true,
            reason: 'forced_empty' as const,
          })),
        ],
      };
    }
  }

  // 7. Line-Region Interaction (Pointing & Claiming reductions)
  const lineReduction = findLineRegionReduction(size, regions, cells, placedCats, theme, doubleRegion);
  if (lineReduction) {
    return lineReduction;
  }

  // 8. Subset Parity (Contained & Covered Territories)
  const subsetHint = findSubsetParityReduction(size, regions, cells, placedCats, theme, doubleRegion);
  if (subsetHint) {
    return subsetHint;
  }

  // 9. Lookahead Contradiction & Multi-Step Forcing Chains
  const lookaheadHint = findLookaheadContradiction(size, regions, cells, placedCats, solutionSet, theme, doubleRegion);
  if (lookaheadHint) {
    return lookaheadHint;
  }

  // Never emit an un-deduced placement spoiler; all hints are deduced via steps 1–9.

  return null;
}

/**
 * Validates the complete mathematical integrity of a puzzle:
 * 1. Has correct dimensions and region identifiers 0..(regionCount - 1)
 * 2. Every region is orthogonally contiguous (connected) unless allowDisjointRegions is set
 * 3. Any blockedCells / givenCats / doubleRegion constraints are internally consistent
 * 4. Exactly ONE unique solution exists (no contradictory solutions)
 * 5. Solution satisfies all row, col, region, and 8-neighbour isolation constraints
 */
export function validatePuzzleIntegrity(puzzle: Puzzle): { valid: boolean; error?: string } {
  if (!puzzle || typeof puzzle !== 'object') {
    return { valid: false, error: 'Puzzle must be an object' };
  }
  const size = puzzle.size;
  const regions = puzzle.regions;
  const rawDoubleRegion = puzzle.doubleRegion;
  const rawDoubleRegions = puzzle.doubleRegions;

  if (!Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE) {
    return { valid: false, error: `Invalid board size ${size}, expected an integer from ${MIN_SIZE} to ${MAX_SIZE}` };
  }

  if (rawDoubleRegion !== undefined && rawDoubleRegions !== undefined) {
    return { valid: false, error: 'Cannot specify both doubleRegion and doubleRegions' };
  }
  if (rawDoubleRegion !== undefined && (!Number.isInteger(rawDoubleRegion) || rawDoubleRegion < 0 || rawDoubleRegion >= size - 1)) {
    return { valid: false, error: `Invalid doubleRegion ${rawDoubleRegion} for size ${size}` };
  }
  if (rawDoubleRegions !== undefined) {
    if (!Array.isArray(rawDoubleRegions) || rawDoubleRegions.length < 1 || rawDoubleRegions.length > Math.floor(size / 2)) {
      return { valid: false, error: `Invalid doubleRegions length for size ${size}` };
    }
    const maxReg = size - rawDoubleRegions.length;
    const seen = new Set<number>();
    for (const d of rawDoubleRegions) {
      if (!Number.isInteger(d) || d < 0 || d >= maxReg) {
        return { valid: false, error: `Invalid doubleRegions entry ${d} for size ${size}` };
      }
      if (seen.has(d)) {
        return { valid: false, error: `Duplicate doubleRegions entry ${d}` };
      }
      seen.add(d);
    }
  }
  const doubleRegion = getPuzzleDoubleRegions(puzzle);
  const regionCount = getRegionCount(size, doubleRegion);

  if (!Array.isArray(regions) || regions.length !== size) {
    return { valid: false, error: `Region grid height (${regions?.length}) does not match size (${size})` };
  }

  for (let r = 0; r < size; r++) {
    if (!Array.isArray(regions[r]) || regions[r].length !== size) {
      return { valid: false, error: `Region row ${r} length does not match size (${size})` };
    }
  }

  const blockedSet = new Set<number>();
  if (puzzle.blockedCells !== undefined) {
    if (!Array.isArray(puzzle.blockedCells)) {
      return { valid: false, error: 'blockedCells must be an array' };
    }
    for (const b of puzzle.blockedCells) {
      if (!b || !Number.isInteger(b.row) || !Number.isInteger(b.col) || b.row < 0 || b.row >= size || b.col < 0 || b.col >= size) {
        return { valid: false, error: 'Invalid blocked cell coordinate' };
      }
      const key = b.row * size + b.col;
      if (blockedSet.has(key)) {
        return { valid: false, error: `Duplicate blocked cell (${b.row}, ${b.col})` };
      }
      blockedSet.add(key);
    }
  }

  const givenKeys = new Set<number>();
  if (puzzle.givenCats !== undefined) {
    if (!Array.isArray(puzzle.givenCats) || puzzle.givenCats.length === 0 || puzzle.givenCats.length >= size) {
      return { valid: false, error: 'givenCats must be a non-empty array smaller than board size' };
    }
    const placed: Coordinate[] = [];
    for (const g of puzzle.givenCats) {
      if (!g || !Number.isInteger(g.row) || !Number.isInteger(g.col) || g.row < 0 || g.row >= size || g.col < 0 || g.col >= size) {
        return { valid: false, error: 'Invalid givenCat coordinate' };
      }
      const key = g.row * size + g.col;
      if (blockedSet.has(key)) {
        return { valid: false, error: `givenCat (${g.row}, ${g.col}) overlaps blockedCells` };
      }
      if (givenKeys.has(key)) {
        return { valid: false, error: `Duplicate givenCat (${g.row}, ${g.col})` };
      }
      if (!isValidPlacement(g.row, g.col, placed, regions, doubleRegion)) {
        return { valid: false, error: `givenCats violate placement rules at (${g.row}, ${g.col})` };
      }
      givenKeys.add(key);
      placed.push(g);
    }
  }

  // Check that all regions 0..(regionCount - 1) exist and are connected over non-blocked cells
  const regionCells: Coordinate[][] = Array.from({ length: regionCount }, () => []);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (blockedSet.has(r * size + c)) continue;
      const reg = regions[r][c];
      if (!Number.isInteger(reg) || reg < 0 || reg >= regionCount) {
        return { valid: false, error: `Cell (${r}, ${c}) has invalid region index ${reg}` };
      }
      regionCells[reg].push({ row: r, col: c });
    }
  }

  for (let reg = 0; reg < regionCount; reg++) {
    const cells = regionCells[reg];
    if (cells.length < getRegionTarget(reg, doubleRegion)) {
      return { valid: false, error: `Region ${reg} has insufficient non-blocked cells (${cells.length})` };
    }

    // BFS connectedness check
    const visited = new Set<string>();
    const queue = [cells[0]];
    visited.add(`${cells[0].row},${cells[0].col}`);

    for (let head = 0; head < queue.length; head++) {
      const curr = queue[head];
      for (const d of [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }]) {
        const nr = curr.row + d.dr;
        const nc = curr.col + d.dc;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size && !blockedSet.has(nr * size + nc) && regions[nr][nc] === reg) {
          const key = `${nr},${nc}`;
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({ row: nr, col: nc });
          }
        }
      }
    }

    if (visited.size !== cells.length) {
      if (!puzzle.allowDisjointRegions) return { valid: false, error: `Region ${reg} is disconnected` };
    }
  }

  // Solve and ensure EXACTLY 1 unique solution (no alternative or contradictory solutions)
  const solutions = solvePuzzle(puzzle, 2);
  if (solutions.length === 0) {
    return { valid: false, error: `Puzzle has 0 solutions (unsolvable)` };
  }
  if (solutions.length > 1) {
    return { valid: false, error: 'Puzzle has at least 2 solutions (contradictory / non-unique)' };
  }

  const sol = solutions[0];
  if (puzzle.solution !== undefined) {
    if (!Array.isArray(puzzle.solution) || puzzle.solution.length !== size) {
      return { valid: false, error: `Known solution must contain exactly ${size} cats` };
    }
    const solSet = new Set(sol.map((s) => `${s.row},${s.col}`));
    for (const s of puzzle.solution) {
      if (!s || !Number.isInteger(s.row) || !Number.isInteger(s.col) || blockedSet.has(s.row * size + s.col) || !solSet.delete(`${s.row},${s.col}`)) {
        return { valid: false, error: `Known solution does not match solver output` };
      }
    }
  }

  return { valid: true };
}

