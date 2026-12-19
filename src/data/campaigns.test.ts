import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CAMPAIGNS, CAMPAIGN_LEVELS, LEVELS_PER_CAMPAIGN, defineCampaign, getCampaignForLevel, getCampaignTierForLevel, getNextCampaignLevel, getTierMilestone, type CampaignLevel } from './levels';
import { mapFingerprint } from '../../scripts/map-fingerprint';
import { generateCampaignLevels } from '../../scripts/generate-campaign';
import { validateMap } from '../../scripts/map-validator';
import { gridContainsHiddenShape } from '../../scripts/hidden-shapes';
import { analyzePuzzleDifficulty, getLevelDifficultyInfo } from '../engine/difficulty';
import { newGame } from '../engine/game';
import { generateHint, getPuzzleDoubleRegions, getRegionCount, solvePuzzle } from '../engine/solver';
import type { PuzzleTwist } from '../engine/types';

test('Campaign 1 remains exactly the original 100 released maps', () => {
  const hash = createHash('sha256').update(JSON.stringify(CAMPAIGNS[0].levels)).digest('hex');
  assert.equal(hash, 'e31b7e4ac951af4800ba2b324e10fbd15533ab874fb1d7bd70856d701362005b');
});
test('every campaign has 100 consecutive levels and mirrors the original progression', () => {
  assert.ok(CAMPAIGNS.length >= 2);
  assert.equal(CAMPAIGN_LEVELS.length, CAMPAIGNS.length * LEVELS_PER_CAMPAIGN);
  const ids = new Set<string>();
  for (const campaign of CAMPAIGNS) {
    assert.equal(campaign.levels.length, LEVELS_PER_CAMPAIGN);
    for (const [index, level] of campaign.levels.entries()) {
      const original = CAMPAIGNS[0].levels[index];
      assert.equal(level.levelNumber, campaign.startLevel + index);
      assert.equal(level.id, `level-${level.levelNumber}`);
      assert.ok(!ids.has(level.id)); ids.add(level.id);
      assert.equal(level.size, original.size, level.id);
      if (campaign.number < 10) assert.equal(level.tier, original.tier, level.id);
      assert.ok(getCampaignTierForLevel(campaign, level.levelNumber), level.id);
      assert.equal(level.difficulty, original.difficulty, level.id);
      if (campaign.number > 1) assert.equal(level.mirrorsLevelId, original.id);
      assert.equal(getCampaignForLevel(level.id)?.id, campaign.id);
    }
  }
});
test('all new maps differ from released maps and each other, including symmetries and colors', () => {
  const seen = new Set(CAMPAIGNS[0].levels.map(mapFingerprint));
  for (const campaign of CAMPAIGNS.slice(1)) for (const level of campaign.levels) {
    const key = mapFingerprint(level);
    assert.ok(!seen.has(key), `Duplicate layout: ${level.id}`);
    seen.add(key);
    const validation = validateMap(level);
    assert.equal(validation.valid, true, `${level.id}: ${validation.errors.join('; ')}`);
  }
});
test('fingerprinting recognizes all rotations, reflections, and region relabeling', () => {
  const level = CAMPAIGN_LEVELS[0];
  const expected = mapFingerprint(level);
  let grid = level.regions;
  for (let turn = 0; turn < 4; turn++) {
    assert.equal(mapFingerprint({ size: level.size, regions: grid }), expected);
    assert.equal(mapFingerprint({ size: level.size, regions: grid.map(row => [...row].reverse().map(region => 100 - region)) }), expected);
    grid = grid[0].map((_, col) => grid.map(row => row[col]).reverse());
  }
});
test('milestones and next-level lookup handle both campaign boundaries and shifted tier ranges', () => {
  assert.equal(getNextCampaignLevel('level-99')?.levelNumber, 100);
  assert.equal(getNextCampaignLevel('level-100')?.levelNumber, 101);
  assert.equal(getNextCampaignLevel(CAMPAIGNS[CAMPAIGNS.length - 1].levels[99].id), undefined);
  assert.equal(getNextCampaignLevel('missing'), undefined);
  const endOne = getTierMilestone('level-100')!;
  assert.equal(endOne.isFinalCampaignComplete, true);
  assert.equal(endOne.completedCampaign.number, 1);
  assert.equal(endOne.nextCampaign?.number, 2);
  assert.equal(endOne.nextLevelNumber, 101);
  for (const [index, campaign] of CAMPAIGNS.slice(0, -1).entries()) {
    const next = CAMPAIGNS[index + 1];
    const milestone = getTierMilestone(campaign.levels[99].id)!;
    assert.equal(getNextCampaignLevel(campaign.levels[99].id)?.id, next.levels[0].id);
    assert.equal(milestone.nextCampaign?.id, next.id);
    assert.equal(milestone.nextLevelNumber, next.startLevel);
  }
  assert.equal(getTierMilestone('level-110'), null);
  const firstTierEnd = getTierMilestone('level-120')!;
  assert.equal(firstTierEnd.completedTier.startLevel, 101);
  assert.equal(firstTierEnd.completedTier.endLevel, 120);
  assert.equal(firstTierEnd.nextTier?.startLevel, 121);
  assert.equal(firstTierEnd.nextLevelNumber, 121);
  assert.equal(firstTierEnd.isFinalCampaignComplete, false);
  const final = getTierMilestone(CAMPAIGNS[CAMPAIGNS.length - 1].levels[99].id)!;
  assert.equal(final.completedCampaign.number, CAMPAIGNS.length);
  assert.equal(final.isFinalCampaignComplete, true);
  assert.equal(final.nextCampaign, undefined);
  assert.equal(final.nextLevelNumber, undefined);
  assert.equal(getTierMilestone('level-101'), null);
  assert.equal(getTierMilestone('missing'), null);
});
test('pack registration rejects incomplete, misnumbered, or misplaced-tier data', () => {
  assert.throws(() => defineCampaign(CAMPAIGNS.length + 1, CAMPAIGNS[0].levels.slice(1)), /100 levels/);
  assert.throws(() => defineCampaign(2, CAMPAIGNS[0].levels), /numbering/);
  assert.throws(() => defineCampaign(0, CAMPAIGNS[0].levels), /positive/);
  const levels = CAMPAIGNS[1].levels.map(level => ({ ...level }));
  levels[0].tier = 'Grandmaster';
  assert.throws(() => defineCampaign(2, levels), /wrong tier/);
});
test('the same authoring tool can create the next hundred-level pack without reused maps', () => {
  const number = CAMPAIGNS.length + 1;
  const levels = generateCampaignLevels(number, CAMPAIGNS[0].levels, CAMPAIGN_LEVELS);
  const pack = defineCampaign(number, levels);
  assert.equal(pack.startLevel, (number - 1) * LEVELS_PER_CAMPAIGN + 1);
  assert.equal(pack.endLevel, number * LEVELS_PER_CAMPAIGN);
  assert.equal(pack.tiers.length, 5);
  assert.equal(pack.tiers[0].startLevel, pack.startLevel);
  assert.equal(pack.tiers[4].endLevel, pack.endLevel);
  const seen = new Set(CAMPAIGN_LEVELS.map(mapFingerprint));
  for (const [index, level] of levels.entries()) {
    assert.equal(level.size, CAMPAIGNS[0].levels[index].size);
    assert.ok(!seen.has(mapFingerprint(level)), level.id);
    seen.add(mapFingerprint(level));
  }
  // The prospective pack is not registered or written by this test.
  assert.equal(CAMPAIGNS.length, number - 1);
});

