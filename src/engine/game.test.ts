import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameReducer, newGame } from './game';
import { CAMPAIGN_LEVELS } from '../data/levels';
import { DEFAULT_SETTINGS } from '../utils/storage';
import { generatePuzzle, generateDailyPuzzle } from './generator';
import { validatePuzzleIntegrity } from './solver';

const map = CAMPAIGN_LEVELS[0];
const config = { player1Name: 'A', player2Name: 'B', player1Breed: 'calico' as const, player2Breed: 'tuxedo' as const };
const move = (row: number, col: number) => ({ type: 'move' as const, row, col, action: 'cat' as const, inputMode: 'cat' as const, settings: DEFAULT_SETTINGS });

test('co-op undo and redo restore turn, ownership, and auto-crossed cells', () => {
  const initial = newGame(map, 'twoplayer', config);
  const first = map.solution![0];
  const placed = gameReducer(initial, move(first.row, first.col));
  assert.equal(placed.currentPlayer, 2);
  assert.equal(placed.cells[first.row * 4 + first.col].player, 1);
  assert.ok(placed.cells.some(c => c.state === 'mark'));
  const undone = gameReducer(placed, { type: 'undo' });
  assert.equal(undone.currentPlayer, 1);
  assert.ok(undone.cells.every(c => c.state === 'empty' && c.player === undefined));
  const redone = gameReducer(undone, { type: 'redo' });
  assert.deepEqual(redone.cells, placed.cells);
  assert.equal(redone.currentPlayer, 2);
});

test('mistakes cost one life, undo cannot refund lives, and game over freezes actions', () => {
  let game = newGame(map, 'campaign');
  game = gameReducer(game, move(0, 0));
  assert.equal(game.hearts, 2);
  assert.equal(game.cells[0].isMistake, true);
  game = gameReducer(game, { type: 'undo' });
  assert.equal(game.hearts, 2);
  game = gameReducer(game, { type: 'redo' });
  assert.equal(game.hearts, 2);
  game = gameReducer(gameReducer(game, move(0, 0)), move(0, 0));
  assert.equal(game.hearts, 0);
  assert.equal(game.isGameOver, true);
  assert.strictEqual(gameReducer(game, move(0, 1)), game);
  assert.strictEqual(gameReducer(game, { type: 'tick' }), game);
});

test('all supported sizes can be completed through real move handling', () => {
  for (let size = 4; size <= 12; size++) {
    const puzzle = generatePuzzle(size, 942);
    let game = newGame(puzzle, 'freeplay');
    for (const q of puzzle.solution!) game = gameReducer(game, move(q.row, q.col));
    assert.equal(game.isWon, true, `size ${size}`);
    assert.equal(game.hearts, 3);
    assert.equal(game.cells.filter(c => c.state === 'cat').length, size);
  }
});

test('even zero growth budget produces a unique map, and unsupported input is rejected', () => {
  for (let size = 4; size <= 12; size++) assert.equal(validatePuzzleIntegrity(generatePuzzle(size, 0, 0)).valid, true);
  for (const size of [0, 3, 13, 4.5, NaN, Infinity]) assert.throws(() => generatePuzzle(size), /size/i);
  assert.throws(() => generatePuzzle(12, NaN), /Seed/);
  for (const date of ['2026-02-30', 'bad', '2026-9-5']) assert.throws(() => generateDailyPuzzle(date));
});

test('mark color placement, switching between black and red, and undo/redo', () => {
  let game = newGame(map, 'campaign');
  // Place black mark on cell (0, 0)
  game = gameReducer(game, {
    type: 'move',
    row: 0,
    col: 0,
    action: 'tap',
    inputMode: 'mark',
    markColor: 'black',
    settings: DEFAULT_SETTINGS,
  });
  assert.equal(game.cells[0].state, 'mark');
  assert.equal(game.cells[0].markColor, 'black');

  // Tap again with markColor 'red': switches to red mark without clearing
  game = gameReducer(game, {
    type: 'move',
    row: 0,
    col: 0,
    action: 'tap',
    inputMode: 'mark',
    markColor: 'red',
    settings: DEFAULT_SETTINGS,
  });
  assert.equal(game.cells[0].state, 'mark');
  assert.equal(game.cells[0].markColor, 'red');

  // Tap again with markColor 'red': clears to empty
  game = gameReducer(game, {
    type: 'move',
    row: 0,
    col: 0,
    action: 'tap',
    inputMode: 'mark',
    markColor: 'red',
    settings: DEFAULT_SETTINGS,
  });
  assert.equal(game.cells[0].state, 'empty');
  assert.equal(game.cells[0].markColor, undefined);

  // Undo clears back to red mark
  game = gameReducer(game, { type: 'undo' });
  assert.equal(game.cells[0].state, 'mark');
  assert.equal(game.cells[0].markColor, 'red');

  // Redo clears again
  game = gameReducer(game, { type: 'redo' });
  assert.equal(game.cells[0].state, 'empty');

  // Drag with markColor 'red' on empty cell (0, 1) places red mark
  game = gameReducer(game, {
    type: 'move',
    row: 0,
    col: 1,
    action: 'drag',
    inputMode: 'mark',
    markColor: 'red',
    settings: DEFAULT_SETTINGS,
  });
  assert.equal(game.cells[1].state, 'mark');
  assert.equal(game.cells[1].markColor, 'red');
});

