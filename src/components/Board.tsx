import React, { useRef, useEffect, useState, useMemo } from 'react';
import { BoardCell, CatBreed, HintInvolvedCell, HintResult, InputMode, Puzzle, SpotlightSize, ThemePalette } from '../engine/types';
import { CatIcon } from './CatIcon';
import { Sparkles, Eye, X, Lock } from 'lucide-react';
import { getPuzzleDoubleRegions, getRegionCount, isDoubleRegion, normalizeDoubleRegions } from '../engine/solver';
import {
  REGION_PALETTES,
  REGION_COLOR_NAMES,
  getTerritoryPatternImage,
  selectTexturedRegions,
  analyzeTerritoryIslands,
  countUncoveredTerritoryIslands,
} from '../engine/palettes';
import { recordBoardPrimaryPointerDown } from '../utils/interactionGuard';

interface BoardProps {
  puzzle: Puzzle;
  cells: BoardCell[];
  inputMode: InputMode;
  catBreed: CatBreed;
  theme: ThemePalette;
  dimCompleted: boolean;
  highlightConflicts: boolean;
  satisfiedRows: Set<number>;
  satisfiedCols: Set<number>;
  satisfiedRegions: Set<number>;
  onCellAction: (row: number, col: number, actionType: 'tap' | 'doubleTap' | 'cat' | 'mark' | 'drag') => void;
  disabled?: boolean;
  playerBreeds?: Record<1 | 2, CatBreed>;
  activeHint?: HintResult | null;
  gridLineColor?: 'black' | 'white';
  territoryPatterns?: boolean;
  spotlightSize?: SpotlightSize;
  petAnimations?: boolean;
}

