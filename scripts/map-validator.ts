import type { Coordinate, Puzzle } from '../src/engine/types';

export interface MapValidation {
  valid: boolean;
  errors: string[];
  // Capped at two: two means at least two, never an exact total.
  solutions: Coordinate[][];
  nodes: number;
  exhausted: boolean;
}

/** An independent oracle: no imports from the application's solver or validator. */
export function validateMap(input: unknown, maxNodes = 1_000_000): MapValidation {
  const result: MapValidation = { valid: false, errors: [], solutions: [], nodes: 0, exhausted: false };
  const fail = (message: string) => { result.errors.push(message); return result; };
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) return fail('Invalid search budget');
  if (!input || typeof input !== 'object') return fail('Map must be an object');
  const { size, regions, solution, allowDisjointRegions, blockedCells, givenCats, doubleRegion, doubleRegions } = input as Puzzle;
  if (!Number.isInteger(size) || size < 4 || size > 12) return fail('Size must be an integer from 4 to 12');
  if (doubleRegion !== undefined && doubleRegions !== undefined) {
    return fail('Cannot specify both doubleRegion and doubleRegions');
  }
  const doubleSet = new Set<number>();
  if (doubleRegion !== undefined) {
    if (!Number.isInteger(doubleRegion) || doubleRegion < 0 || doubleRegion >= size - 1) {
      return fail(`Invalid doubleRegion ${doubleRegion} for size ${size}`);
    }
    doubleSet.add(doubleRegion);
  } else if (doubleRegions !== undefined) {
    if (!Array.isArray(doubleRegions) || doubleRegions.length < 1 || doubleRegions.length > Math.floor(size / 2)) {
      return fail(`Invalid doubleRegions length for size ${size}`);
    }
    const maxReg = size - doubleRegions.length;
    for (const d of doubleRegions) {
      if (!Number.isInteger(d) || d < 0 || d >= maxReg) {
        return fail(`Invalid doubleRegions entry ${d} for size ${size}`);
      }
      if (doubleSet.has(d)) return fail(`Duplicate doubleRegions entry ${d}`);
      doubleSet.add(d);
    }
  }
  const regionCount = size - doubleSet.size;
  if (!Array.isArray(regions) || regions.length !== size ||
      Array.from(regions).some(row => !Array.isArray(row) || row.length !== size)) {
    return fail('Regions must be a square grid matching size');
  }

  const blockedSet = new Set<number>();
  if (blockedCells !== undefined) {
    if (!Array.isArray(blockedCells)) return fail('blockedCells must be an array');
    for (const b of blockedCells) {
      if (!b || !Number.isInteger(b.row) || !Number.isInteger(b.col) || b.row < 0 || b.row >= size || b.col < 0 || b.col >= size) {
        return fail('Invalid blocked cell coordinate');
      }
      const key = b.row * size + b.col;
      if (blockedSet.has(key)) return fail(`Duplicate blocked cell (${b.row},${b.col})`);
      blockedSet.add(key);
    }
  }

  const territories: Coordinate[][] = Array.from({ length: regionCount }, () => []);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (blockedSet.has(row * size + col)) continue;
      const region = regions[row][col];
      if (!Number.isInteger(region) || region < 0 || region >= regionCount) {
        return fail(`Invalid region at (${row},${col}): ${region}`);
      }
      territories[region].push({ row, col });
    }
  }
  for (const [region, cells] of territories.entries()) {
    const target = doubleSet.has(region) ? 2 : 1;
    if (cells.length < target) return fail(`Region ${region} has fewer than ${target} cells`);
    const seen = new Set<number>();
    const pending = [cells[0]];
    while (pending.length) {
      const { row, col } = pending.pop()!;
      const key = row * size + col;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const [r, c] of [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]]) {
        if (r >= 0 && c >= 0 && r < size && c < size && !blockedSet.has(r * size + c) && regions[r][c] === region) {
          if (!seen.has(r * size + c)) pending.push({ row: r, col: c });
        }
      }
    }
    if (seen.size !== cells.length && !allowDisjointRegions) return fail(`Region ${region} is disconnected`);
  }

  const compatible = (a: Coordinate, b: Coordinate) =>
    a.row !== b.row && a.col !== b.col && (Math.abs(a.row - b.row) > 1 || Math.abs(a.col - b.col) > 1);

  const prePlaced: Coordinate[] = [];
  const regNeeded = territories.map((_, region) => (doubleSet.has(region) ? 2 : 1));
  if (givenCats !== undefined) {
    if (!Array.isArray(givenCats) || givenCats.length === 0 || givenCats.length >= size) {
      return fail('givenCats must be a non-empty array smaller than size');
    }
    for (const g of givenCats) {
      if (!g || !Number.isInteger(g.row) || !Number.isInteger(g.col) || g.row < 0 || g.row >= size || g.col < 0 || g.col >= size) {
        return fail('Invalid givenCat coordinate');
      }
      if (blockedSet.has(g.row * size + g.col)) return fail(`givenCat (${g.row},${g.col}) is blocked`);
      const reg = regions[g.row][g.col];
      if (regNeeded[reg] <= 0 || prePlaced.some(p => !compatible(p, g))) {
        return fail(`givenCats violate rules at (${g.row},${g.col})`);
      }
      regNeeded[reg]--;
      prePlaced.push({ row: g.row, col: g.col });
    }
  }

  // Check the supplied answer directly against the rules, including length and duplicates.
  if (solution !== undefined) {
    if (!Array.isArray(solution) || solution.length !== size) {
      result.errors.push(`Stored solution must contain exactly ${size} cats`);
    } else {
      const regCounts = new Array<number>(regionCount).fill(0);
      for (let i = 0; i < solution.length; i++) {
        const q = solution[i];
        if (!q || !Number.isInteger(q.row) || !Number.isInteger(q.col) ||
            q.row < 0 || q.col < 0 || q.row >= size || q.col >= size || blockedSet.has(q.row * size + q.col)) {
          result.errors.push(`Stored solution has invalid coordinate at index ${i}`);
          break;
        }
        const reg = regions[q.row][q.col];
        regCounts[reg]++;
        if (regCounts[reg] > (doubleSet.has(reg) ? 2 : 1) || solution.slice(0, i).some(p => !compatible(p, q))) {
          result.errors.push(`Stored solution violates the rules at (${q.row},${q.col})`);
          break;
        }
      }
      if (givenCats && result.errors.length === 0) {
        const solKeys = new Set(solution.map(s => `${s.row},${s.col}`));
        if (givenCats.some(g => !solKeys.has(`${g.row},${g.col}`))) {
          result.errors.push('Stored solution is missing a givenCat');
        }
      }
    }
  }

  // Search one REGION at a time, choosing the most constrained remaining region.
  // Unlike the production row solver, compare each candidate with ALL placed cats.
  const selected: Coordinate[] = [...prePlaced];
  function search(remaining: number[]) {
    if (result.solutions.length === 2 || result.exhausted) return;
    if (++result.nodes > maxNodes) { result.exhausted = true; return; }
    if (!remaining.length) {
      result.solutions.push([...selected].sort((a, b) => a.row - b.row));
      return;
    }
    let chosen = -1;
    let candidates: Coordinate[] | undefined;
    for (const region of remaining) {
      const available = territories[region].filter(q => selected.every(p => compatible(p, q)));
      if (available.length < regNeeded[region]) return;
      if (!candidates || available.length < candidates.length) {
        chosen = region;
        candidates = available;
      }
    }
    const next = remaining.filter(region => region !== chosen);
    if (regNeeded[chosen] === 2) {
      for (let i = 0; i < candidates!.length; i++) {
        for (let j = i + 1; j < candidates!.length; j++) {
          if (!compatible(candidates![i], candidates![j])) continue;
          selected.push(candidates![i], candidates![j]);
          search(next);
          selected.pop();
          selected.pop();
          if (result.solutions.length === 2 || result.exhausted) return;
        }
      }
    } else {
      for (const q of candidates!) {
        selected.push(q);
        search(next);
        selected.pop();
        if (result.solutions.length === 2 || result.exhausted) break;
      }
    }
  }
  search(territories.map((_, index) => index).filter(reg => regNeeded[reg] > 0));
  if (result.exhausted) result.errors.push('Search budget exceeded; uniqueness is UNKNOWN');
  else if (!result.solutions.length) result.errors.push('Map has no solution');
  else if (result.solutions.length === 2) result.errors.push('Map has at least two solutions');
  result.valid = result.errors.length === 0;
  return result;
}