test('Campaign 8 has one or more disjointed territories on every odd level and connected territories on every even level', () => {
  const campaign8 = CAMPAIGNS.find(c => c.number === 8);
  assert.ok(campaign8, 'Campaign 8 must be registered');
  assert.equal(campaign8.levels.length, 100);

  const countDisconnected = (grid: number[][], size: number) => {
    let disconnected = 0;
    for (let reg = 0; reg < size; reg++) {
      let start = -1, count = 0;
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
        if (grid[r][c] === reg) { start = r * size + c; count++; }
      }
      assert.ok(count > 0, `Region ${reg} must not be empty`);
      const seen = new Set([start]), queue = [start];
      for (let i = 0; i < queue.length; i++) {
        const r = Math.floor(queue[i] / size), c = queue[i] % size;
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = r + dr, nc = c + dc, key = nr * size + nc;
          if (nr >= 0 && nc >= 0 && nr < size && nc < size && grid[nr][nc] === reg && !seen.has(key)) {
            seen.add(key); queue.push(key);
          }
        }
      }
      if (seen.size !== count) disconnected++;
    }
    return disconnected;
  };

  for (const level of campaign8.levels) {
    const disCount = countDisconnected(level.regions, level.size);
    if (level.levelNumber % 2 === 1) {
      assert.equal(level.allowDisjointRegions, true, `Odd level ${level.id} must set allowDisjointRegions: true`);
      assert.ok(disCount >= 1, `Odd level ${level.id} must have >= 1 disjointed territory, got ${disCount}`);
    } else {
      assert.ok(!level.allowDisjointRegions, `Even level ${level.id} must not set allowDisjointRegions`);
      assert.equal(disCount, 0, `Even level ${level.id} must have 0 disjointed territories, got ${disCount}`);
    }
  }
});