export const Board: React.FC<BoardProps> = ({
  puzzle,
  cells,
  inputMode,
  catBreed,
  theme,
  dimCompleted,
  highlightConflicts,
  satisfiedRows,
  satisfiedCols,
  satisfiedRegions,
  onCellAction,
  disabled = false,
  playerBreeds,
  activeHint = null,
  gridLineColor = 'black',
  territoryPatterns = true,
  spotlightSize = 'medium',
  petAnimations = true,
}) => {
  const SPOTLIGHT_PRESETS: Record<SpotlightSize, { chip: string; badge: string; boardOffsetPx: number }> = {
    small: { chip: 'h-7 min-w-[28px] px-1 rounded-lg', badge: 'text-[9px] px-0.5', boardOffsetPx: 272 },
    medium: { chip: 'h-9 min-w-[36px] px-1.5 rounded-xl', badge: 'text-[11px] px-1', boardOffsetPx: 286 },
    large: { chip: 'h-11 min-w-[44px] px-1.5 rounded-xl', badge: 'text-xs px-1', boardOffsetPx: 306 },
  };
  const spotlightPreset = SPOTLIGHT_PRESETS[spotlightSize] ?? SPOTLIGHT_PRESETS.medium;
  const boardRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const lineColor = gridLineColor === 'white' ? '#ffffff' : '#000000';
  const size = puzzle.size;
  const doubleSpec = getPuzzleDoubleRegions(puzzle);
  const doubleList = useMemo(() => normalizeDoubleRegions(doubleSpec), [puzzle.doubleRegion, puzzle.doubleRegions]);
  const regionCount = getRegionCount(size, doubleSpec);
  const palette = REGION_PALETTES[theme] || REGION_PALETTES.cozy;
  const colorNames = REGION_COLOR_NAMES[theme] || REGION_COLOR_NAMES.cozy;
  const texturedRegions = useMemo(() => selectTexturedRegions(palette.slice(0, regionCount)), [palette, regionCount]);
  const isLargeGrid = size >= 9;
  const regionBorderWidth = isLargeGrid ? '2px' : '2.75px';

  const [spotlightRegion, setSpotlightRegion] = useState<number | null>(null);

  const blockedSet = useMemo(
    () => new Set((puzzle.blockedCells ?? []).map((b) => b.row * size + b.col)),
    [puzzle.blockedCells, size]
  );

  const { islandCounts, cellCounts, islandsByRegion } = useMemo(
    () => analyzeTerritoryIslands(puzzle.regions, size, puzzle.blockedCells, regionCount),
    [puzzle.regions, size, puzzle.blockedCells, regionCount]
  );

  const remainingIslandCounts = useMemo(
    () => countUncoveredTerritoryIslands(islandsByRegion, cells),
    [islandsByRegion, cells]
  );

  const regionCatsCount = useMemo(() => {
    const counts = new Array<number>(regionCount).fill(0);
    for (const c of cells) {
      if (c.state === 'cat' && c.region >= 0 && c.region < regionCount) counts[c.region]++;
    }
    return counts;
  }, [cells, regionCount]);

  const twinDenAnchorKeys = useMemo(() => {
    const keys = new Set<string>();
    if (doubleList.length === 0) return keys;
    const found = new Set<number>();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (blockedSet.has(r * size + c)) continue;
        const reg = puzzle.regions[r][c];
        if (!found.has(reg) && doubleList.includes(reg)) {
          found.add(reg);
          keys.add(`${r},${c}`);
          if (found.size === doubleList.length) return keys;
        }
      }
    }
    return keys;
  }, [puzzle.regions, size, blockedSet, doubleList]);

  const involvedMap = useMemo(() => {
    const map = new Map<string, HintInvolvedCell>();
    if (activeHint?.involvedCells) {
      for (const inv of activeHint.involvedCells) {
        map.set(`${inv.row},${inv.col}`, inv);
      }
    }
    return map;
  }, [activeHint]);

  const isDragging = useRef(false);
  const activePointer = useRef<number | null>(null);
  const dragStartCellRef = useRef<{ row: number; col: number } | null>(null);
  const lastHoveredCellRef = useRef<{ row: number; col: number } | null>(null);
  const lastTappedRef = useRef<{
    row: number;
    col: number;
    time: number;
    wasEmpty: boolean;
    wasCat: boolean;
    justPlacedCat?: boolean;
  } | null>(null);

  useEffect(() => {
    setSpotlightRegion(null);
  }, [puzzle]);

  useEffect(() => {
    lastTappedRef.current = null;
    isDragging.current = false;
    dragStartCellRef.current = null;
    lastHoveredCellRef.current = null;
  }, [puzzle, inputMode]);

  const handlePointerDown = (row: number, col: number, e: React.PointerEvent) => {
    if (disabled) return;
    const targetCell = cells[row * size + col];
    if (targetCell?.isBlocked) return;
    // Alt-click or middle-click toggles territory spotlight for quick inspection
    if (e.altKey || e.button === 1) {
      e.preventDefault();
      const targetReg = puzzle.regions[row][col];
      setSpotlightRegion((prev) => (prev === targetReg ? null : targetReg));
      return;
    }
    if (targetCell?.isLocked) return;
    // Secondary click (right click) = always toggle Cat
    if (e.button === 2) {
      e.preventDefault();
      onCellAction(row, col, 'cat');
      return;
    }
    if (!e.isPrimary || e.button !== 0) return;
    try {
      boardRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* Synthetic or already cancelled pointer. */
    }

    const now = Date.now();
    recordBoardPrimaryPointerDown(now);

    activePointer.current = e.pointerId;
    isDragging.current = true;
    dragStartCellRef.current = { row, col };
    lastHoveredCellRef.current = { row, col };

    const cellState = cells[row * size + col]?.state;
    const last = lastTappedRef.current;

    // Ignore accidental bounce taps (under 320ms) on the same cell right after placing a cat
    if (last && last.justPlacedCat && last.row === row && last.col === col && now - last.time < 320) {
      return;
    }

    // Detect double-tap timing (under 320ms on same empty cell to place a cat)
    if (last && last.wasEmpty && last.row === row && last.col === col && now - last.time < 320) {
      lastTappedRef.current = {
        row,
        col,
        time: now,
        wasEmpty: false,
        wasCat: true,
        justPlacedCat: true,
      };
      if (inputMode === 'mark') {
        onCellAction(row, col, 'doubleTap');
      }
      return;
    }

    lastTappedRef.current = {
      row,
      col,
      time: now,
      wasEmpty: cellState === 'empty',
      wasCat: cellState === 'cat',
      justPlacedCat: inputMode === 'cat' && cellState !== 'cat',
    };
    onCellAction(row, col, 'tap');
  };

  const handlePointerEnter = (row: number, col: number) => {
    if (disabled || !isDragging.current || inputMode !== 'mark') return;
    const targetCell = cells[row * size + col];
    if (targetCell?.isBlocked || targetCell?.isLocked) return;
    // Never trigger drag on the cell where pointerdown initiated the gesture
    if (dragStartCellRef.current && dragStartCellRef.current.row === row && dragStartCellRef.current.col === col) {
      return;
    }
    // Never re-trigger repeatedly on the cell we are already hovering over
    if (lastHoveredCellRef.current && lastHoveredCellRef.current.row === row && lastHoveredCellRef.current.col === col) {
      return;
    }

    lastHoveredCellRef.current = { row, col };
    onCellAction(row, col, 'drag');
  };

  const moveAt = (x: number, y: number) => {
    if (disabled || !isDragging.current) return;
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect || x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom) return;
    const col = Math.floor(((x - rect.left) * size) / rect.width);
    const row = Math.floor(((y - rect.top) * size) / rect.height);
    const from = lastHoveredCellRef.current ?? { row, col };
    const steps = Math.max(Math.abs(row - from.row), Math.abs(col - from.col), 1);
    for (let i = 1; i <= steps; i++) {
      handlePointerEnter(
        Math.round(from.row + ((row - from.row) * i) / steps),
        Math.round(from.col + ((col - from.col) * i) / steps)
      );
    }
    if (row !== dragStartCellRef.current?.row || col !== dragStartCellRef.current?.col) {
      lastTappedRef.current = null;
    }
  };
  const moveRef = useRef(moveAt);
  moveRef.current = moveAt;
  useEffect(() => {
    const board = boardRef.current;
    // Safari can retain touch capture on a child. A non-passive native listener
    // keeps the gesture on the board and uses geometry, independent of SVG hit targets.
    const move = (event: TouchEvent) => {
      if (!isDragging.current || event.touches.length !== 1) return;
      if (event.cancelable) event.preventDefault();
      moveRef.current(event.touches[0].clientX, event.touches[0].clientY);
    };
    board?.addEventListener('touchmove', move, { passive: false });
    return () => board?.removeEventListener('touchmove', move);
  }, []);

  useEffect(() => {
    const handlePointerUp = (event: Event) => {
      if (event instanceof PointerEvent && activePointer.current !== null && event.pointerId !== activePointer.current) {
        return;
      }
      activePointer.current = null;
      if (event.type === 'pointercancel' || event.type === 'blur') lastTappedRef.current = null;
      if (isDragging.current && lastTappedRef.current) {
        const now = Date.now();
        lastTappedRef.current.time = now;
        recordBoardPrimaryPointerDown(now);
      }
      isDragging.current = false;
      dragStartCellRef.current = null;
      lastHoveredCellRef.current = null;
    };
    const handleGlobalPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-testid="game-board"]')) {
        lastTappedRef.current = null;
      }
    };
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('pointerdown', handleGlobalPointerDown);
    window.addEventListener('blur', handlePointerUp);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('pointerdown', handleGlobalPointerDown);
      window.removeEventListener('blur', handlePointerUp);
    };
  }, []);

  return (
    <div className="w-full flex flex-col items-center gap-1.5 shrink-0">
      <div
        ref={boardRef}
        data-testid="game-board"
        className="relative w-full aspect-square mx-auto touch-none select-none rounded-2xl sm:rounded-3xl p-1 sm:p-2.5 shadow-xl bg-white/80 dark:bg-cozy-darkCard/80 backdrop-blur-md border border-amber-900/10 dark:border-white/10 transition-all duration-300 shrink-0"
        style={{
          maxWidth: `min(calc(100vw - 8px), 520px, calc(100dvh - ${spotlightPreset.boardOffsetPx}px))`,
          maxHeight: `min(calc(100vw - 8px), 520px, calc(100dvh - ${spotlightPreset.boardOffsetPx}px))`,
        }}
        onContextMenu={(e) => e.preventDefault()}
        aria-busy={disabled}
        onPointerMove={(e) => {
          if (e.isPrimary) moveAt(e.clientX, e.clientY);
        }}
      >
        <div
          ref={gridRef}
          className="w-full h-full grid rounded-xl sm:rounded-2xl overflow-hidden shadow-inner border-2 border-black dark:border-black"
          style={{
            borderColor: lineColor,
            touchAction: 'none',
            gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${size}, minmax(0, 1fr))`,
          }}
        >
          {cells.map((cell) => {
            const reg = cell.region;
            const isBlocked = Boolean(cell.isBlocked);
            const isLocked = Boolean(cell.isLocked);
            const isDoubleDen = !isBlocked && isDoubleRegion(reg, doubleSpec);
            const isTwinAnchor = twinDenAnchorKeys.has(`${cell.row},${cell.col}`);
            const bgCol = palette[reg % palette.length];
            const patternImage = !isBlocked && territoryPatterns && texturedRegions.has(reg) ? getTerritoryPatternImage(reg) : undefined;
            const isDisjointTerritory = !isBlocked && (islandCounts[reg] ?? 1) > 1;
            const isSpotlightTarget = !isBlocked && spotlightRegion === reg;
            const isSpotlightDimmed = spotlightRegion !== null && (isBlocked || spotlightRegion !== reg);

            const isPrimaryHint = Boolean(activeHint && activeHint.row === cell.row && activeHint.col === cell.col);
            const involved = involvedMap.get(`${cell.row},${cell.col}`);
            const isConflictInvolved = involved?.reason === 'conflict';

            // Faded previews
            const showFadedCat =
              !isBlocked &&
              cell.state === 'empty' &&
              ((isPrimaryHint && activeHint?.type === 'placement') || involved?.fadedState === 'cat');
            const isPrimaryElimination = isPrimaryHint && activeHint?.type === 'elimination';
            const showFadedMark =
              !isBlocked &&
              cell.state === 'empty' &&
              !showFadedCat &&
              (isPrimaryElimination || involved?.fadedState === 'mark');

            // Compute border thickness based on whether neighbor has different region or pillar boundary
            const hasTopBorder =
              cell.row > 0 &&
              (isBlocked !== blockedSet.has((cell.row - 1) * size + cell.col) ||
                (!isBlocked && puzzle.regions[cell.row - 1][cell.col] !== reg));
            const hasBottomBorder =
              cell.row < size - 1 &&
              (isBlocked !== blockedSet.has((cell.row + 1) * size + cell.col) ||
                (!isBlocked && puzzle.regions[cell.row + 1][cell.col] !== reg));
            const hasLeftBorder =
              cell.col > 0 &&
              (isBlocked !== blockedSet.has(cell.row * size + (cell.col - 1)) ||
                (!isBlocked && puzzle.regions[cell.row][cell.col - 1] !== reg));
            const hasRightBorder =
              cell.col < size - 1 &&
              (isBlocked !== blockedSet.has(cell.row * size + (cell.col + 1)) ||
                (!isBlocked && puzzle.regions[cell.row][cell.col + 1] !== reg));

            // Directional inner contour shadows along territory boundaries so regions read as sculpted puzzle pieces.
            // Disjointed territories get a stronger inner double-contour rim along their island edges.
            const insetShadows: string[] = [];
            if (!isBlocked) {
              const rimColor = isDisjointTerritory
                ? 'rgba(255, 255, 255, 0.55)'
                : 'rgba(255, 255, 255, 0.34)';
              const rimShade = isDisjointTerritory
                ? 'rgba(0, 0, 0, 0.28)'
                : 'rgba(0, 0, 0, 0.18)';
              const rimPx = isDisjointTerritory ? '1.5px' : '1px';
              if (hasTopBorder) insetShadows.push(`inset 0 ${rimPx} 0 0 ${rimColor}`);
              if (hasLeftBorder) insetShadows.push(`inset ${rimPx} 0 0 0 ${rimColor}`);
              if (hasBottomBorder) insetShadows.push(`inset 0 -${rimPx} 0 0 ${rimShade}`);
              if (hasRightBorder) insetShadows.push(`inset -${rimPx} 0 0 0 ${rimShade}`);
              if (isDoubleDen && !isSpotlightTarget) {
                insetShadows.push('inset 0 0 0 1.5px rgba(251, 191, 36, 0.72)');
              }
              if (isSpotlightTarget) {
                insetShadows.push('inset 0 0 0 2px rgba(255, 255, 255, 0.92)');
              }
            } else {
              insetShadows.push(
                'inset 0 0 0 1.5px rgba(248, 250, 252, 0.35)',
                'inset 0 2px 5px rgba(0, 0, 0, 0.55)'
              );
            }

            // Unit satisfaction dimming
            const isSatisfiedUnit =
              !isBlocked &&
              dimCompleted &&
              cell.state === 'empty' &&
              (satisfiedRows.has(cell.row) || satisfiedCols.has(cell.col) || satisfiedRegions.has(reg));

            return (
              <button
                key={`${cell.row}-${cell.col}`}
                type="button"
                aria-label={
                  isBlocked
                    ? `Row ${cell.row + 1}, Col ${cell.col + 1}, Blocked pillar`
                    : `Row ${cell.row + 1}, Col ${cell.col + 1}, Territory ${colorNames[reg % colorNames.length]}${isDoubleDen ? ' (2x Twin Den)' : ''}, ${isLocked ? 'locked anchor cat' : cell.state}${cell.state === 'mark' && cell.markColor ? ` (${cell.markColor})` : ''}`
                }
                disabled={disabled || isBlocked}
                data-cell="true"
                data-row={cell.row}
                data-col={cell.col}
                data-region={reg}
                data-state={cell.state}
                data-blocked={isBlocked ? 'true' : undefined}
                data-locked={isLocked ? 'true' : undefined}
                data-double-den={isDoubleDen ? 'true' : undefined}
                data-mark-color={cell.markColor ?? 'black'}
                data-player={cell.player}
                data-spotlight={
                  spotlightRegion === null ? undefined : isSpotlightTarget ? 'active' : 'dimmed'
                }
                onClick={(e) => {
                  if (e.detail === 0 && !isBlocked && !isLocked) onCellAction(cell.row, cell.col, 'tap');
                }}
                onPointerDown={(e) => handlePointerDown(cell.row, cell.col, e)}
                onPointerEnter={() => handlePointerEnter(cell.row, cell.col)}
                className={`relative flex items-center justify-center transition-all duration-150 focus-visible:ring-4 focus-visible:ring-blue-600 focus-visible:z-20 outline-none select-none ${
                  isBlocked ? 'cursor-not-allowed' : ''
                } ${
                  cell.hasConflict && highlightConflicts
                    ? 'bg-rose-400/80 animate-shake ring-2 ring-rose-500 z-10'
                    : ''
                } ${
                  isPrimaryHint
                    ? 'z-20 rounded-lg'
                    : involved?.highlight
                    ? isConflictInvolved
                      ? 'ring-2 ring-rose-500 bg-rose-400/30 z-10 rounded-lg'
                      : 'ring-2 ring-amber-400/90 bg-amber-400/20 z-10 rounded-lg'
                    : isSpotlightTarget
                    ? 'z-10 brightness-105'
                    : ''
                } ${
                  isSpotlightDimmed
                    ? 'opacity-25 saturate-50'
                    : isSatisfiedUnit && !isPrimaryHint && !involved && !isSpotlightTarget
                    ? 'opacity-40 grayscale-[25%]'
                    : 'opacity-100'
                }`}
                style={{
                  touchAction: 'none',
                  backgroundColor: isBlocked
                    ? '#334155'
                    : cell.hasConflict && highlightConflicts
                    ? undefined
                    : bgCol,
                  backgroundImage: isBlocked
                    ? 'repeating-linear-gradient(135deg, rgba(15,23,42,0.45) 0 3px, rgba(241,245,249,0.14) 3px 6px)'
                    : cell.hasConflict && highlightConflicts
                    ? undefined
                    : patternImage,
                  backgroundRepeat: 'repeat',
                  boxShadow: insetShadows.length > 0 ? insetShadows.join(', ') : undefined,
                  borderTopWidth: hasTopBorder ? regionBorderWidth : '0.5px',
                  borderBottomWidth: hasBottomBorder ? regionBorderWidth : '0.5px',
                  borderLeftWidth: hasLeftBorder ? regionBorderWidth : '0.5px',
                  borderRightWidth: hasRightBorder ? regionBorderWidth : '0.5px',
                  borderTopColor: lineColor,
                  borderBottomColor: lineColor,
                  borderLeftColor: lineColor,
                  borderRightColor: lineColor,
                }}
              >
                {(isPrimaryHint || involved?.highlight) && <span aria-hidden="true" data-testid="hint-cell-outline" className="hint-cell-outline absolute inset-0 pointer-events-none z-30 rounded-sm" />}
                {/* Blocked Stone Pillar Tile (Greek Ionic Column) */}
                {isBlocked && (
                  <div className="w-[86%] h-[86%] flex items-center justify-center pointer-events-none select-none">
                    <svg
                      data-testid="pillar-icon"
                      viewBox="0 0 32 32"
                      className="w-full h-full drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
                      aria-hidden="true"
                    >
                      {/* Top abacus cap */}
                      <rect x="4.5" y="2.5" width="23" height="3.2" rx="1" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.4" />
                      {/* Capital neck / echinus */}
                      <rect x="9" y="5.7" width="14" height="4.8" fill="#e2e8f0" stroke="#0f172a" strokeWidth="1.3" />
                      {/* Left Ionic volute scroll */}
                      <circle cx="7.5" cy="8.5" r="3.6" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.4" />
                      <path d="M9.4 8.3 A1.9 1.9 0 1 0 6.8 10.2" fill="none" stroke="#334155" strokeWidth="1.25" strokeLinecap="round" />
                      <circle cx="7.5" cy="8.5" r="0.85" fill="#0f172a" />
                      {/* Right Ionic volute scroll */}
                      <circle cx="24.5" cy="8.5" r="3.6" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.4" />
                      <path d="M22.6 8.3 A1.9 1.9 0 1 1 25.2 10.2" fill="none" stroke="#334155" strokeWidth="1.25" strokeLinecap="round" />
                      <circle cx="24.5" cy="8.5" r="0.85" fill="#0f172a" />
                      {/* Fluted column shaft */}
                      <rect x="10.2" y="10.5" width="11.6" height="14.2" fill="#f8fafc" stroke="#0f172a" strokeWidth="1.4" />
                      <path d="M13 12.2 V23 M16 12.2 V23 M19 12.2 V23" stroke="#475569" strokeWidth="1.3" strokeLinecap="round" />
                      {/* Stepped Greek base (torus + plinth) */}
                      <rect x="7.5" y="24.5" width="17" height="2.4" rx="0.8" fill="#e2e8f0" stroke="#0f172a" strokeWidth="1.3" />
                      <rect x="4.5" y="26.9" width="23" height="2.8" rx="0.9" fill="#cbd5e1" stroke="#0f172a" strokeWidth="1.4" />
                    </svg>
                  </div>
                )}

                {/* Twin Den 2x Indicator on top-leftmost cell of each double territory */}
                {isTwinAnchor && (
                  <span
                    data-testid="twin-den-badge"
                    data-twin-den-region={reg}
                    aria-hidden="true"
                    className={`absolute top-0.5 left-0.5 z-20 rounded bg-amber-950/85 text-amber-300 border border-amber-400/70 font-extrabold leading-none pointer-events-none ${
                      isLargeGrid ? 'text-[8px] px-0.5 py-[1px]' : 'text-[9px] px-1 py-[1px]'
                    }`}
                  >
                    2×
                  </span>
                )}

                {/* Placed Cat Sprite */}
                {!isBlocked && cell.state === 'cat' && (
                  <div
                    className={`${isLargeGrid ? 'w-[90%] h-[90%]' : 'w-[84%] h-[84%]'} animate-pop-in flex items-center justify-center drop-shadow-md ${
                      isLocked ? 'ring-2 ring-amber-300/90 rounded-full bg-amber-200/20' : ''
                    }`}
                  >
                    <CatIcon
                      breed={cell.player && playerBreeds ? playerBreeds[cell.player] : catBreed}
                      hasConflict={Boolean((cell.hasConflict && highlightConflicts) || isConflictInvolved)}
                      expression={cell.hasConflict || isConflictInvolved ? 'shocked' : 'happy'}
                      animate={petAnimations}
                      animationSeed={cell.row * size + cell.col}
                    />
                    {isLocked && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0.5 right-0.5 p-0.5 rounded-full bg-amber-950/85 text-amber-300 border border-amber-400/80 shadow-xs"
                      >
                        <Lock className={isLargeGrid ? 'w-2 h-2' : 'w-2.5 h-2.5'} />
                      </span>
                    )}
                  </div>
                )}

                {/* Faded Ghost Cat (Hint preview) */}
                {showFadedCat && (
                  <div
                    className={`${isLargeGrid ? 'w-[90%] h-[90%]' : 'w-[84%] h-[84%]'} flex items-center justify-center opacity-50 scale-90 pointer-events-none animate-pulse drop-shadow-sm`}
                  >
                    <CatIcon
                      breed={cell.player && playerBreeds ? playerBreeds[cell.player] : catBreed}
                      hasConflict={false}
                      expression="happy"
                    />
                  </div>
                )}

                {/* 'X' Elimination Mark (Normal or Mistake) with Crisp White Outline */}
                {!isBlocked && cell.state === 'mark' && (
                  <div className="w-[90%] h-[90%] flex items-center justify-center animate-bounce-small pointer-events-none select-none">
                    <svg
                      viewBox="0 0 24 24"
                      className="w-full h-full drop-shadow-sm"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      {/* High-contrast crisp white outline/backdrop stroke */}
                      <line x1="18" y1="6" x2="6" y2="18" stroke="#ffffff" strokeWidth="5.5" />
                      <line x1="6" y1="6" x2="18" y2="18" stroke="#ffffff" strokeWidth="5.5" />
                      {/* Inner stroke: Vibrant Red if mistake or red mark, Dark Slate if normal black mark */}
                      <line
                        x1="18"
                        y1="6"
                        x2="6"
                        y2="18"
                        stroke={cell.isMistake || cell.markColor === 'red' ? '#ef4444' : '#0f172a'}
                        strokeWidth="3.2"
                      />
                      <line
                        x1="6"
                        y1="6"
                        x2="18"
                        y2="18"
                        stroke={cell.isMistake || cell.markColor === 'red' ? '#ef4444' : '#0f172a'}
                        strokeWidth="3.2"
                      />
                    </svg>
                  </div>
                )}

                {/* High-contrast red target + X preview for elimination hints */}
                {showFadedMark &&
                  (isPrimaryElimination ? (
                    <div className="w-[90%] h-[90%] flex items-center justify-center pointer-events-none select-none">
                      <svg
                        data-testid="hint-proposed-x"
                        data-hint-role="primary"
                        viewBox="0 0 32 32"
                        className="w-full h-full drop-shadow-md"
                        aria-hidden="true"
                      >
                        {/* Translucent white bullseye disc & halo so red stays sharp even on red territories */}
                        <circle cx="16" cy="16" r="10.5" fill="#ffffff" fillOpacity="0.86" />
                        <circle cx="16" cy="16" r="10.5" fill="none" stroke="#ffffff" strokeWidth="4.6" />
                        <path d="M16 1.8 V6.2 M16 25.8 V30.2 M1.8 16 H6.2 M25.8 16 H30.2" stroke="#ffffff" strokeWidth="4.6" strokeLinecap="round" />
                        {/* Red target ring and 4 cardinal crosshair ticks */}
                        <circle data-testid="hint-target-ring" cx="16" cy="16" r="10.5" fill="none" stroke="#dc2626" strokeWidth="2.4" />
                        <path d="M16 2.2 V6.2 M16 25.8 V29.8 M2.2 16 H6.2 M25.8 16 H29.8" stroke="#dc2626" strokeWidth="2.4" strokeLinecap="round" />
                        {/* Bold red X centered inside the target */}
                        <path data-testid="hint-proposed-x-mark" d="M11 11 L21 21 M21 11 L11 21" stroke="#dc2626" strokeWidth="3.4" strokeLinecap="round" />
                      </svg>
                    </div>
                  ) : (
                    <div className="w-[82%] h-[82%] flex items-center justify-center opacity-80 pointer-events-none select-none">
                      <svg
                        data-testid="hint-proposed-x"
                        data-hint-role="secondary"
                        viewBox="0 0 32 32"
                        className="w-full h-full drop-shadow-sm"
                        aria-hidden="true"
                      >
                        <circle cx="16" cy="16" r="10.5" fill="#ffffff" fillOpacity="0.72" />
                        <circle cx="16" cy="16" r="10.5" fill="none" stroke="#ffffff" strokeWidth="3.8" />
                        <circle data-testid="hint-target-ring" cx="16" cy="16" r="10.5" fill="none" stroke="#ef4444" strokeWidth="2" strokeDasharray="4 2.5" />
                        <path data-testid="hint-proposed-x-mark" d="M11.5 11.5 L20.5 20.5 M20.5 11.5 L11.5 20.5" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" />
                      </svg>
                    </div>
                  ))}

                {/* Hint Sparkle Indicator on primary placement hinted cell */}
                {isPrimaryHint && activeHint?.type !== 'elimination' && (
                  <div
                    className={`absolute ${isLargeGrid ? 'top-0.5 right-0.5' : 'top-1 right-1'} text-amber-500 animate-bounce`}
                  >
                    <Sparkles className={`${isLargeGrid ? 'w-2.5 h-2.5 sm:w-3.5 sm:h-3.5' : 'w-3.5 h-3.5'} fill-amber-400`} />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Territory Spotlight Bar: tap any territory swatch to isolate all of its squares & disjointed islands */}
      <div
        data-testid="territory-spotlight-bar"
        data-spotlight-size={spotlightSize}
        className="w-full max-w-[520px] px-2.5 py-1.5 rounded-2xl bg-white/75 dark:bg-cozy-darkCard/75 backdrop-blur-sm border border-amber-900/10 dark:border-white/10 shadow-xs flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1 text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
          <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          <span className="hidden sm:inline">Spotlight:</span>
        </div>

        <div
          role="toolbar"
          aria-label="Territory Spotlight"
          className="flex flex-wrap items-center justify-center gap-1.5 flex-1 min-w-0 py-0.5"
        >
          {Array.from({ length: regionCount }, (_, reg) => {
            const bgCol = palette[reg % palette.length];
            const patternImg = territoryPatterns && texturedRegions.has(reg) ? getTerritoryPatternImage(reg) : undefined;
            const name = colorNames[reg % colorNames.length];
            const totalIslands = islandCounts[reg] ?? 1;
            const remainingIslands = remainingIslandCounts[reg] ?? totalIslands;
            const squares = cellCounts[reg] ?? 0;
            const isDoubleDen = isDoubleRegion(reg, doubleSpec);
            const placedInReg = regionCatsCount[reg] ?? 0;
            const isSatisfied = satisfiedRegions.has(reg);
            const isActive = spotlightRegion === reg;
            const islandAriaSuffix =
              totalIslands > 1
                ? remainingIslands === totalIslands
                  ? `, ${totalIslands} islands`
                  : `, ${remainingIslands} of ${totalIslands} islands open`
                : '';
            const islandTitleSuffix =
              totalIslands > 1
                ? remainingIslands === totalIslands
                  ? ` across ${totalIslands} split islands`
                  : ` (${remainingIslands} of ${totalIslands} split islands open)`
                : '';

            return (
              <button
                key={reg}
                type="button"
                data-testid={`spotlight-chip-${reg}`}
                aria-pressed={isActive}
                aria-label={`Spotlight Territory ${name} (${squares} squares${isDoubleDen ? ', needs 2 cats' : ''}${islandAriaSuffix})`}
                title={`Territory ${name}: ${squares} squares${isDoubleDen ? ' (Twin Den: needs 2 cats)' : ''}${islandTitleSuffix} — tap to spotlight`}
                onClick={() => setSpotlightRegion((prev) => (prev === reg ? null : reg))}
                className={`relative ${spotlightPreset.chip} border-2 transition-all flex items-center justify-center gap-0.5 shrink-0 touch-manipulation ${
                  isActive
                    ? 'ring-2 ring-amber-500 dark:ring-amber-400 border-white scale-110 z-10 shadow-sm'
                    : isDoubleDen
                    ? 'border-amber-300 ring-1 ring-amber-400/70 hover:scale-105'
                    : 'border-black/30 dark:border-white/30 hover:scale-105'
                } ${isSatisfied && !isActive ? 'opacity-55' : 'opacity-100'}`}
                style={{
                  backgroundColor: bgCol,
                  backgroundImage: patternImg,
                  backgroundRepeat: 'repeat',
                }}
              >
                {isDoubleDen && !isSatisfied && (
                  <span
                    data-testid={`spotlight-chip-double-${reg}`}
                    className={`${spotlightPreset.badge} rounded bg-amber-950/85 text-amber-300 font-extrabold leading-tight`}
                  >
                    {placedInReg === 1 ? '1/2' : '2×'}
                  </span>
                )}
                {remainingIslands > 1 && (
                  <span
                    data-testid={`spotlight-chip-islands-${reg}`}
                    className={`${spotlightPreset.badge} rounded bg-black/70 text-white font-extrabold leading-tight tracking-tighter`}
                  >
                    ×{remainingIslands}
                  </span>
                )}
                {isSatisfied && (
                  <span
                    aria-hidden="true"
                    className={`${spotlightPreset.badge} rounded bg-black/70 text-emerald-300 font-extrabold leading-tight`}
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {spotlightRegion !== null ? (
          <button
            type="button"
            data-testid="spotlight-clear"
            onClick={() => setSpotlightRegion(null)}
            aria-label="Clear territory spotlight"
            className="shrink-0 flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 text-[10px] font-bold hover:bg-amber-200 transition-colors"
          >
            <span className="truncate max-w-[72px] sm:max-w-[110px]">
              {colorNames[spotlightRegion % colorNames.length]}
              {(remainingIslandCounts[spotlightRegion] ?? 1) > 1
                ? ` (×${remainingIslandCounts[spotlightRegion]})`
                : ''}
            </span>
            <X className="w-3 h-3 shrink-0" />
          </button>
        ) : (
          <span className="text-[9px] text-slate-400 dark:text-slate-500 font-medium shrink-0 hidden sm:inline">
            Tap swatch to isolate
          </span>
        )}
      </div>
    </div>
  );
};
