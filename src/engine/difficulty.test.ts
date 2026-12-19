import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  analyzePuzzleDifficulty,
  getCampaignSizeDifficultyStats,
  getLevelDifficultyInfo,
  getPuzzleDifficultyInfo,
} from './difficulty';
import { generatePuzzle } from './generator';
import { CAMPAIGNS, CAMPAIGN_LEVELS } from '../data/levels';

describe('Algorithmic Difficulty Scoring & Campaign Size Benchmarks', () => {
  test('distinguishes easy direct-progression maps from hard multi-branching maps of the same size', () => {
    // In Campaign 4 (9x9):
    // level-334 and level-363 have 1-cell regions and 0 branching lookahead steps (easy progression)
    // level-364 has minRegionSize = 4 and requires 5 branching lookahead steps (score 161 vs 53.5 avg)
    const easy334 = getLevelDifficultyInfo('level-334');
    const easy363 = getLevelDifficultyInfo('level-363');
    const hard338 = getLevelDifficultyInfo('level-338');
    const hard364 = getLevelDifficultyInfo('level-364');

    assert.ok(easy334 && easy363 && hard338 && hard364);
    assert.strictEqual(easy334.metrics.branchingLookaheadSteps, 0);
    assert.strictEqual(easy363.metrics.branchingLookaheadSteps, 0);
    assert.strictEqual(easy334.isHard, false);
    assert.strictEqual(easy363.isHard, false);

    assert.ok(hard364.metrics.branchingLookaheadSteps >= 3);
    assert.strictEqual(hard364.metrics.minRegionSize, 4);
    assert.ok(hard364.score > hard364.averageForSize * 2.5);
    assert.strictEqual(hard364.isHard, true, 'Level 364 must be flagged as HARD for 9x9 in Campaign 4');
    assert.strictEqual(hard338.isHard, true, 'Level 338 must be flagged as HARD for 9x9 in Campaign 4');
  });

  test('computes per-campaign, per-size statistics across all campaigns and sizes 4..12', () => {
    let totalHard = 0;
    for (const campaign of CAMPAIGNS) {
      let campaignHard = 0;
      for (let size = 4; size <= 12; size++) {
        const stats = getCampaignSizeDifficultyStats(campaign.id, size);
        assert.ok(stats, `Stats must exist for ${campaign.id} size ${size}`);
        assert.ok(stats.levelCount >= 5, `Expected at least 5 levels of size ${size} in ${campaign.id}`);
        assert.ok(stats.averageScore >= stats.minScore && stats.averageScore <= stats.maxScore);
        campaignHard += stats.hardLevelIds.length;
        totalHard += stats.hardLevelIds.length;

        for (const hid of stats.hardLevelIds) {
          const info = stats.byLevelId.get(hid);
          assert.ok(info?.isHard);
          assert.ok(info.score > stats.referenceAverageScore, `Hard level ${hid} must exceed reference size average`);
        }

        if (campaign.number >= 6) {
          assert.ok(
            stats.averageScore > stats.referenceAverageScore,
            `Endgame Campaign ${campaign.number} size ${size} average (${stats.averageScore}) should exceed baseline (${stats.referenceAverageScore})`
          );
        }
      }
      if (campaign.number <= 5) {
        assert.ok(
          campaignHard >= 8 && campaignHard <= 25,
          `Campaign ${campaign.number} should have a selective subset of HARD levels, got ${campaignHard}`
        );
      } else {
        assert.ok(
          campaignHard >= 40 && campaignHard <= 85,
          `Endgame Campaign ${campaign.number} should have an elevated share of HARD levels, got ${campaignHard}`
        );
      }
    }
    assert.ok(totalHard >= 280 && totalHard <= 450, `Total HARD levels across 1000 levels should reflect elevated Campaigns 6-10, got ${totalHard}`);

    // Campaign 9 & 10 must provide a balanced mixture of Normal, HARD, and SUPER-HARD puzzles
    for (const cNum of [9, 10]) {
      const c = CAMPAIGNS.find((pack) => pack.number === cNum)!;
      let cNormal = 0;
      let cHard = 0;
      let cSuper = 0;
      for (const lvl of c.levels) {
        const info = getLevelDifficultyInfo(lvl.id)!;
        if (info.isSuperHard) cSuper++;
        if (info.isHard) cHard++;
        else cNormal++;
      }
      assert.ok(cNormal >= 40, `Campaign ${cNum} should have >= 40 Normal levels, got ${cNormal}`);
      assert.ok(cHard >= 40, `Campaign ${cNum} should have >= 40 HARD/SUPER-HARD levels, got ${cHard}`);
      assert.ok(cSuper >= 8, `Campaign ${cNum} should have >= 8 SUPER-HARD levels, got ${cSuper}`);
    }
  });

  test('analyzePuzzleDifficulty is deterministic for any puzzle', () => {
    const sample = CAMPAIGN_LEVELS[363]; // level-364
    const first = analyzePuzzleDifficulty(sample);
    const second = analyzePuzzleDifficulty(sample);
    assert.deepStrictEqual(first, second);
  });
});

 test('ratings do not depend on stored answers and super-hard is a strict subset', () => {
 const map=CAMPAIGN_LEVELS[363];
 assert.deepStrictEqual(analyzePuzzleDifficulty({...map,solution:undefined}),analyzePuzzleDifficulty(map));
 let count=0;
 for(const level of CAMPAIGN_LEVELS){const info=getLevelDifficultyInfo(level.id)!;if(info.isSuperHard){count++;assert.ok(info.isHard);assert.ok(info.score>=info.superHardThresholdForSize);}}
 assert.ok(count>0 && count<CAMPAIGN_LEVELS.length/4);

 const normalFreePlay = getPuzzleDifficultyInfo(generatePuzzle(9, 202, 60, 0));
 const hardFreePlay = getPuzzleDifficultyInfo(generatePuzzle(9, 104, 60, 3));
 const superHardFreePlay = getPuzzleDifficultyInfo(generatePuzzle(9, 101, 60, 0));
 assert.strictEqual(normalFreePlay.isHard, false);
 assert.strictEqual(hardFreePlay.isHard, true);
 assert.strictEqual(hardFreePlay.isSuperHard, false);
 assert.strictEqual(superHardFreePlay.isHard, true);
 assert.strictEqual(superHardFreePlay.isSuperHard, true);
 });
