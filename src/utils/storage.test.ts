import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { localDateKey, dailyStreaks, offsetDate, getSeasonalDefaultTheme } from './dates';
import { loadSettings, loadCampaignProgress, loadDailyProgress, loadStats, loadSavedSession, saveSession, sanitizeSettings, DEFAULT_SETTINGS } from './storage';
import { newGame, gameReducer } from '../engine/game';
import { CAMPAIGN_LEVELS } from '../data/levels';

const data = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key),
} });
beforeEach(() => data.clear());

test('malformed JSON and wrong-shaped settings/progress recover without crashing', () => {
  for (const value of ['{', 'null', '[]', '5', '"bad"']) {
    for (const key of ['settings', 'campaign', 'daily', 'stats']) data.set(`meowdoku_${key}_v1`, value);
    assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
    assert.deepEqual(loadCampaignProgress(), {});
    assert.deepEqual(loadDailyProgress(), {});
    assert.equal(loadStats().gamesPlayed, 0);
  }
  data.set('meowdoku_settings_v1', JSON.stringify({ soundEnabled: 'false', theme: 'bad', volume: 5, autoCross: false, catBreed: 'frankie' }));
  assert.equal(loadSettings().soundEnabled, true);
  assert.equal(loadSettings().volume, 1);
  assert.equal(loadSettings().autoCross, false);
  assert.equal(loadSettings().catBreed, 'frankie');
  assert.equal(loadSettings().theme, getSeasonalDefaultTheme());
  assert.equal(loadSettings().petAnimations, true);

  // Verify seasonal default theme dates (Christmas until Dec 25, Winter from Dec 26 onward)
  assert.equal(getSeasonalDefaultTheme(new Date(2026, 11, 1)), 'christmas');
  assert.equal(getSeasonalDefaultTheme(new Date(2026, 11, 19)), 'christmas');
  assert.equal(getSeasonalDefaultTheme(new Date(2026, 11, 25)), 'christmas');
  assert.equal(getSeasonalDefaultTheme(new Date(2026, 11, 26)), 'winter');
  assert.equal(getSeasonalDefaultTheme(new Date(2027, 0, 15)), 'winter');

  // Auto rollover when themeCustomized is false; explicit selection is preserved
  const dec25 = new Date(2026, 11, 25);
  const dec26 = new Date(2026, 11, 26);
  assert.equal(sanitizeSettings({ theme: 'christmas', themeCustomized: false }, dec25).theme, 'christmas');
  assert.equal(sanitizeSettings({ theme: 'christmas', themeCustomized: false }, dec26).theme, 'winter');
  assert.equal(sanitizeSettings({ theme: 'cozy', themeCustomized: true }, dec26).theme, 'cozy');
  assert.equal(sanitizeSettings({ theme: 'cozy' }, dec25).theme, 'christmas'); // legacy untouched cozy
  assert.equal(sanitizeSettings({ theme: 'ocean' }, dec25).theme, 'ocean'); // legacy custom choice kept
  const corruptCustomized = sanitizeSettings({ theme: 'bad', themeCustomized: true }, dec25);
  assert.equal(corruptCustomized.theme, 'christmas');
  assert.equal(corruptCustomized.themeCustomized, false);

  // petAnimations toggle persists and sanitizes
  data.set('meowdoku_settings_v1', JSON.stringify({ petAnimations: false }));
  assert.equal(loadSettings().petAnimations, false);
  data.set('meowdoku_settings_v1', JSON.stringify({ petAnimations: 'nope' }));
  assert.equal(loadSettings().petAnimations, true);

  // Verify new animals and ocean theme persist and sanitize correctly
  for (const breed of ['frankie_reimagined', 'capybara', 'shiba', 'axolotl', 'frog', 'hamster'] as const) {
    data.set('meowdoku_settings_v1', JSON.stringify({ catBreed: breed }));
    assert.equal(loadSettings().catBreed, breed);
  }
  data.set('meowdoku_settings_v1', JSON.stringify({ theme: 'ocean' }));
  assert.equal(loadSettings().theme, 'ocean');

  // Verify Dark Mode works on any palette and persists correctly
  data.set('meowdoku_settings_v1', JSON.stringify({ theme: 'cozy', themeCustomized: true, darkMode: true }));
  assert.equal(loadSettings().theme, 'cozy');
  assert.equal(loadSettings().darkMode, true);

  data.set('meowdoku_settings_v1', JSON.stringify({ theme: 'pastel', darkMode: true }));
  assert.equal(loadSettings().theme, 'pastel');
  assert.equal(loadSettings().darkMode, true);

  data.set('meowdoku_settings_v1', JSON.stringify({ theme: 'midnight', darkMode: false }));
  assert.equal(loadSettings().theme, 'midnight');
  assert.equal(loadSettings().darkMode, false);

  // Legacy midnight without explicit darkMode defaults to true
  data.set('meowdoku_settings_v1', JSON.stringify({ theme: 'midnight' }));
  assert.equal(loadSettings().darkMode, true);

  // Verify spotlightSize defaults to medium, persists valid sizes, and sanitizes invalid values
  assert.equal(DEFAULT_SETTINGS.spotlightSize, 'medium');
  for (const sz of ['small', 'medium', 'large'] as const) {
    data.set('meowdoku_settings_v1', JSON.stringify({ spotlightSize: sz }));
    assert.equal(loadSettings().spotlightSize, sz);
  }
  data.set('meowdoku_settings_v1', JSON.stringify({ spotlightSize: 'huge' }));
  assert.equal(loadSettings().spotlightSize, 'medium');

  data.set('meowdoku_campaign_v1', JSON.stringify({ 'level-1': null }));
  assert.deepEqual(loadCampaignProgress(), {});
});