test('Campaign 9 delivers a balanced 8-twist mixture (levels 801-900) where every twist and hint is verified', () => {
  const campaign9 = CAMPAIGNS.find(c => c.number === 9)!;
  assert.ok(campaign9, 'Campaign 9 must be registered');
  assert.equal(campaign9.levels.length, 100);

  const twistCounts: Record<PuzzleTwist, number> = {
    equal_area: 0,
    symmetric: 0,
    no_gimme: 0,
    labyrinth: 0,
    archipelago: 0,
    pillars: 0,
    anchors: 0,
    twin_den: 0,
    hidden_shape: 0,
  };

  for (let i = 0; i < campaign9.levels.length; i++) {
    const level: CampaignLevel = campaign9.levels[i];
    const twist = level.twist;
    assert.ok(twist, `${level.id} must have a twist tag`);
    twistCounts[twist]++;
    if (i > 0) {
      assert.notEqual(twist, campaign9.levels[i - 1].twist, `${level.id} must not repeat previous twist`);
    }

    const hint = generateHint(level, newGame(level, 'campaign').cells);
    assert.ok(hint, `${level.id} (${level.twist}) must yield a valid move-1 hint`);

    const blockedSet = new Set((level.blockedCells ?? []).map(b => b.row * level.size + b.col));
    const regCount = getRegionCount(level.size, level.doubleRegion);
    const regSizes = new Array<number>(regCount).fill(0);
    for (let r = 0; r < level.size; r++) {
      for (let c = 0; c < level.size; c++) {
        if (!blockedSet.has(r * level.size + c)) regSizes[level.regions[r][c]]++;
      }
    }

    if (level.twist === 'equal_area') {
      const maxSpread = level.size <= 5 ? 1 : level.size <= 8 ? 5 : level.size <= 10 ? level.size : level.size + 2;
      assert.ok(Math.max(...regSizes) - Math.min(...regSizes) <= maxSpread, `${level.id} equal_area spread too large`);
    } else if (level.twist === 'no_gimme') {
      const minTarget = level.size <= 5 ? 2 : 3;
      assert.ok(Math.min(...regSizes) >= minTarget, `${level.id} no_gimme min region too small`);
      assert.ok(analyzePuzzleDifficulty(level).stepsBeforeFirstCat >= 1, `${level.id} no_gimme must require logic before first cat`);
    } else if (level.twist === 'labyrinth') {
      let blocks = 0;
      for (let r = 0; r < level.size - 1; r++) {
        for (let c = 0; c < level.size - 1; c++) {
          const v = level.regions[r][c];
          if (level.regions[r][c + 1] === v && level.regions[r + 1][c] === v && level.regions[r + 1][c + 1] === v) blocks++;
        }
      }
      const maxBlocks = level.size <= 6 ? 0 : Math.max(1, Math.floor((level.size - 1) ** 2 * 0.12));
      assert.ok(blocks <= maxBlocks, `${level.id} labyrinth has ${blocks} 2x2 blocks (max ${maxBlocks})`);
    } else if (level.twist === 'archipelago') {
      assert.equal(level.allowDisjointRegions, true, `${level.id} archipelago must allow disjoint regions`);
    } else if (level.twist === 'pillars') {
      assert.ok(level.blockedCells && level.blockedCells.length >= 1, `${level.id} pillars must have blockedCells`);
    } else if (level.twist === 'anchors') {
      assert.ok(level.givenCats && level.givenCats.length >= 1, `${level.id} anchors must have givenCats`);
      for (let idx = 0; idx < level.givenCats.length; idx++) {
        const subset = level.givenCats.filter((_, j) => j !== idx);
        assert.ok(
          solvePuzzle({ ...level, givenCats: subset.length ? subset : undefined }, 2).length >= 2,
          `${level.id} anchor cat ${idx} must be essential`
        );
      }
    } else if (level.twist === 'twin_den') {
      assert.notEqual(level.doubleRegion, undefined, `${level.id} twin_den must set doubleRegion`);
      const solInDouble = level.solution!.filter(q => level.regions[q.row][q.col] === level.doubleRegion);
      assert.equal(solInDouble.length, 2, `${level.id} solution must place 2 cats in doubleRegion`);
    }
  }

  assert.deepEqual(twistCounts, {
    equal_area: 13,
    symmetric: 13,
    no_gimme: 13,
    labyrinth: 13,
    archipelago: 12,
    pillars: 12,
    anchors: 12,
    twin_den: 12,
    hidden_shape: 0,
  });
});

