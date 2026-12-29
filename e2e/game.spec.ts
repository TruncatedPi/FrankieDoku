import { test, expect } from '@playwright/test';
import { CAMPAIGNS, CAMPAIGN_LEVELS } from '../src/data/levels';
import { generateDailyPuzzle, generatePuzzle } from '../src/engine/generator';
import { newGame } from '../src/engine/game';
import { analyzeTerritoryIslands } from '../src/engine/palettes';
import { getPuzzleDoubleRegions, getRegionCount } from '../src/engine/solver';
import { validateMap } from '../scripts/map-validator';
import { once } from 'node:events';
// @ts-expect-error The test server is a plain JavaScript utility.
import { startBuiltServer } from '../scripts/serve-built.mjs';

test('board settles, accepts keyboard input, and restores state after reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('./');
  // This test exercises session restoration after startup, not cancellation of
  // the browser's initial service-worker installation during navigation.
  await page.evaluate(async () => {
    if ('serviceWorker' in navigator) {
      await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 2000))]);
    }
  });
  const cell = page.locator('[data-row="0"][data-col="0"]');
  await cell.focus();
  await page.keyboard.press('Space');
  await expect(cell).toHaveAttribute('data-state', 'mark');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2') || '{}').cells?.[0]?.state)).toBe('mark');
  await page.reload();
  await expect(cell).toHaveAttribute('data-state', 'mark');
  await page.waitForTimeout(1100); // Exercise an idle timer update after restoration.
  expect(errors).toEqual([]);
});

test('free play supports 12x12 and co-op undo/redo preserves the player', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Free Play', exact: true }).press('Enter');
  await page.getByRole('button', { name: '12×12', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Start Free Play' }).press('Enter');
  await expect(page.locator('[data-cell]')).toHaveCount(144);
  await expect(page.getByRole('status')).toHaveCount(0);
  const puzzle = await page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 200));
    return JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).puzzle;
  });
  expect(validateMap(puzzle).valid).toBe(true);
  await page.getByRole('button', { name: 'Co-Op', exact: true }).press('Enter');
  await page.getByRole('button', { name: '12x12', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Start Co-Op Game' }).press('Enter');
  await expect(page.getByText("Player 1's Turn!")).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).gameMode)).toBe('twoplayer');
  const q = await page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).puzzle.solution[0]);
  const cell = page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`);
  await cell.click({ button: 'right' });
  await expect(cell).toHaveAttribute('data-player', '1');
  await expect(page.getByText("Player 2's Turn!")).toBeVisible();
  await page.getByRole('button', { name: /undo/i }).press('Enter');
  await expect(page.getByText("Player 1's Turn!")).toBeVisible();
  await page.getByRole('button', { name: /redo/i }).press('Enter');
  await expect(page.getByText("Player 2's Turn!")).toBeVisible();
  await expect(cell).toHaveAttribute('data-player', '1');
});

test('past daily completion is recorded under the selected date', async ({ page }) => {
  const puzzle = generateDailyPuzzle('2026-09-01');
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(puzzle, 'daily'));
  await page.goto('./');
  for (const q of puzzle.solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('meowdoku_daily_v1') || '{}')))).toEqual(['2026-09-01']);
});

test('campaign victory and replay keep best stars and increment attempts', async ({ page }) => {
  await page.goto('./');
  for (const q of CAMPAIGN_LEVELS[0].solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_campaign_v1') || '{}')['level-1']?.stars)).toBe(3);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_stats_v1')!).gamesWon)).toBe(1);
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await page.locator('[data-row="0"][data-col="0"]').click({ button: 'right' });
  for (const q of CAMPAIGN_LEVELS[0].solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_stats_v1')!).gamesWon)).toBe(2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_campaign_v1')!)['level-1'].stars)).toBe(3);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_stats_v1')!).gamesPlayed)).toBe(2);
});

for (const level of [CAMPAIGN_LEVELS[0], CAMPAIGN_LEVELS[19], CAMPAIGNS[0].levels[99], CAMPAIGNS[CAMPAIGNS.length - 1].levels[99]]) {
  test(`closing victory leaves the completed level ${level.levelNumber} visible with every placement`, async ({ page }) => {
    await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(level, 'campaign'));
    await page.goto('./');
    for (const q of level.solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right', force: true });
    const victory = page.getByRole('dialog', { name: 'Victory Celebration' });
    await expect(victory).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).isWon)).toBe(true);
    const completed = await page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!));

    await victory.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('game-board')).toBeVisible();
    for (const q of level.solution!) await expect(page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`)).toHaveAttribute('data-state', 'cat');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!))).toEqual(completed);

    // Other overlays can still be used without reopening the dismissed celebration.
    await page.getByRole('button', { name: 'Levels', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Close Campaign Levels' }).press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    if (level.levelNumber === 1) {
      // A fresh attempt at the same level gets its own celebration.
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      for (const q of level.solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
      await expect(victory).toBeVisible();
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_stats_v1')!).gamesWon)).toBe(2);
    }
  });
}

