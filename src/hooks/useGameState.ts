import { useState, useEffect, useRef, useCallback, useMemo, useReducer } from 'react';
import type { GameMode, InputMode, Puzzle, UserSettings, HintResult, TwoPlayerConfig } from '../engine/types';
import { applyAnchorAutoCross, gameReducer, newGame, type CellAction } from '../engine/game';
import { getPuzzleDoubleRegions, getSatisfiedUnits, generateHint } from '../engine/solver';
import { requestPuzzle } from '../engine/generation-client';
import { CAMPAIGN_LEVELS, type CampaignLevel, getTierMilestone, getNextCampaignLevel, type TierMilestone } from '../data/levels';
import { loadSettings, saveSettings, loadStats, saveStats, loadCampaignProgress, saveCampaignProgress,
  loadDailyProgress, saveDailyProgress, loadSavedSession, saveSession, sanitizeSettings, DEFAULT_STATS } from '../utils/storage';
import { dailyStreaks, localDateKey } from '../utils/dates';
import { sound } from '../utils/audio';

export function useGameState() {
  const [settings, setSettings] = useState(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [rawStats, setStats] = useState(loadStats);
  const [campaignProgress, setCampaignProgress] = useState(loadCampaignProgress);
  const [dailyProgress, setDailyProgress] = useState(loadDailyProgress);
  const [restored] = useState(loadSavedSession);
  const [game, dispatch] = useReducer(gameReducer, restored, session => {
    if (!session) return newGame(CAMPAIGN_LEVELS[0], 'campaign', null, settings.autoCross);
    if (session.history.length === 0 && settings.autoCross && session.puzzle.givenCats?.length) {
      const nextCells = applyAnchorAutoCross(session.puzzle, session.cells);
      if (nextCells !== session.cells) return { ...session, cells: nextCells };
    }
    return session;
  });
  const [inputMode, setInputMode] = useState<InputMode>('mark');
  const [markColor, setMarkColor] = useState<'black' | 'red'>(() => {
    try {
      const stored = localStorage.getItem('frankiedoku_mark_color');
      return stored === 'red' ? 'red' : 'black';
    } catch {
      return 'black';
    }
  });
  const handleToggleMarkColor = useCallback(() => {
    setMarkColor(prev => {
      const next = prev === 'black' ? 'red' : 'black';
      try { localStorage.setItem('frankiedoku_mark_color', next); } catch {}
      return next;
    });
  }, []);
  const [activeHint, setActiveHint] = useState<HintResult | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const played = useRef<string | null>(restored?.sessionId ?? null);
  const recordedWin = useRef<string | null>(restored?.isWon ? restored.sessionId : null);
  const currentPuzzle = game.puzzle;
  const currentLevel = CAMPAIGN_LEVELS.find(level => level.id === currentPuzzle.id) ?? CAMPAIGN_LEVELS[0];
  const today = localDateKey();
  const streaks = useMemo(() => dailyStreaks(dailyProgress, today), [dailyProgress, today]);
  const stats = useMemo(() => ({ ...rawStats, ...streaks }), [rawStats, streaks]);

  useEffect(() => { saveSettings(settings); sound.setMuted(!settings.soundEnabled); sound.setVolume(settings.volume);
    sound.setHapticsEnabled(settings.hapticsEnabled);
    document.documentElement.classList.toggle('dark', Boolean(settings.darkMode));
  }, [settings]);
  useEffect(() => { saveStats(stats); }, [stats]);
  useEffect(() => { saveCampaignProgress(campaignProgress); }, [campaignProgress]);
  useEffect(() => { saveDailyProgress(dailyProgress); }, [dailyProgress]);

  // Count attempts when a new session starts, including retries and losses.
  useEffect(() => {
    if (played.current === game.sessionId) return;
    played.current = game.sessionId;
    setStats(prev => ({ ...prev, gamesPlayed: prev.gamesPlayed + 1 }));
  }, [game.sessionId]);

  useEffect(() => {
    if (game.isWon || game.isGameOver || isGenerating) return;
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) dispatch({ type: 'tick' });
    }, 1000);
    return () => clearInterval(interval);
  }, [game.isWon, game.isGameOver, isGenerating]);

  // Persist settled state, and flush the latest state when navigating away.
  const latest = useRef(game);
  latest.current = game;
  useEffect(() => {
    const timer = setTimeout(() => saveSession(game), 150);
    return () => clearTimeout(timer);
  }, [game]);
  useEffect(() => {
    const flush = () => saveSession(latest.current);
    window.addEventListener('pagehide', flush);
    return () => { flush(); window.removeEventListener('pagehide', flush); pending.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!game.isWon || recordedWin.current === game.sessionId) return;
    recordedWin.current = game.sessionId;
    const milestone = game.gameMode === 'campaign' ? getTierMilestone(game.puzzle.id) : null;
    if (milestone?.isFinalCampaignComplete) {
      sound.playCampaignComplete();
      sound.triggerHaptic('heavy');
    } else if (milestone?.isTierComplete) {
      sound.playSetComplete();
      sound.triggerHaptic('medium');
    } else {
      sound.playVictory();
    }
    const size = game.puzzle.size, finishTime = game.timerSeconds;
    setStats(prev => ({ ...prev, gamesWon: prev.gamesWon + 1,
      bestTimesBySize: { ...prev.bestTimesBySize, [size]: Math.min(prev.bestTimesBySize[size] ?? Infinity, finishTime) } }));
    if (game.gameMode === 'campaign') {
      setCampaignProgress(prev => ({ ...prev, [game.puzzle.id]: {
        levelId: game.puzzle.id, completed: true,
        bestTimeSeconds: Math.min(prev[game.puzzle.id]?.bestTimeSeconds ?? Infinity, finishTime),
        stars: Math.max(prev[game.puzzle.id]?.stars ?? 0, game.hearts), completedDate: new Date().toISOString(),
      } }));
    } else if (game.gameMode === 'daily' && game.puzzle.dailyDate) {
      const date = game.puzzle.dailyDate;
      setDailyProgress(prev => ({ ...prev, [date]: { date, completed: true,
        timeSeconds: Math.min(prev[date]?.timeSeconds ?? Infinity, finishTime),
        heartsRemaining: Math.max(prev[date]?.heartsRemaining ?? 0, game.hearts),
      } }));
    }
  }, [game]);

  const startGame = useCallback((puzzle: Puzzle, mode: GameMode, config: TwoPlayerConfig | null = null) => {
    pending.current?.abort(); pending.current = null;
    setIsGenerating(false); setGenerationError(null); setActiveHint(null);
    dispatch({ type: 'start', game: newGame(puzzle, mode, config, settingsRef.current.autoCross) });
  }, []);
  const generate = async (request: { size?: number; date?: string; disjointCount?: number }, mode: GameMode, config: TwoPlayerConfig | null = null) => {
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setIsGenerating(true); setGenerationError(null);
    try {
      const puzzle = await requestPuzzle(request, controller.signal);
      if (!controller.signal.aborted && pending.current === controller) startGame(puzzle, mode, config);
    } catch (error) {
      if (!controller.signal.aborted && pending.current === controller) setGenerationError(error instanceof Error ? error.message : 'Could not create a map');
    } finally {
      if (pending.current === controller) { pending.current = null; setIsGenerating(false); }
    }
  };
  const handleCellAction = (row: number, col: number, action: CellAction) => {
    if (isGenerating || game.isWon || game.isGameOver) return;
    setActiveHint(null);
    dispatch({ type: 'move', row, col, action, inputMode, settings, markColor });
  };
  const previousGame = useRef(game);
  useEffect(() => {
    const previous = previousGame.current; previousGame.current = game;
    if (previous.sessionId !== game.sessionId || previous.history.length >= game.history.length || game.isWon) return;
    const move = game.history[game.history.length - 1];
    if (move?.isMistake) { sound.playHeartLost(); sound.triggerHaptic('heavy'); }
    else if (move?.newState === 'cat') { sound.playMeow(); sound.triggerHaptic('medium'); }
    else { sound.playTap(); sound.triggerHaptic('light'); }
  }, [game]);
  const handleHint = () => {
    if (isGenerating || game.isWon || game.isGameOver) return;
    const hint = generateHint(currentPuzzle, game.cells, settings.theme);
    if (hint) { setActiveHint(hint); dispatch({ type: 'hint', hint }); sound.playHint(); sound.triggerHaptic('medium'); }
  };
  const satisfied = useMemo(() => getSatisfiedUnits(game.cells, currentPuzzle.size, currentPuzzle.regions, getPuzzleDoubleRegions(currentPuzzle)), [game.cells, currentPuzzle]);
  const nextLevel = getNextCampaignLevel(currentPuzzle.id);
  const hasNextLevel = game.gameMode === 'campaign' && Boolean(nextLevel);
  const tierMilestone = useMemo(() => {
    return game.gameMode === 'campaign' ? getTierMilestone(currentPuzzle.id) : null;
  }, [game.gameMode, currentPuzzle.id]);
  return {
    settings, stats, campaignProgress, dailyProgress, ...game, currentPuzzle, currentLevel,
    inputMode, setInputMode, markColor, handleToggleMarkColor, maxHearts: 3, activeHint, isGenerating, generationError,
    tierMilestone,
    satisfiedRows: satisfied.rows, satisfiedCols: satisfied.cols, satisfiedRegions: satisfied.regions,
    remainingCats: Math.max(0, currentPuzzle.size - game.cells.filter(c => c.state === 'cat').length),
    handleCellAction, handleHint,
    handleDismissHint: () => { setActiveHint(null); dispatch({ type: 'dismissHint' }); },
    handleUndo: () => { if (!isGenerating) { setActiveHint(null); dispatch({ type: 'undo' }); } },
    handleRedo: () => { if (!isGenerating) { setActiveHint(null); dispatch({ type: 'redo' }); } },
    handleReset: () => startGame(currentPuzzle, game.gameMode, game.twoPlayerConfig),
    handleSelectCampaignLevel: (level: CampaignLevel) => startGame(level, 'campaign'),
    handleNextLevel: () => { if (hasNextLevel && nextLevel) startGame(nextLevel, 'campaign'); },
    handleSelectDaily: (date: string) => generate({ date }, 'daily'),
    handleStartPattern: (puzzle: Puzzle) => startGame(puzzle, 'freeplay'),
    handleStartFreePlay: (size = 7, disjointCount = 0) => generate({ size, disjointCount }, 'freeplay'),
    handleStartTwoPlayer: (config: TwoPlayerConfig & { gridSize: number }) => generate({ size: config.gridSize }, 'twoplayer', config),
    handleUpdateSettings: (partial: Partial<UserSettings>) => {
      const prev = settingsRef.current;
      const next = sanitizeSettings({ ...prev, ...partial });
      if (partial.autoCross === true && !prev.autoCross) {
        dispatch({ type: 'applyAnchorAutoCross' });
      }
      settingsRef.current = next;
      setSettings(next);
    },
    handleResetProgress: () => {
      setCampaignProgress({}); setDailyProgress({}); setStats({ ...DEFAULT_STATS, bestTimesBySize: {} });
      startGame(CAMPAIGN_LEVELS[0], 'campaign');
    },
    hasNextLevel,
  };
}