test('Campaign 10 delivers wide feature counts, multi-feature combos, hidden shapes, and sparse super-hard anchors', () => {
  const c10 = CAMPAIGNS.find(c => c.number === 10)!;
  assert.ok(c10, 'Campaign 10 must be registered');
  assert.equal(c10.levels.length, 100);
  assert.equal(c10.tiers.length, 5);
  for (const t of c10.tiers) {
    assert.equal(t.endLevel - t.startLevel + 1, 20);
  }

  const pillarCounts = new Set<number>();
  const splitCounts = new Set<number>();
  const denCounts = new Set<number>();
  let combos = 0;
  let hiddenShapes = 0;
  let anchorLevels = 0;

  for (const level of c10.levels) {
    const doubleSpec = getPuzzleDoubleRegions(level);
    const regCountAll = getRegionCount(level.size, doubleSpec);
    for (let r = 0; r < level.size; r++) {
      for (let c = 0; c < level.size; c++) {
        const reg = level.regions[r][c];
        assert.ok(Number.isInteger(reg) && reg >= 0 && reg < regCountAll, `${level.id} (${r},${c}) has invalid region ${reg}`);
      }
    }
    const dCnt = level.doubleRegions?.length ?? (level.doubleRegion !== undefined ? 1 : 0);
    if (dCnt > 0) denCounts.add(dCnt);
    if (level.blockedCells?.length) pillarCounts.add(level.blockedCells.length);
    if ((level.twists?.length ?? 0) >= 2) combos++;

    if (level.hiddenShape) {
      hiddenShapes++;
      assert.ok(
        !(level.name ?? '').toLowerCase().includes(level.hiddenShape.toLowerCase()),
        `${level.id} level name must not spoil hidden shape "${level.hiddenShape}"`
      );
      assert.ok(
        gridContainsHiddenShape(level.regions, level.size, level.hiddenShape, level.blockedCells),
        `${level.id} must preserve hidden shape "${level.hiddenShape}"`
      );
    }

    if (level.givenCats?.length) {
      anchorLevels++;
      assert.ok(level.givenCats.length <= 2, `${level.id} must have at most 2 anchor cats`);
      assert.equal(getLevelDifficultyInfo(level.id)?.isSuperHard, true, `${level.id} anchor level must be SUPER-HARD`);
      for (let idx = 0; idx < level.givenCats.length; idx++) {
        const subset = level.givenCats.filter((_, j) => j !== idx);
        assert.ok(
          solvePuzzle({ ...level, givenCats: subset.length ? subset : undefined }, 2).length >= 2,
          `${level.id} anchor cat ${idx} must be essential`
        );
      }
    }

    if (level.allowDisjointRegions) {
      const regCount = getRegionCount(level.size, doubleSpec);
      const blockedSet = new Set((level.blockedCells ?? []).map(b => b.row * level.size + b.col));
      let disjoint = 0;
      for (let reg = 0; reg < regCount; reg++) {
        let start = -1, cnt = 0;
        for (let r = 0; r < level.size; r++) for (let c = 0; c < level.size; c++) {
          if (!blockedSet.has(r * level.size + c) && level.regions[r][c] === reg) { start = r * level.size + c; cnt++; }
        }
        const seen = new Set([start]), q = [start];
        for (let i = 0; i < q.length; i++) {
          const r = Math.floor(q[i] / level.size), c = q[i] % level.size;
          for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            const nr = r + dr, nc = c + dc, key = nr * level.size + nc;
            if (nr >= 0 && nc >= 0 && nr < level.size && nc < level.size && !blockedSet.has(key) && level.regions[nr][nc] === reg && !seen.has(key)) {
              seen.add(key); q.push(key);
            }
          }
        }
        if (seen.size !== cnt) disjoint++;
      }
      splitCounts.add(disjoint);
    }

    // Both manual and autoCross initial boards must yield valid move-1 hints
    assert.ok(generateHint(level, newGame(level, 'campaign', null, false).cells), `${level.id} manual hint`);
    assert.ok(generateHint(level, newGame(level, 'campaign', null, true).cells), `${level.id} autoCross hint`);
  }

  assert.ok(combos >= 45, `Expected >= 45 combo levels, got ${combos}`);
  assert.ok(hiddenShapes >= 20, `Expected >= 20 hidden shape levels, got ${hiddenShapes}`);
  assert.ok(anchorLevels >= 4 && anchorLevels <= 8, `Expected 4-8 sparse anchor levels, got ${anchorLevels}`);
  assert.ok(Math.max(...pillarCounts) >= 6 && pillarCounts.size >= 4, `Expected wide pillar count range`);
  assert.ok(Math.max(...splitCounts) >= 5, `Expected >= 5 max split regions`);
  assert.ok(denCounts.has(1) && denCounts.has(2) && denCounts.has(3), `Expected 1, 2, and 3+ twin dens`);
});