test('seeded generation matches Node in each browser engine through size 12', async ({ page }) => {
  await page.goto('http://127.0.0.1:3173');
  for (const size of [4, 9, 12]) {
    const expected = generatePuzzle(size, 942);
    const actual = await page.evaluate(async n => {
      const path = '/src/engine/generator.ts';
      const { generatePuzzle } = await import(path);
      return generatePuzzle(n, 942);
    }, size);
    expect(actual).toEqual(expected);
  }
});

test('project-subpath icons, fonts, worker and gameplay remain available offline', async ({ page }) => {
  // A separate origin lets us shut down the network server without affecting other tests.
  const server = startBuiltServer(0);
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}/FrankieDoku/`;
  try {
  await page.goto(address);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
    const json = await (await fetch(href)).json();
    return { href, icons: json.icons };
  });
  for (const icon of manifest.icons) expect((await page.request.get(new URL(icon.src, manifest.href).href)).ok()).toBe(true);
  await new Promise<void>(resolve => server.close(() => resolve()));
  await page.reload();
  await expect(page.locator('[data-cell]')).toHaveCount(16);
  await page.getByRole('button', { name: 'Free Play', exact: true }).click();
  await page.getByRole('button', { name: '12×12', exact: true }).click();
  await page.getByRole('button', { name: 'Start Free Play' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(144);
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px Comfortaa'); })).toBe(true);
  } finally { server.close(); }
});

test('hint overlays menu area without jumping the board and displays logical steps', async ({ page }) => {
  await page.goto('./');
  const board = page.locator('[data-testid="game-board"]');
  const boxBefore = (await board.boundingBox())!;

  // Click Hint button
  await page.getByRole('button', { name: /hint/i }).click();

  // Hint overlay must be visible covering menu
  const hintOverlay = page.locator('[data-testid="hint-overlay"]');
  await expect(hintOverlay).toBeVisible();
  await expect(hintOverlay.locator("p").first()).toHaveText(/^(Mark this square with an X\.|Place a cat here\.|Remove this cat\.)$/);
  await expect(hintOverlay.locator("p").first()).toHaveCSS("font-size", "16px");
  await expect(page.getByRole("dialog", {name:"Why this hint?"})).toHaveCount(0);
  await hintOverlay.getByText("Why?", {exact:true}).click();
  const explanation = page.getByRole('dialog', {name:'Why this hint?'});
  await expect(explanation).toBeVisible();
  await expect(explanation.locator('ol, p').first()).toHaveCSS('font-size', '18px');
  const start = (await explanation.boundingBox())!;
  const handle = explanation.getByRole('button', {name:'Move hint explanation'});
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + 20, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(grip.x + 80, grip.y + 90, {steps:5});
  await page.mouse.up();
  await expect.poll(async () => (await explanation.boundingBox())!.y).toBeGreaterThan(start.y + 40);
  await expect(page.getByTestId('hint-cell-outline').first()).toHaveCSS('border-top-width', '4px');
  await handle.focus();
  await page.keyboard.press('Escape');
  await expect(explanation).toHaveCount(0);
  await hintOverlay.getByText('Why?', {exact:true}).click();

  // The board's vertical position relative to the document must NOT jump down (within subpixel rendering tolerance)
  const boxAfter = (await board.boundingBox())!;
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(Math.abs((boxAfter.y + scrollY) - boxBefore.y)).toBeLessThanOrEqual(2);

  // Dismiss button restores menus
  await page.getByRole('button', { name: 'Dismiss Hint' }).click();
  await expect(hintOverlay).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Levels', exact: true })).toBeVisible();
});

test('mark toggle switches between black and red X and persists on placed marks', async ({ page }) => {
  await page.goto('./');
  const toggle = page.getByRole('button', { name: /Toggle between Red X and Black X/i });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveText(/Black X/i);

  // Switch to Red X
  await toggle.click();
  await expect(toggle).toHaveText(/Red X/i);

  // Tap cell (0, 0)
  const cell = page.locator('[data-row="0"][data-col="0"]');
  await cell.click();
  await expect(cell).toHaveAttribute('data-state', 'mark');
  await expect(cell).toHaveAttribute('data-mark-color', 'red');

  // Switch back to Black X
  await toggle.click();
  await expect(toggle).toHaveText(/Black X/i);

  // Tap cell (0, 0): since it was red and we're now in black mode, it switches color to black
  await page.waitForTimeout(350);
  await cell.click();
  await expect(cell).toHaveAttribute('data-state', 'mark');
  await expect(cell).toHaveAttribute('data-mark-color', 'black');

  // Tap cell (0, 0) again: in black mode on black mark, it clears to empty
  await page.waitForTimeout(350);
  await cell.click();
  await expect(cell).toHaveAttribute('data-state', 'empty');
});

test('campaign set completion popup announces completed set and next set', async ({ page }) => {
  const level20 = CAMPAIGN_LEVELS[19]; // Level 20 (end of Kitten 1-20 tier)
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(level20, 'campaign'));
  await page.goto('./');

  for (const q of level20.solution!) {
    await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  }

  // Set Complete pop-up message is visible
  await expect(page.getByText('Kitten Set Complete!')).toBeVisible();
  await expect(page.getByText(/Now Starting New Set/i)).toBeVisible();
  await expect(page.getByText('Playful Set', { exact: true })).toBeVisible();

  // Primary button starts next tier
  const nextSetBtn = page.getByRole('button', { name: /Start Playful Set/i });
  await expect(nextSetBtn).toBeVisible();
  await nextSetBtn.click();

  // Level 21 is loaded (7x7 = 49 cells)
  await expect(page.locator('[data-cell]')).toHaveCount(49);
});

for (const [index, campaign] of CAMPAIGNS.slice(0, -1).entries()) {
  test(`${campaign.name} completion celebrates its hundred levels and starts the next campaign`, async ({ page }) => {
    const level = campaign.levels[99];
    const next = CAMPAIGNS[index + 1];
    await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(level, 'campaign'));
    await page.goto('./');

    for (const q of level.solution!) {
      await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right', force: true });
    }

    await expect(page.getByText('Grand Champion! 👑')).toBeVisible();
    await expect(page.getByText(`${campaign.name}: All 100 Levels Conquered!`)).toBeVisible();
    await expect(page.getByText(/Grandmaster Set Complete!/i)).toBeVisible();

    const nextCampaign = page.getByRole('button', { name: `Start ${next.name} (Level ${next.startLevel})` });
    await expect(nextCampaign).toBeVisible();
    await nextCampaign.press('Enter');
    await expect(page.locator('[data-cell]')).toHaveCount(next.levels[0].size ** 2);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).puzzle.id)).toBe(next.levels[0].id);
  });
}

test('the latest campaign can be selected and restored with its own tier ranges', async ({ page }) => {
  const campaign = CAMPAIGNS[CAMPAIGNS.length - 1];
  await page.goto('./');
  await page.getByRole('button', { name: 'Levels', exact: true }).press('Enter');
  const overlay = page.getByRole('dialog', { name: 'Campaign Levels' });
  const tabName = `${campaign.name} (${campaign.startLevel}–${campaign.endLevel})`;
  await overlay.getByRole('tab', { name: tabName, exact: true }).press('Enter');
  await overlay.getByRole('button', { name: new RegExp(`^Level ${campaign.startLevel}\\b`) }).press('Enter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2') || '{}').puzzle?.id)).toBe(campaign.levels[0].id);
  await page.reload();
  await page.getByRole('button', { name: 'Levels', exact: true }).press('Enter');
  await expect(overlay.getByRole('tab', { name: tabName, exact: true })).toHaveAttribute('aria-selected', 'true');
  await overlay.getByRole('button', { name: 'Grandmaster', exact: true }).press('Enter');
  await expect(overlay.getByRole('button', { name: new RegExp(`^Level ${campaign.endLevel}\\b`) })).toBeVisible();
});
test('campaign overlay switches packs, mirrors tier ranges, and follows the active level on reopen', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Levels', exact: true }).press('Enter');
  const overlay = page.getByRole('dialog', { name: 'Campaign Levels' });
  await expect(overlay.getByRole('tab', { name: 'Campaign 1 (1–100)' })).toHaveAttribute('aria-selected', 'true');
  await overlay.getByRole('tab', { name: 'Campaign 2 (101–200)' }).press('Enter');
  await expect(overlay.getByRole('button', { name: /^Level 101\b/ })).toBeVisible();
  await expect(overlay.getByRole('button', { name: /^Level 1\b/ })).toHaveCount(0);
  for (const tierName of ['Kitten', 'Playful', 'Explorer', 'Champion', 'Grandmaster']) {
    await expect(overlay.getByRole('button', { name: tierName, exact: true })).toBeVisible();
  }
  await overlay.getByRole('button', { name: 'Grandmaster', exact: true }).press('Enter');
  await expect(overlay.getByRole('button', { name: /^Level 200\b/ })).toBeVisible();
  await overlay.getByRole('button', { name: /^Level 191\b/ }).press('Enter');
  await expect(page.locator('[data-cell]')).toHaveCount(144);
  await page.getByRole('button', { name: 'Levels', exact: true }).press('Enter');
  await expect(overlay.getByRole('tab', { name: 'Campaign 2 (101–200)' })).toHaveAttribute('aria-selected', 'true');
  await expect(overlay.getByRole('button', { name: /^Level 191\b/ })).toBeVisible();
  await overlay.getByRole('tab', { name: 'Campaign 1 (1–100)' }).press('Enter');
  await expect(overlay.getByRole('button', { name: /^Level 100\b/ })).toBeVisible();
  await expect(overlay.getByRole('button', { name: /^Level 200\b/ })).toHaveCount(0);
});

test('Campaign 2 tier completion uses global numbering for its next tier', async ({ page }) => {
  const level = CAMPAIGNS[1].levels[19];
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(level, 'campaign'));
  await page.goto('./');
  for (const q of level.solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right', force: true });
  await expect(page.getByText('Kitten Set Complete!')).toBeVisible();
  await page.getByRole('button', { name: 'Start Playful Set (Level 121)' }).press('Enter');
  await expect(page.locator('[data-cell]')).toHaveCount(49);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_saved_session_v2')!).puzzle.id)).toBe('level-121');
});

test('the last campaign celebrates its own hundred levels and offers Free Play', async ({ page }) => {
  const campaign = CAMPAIGNS[CAMPAIGNS.length - 1];
  const level = campaign.levels[99];
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(level, 'campaign'));
  await page.goto('./');
  for (const q of level.solution!) await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right', force: true });
  await expect(page.getByText(`${campaign.name}: All 100 Levels Conquered!`)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`Start Campaign ${campaign.number + 1}`) })).toHaveCount(0);
  await page.getByRole('button', { name: 'Enter Free Play Mode' }).press('Enter');
  await expect(page.getByRole('dialog', { name: 'Free Play' })).toBeVisible();
});

test('dark mode can be toggled independently on any color palette', async ({ page }) => {
  await page.goto('./');
  // Initially light mode
  await expect(page.locator('html')).not.toHaveClass(/dark/);

  // Toggle Dark Mode via header quick toggle
  await page.getByRole('button', { name: 'Switch to Dark Mode' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_settings_v1')!).darkMode)).toBe(true);

  // Open settings, change palette across multiple themes while remaining in Dark Mode
  await page.getByRole('button', { name: 'Settings' }).click();
  const settingsModal = page.locator('div.fixed');
  await settingsModal.getByRole('button', { name: /Sweet Pastel/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await settingsModal.getByRole('button', { name: /Matcha Nature/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  await settingsModal.getByRole('button', { name: /Ocean Breeze/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Switch to Light Mode inside Settings
  await settingsModal.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_settings_v1')!).darkMode)).toBe(false);

  // Select Twilight Neon while in Light Mode - remains in Light Mode
  await settingsModal.getByRole('button', { name: /Twilight Neon/ }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);

  // Switch to Dark Mode on Twilight Neon
  await settingsModal.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('gold hint frame and translucent preview remain distinct with white dividers', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('./');
  await page.getByRole('button', {name:'Settings',exact:true}).click();
  await page.getByRole('group', {name:'Cell dividing lines'}).getByRole('button', {name:'White'}).click();
  await page.getByRole('button', {name:'Close Settings'}).click();
  await page.getByRole('button', {name:'Hint',exact:true}).click();
  const frame = page.getByTestId('hint-cell-outline').first();
  await expect(frame).toHaveCSS('border-top-width','4px');
  await expect(frame).toHaveCSS('outline-color','rgb(23, 23, 23)');
  await expect(frame).toHaveCSS('animation-name','hint-gold-pulse');
  await expect(frame).toHaveCSS('animation-duration','1.6s');
  const primaryX = page.locator('[data-testid="hint-proposed-x"][data-hint-role="primary"]');
  await expect(primaryX).toBeVisible();
  await expect(primaryX.getByTestId('hint-target-ring')).toHaveAttribute('stroke', '#dc2626');
  await expect(primaryX.getByTestId('hint-proposed-x-mark')).toHaveAttribute('stroke', '#dc2626');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(frame).toHaveCSS('animation-iteration-count','1');
});

test('header badge displays HARD for hard campaign levels and adapts SUPER-HARD to SUPER when tight', async ({ page, browser }) => {
  const hardLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-15')!;
  const superHardLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-497')!;

  // Regular hard level shows HARD on desktop
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(hardLevel, 'campaign'));
  await page.goto('./');
  const hardBadge = page.getByTestId('header-hard-badge');
  await expect(hardBadge).toBeVisible();
  await expect(hardBadge).toHaveText('HARD');

  // Fresh page for super-hard level (avoids pagehide flush or init script reuse across reloads)
  const superPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await superPage.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(superHardLevel, 'campaign'));
    await superPage.goto('./');
    const badge = superPage.getByTestId('header-hard-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('SUPER-HARD');

    // Narrow iPhone viewport: lacks room for full SUPER-HARD alongside truncated title, hearts, and timer
    await superPage.setViewportSize({ width: 390, height: 844 });
    await expect(badge).toHaveText('SUPER');
    expect(await superPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const badgeBox = (await badge.boundingBox())!;
    const livesBox = (await superPage.locator('[title$="lives remaining"]').boundingBox())!;
    expect(badgeBox.x + badgeBox.width).toBeLessThan(livesBox.x);

    // Widening back restores SUPER-HARD
    await superPage.setViewportSize({ width: 1280, height: 720 });
    await expect(badge).toHaveText('SUPER-HARD');
  } finally {
    await superPage.close();
  }

  // Free Play maps with high difficulty scores receive HARD or SUPER-HARD tags
  const freePlayHard = generatePuzzle(9, 104, 60, 3);
  const freePlaySuperHard = generatePuzzle(9, 101, 60, 0);
  const fpHardPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await fpHardPage.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(freePlayHard, 'freeplay'));
    await fpHardPage.goto('./');
    await expect(fpHardPage.getByTestId('header-hard-badge')).toHaveText('HARD');
  } finally {
    await fpHardPage.close();
  }

  const fpSuperPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await fpSuperPage.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(freePlaySuperHard, 'freeplay'));
    await fpSuperPage.goto('./');
    await expect(fpSuperPage.getByTestId('header-hard-badge')).toHaveText('SUPER-HARD');
    await fpSuperPage.setViewportSize({ width: 320, height: 640 });
    await expect(fpSuperPage.getByTestId('header-hard-badge')).toHaveText('SUPER');
  } finally {
    await fpSuperPage.close();
  }
});

test('floating hint explanation becomes translucent while dragging, moves up to 50% off-screen, and omits repetitive conclusion step', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /hint/i }).click();
  await page.locator('[data-testid="hint-overlay"]').getByText('Why?', { exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Why this hint?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('data-moving', 'false');
  await expect(dialog).toHaveCSS('opacity', '1');

  // Verify no step contains a repetitive "Conclusion:" line
  const stepsText = await dialog.locator('li').allInnerTexts();
  expect(stepsText.length).toBeGreaterThanOrEqual(2);
  expect(stepsText.some(s => /conclusion/i.test(s))).toBe(false);

  // Start dragging handle far to the left so the dialog clamps at 50% off-screen (-width / 2)
  const handle = dialog.getByRole('button', { name: 'Move hint explanation' });
  const grip = (await handle.boundingBox())!;
  const dialogBox = (await dialog.boundingBox())!;

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(2, grip.y + grip.height / 2, { steps: 5 });

  await expect(dialog).toHaveAttribute('data-moving', 'true');
  await expect(dialog).toHaveCSS('opacity', '0.5');

  const movedBox = (await dialog.boundingBox())!;
  expect(movedBox.x).toBeLessThan(0);
  expect(movedBox.x).toBeGreaterThanOrEqual(-Math.ceil(dialogBox.width * 0.5) - 2);

  await page.mouse.up();
  await expect(dialog).toHaveAttribute('data-moving', 'false');
  await expect(dialog).toHaveCSS('opacity', '1');
});

test('Campaign 9 twist levels render pillars, twin dens, and anchor cats cleanly and remain playable', async ({ page }) => {
  const c9 = CAMPAIGNS.find(c => c.number === 9)!;
  const pillarsLevel = c9.levels[2]; // level-803
  const twinLevel = c9.levels[3];    // level-804
  const anchorLevel = c9.levels[5];  // level-806

  await page.goto('./');
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  const overlay = page.getByRole('dialog', { name: 'Campaign Levels' });
  await overlay.getByRole('tab', { name: 'Campaign 9 (801–900)' }).click();

  // 1. Pillars (level-803)
  await expect(overlay.getByTestId('level-twist-badge-803')).toHaveText('PILLARS');
  await overlay.getByRole('button', { name: /^Level 803\b/ }).click();
  await expect(page.getByTestId('header-twist-badge')).toHaveText('PILLARS');
  const blockedLoc = page.locator(`[data-row="${pillarsLevel.blockedCells![0].row}"][data-col="${pillarsLevel.blockedCells![0].col}"]`);
  await expect(blockedLoc).toHaveAttribute('data-blocked', 'true');
  await expect(blockedLoc).toBeDisabled();
  await expect(blockedLoc.getByTestId('pillar-icon')).toBeVisible();

  // 2. Twin Den (level-804): verify 2x badge, spotlight chip, and full completion
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  await overlay.getByRole('button', { name: /^Level 804\b/ }).click();
  await expect(page.getByTestId('header-twist-badge')).toHaveText('2× DEN');
  await expect(page.getByTestId('twin-den-badge')).toHaveText('2×');
  await expect(page.getByTestId(`spotlight-chip-double-${twinLevel.doubleRegion}`)).toHaveText('2×');
  for (const q of twinLevel.solution!) {
    await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  }
  const victory = page.getByRole('dialog', { name: 'Victory Celebration' });
  await expect(victory).toBeVisible();
  await victory.getByRole('button', { name: 'Close', exact: true }).click();

  // 3. Anchors (level-806): verify locked given cat stays placed and auto-crosses X's when enabled
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  await overlay.getByRole('button', { name: /^Level 806\b/ }).click();
  await expect(page.getByTestId('header-twist-badge')).toHaveText('ANCHOR');
  const givenLoc = page.locator(`[data-row="${anchorLevel.givenCats![0].row}"][data-col="${anchorLevel.givenCats![0].col}"]`);
  await expect(givenLoc).toHaveAttribute('data-locked', 'true');
  await expect(givenLoc).toHaveAttribute('data-state', 'cat');
  const autoMarkedCount = await page.locator('[data-cell][data-state="mark"]:not([data-blocked="true"])').count();
  expect(autoMarkedCount).toBeGreaterThan(0);
  await givenLoc.click({ button: 'right', force: true });
  await expect(givenLoc).toHaveAttribute('data-state', 'cat');

  // Turning off Auto-Place X's and resetting leaves anchor-adjacent cells empty
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Place No X's/i }).click();
  await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('[data-cell][data-state="mark"]:not([data-blocked="true"])')).toHaveCount(0);
});

test('Campaign 10 multi-den combos, hidden shape reveal, seasonal themes, and pet animations toggle', async ({ page }) => {
  const c10 = CAMPAIGNS.find(c => c.number === 10)!;
  const multiDenLevel = c10.levels.find(l => l.id === 'level-904')!;
  const shapeLevel = c10.levels.find(l => l.id === 'level-911')!;

  await page.goto('./');
  // Seasonal default active & pet animations enabled by default
  await expect(page.locator('[data-pet-animated="true"]').first()).toBeVisible();
  await expect(page.getByTestId('seasonal-overlay')).toBeVisible();

  // Settings: verify Christmas & Winter themes selectable, and Pet Animations toggle disables animations
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: /Christmas/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Winter Frost/ })).toBeVisible();
  await page.getByRole('button', { name: /Winter Frost/ }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('meowdoku_settings_v1')!).theme)).toBe('winter');

  await page.getByTestId('toggle-pet-animations').uncheck();
  await page.getByRole('button', { name: 'Close Settings', exact: true }).click();
  await expect(page.locator('[data-pet-animated="true"]')).toHaveCount(0);
  await expect(page.getByTestId('seasonal-overlay')).toHaveCount(0);

  // Campaign 10 multi-Twin-Den combo level renders multiple 2x badges
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  const overlay = page.getByRole('dialog', { name: 'Campaign Levels' });
  await overlay.getByRole('tab', { name: 'Campaign 10 (901–1000)' }).click();
  await overlay.getByRole('button', { name: /^Level 904\b/ }).click();
  await expect(page.getByTestId('twin-den-badge')).toHaveCount(multiDenLevel.doubleRegions!.length);

  // Campaign 10 hidden shape level reveals discovered shape upon victory
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  await overlay.getByRole('button', { name: /^Level 911\b/ }).click();
  for (const q of shapeLevel.solution!) {
    await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  }
  const victory = page.getByRole('dialog', { name: 'Victory Celebration' });
  await expect(victory).toBeVisible();
  await expect(page.getByTestId('victory-hidden-shape')).toContainText(shapeLevel.hiddenShape!);
  await victory.getByRole('button', { name: 'Close', exact: true }).click();
});

test('multi-twist header wraps cleanly on narrow phones, modals close on Escape, and SVG pets have unique filters', async ({ page }) => {
  const comboLevel = CAMPAIGN_LEVELS.find(l => l.id === 'level-932')!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(comboLevel, 'campaign'));
  await page.goto('./');

  // Switch to Zen Mode and an SVG animal breed (Shiba)
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: /Zen \(Infinite Lives\)/ }).click();
  await page.getByRole('button', { name: /Derpy Shiba/ }).click();
  // Press Escape to close Settings
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 3 twist badges render cleanly on wrapped Row 2 strip with no horizontal overflow
  await expect(page.getByTestId('header-twist-strip')).toBeVisible();
  await expect(page.getByTestId('header-twist-badge')).toBeVisible();
  await expect(page.getByTestId('header-hard-badge')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Place two cats and verify no duplicate SVG filter IDs exist
  for (const q of comboLevel.solution!.slice(0, 2)) {
    await page.locator(`[data-row="${q.row}"][data-col="${q.col}"]`).click({ button: 'right' });
  }
  const duplicateIds = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('svg filter[id]')].map(el => el.id);
    return ids.length - new Set(ids).size;
  });
  expect(duplicateIds).toBe(0);

  // Verify Escape closes Campaign Levels and Daily Puzzles modals cleanly
  await page.getByRole('button', { name: 'Levels', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Campaign Levels' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Daily', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Daily Puzzles' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('split territory spotlight island badge decrements as X marks cover islands and restores on unmark', async ({ page }) => {
  // Prefer a level with >= 3 islands in one region and no locked anchor cats
  let targetLevel = CAMPAIGN_LEVELS[0];
  let targetReg = -1;
  let targetIslands: number[][] = [];
  for (const minIslands of [3, 2]) {
    for (const lvl of CAMPAIGN_LEVELS) {
      if (lvl.givenCats?.length) continue;
      const doubleSpec = getPuzzleDoubleRegions(lvl);
      const { islandsByRegion } = analyzeTerritoryIslands(
        lvl.regions,
        lvl.size,
        lvl.blockedCells,
        getRegionCount(lvl.size, doubleSpec)
      );
      const regIdx = islandsByRegion.findIndex(isls => isls.length >= minIslands);
      if (regIdx !== -1) {
        targetLevel = lvl;
        targetReg = regIdx;
        targetIslands = [...islandsByRegion[regIdx]].sort((a, b) => a.length - b.length);
        break;
      }
    }
    if (targetReg !== -1) break;
  }
  expect(targetReg).toBeGreaterThanOrEqual(0);
  const initialCount = targetIslands.length;
  const size = targetLevel.size;

  await page.addInitScript(game => localStorage.setItem('meowdoku_saved_session_v2', JSON.stringify(game)), newGame(targetLevel, 'campaign'));
  await page.goto('./');

  const badge = page.getByTestId(`spotlight-chip-islands-${targetReg}`);
  await expect(badge).toHaveText(`×${initialCount}`);

  // Also open spotlight for this territory so we verify the clear-label (×N) updates live
  await page.getByTestId(`spotlight-chip-${targetReg}`).click();
  const clearBtn = page.getByTestId('spotlight-clear');
  await expect(clearBtn).toContainText(`(×${initialCount})`);

  // Cover the smallest island completely with X's (default Mark mode)
  const firstIsland = targetIslands[0];
  for (const idx of firstIsland) {
    const r = Math.floor(idx / size);
    const c = idx % size;
    await page.locator(`[data-row="${r}"][data-col="${c}"]`).click();
  }

  if (initialCount >= 3) {
    await expect(badge).toHaveText(`×${initialCount - 1}`);
    await expect(clearBtn).toContainText(`(×${initialCount - 1})`);
  } else {
    await expect(badge).toHaveCount(0);
    await expect(clearBtn).not.toContainText('(×');
  }

  // Unmark one cell in that island -> badge restores to initialCount
  const unmarkIdx = firstIsland[0];
  await page.locator(`[data-row="${Math.floor(unmarkIdx / size)}"][data-col="${unmarkIdx % size}"]`).click();
  await expect(badge).toHaveText(`×${initialCount}`);
  await expect(clearBtn).toContainText(`(×${initialCount})`);
});
