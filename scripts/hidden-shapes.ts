import type { Coordinate } from '../src/engine/types';

export interface HiddenShapeTemplate {
  name: string;
  rows: string[];
  disjoint?: boolean;
  /** Minimum board size where this shape feels visually recognizable without crowding. */
  minSize: number;
  maxSize: number;
  /** If true, this shape works nicely as a 2-cat Twin Den region. */
  canDoubleDen?: boolean;
}

export const HIDDEN_SHAPES: HiddenShapeTemplate[] = [
  // Compact shapes (fit on 5x5 - 8x8)
  {
    name: 'Mini Pine Tree',
    rows: [
      '..#..',
      '.###.',
      '#####',
      '..#..',
    ],
    minSize: 5,
    maxSize: 9,
  },
  {
    name: 'Small Heart',
    rows: [
      '.#.#.',
      '#####',
      '.###.',
      '..#..',
    ],
    minSize: 5,
    maxSize: 9,
  },
  {
    name: 'Crown',
    rows: [
      '#.#.#',
      '#####',
      '#####',
    ],
    minSize: 5,
    maxSize: 9,
  },
  {
    name: 'Plus Cross',
    rows: [
      '..#..',
      '.###.',
      '#####',
      '.###.',
      '..#..',
    ],
    minSize: 6,
    maxSize: 10,
  },
  {
    name: 'Crescent Moon',
    rows: [
      '..##',
      '.##.',
      '.#..',
      '.##.',
      '..##',
    ],
    minSize: 6,
    maxSize: 10,
  },
  {
    name: 'House',
    rows: [
      '..#..',
      '.###.',
      '#####',
      '.###.',
      '.###.',
    ],
    minSize: 6,
    maxSize: 10,
    canDoubleDen: true,
  },
  {
    name: 'Candy Cane',
    rows: [
      '.###',
      '#..#',
      '...#',
      '...#',
      '...#',
    ],
    minSize: 6,
    maxSize: 11,
  },
  {
    name: 'Holiday Stocking',
    rows: [
      '.##.',
      '.##.',
      '.##.',
      '###.',
      '####',
    ],
    minSize: 6,
    maxSize: 11,
  },
  {
    name: 'Hourglass',
    rows: [
      '#####',
      '.###.',
      '..#..',
      '.###.',
      '#####',
    ],
    minSize: 6,
    maxSize: 11,
    canDoubleDen: true,
  },
  // Medium/large shapes (7x7 - 12x12)
  {
    name: 'Cat Head',
    rows: [
      '#...#',
      '#####',
      '#####',
      '.###.',
    ],
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Fish',
    rows: [
      '...##..',
      '#.##.##',
      '#######',
      '#.##.##',
      '...##..',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Dog Bone',
    rows: [
      '#.....#',
      '#######',
      '#.....#',
    ],
    minSize: 8,
    maxSize: 12,
  },
  {
    name: 'Mushroom',
    rows: [
      '.###.',
      '#####',
      '#####',
      '.###.',
      '..#..',
    ],
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Rocket',
    rows: [
      '..#..',
      '.###.',
      '.###.',
      '.###.',
      '##.##',
      '#...#',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Holiday Bell',
    rows: [
      '..#..',
      '.###.',
      '.###.',
      '#####',
      '#####',
      '..#..',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Umbrella',
    rows: [
      '.#####.',
      '#######',
      '...#...',
      '...#...',
      '..##...',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Trophy',
    rows: [
      '#####',
      '#####',
      '.###.',
      '..#..',
      '.###.',
    ],
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Christmas Tree',
    rows: [
      '...#...',
      '..###..',
      '.#####.',
      '#######',
      '..###..',
      '...#...',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Heart',
    rows: [
      '.##.##.',
      '#######',
      '#######',
      '.#####.',
      '..###..',
      '...#...',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Snowman',
    rows: [
      '.###.',
      '.###.',
      '..#..',
      '.###.',
      '#####',
      '.###.',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Butterfly',
    rows: [
      '#.#.#',
      '#####',
      '.###.',
      '#####',
      '#.#.#',
    ],
    minSize: 8,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Arcade Ghost',
    rows: [
      '.###.',
      '#####',
      '#####',
      '#####',
      '#.#.#',
    ],
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Star',
    rows: [
      '..#..',
      '.###.',
      '#####',
      '.###.',
      '#...#',
    ],
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  // Disjoint archipelago shapes
  {
    name: 'Paw Print',
    rows: [
      '#.#.#',
      '.....',
      '.###.',
      '.###.',
    ],
    disjoint: true,
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
  {
    name: 'Snowflake',
    rows: [
      '#.#.#',
      '..#..',
      '#####',
      '..#..',
      '#.#.#',
    ],
    disjoint: true,
    minSize: 7,
    maxSize: 12,
    canDoubleDen: true,
  },
];

export function getShapeCoords(template: HiddenShapeTemplate): Coordinate[] {
  const coords: Coordinate[] = [];
  for (let r = 0; r < template.rows.length; r++) {
    for (let c = 0; c < template.rows[r].length; c++) {
      if (template.rows[r][c] === '#') coords.push({ row: r, col: c });
    }
  }
  return coords;
}

/**
 * Checks whether `grid` contains a single region whose exact cell set equals
 * a translated copy of `template` (accounting for blockedCells).
 */
export function gridContainsHiddenShape(
  grid: number[][],
  size: number,
  shapeName: string,
  blockedCells?: Coordinate[]
): boolean {
  const template = HIDDEN_SHAPES.find(s => s.name === shapeName);
  if (!template) return false;
  const blocked = new Set((blockedCells ?? []).map(b => b.row * size + b.col));
  const target = getShapeCoords(template);
  const byRegion = new Map<number, Coordinate[]>();
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (blocked.has(r * size + c)) continue;
      const reg = grid[r][c];
      const list = byRegion.get(reg) ?? [];
      list.push({ row: r, col: c });
      byRegion.set(reg, list);
    }
  }
  const targetSet = new Set(target.map(p => `${p.row},${p.col}`));
  for (const cells of byRegion.values()) {
    if (cells.length !== target.length) continue;
    const minR = Math.min(...cells.map(p => p.row));
    const minC = Math.min(...cells.map(p => p.col));
    if (cells.every(p => targetSet.has(`${p.row - minR},${p.col - minC}`))) {
      return true;
    }
  }
  return false;
}