test('session restores full puzzle, moves, marks, lives, and time; corrupt cells and histories are rejected', () => {
  let game = newGame(CAMPAIGN_LEVELS[0], 'campaign');
  game = gameReducer(game, { type: 'move', row: 0, col: 1, action: 'cat', inputMode: 'cat', settings: DEFAULT_SETTINGS });
  game = gameReducer(game, { type: 'tick' });
  saveSession(game);
  assert.deepEqual(loadSavedSession(), JSON.parse(JSON.stringify(game)));
  saveSession({ ...game, history: [null as never] });
  assert.equal(loadSavedSession(), null);
  saveSession({ ...game, cells: game.cells.slice(1) });
  assert.equal(loadSavedSession(), null);
  saveSession({ ...game, puzzle: { ...game.puzzle, solution: [] } });
  assert.equal(loadSavedSession(), null);

  // Campaign 9 & 10 twist sessions (pillars, twin_den, multi-den, anchors) restore cleanly and reject tampered locked/blocked states
  for (const id of ['level-803', 'level-804', 'level-806', 'level-904', 'level-1000']) {
    const twistLevel = CAMPAIGN_LEVELS.find(l => l.id === id)!;
    const twistGame = newGame(twistLevel, 'campaign');
    saveSession(twistGame);
    const restoredTwist = loadSavedSession()!;
    assert.ok(restoredTwist, `${id} should restore cleanly`);
    assert.equal(restoredTwist.puzzle.id, id);
    if (twistLevel.blockedCells?.length) {
      const b = twistLevel.blockedCells[0];
      const bad = { ...twistGame, cells: twistGame.cells.map(c => c.row === b.row && c.col === b.col ? { ...c, state: 'empty' as const } : c) };
      saveSession(bad);
      assert.equal(loadSavedSession(), null);
    }
    if (twistLevel.givenCats?.length) {
      const g = twistLevel.givenCats[0];
      const bad = { ...twistGame, cells: twistGame.cells.map(c => c.row === g.row && c.col === g.col ? { ...c, state: 'empty' as const } : c) };
      saveSession(bad);
      assert.equal(loadSavedSession(), null);
    }
  }
});

test('streaks are idempotent, reset after a missed day, and support backfilled dates across month/leap boundaries', () => {
  const entry = (date: string) => ({ date, completed: true, timeSeconds: 1, heartsRemaining: 3 });
  const progress = { '2028-02-28': entry('2028-02-28'), '2028-02-29': entry('2028-02-29'), '2028-03-01': entry('2028-03-01') };
  assert.deepEqual(dailyStreaks(progress, '2028-03-01'), { currentDailyStreak: 3, maxDailyStreak: 3 });
  assert.deepEqual(dailyStreaks(progress, '2028-03-02'), { currentDailyStreak: 3, maxDailyStreak: 3 });
  assert.deepEqual(dailyStreaks(progress, '2028-03-03'), { currentDailyStreak: 0, maxDailyStreak: 3 });
  assert.deepEqual(dailyStreaks({ ...progress, '2028-03-01': entry('2028-03-01') }, '2028-03-01'), dailyStreaks(progress, '2028-03-01'));
  assert.equal(offsetDate('2028-03-01', -1), '2028-02-29');
  const date = new Date(2026, 8, 5, 23, 59);
  assert.equal(localDateKey(date), '2026-09-05');
});
