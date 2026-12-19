import type { Puzzle } from '../src/engine/types';

/** Compare territory layouts independently of colors, rotation, and reflection. */
export function mapFingerprint(puzzle: Pick<Puzzle, 'size' | 'regions' | 'blockedCells' | 'givenCats' | 'doubleRegion' | 'doubleRegions'>): string {
  const { size, regions, blockedCells, givenCats, doubleRegion, doubleRegions } = puzzle;
  const doubleSet = new Set<number>(doubleRegions?.length ? doubleRegions : doubleRegion !== undefined ? [doubleRegion] : []);
  const hasExtras = Boolean(blockedCells?.length || givenCats?.length || doubleSet.size > 0);
  const blockedSet = blockedCells?.length ? new Set(blockedCells.map(b => b.row * size + b.col)) : null;
  const givenSet = givenCats?.length ? new Set(givenCats.map(g => g.row * size + g.col)) : null;
  const variants: string[] = [];
  for (let reflect = 0; reflect < 2; reflect++) for (let turns = 0; turns < 4; turns++) {
    const ids = new Map<number, number>();
    const normalized: Array<number | string> = [];
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      let r = row, c = reflect ? size - col - 1 : col;
      for (let turn = 0; turn < turns; turn++) [r, c] = [c, size - r - 1];
      const key = r * size + c;
      if (blockedSet?.has(key)) {
        normalized.push('B');
        continue;
      }
      const region = regions[r][c];
      if (!ids.has(region)) ids.set(region, ids.size);
      const id = ids.get(region)!;
      if (!hasExtras) {
        normalized.push(id);
      } else {
        const dbl = doubleSet.has(region) ? '*' : '';
        const giv = givenSet?.has(key) ? '!' : '';
        normalized.push(`${id}${dbl}${giv}`);
      }
    }
    variants.push(normalized.join(','));
  }
  return `${size}:${variants.sort()[0]}`;
}