test('getTierMilestone identifies intermediate tier completion and final campaign completion', async () => {
  const { getTierMilestone } = await import('../data/levels');

  // Level 1: middle of Kitten tier -> not a milestone
  assert.equal(getTierMilestone('level-1'), null);

  // Level 10: end of Kitten tier -> completed Kitten, next is Playful
  const m10 = getTierMilestone('level-10');
  assert.ok(m10);
  assert.equal(m10.isTierComplete, true);
  assert.equal(m10.isFinalCampaignComplete, false);
  assert.equal(m10.completedTier.name, 'Kitten');
  assert.equal(m10.nextTier?.name, 'Playful');
  assert.equal(m10.nextLevelNumber, 11);

  // Level 25: end of Playful tier -> completed Playful, next is Clever
  const m25 = getTierMilestone('level-25');
  assert.ok(m25);
  assert.equal(m25.completedTier.name, 'Playful');
  assert.equal(m25.nextTier?.name, 'Clever');
  assert.equal(m25.nextLevelNumber, 26);

  // Level 50: end of Master tier -> completed Master, next is Explorer
  const m50 = getTierMilestone('level-50');
  assert.ok(m50);
  assert.equal(m50.completedTier.name, 'Master');
  assert.equal(m50.nextTier?.name, 'Explorer');
  assert.equal(m50.nextLevelNumber, 51);

  // Level 100: final level of Campaign 1, with Campaign 2 available.
  const m100 = getTierMilestone('level-100');
  assert.ok(m100);
  assert.equal(m100.isTierComplete, true);
  assert.equal(m100.isFinalCampaignComplete, true);
  assert.equal(m100.completedTier.name, 'Grandmaster');
  assert.equal(m100.nextTier, undefined);
  assert.equal(m100.completedCampaign.number, 1);
  assert.equal(m100.nextCampaign?.number, 2);
  assert.equal(m100.nextLevelNumber, 101);
});

test('board tap interaction guard suppresses premature modal activations within window', async () => {
  const { recordBoardPrimaryPointerDown, isWithinBoardTapGuard, resetBoardTapGuard } = await import('../utils/interactionGuard');
  resetBoardTapGuard();
  assert.equal(isWithinBoardTapGuard(500, 1000), false);

  recordBoardPrimaryPointerDown(1000);
  assert.equal(isWithinBoardTapGuard(500, 1000), true);
  assert.equal(isWithinBoardTapGuard(500, 1250), true);
  assert.equal(isWithinBoardTapGuard(500, 1499), true);
  assert.equal(isWithinBoardTapGuard(500, 1500), false);
  resetBoardTapGuard();
});

test('Campaign 9 pillars, twin_den, and anchors mechanics enforce locks, auto-cross, and victory', async () => {
  const { CAMPAIGN_LEVELS } = await import('../data/levels');

  // 1. Pillars (level-803)
  const pillarsLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-803')!;
  let pillarGame = newGame(pillarsLevel, 'campaign');
  const blocked = pillarsLevel.blockedCells![0];
  const blockedCell = pillarGame.cells[blocked.row * pillarsLevel.size + blocked.col];
  assert.equal(blockedCell.isBlocked, true);
  assert.equal(blockedCell.state, 'mark');
  assert.strictEqual(gameReducer(pillarGame, move(blocked.row, blocked.col)), pillarGame);
  for (const q of pillarsLevel.solution!) pillarGame = gameReducer(pillarGame, move(q.row, q.col));
  assert.equal(pillarGame.isWon, true);

  // 2. Twin Den (level-804): 1st cat in doubleRegion does NOT cross remaining den cells; 2nd cat DOES
  const twinLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-804')!;
  let twinGame = newGame(twinLevel, 'campaign');
  const doubleReg = twinLevel.doubleRegion!;
  const twinCats = twinLevel.solution!.filter(q => twinLevel.regions[q.row][q.col] === doubleReg);
  assert.equal(twinCats.length, 2);
  twinGame = gameReducer(twinGame, move(twinCats[0].row, twinCats[0].col));
  assert.equal(twinGame.cells[twinCats[1].row * twinLevel.size + twinCats[1].col].state, 'empty');
  twinGame = gameReducer(twinGame, move(twinCats[1].row, twinCats[1].col));
  for (const cell of twinGame.cells) {
    if (cell.region === doubleReg && !(cell.row === twinCats[0].row && cell.col === twinCats[0].col) && !(cell.row === twinCats[1].row && cell.col === twinCats[1].col)) {
      assert.equal(cell.state, 'mark');
    }
  }
  for (const q of twinLevel.solution!) {
    if (!twinCats.some(tc => tc.row === q.row && tc.col === q.col)) {
      twinGame = gameReducer(twinGame, move(q.row, q.col));
    }
  }
  assert.equal(twinGame.isWon, true);

  // 3. Anchors (level-806)
  const anchorLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-806')!;
  let anchorGame = newGame(anchorLevel, 'campaign');
  const given = anchorLevel.givenCats![0];
  const givenCell = anchorGame.cells[given.row * anchorLevel.size + given.col];
  assert.equal(givenCell.isLocked, true);
  assert.equal(givenCell.state, 'cat');
  assert.strictEqual(gameReducer(anchorGame, move(given.row, given.col)), anchorGame);
  for (const q of anchorLevel.solution!) {
    if (!(q.row === given.row && q.col === given.col)) {
      anchorGame = gameReducer(anchorGame, move(q.row, q.col));
    }
  }
  assert.equal(anchorGame.isWon, true);
});




