import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  solvePuzzle,
  isPuzzleUnique,
  findConflicts,
  getAutoCrossCells,
  getSatisfiedUnits,
  generateHint,
} from './solver';
import { countDisjointRegions, generateDailyPuzzle, generatePuzzle } from './generator';
import { analyzePaletteDistances, analyzeTerritoryIslands, getTerritoryPatternImage, selectTexturedRegions, REGION_PALETTES } from './palettes';
import { CAMPAIGN_LEVELS, CAMPAIGNS, LEVELS_PER_CAMPAIGN } from '../data/levels';
import { BoardCell, Puzzle } from './types';

describe('Meowdoku Engine & Rules', () => {
  test('Aloof Rule & Queen Solvability on 5x5', () => {
    const testPuzzle = CAMPAIGN_LEVELS[5]; // Level 6 is a 5x5 puzzle

    const solutions = solvePuzzle(testPuzzle, 5);
    assert.strictEqual(solutions.length, 1, 'Puzzle should have exactly 1 unique solution');
    assert.strictEqual(isPuzzleUnique(testPuzzle), true);
  });

  test('Conflict Detection on Touching Cats', () => {
    const size = 5;
    const regions = [
      [0, 0, 1, 1, 2],
      [0, 1, 1, 2, 2],
      [3, 3, 1, 2, 2],
      [3, 3, 4, 4, 2],
      [3, 4, 4, 4, 4],
    ];

    // Two cats placed diagonally adjacent: (0, 0) and (1, 1)
    const cells: BoardCell[] = [
      { row: 0, col: 0, region: 0, state: 'cat' },
      { row: 1, col: 1, region: 1, state: 'cat' },
      { row: 3, col: 4, region: 2, state: 'cat' },
    ];

    const conflicts = findConflicts(cells, size, regions);
    assert.ok(conflicts.has('0,0'), 'Cat at (0,0) should conflict');
    assert.ok(conflicts.has('1,1'), 'Cat at (1,1) should conflict due to diagonal touching');
    assert.ok(!conflicts.has('3,4'), 'Cat at (3,4) should not conflict');
  });

  test('Auto-cross computation marks row, col, region, and 8-neighbors', () => {
    const size = 5;
    const regions = [
      [0, 0, 1, 1, 2],
      [0, 1, 1, 2, 2],
      [3, 3, 1, 2, 2],
      [3, 3, 4, 4, 2],
      [3, 4, 4, 4, 4],
    ];

    const cells: BoardCell[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        cells.push({ row: r, col: c, region: regions[r][c], state: 'empty' });
      }
    }

    const toCross = getAutoCrossCells(2, 2, size, regions, cells);
    const crossedSet = new Set(toCross.map((c) => `${c.row},${c.col}`));

    // Check same row (2, 0)
    assert.ok(crossedSet.has('2,0'));
    // Check same col (0, 2)
    assert.ok(crossedSet.has('0,2'));
    // Check diagonal neighbour (1, 1)
    assert.ok(crossedSet.has('1,1'));
    // Placed cell itself should not be in toCross
    assert.ok(!crossedSet.has('2,2'));
  });

  test('Daily puzzle is deterministic for given date', () => {
    const p1 = generateDailyPuzzle('2026-09-05');
    const p2 = generateDailyPuzzle('2026-09-05');

    assert.strictEqual(p1.size, p2.size);
    assert.deepStrictEqual(p1.regions, p2.regions);
    assert.strictEqual(isPuzzleUnique(p1), true);
  });

  test('Campaign levels verification', () => {
    assert.strictEqual(CAMPAIGN_LEVELS.length, CAMPAIGNS.length * LEVELS_PER_CAMPAIGN, 'Each campaign must contain a full 100-level pack');

    // Test a sample of levels across tiers
    const sampleIndices = [0, 9, 15, 24, 30, 39, 45, 49, 55, 65, 75, 85, 95, 99];
    for (const idx of sampleIndices) {
      const lvl = CAMPAIGN_LEVELS[idx];
      assert.ok(lvl.size >= 4 && lvl.size <= 12);
      assert.strictEqual(isPuzzleUnique(lvl), true, `Level ${lvl.levelNumber} must have unique solution`);
    }
  });

  test('Free Play generator creates exact number of disjointed territories across board sizes', () => {
    for (const [size, counts] of [[4, [0, 1, 2, 3]], [6, [0, 1, 3, 5]], [9, [0, 2, 4, 8]], [12, [0, 3, 6]]] as const) {
      for (const d of counts) {
        const puzzle = generatePuzzle(size, 777 + size * 10 + d, 60, d);
        assert.strictEqual(countDisjointRegions(puzzle.regions, size), d, `Expected ${d} disjoint territories on ${size}x${size}`);
        assert.strictEqual(Boolean(puzzle.allowDisjointRegions), d > 0);
        assert.strictEqual(isPuzzleUnique(puzzle), true);
      }
    }
    assert.throws(() => generatePuzzle(5, 42, 60, -1), /Disjoint territory count/);
    assert.throws(() => generatePuzzle(5, 42, 60, 5), /Disjoint territory count/);
  });

  test('analyzeTerritoryIslands and getTerritoryPatternImage identify split islands and distinct textures', () => {
    const disjointPuzzle = generatePuzzle(6, 1234, 60, 2);
    const { islandCounts, cellCounts } = analyzeTerritoryIslands(disjointPuzzle.regions, 6);
    assert.strictEqual(islandCounts.filter((c) => c > 1).length, 2);
    assert.strictEqual(cellCounts.reduce((a, b) => a + b, 0), 36);
    for (let reg = 1; reg < 12; reg++) {
      assert.ok(getTerritoryPatternImage(reg)?.startsWith('url("data:image/svg+xml,'));
    }
  });
});

test('textures split similar color pairs and leave half the regions solid', () => {
  for (const palette of Object.values(REGION_PALETTES)) {
    for (let size = 4; size <= 12; size++) {
      const selected = selectTexturedRegions(palette.slice(0, size));
      assert.equal(selected.size, Math.floor(size / 2));
      assert.deepEqual(selected, selectTexturedRegions(palette.slice(0, size)));
    }
  }
  const selected = selectTexturedRegions(['#ff0000', '#00ff00', '#ff0001', '#00ff01']);
  assert.notEqual(selected.has(0), selected.has(2));
  assert.notEqual(selected.has(1), selected.has(3));
});

test('christmas and winter palettes maintain strong CIEDE2000 perceptual contrast', () => {
  assert.ok(analyzePaletteDistances('christmas').minDeltaE00 >= 25);
  assert.ok(analyzePaletteDistances('winter').minDeltaE00 >= 25);
});
