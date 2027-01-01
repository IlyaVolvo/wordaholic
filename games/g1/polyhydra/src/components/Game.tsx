import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  boardKnowledgeTally,
  clampBoardCount,
  evaluateGuess,
  formatDate,
  getHydraDailyWords,
  getKeyboardRtl,
  isValidWord,
  isWinningGuessForLanguage,
  loadDictionary,
  loadKeyboard,
  loadWinMessage,
  loadWonTitle,
  loadLostTitle,
  loadWonEyebrow,
  loadLostEyebrow,
  maxGuessesForBoardCount,
  normalizeForLanguage,
  summaryKnownRows,
  typedLetter,
} from '@wordaholic/wordle-core';
import { openHelp } from '@wordaholic/help';
import { howToPlayLabel } from '../../../../../app/help/how-to-play.js';
import { openMarkedWordReport, openMissingWordReport } from '../../../../../app/shell/word-report.js';
import helpTopic from '../../help/topic.js';
import { reportStats } from '@wordaholic/stats';
import { setSessionActive } from '@wordaholic/updates';
import { calendarMonthForSelection, openVariant, selectVariantDate } from '../../../../../app/daily/variantVisit.js';
import { mountHeaderChrome } from '../../../../../app/play/header-chrome.js';
import type { DictionaryEntry, Guess, LanguageConfig, LetterState } from '../types';
import { GameBoard } from './GameBoard';
import { SummaryBoard } from './SummaryBoard';
import { Scoreboard, type ScoreboardCell } from './Scoreboard';
import { Settings } from './Settings';
import { Calendar } from './Calendar';
import { ResultDistribution } from '../../../shared/ResultDistribution';
import {
  GAME_ID,
  getStoredGame,
  hydraMaxGuesses,
  listStoredGames,
  putStoredGame,
  refreshGamesFromIndexedDb,
  STORAGE_IMPORTED_EVENT,
  boardRows,
  collapseBoardGuesses,
  isHydraComplete,
  isHydraWon,
  type StoredHydra,
} from '../storage/platform';
import {
  loadPreferences,
  savePreferences,
  setBoardModePref,
  storedBoardMode,
} from '../utils/preferences';

interface GameProps {
  view?: 'game' | 'statistics';
  onViewChange?: (view: 'game' | 'statistics') => void;
  language: string;
  wordLength: number;
  boardCount: number;
  onLanguageChange: (language: string) => void;
  onWordLengthChange: (wordLength: number) => void;
  onBoardCountChange: (boardCount: number) => void;
  availableLanguages: LanguageConfig[];
}

function toGuesses(words: string[], target: string, language: string): Guess[] {
  return words.map((word) => ({ word, evaluations: evaluateGuess(word, target, language) }));
}

function usedLetterMap(boardGuesses: string[][], language: string): Map<string, LetterState> {
  const used = new Map<string, LetterState>();
  for (const words of boardGuesses) {
    for (const word of words || []) {
      for (const letter of word) {
        used.set(normalizeForLanguage(letter.toLowerCase(), language), 'absent');
      }
    }
  }
  return used;
}

/** On a loss, unsolved answers are listed with the guesses so they can be reported. */
function questionableWords(guesses: string[], lost: boolean, answers: string[]): string[] {
  const played = guesses.filter(Boolean);
  if (!lost) return played;
  return [...answers.filter(Boolean), ...played];
}

function remainingTargets(targets: string[], boardGuesses: string[][], language: string): string[] {
  return targets.filter((target, i) => {
    const guesses = boardGuesses[i] || [];
    const last = guesses[guesses.length - 1];
    return !last || !isWinningGuessForLanguage(last, target, language);
  });
}

function openBoardIndices(solved: boolean[]): number[] {
  return solved.map((done, i) => (done ? -1 : i)).filter((i) => i >= 0);
}

/** Boards on the carousel. A tapped solved board stays in the row until the game ends. */
function carouselIndices(
  isComplete: boolean,
  exiting: number[],
  boardCount: number,
  openIndices: number[],
  solvedFlags: boolean[],
  reviewIndex: number | null
): number[] {
  if (isComplete && exiting.length === 0) {
    return Array.from({ length: boardCount }, (_, i) => i);
  }
  const lingering = exiting.filter((i) => solvedFlags[i]);
  const indices = [...new Set([...openIndices, ...lingering])];
  if (reviewIndex != null && solvedFlags[reviewIndex] && !indices.includes(reviewIndex)) {
    indices.push(reviewIndex);
  }
  indices.sort((a, b) => a - b);
  return indices;
}

function boardSolvedAt(words: string[] | undefined, target: string, language: string): boolean {
  const last = words?.[words.length - 1];
  return Boolean(last && isWinningGuessForLanguage(last, target, language));
}

/** True if this guess was already submitted on any board (normalized). */
function guessAlreadyUsed(guess: string, boardGuesses: string[][], language: string): boolean {
  const key = normalizeForLanguage(guess.toLowerCase().trim(), language);
  if (!key) return false;
  for (const words of boardGuesses) {
    for (const word of words || []) {
      if (normalizeForLanguage(word.toLowerCase().trim(), language) === key) return true;
    }
  }
  return false;
}

function newlySolvedIndices(
  prevGuesses: string[][],
  nextGuesses: string[][],
  targets: string[],
  language: string
): number[] {
  const born: number[] = [];
  for (let i = 0; i < nextGuesses.length; i++) {
    if (boardSolvedAt(nextGuesses[i], targets[i], language) && !boardSolvedAt(prevGuesses[i], targets[i], language)) {
      born.push(i);
    }
  }
  return born;
}

/** Next board still open after `from`, wrapping to an earlier one. Null when none remain. */
function nextOpenBoard(open: number[], from: number): number | null {
  const later = open.find((i) => i > from);
  if (later != null) return later;
  const earlier = open.find((i) => i !== from);
  return earlier ?? null;
}

function windowStartForBoards(
  display: number[],
  visibleCount: number,
  windowStart: number,
  mustShow: number[]
): number {
  const maxStart = Math.max(0, display.length - visibleCount);
  const start = Math.min(windowStart, maxStart);
  const vis = display.slice(start, start + visibleCount);
  if (mustShow.some((i) => vis.includes(i))) return start;
  const pos = display.indexOf(mustShow[0]);
  if (pos < 0) return start;
  return Math.max(0, Math.min(pos, maxStart));
}

const CELL_NATURAL = 60;
const CELL_GAP = 8;
/** Dotted rule between the summary areas (not scaled with cells). */
const SUMMARY_RULE_HEIGHT = 20;
/**
 * Screens at least this tall must always be playable (scale as needed).
 * Shorter screens may still play if they fit at MIN_BOARD_SCALE.
 */
const TARGET_FIT_HEIGHT = 1080;
/** Floor for short screens (< TARGET_FIT_HEIGHT); below this → reject. */
const MIN_BOARD_SCALE = 0.5;
/** Absolute CSS floor when height ≥ TARGET_FIT_HEIGHT (never reject there). */
const ABS_MIN_BOARD_SCALE = 0.2;

function gridPixelHeight(scale: number, rows: number): number {
  if (rows <= 0) return 0;
  const cell = CELL_NATURAL * scale;
  const gap = CELL_GAP * scale;
  return rows * cell + (rows - 1) * gap;
}

function fullBoardPixelHeight(scale: number, rows: number): number {
  return gridPixelHeight(scale, rows);
}

function summaryBoardPixelHeight(scale: number, wordLength: number, showEntry: boolean): number {
  const known = summaryKnownRows(wordLength);
  const entryExtra = showEntry ? CELL_GAP * scale + gridPixelHeight(scale, 1) : 0;
  return (
    gridPixelHeight(scale, known) +
    SUMMARY_RULE_HEIGHT +
    gridPixelHeight(scale, 1) +
    entryExtra
  );
}

function scaleToFitSummary(
  availableWidth: number,
  availableHeight: number,
  naturalWidth: number,
  wordLength: number,
  showEntry: boolean
): number {
  if (availableWidth <= 0 || availableHeight <= 0 || naturalWidth <= 0) return 0;
  const scaleW = availableWidth / naturalWidth;
  const h1 = summaryBoardPixelHeight(1, wordLength, showEntry);
  const h0 = summaryBoardPixelHeight(0, wordLength, showEntry);
  const variable = h1 - h0;
  const scaleH = variable > 0 ? (availableHeight - h0) / variable : 1;
  return Math.min(1, scaleW, scaleH);
}

function widthOnlyScale(availableWidth: number, naturalWidth: number): number {
  if (availableWidth <= 0 || naturalWidth <= 0) return 0;
  return Math.min(1, availableWidth / naturalWidth);
}

/** Win: earliest solved board (fewest guesses; lowest index on tie). Loss: first unsolved. */
function finaleBoardIndex(solved: boolean[], boardGuesses: string[][], won: boolean): number {
  if (won) {
    let best = -1;
    let bestAt = Infinity;
    for (let i = 0; i < solved.length; i++) {
      if (!solved[i]) continue;
      const at = boardGuesses[i]?.length ?? Infinity;
      if (at < bestAt || (at === bestAt && (best < 0 || i < best))) {
        bestAt = at;
        best = i;
      }
    }
    return best >= 0 ? best : 0;
  }
  for (let i = 0; i < solved.length; i++) {
    if (!solved[i]) return i;
  }
  return 0;
}

/** Win score as extra guesses beyond board count (+0…+5), matching statistics. */
function winExtraLabel(usedGuesses: number, boards: number): string {
  return `+${Math.min(5, Math.max(0, usedGuesses - boards))}`;
}

function formatWinAnnounce(base: string, usedGuesses: number, boards: number): string {
  const text = (base || 'Well done!').trim();
  return `${text} ${winExtraLabel(usedGuesses, boards)}`;
}

function hydraProgress(
  targets: string[],
  boardGuesses: string[][],
  language: string,
  boardCount: number
) {
  const used = usedGuessCount(boardGuesses);
  const max = hydraMaxGuesses(boardCount);
  const solved = targets.reduce(
    (n, target, i) => n + (boardSolvedAt(boardGuesses[i], target, language) ? 1 : 0),
    0
  );
  const wordsLeft = Math.max(0, targets.length - solved);
  const attemptsLeft = Math.max(0, max - used);
  const won = targets.length > 0 && solved === targets.length;
  const doomed = !won && attemptsLeft < wordsLeft;
  const burned = used - solved;
  return {
    used,
    wordsLeft,
    attemptsLeft,
    won,
    doomed,
    playFrozen: won || used >= max,
    historyComplete: won || doomed || used >= max,
    burned,
  };
}

/** Stats-bar colors: +3 dark green, +4 green, +5 yellow, +6 loss red. */
function attemptsTone(burned: number, doomed: boolean, playFrozen: boolean, won: boolean): 3 | 4 | 5 | 6 {
  if ((playFrozen && !won) || doomed) return 6;
  if (burned >= 6) return 6;
  if (burned >= 5) return 5;
  if (burned >= 4) return 4;
  return 3;
}

function usedGuessCount(guessLists: string[][]): number {
  return Math.max(0, ...guessLists.map((g) => g.length));
}

export const Game: React.FC<GameProps> = ({
  view = 'game',
  onViewChange,
  language,
  wordLength,
  boardCount,
  onLanguageChange,
  onWordLengthChange,
  onBoardCountChange,
  availableLanguages,
}) => {
  const [dictionary, setDictionary] = useState<DictionaryEntry | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [boardGuesses, setBoardGuesses] = useState<string[][]>([]);
  const [currentGuess, setCurrentGuess] = useState('');
  const [invalidPending, setInvalidPending] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [isWon, setIsWon] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyboardRtl, setKeyboardRtl] = useState(false);
  const [winMessage, setWinMessage] = useState('Well done!');
  const [winMessageBase, setWinMessageBase] = useState('Well done!');
  const [wonTitle, setWonTitle] = useState('You Won');
  const [lostTitle, setLostTitle] = useState('You Lost');
  const [wonEyebrow, setWonEyebrow] = useState('Congratulations');
  const [lostEyebrow, setLostEyebrow] = useState('Terribly sorry');
  const loseMessage = 'Out of guesses.';
  const [endFlash, setEndFlash] = useState(false);
  const [endNotice, setEndNotice] = useState(false);
  const [lossPrompt, setLossPrompt] = useState(false);
  const dismissedEnd = useRef('');
  const allowEndFxRef = useRef(false);
  const completedAtRef = useRef<string | null>(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [calendarGames, setCalendarGames] = useState<StoredHydra[]>([]);
  const [selectedPlayDate, setSelectedPlayDate] = useState(() => formatDate());
  const [importTick, setImportTick] = useState(0);
  const visibleCount = 1;
  const [windowStart, setWindowStart] = useState(0);
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [wordScroll, setWordScroll] = useState(0);
  const [exiting, setExiting] = useState<number[]>([]);
  /** Where the carousel goes once a solved board finishes leaving. */
  const [departTo, setDepartTo] = useState<number | 'end' | null>(null);
  const [boardScale, setBoardScale] = useState(1);
  const [boardMode, setBoardMode] = useState<'summary' | 'full'>(() => storedBoardMode(boardCount) || 'summary');
  const [viewportTooSmall, setViewportTooSmall] = useState(false);
  const [phone, setPhone] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches
  );
  useEffect(() => {
    const media = window.matchMedia('(max-width: 720px)');
    const sync = () => setPhone(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const prevSolvedRef = useRef<boolean[] | null>(null);
  const variantVisitRef = useRef<string | null>(null);
  const finaleAppliedRef = useRef(false);
  const finaleFocusRef = useRef(false);
  const modeUserOverrideRef = useRef(storedBoardMode(boardCount) != null);
  const isCompleteRef = useRef(false);
  const boardModeRef = useRef(boardMode);
  const headerBarRef = useRef<HTMLDivElement>(null);
  const boardsViewportRef = useRef<HTMLDivElement | null>(null);
  const swipeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);

  const maxGuesses = maxGuessesForBoardCount(boardCount);
  const boardNaturalWidth = wordLength * CELL_NATURAL + (wordLength - 1) * CELL_GAP;

  const selectBoardMode = useCallback((mode: 'summary' | 'full', fromUser: boolean) => {
    if (fromUser) {
      modeUserOverrideRef.current = true;
      setBoardModePref(boardCount, mode);
    }
    boardModeRef.current = mode;
    setBoardMode(mode);
  }, [boardCount]);

  useEffect(() => {
    isCompleteRef.current = isComplete;
  }, [isComplete]);

  useEffect(() => {
    boardModeRef.current = boardMode;
  }, [boardMode]);

  useEffect(() => {
    if (loading) {
      allowEndFxRef.current = false;
      return;
    }
    const id = requestAnimationFrame(() => {
      allowEndFxRef.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [loading]);

  useEffect(() => {
    if (loading || !isComplete || !allowEndFxRef.current) return;
    setEndFlash(true);
    const t = window.setTimeout(() => setEndFlash(false), 2300);
    return () => window.clearTimeout(t);
  }, [isComplete, loading]);

  const endNoticeKey = `${selectedPlayDate}|${language}|${wordLength}|${boardCount}|${isWon ? 'won' : 'lost'}`;
  useEffect(() => {
    if (!isComplete) {
      dismissedEnd.current = '';
      setEndNotice(false);
      return;
    }
    if (loading || dismissedEnd.current === endNoticeKey) return;
    setEndNotice(true);
  }, [endNoticeKey, isComplete, loading]);

  const closeEndNotice = () => {
    dismissedEnd.current = endNoticeKey;
    setEndNotice(false);
  };

  const persist = useCallback(
    async (next: {
      targets: string[];
      boardGuesses: string[][];
      currentGuess: string;
      invalidPending: boolean;
      isComplete: boolean;
      isWon: boolean;
      date: string;
    }) => {
      const now = new Date().toISOString();
      const progress = hydraProgress(next.targets, next.boardGuesses, language, boardCount);
      const historyComplete = progress.historyComplete;
      const historyWon = progress.won;
      const completedAt = historyComplete ? completedAtRef.current || now : null;
      const storedTargets = historyComplete ? next.targets : [];
      if (historyComplete && !completedAtRef.current) completedAtRef.current = completedAt;
      if (!historyComplete) completedAtRef.current = null;
      await putStoredGame({
        language,
        word_length: wordLength,
        board_count: boardCount,
        game_date: next.date,
        target_words: storedTargets,
        guesses: collapseBoardGuesses(next.boardGuesses, next.targets),
        current_guess: next.currentGuess,
        invalid_pending: next.invalidPending ? 1 : 0,
        is_complete: historyComplete ? 1 : 0,
        is_won: historyWon ? 1 : 0,
        resigned: !historyWon && next.isComplete && !progress.playFrozen ? 1 : 0,
        updated_at: now,
        completed_at: completedAt,
      });
      setCalendarGames((prev) => {
        const row: StoredHydra = {
          language,
          word_length: wordLength,
          board_count: boardCount,
          game_date: next.date,
          target_words: storedTargets,
          guesses: collapseBoardGuesses(next.boardGuesses, next.targets),
          current_guess: next.currentGuess,
          invalid_pending: next.invalidPending ? 1 : 0,
          is_complete: historyComplete ? 1 : 0,
          is_won: historyWon ? 1 : 0,
          resigned: !historyWon && next.isComplete && !progress.playFrozen ? 1 : 0,
          updated_at: now,
          completed_at: completedAt,
        };
        const i = prev.findIndex((g) => g.game_date === next.date);
        if (i < 0) return [...prev, row];
        const copy = [...prev];
        copy[i] = { ...prev[i], ...row };
        return copy;
      });
    },
    [language, wordLength, boardCount]
  );

  const applyStored = useCallback((stored: StoredHydra, dict: DictionaryEntry) => {
    const rows = boardRows(stored);
    setTargets(stored.target_words);
    setBoardGuesses(rows);
    setCurrentGuess(stored.current_guess || '');
    setInvalidPending(stored.invalid_pending === 1);
    const frozen =
      stored.is_won === 1 ||
      stored.resigned === 1 ||
      usedGuessCount(rows) >= hydraMaxGuesses(stored.board_count);
    setIsComplete(frozen);
    setIsWon(stored.is_won === 1);
    completedAtRef.current = stored.completed_at || (stored.is_complete === 1 ? stored.updated_at : null);
    setDictionary(dict);
  }, []);

  const startFresh = useCallback(
    async (dict: DictionaryEntry, date: string) => {
      const words = getHydraDailyWords(dict, date, boardCount);
      setTargets(words);
      setBoardGuesses(Array.from({ length: boardCount }, () => []));
      setCurrentGuess('');
      setInvalidPending(false);
      setIsComplete(false);
      setIsWon(false);
      completedAtRef.current = null;
      setDictionary(dict);
      await persist({
        targets: words,
        boardGuesses: Array.from({ length: boardCount }, () => []),
        currentGuess: '',
        invalidPending: false,
        isComplete: false,
        isWon: false,
        date,
      });
    },
    [boardCount, persist]
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const variantId = `${language}\u001f${wordLength}\u001f${boardCount}`;
      let date = selectedPlayDate;
      if (variantVisitRef.current !== variantId) {
        try {
          const resolved = await openVariant(GAME_ID, [language, wordLength, boardCount]);
          if (cancelled) return;
          date = resolved;
        } catch (err) {
          console.error(err);
          if (cancelled) return;
          date = formatDate();
        }
        variantVisitRef.current = variantId;
        if (date !== selectedPlayDate) {
          setSelectedPlayDate(date);
          setCalendarMonth(calendarMonthForSelection(date));
        }
      }
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const dict = await loadDictionary(language, wordLength);
        if (!dict) throw new Error('Dictionary missing');
        await loadKeyboard(language);
        const rtl = await getKeyboardRtl(language);
        const win = (await loadWinMessage(language)) || 'Well done!';
        const nextWonTitle = (await loadWonTitle(language)) || 'You Won';
        const nextLostTitle = (await loadLostTitle(language)) || 'You Lost';
        const nextWonEyebrow = (await loadWonEyebrow(language)) || 'Congratulations';
        const nextLostEyebrow = (await loadLostEyebrow(language)) || 'Terribly sorry';
        if (cancelled) return;
        setKeyboardRtl(rtl);
        setWinMessageBase(win);
        setWinMessage(win);
        setWonTitle(nextWonTitle);
        setLostTitle(nextLostTitle);
        setWonEyebrow(nextWonEyebrow);
        setLostEyebrow(nextLostEyebrow);
        const stored = await getStoredGame({
          language,
          word_length: wordLength,
          board_count: boardCount,
          game_date: date,
        });
        if (cancelled) return;
        if (stored) {
          const ended = isHydraComplete(stored);
          const targets =
            ended && stored.target_words.length === boardCount
              ? stored.target_words
              : getHydraDailyWords(dict, date, boardCount);
          const resolved = { ...stored, target_words: targets };
          applyStored(resolved, dict);
          if (!ended && stored.target_words.length) {
            await putStoredGame({ ...stored, target_words: [] });
          }
          const rows = boardRows(resolved);
          const progress = hydraProgress(targets, rows, language, boardCount);
          if (progress.playFrozen) {
            if (progress.won) {
              setWinMessage(formatWinAnnounce(win, progress.used, boardCount));
            }
          }
        } else {
          await startFresh(dict, date);
        }
        const all = await listStoredGames();
        setCalendarGames(
          all.filter(
            (g) => g.language === language && g.word_length === wordLength && g.board_count === boardCount
          )
        );
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [language, wordLength, boardCount, selectedPlayDate, importTick, applyStored, startFresh]);

  useEffect(() => {
    const onImport = () => {
      variantVisitRef.current = null;
      void refreshGamesFromIndexedDb().then(() => setImportTick((n) => n + 1));
    };
    window.addEventListener(STORAGE_IMPORTED_EVENT, onImport);
    return () => {
      window.removeEventListener(STORAGE_IMPORTED_EVENT, onImport);
    };
  }, []);

  useEffect(() => {
    setSessionActive('polyhydra', Boolean(dictionary && !isComplete));
    return () => setSessionActive('polyhydra', false);
  }, [dictionary, isComplete]);

  useEffect(() => {
    if (!showCalendar) return;
    let cancelled = false;
    void listStoredGames().then((all) => {
      if (cancelled) return;
      setCalendarGames(
        all.filter(
          (g) => g.language === language && g.word_length === wordLength && g.board_count === boardCount
        )
      );
    });
    return () => {
      cancelled = true;
    };
  }, [showCalendar, language, wordLength, boardCount]);

  const boardViews = useMemo(() => {
    return targets.map((target, i) => {
      const words = boardGuesses[i] || [];
      const guesses = toGuesses(words, target, language);
      const last = words[words.length - 1];
      const solved = Boolean(last && isWinningGuessForLanguage(last, target, language));
      return { target, guesses, solved, words };
    });
  }, [targets, boardGuesses, language]);

  const progress = hydraProgress(targets, boardGuesses, language, boardCount);
  const wordsLeft = progress.wordsLeft;
  const attemptsLeft = progress.attemptsLeft;
  const doomed = progress.doomed;

  useEffect(() => {
    setLossPrompt(false);
  }, [language, wordLength, boardCount, selectedPlayDate, importTick]);

  useEffect(() => {
    if (loading || !targets.length || !doomed || completedAtRef.current) return;
    void persist({
      targets,
      boardGuesses,
      currentGuess,
      invalidPending,
      isComplete,
      isWon: false,
      date: selectedPlayDate,
    });
  }, [
    loading,
    targets,
    doomed,
    boardGuesses,
    currentGuess,
    invalidPending,
    isComplete,
    persist,
    selectedPlayDate,
  ]);

  const solvedFlags = useMemo(() => boardViews.map((board) => board.solved), [boardViews]);
  const openIndices = useMemo(() => openBoardIndices(solvedFlags), [solvedFlags]);
  const displayIndices = useMemo(
    () => carouselIndices(isComplete, exiting, targets.length, openIndices, solvedFlags, reviewIndex),
    [isComplete, exiting, targets.length, openIndices, solvedFlags, reviewIndex]
  );

  const maxWindowStart = Math.max(0, displayIndices.length - visibleCount);
  const viewStart = Math.min(windowStart, maxWindowStart);
  const visibleIndices = useMemo(() => {
    const slice = displayIndices.slice(viewStart, viewStart + visibleCount);
    if (typeof departTo !== 'number' || !slice.some((i) => exiting.includes(i)) || slice.includes(departTo)) {
      return slice;
    }
    return [...slice, departTo];
  }, [displayIndices, viewStart, visibleCount, exiting, departTo]);
  const departing = visibleIndices.some((i) => exiting.includes(i));

  useEffect(() => {
    setExiting([]);
    const stored = storedBoardMode(boardCount);
    if (stored) {
      modeUserOverrideRef.current = true;
      boardModeRef.current = stored;
      setBoardMode(stored);
    } else {
      modeUserOverrideRef.current = false;
      boardModeRef.current = 'summary';
      setBoardMode('summary');
    }
    prevSolvedRef.current = null;
    finaleAppliedRef.current = false;
    finaleFocusRef.current = false;
    setReviewIndex(null);
    setDepartTo(null);
  }, [language, wordLength, boardCount, selectedPlayDate, importTick]);

  // Desktop opens the full board when the game ends. Phone keeps the current mode,
  // so a solved board stays in summary and its word remains on the previous-guess row.
  useEffect(() => {
    if (loading || !isComplete || finaleAppliedRef.current) return;
    finaleAppliedRef.current = true;
    if (phone) return;
    setBoardMode('full');
  }, [loading, isComplete, phone]);

  // After exit animation, focus first win / first lost board once.
  useEffect(() => {
    if (loading || !isComplete || exiting.length > 0 || finaleFocusRef.current) return;
    const focus = finaleBoardIndex(solvedFlags, boardGuesses, isWon);
    const pos = displayIndices.indexOf(focus);
    if (pos < 0) return;
    finaleFocusRef.current = true;
    setWindowStart(pos);
  }, [loading, isComplete, exiting.length, solvedFlags, boardGuesses, isWon, displayIndices]);

  useEffect(() => {
    if (loading) {
      prevSolvedRef.current = null;
      return;
    }
    const prev = prevSolvedRef.current;
    prevSolvedRef.current = solvedFlags;
    if (!prev || prev.length !== solvedFlags.length) return;
    const born: number[] = [];
    for (let i = 0; i < solvedFlags.length; i++) {
      if (solvedFlags[i] && !prev[i]) born.push(i);
    }
    if (born.length) {
      const nextEx = [...new Set([...exiting, ...born])];
      setExiting(nextEx);
      const nextDisplay = [...new Set([...openIndices, ...nextEx])].sort((a, b) => a - b);
      const nextStart = windowStartForBoards(nextDisplay, visibleCount, windowStart, born);
      if (nextStart !== windowStart) setWindowStart(nextStart);
    }
  }, [solvedFlags, loading, openIndices, exiting, windowStart, visibleCount]);

  useEffect(() => {
    if (exiting.length === 0) return;
    const snapshot = exiting;
    const t = window.setTimeout(() => {
      setExiting((ids) => ids.filter((id) => !snapshot.includes(id)));
    }, 1800);
    return () => window.clearTimeout(t);
  }, [exiting]);

  // After the solved board leaves, open the next board still in play.
  // A finished game lands on the end state instead (finale focus below).
  useEffect(() => {
    if (loading || exiting.length > 0 || departTo == null) return;
    const dest = departTo;
    setDepartTo(null);
    if (dest === 'end') return;
    const pos = displayIndices.indexOf(dest);
    if (pos >= 0) setWindowStart(pos);
  }, [loading, exiting.length, departTo, displayIndices]);

  const letterStates = useMemo(() => usedLetterMap(boardGuesses, language), [boardGuesses, language]);

  const currentGuessWord = keyboardRtl ? [...currentGuess].reverse().join('') : currentGuess;
  const duplicateRow = useMemo(() => {
    if (currentGuessWord.length !== wordLength) return false;
    return guessAlreadyUsed(currentGuessWord, boardGuesses, language);
  }, [currentGuessWord, wordLength, boardGuesses, language]);
  const invalidRow = useMemo(() => {
    if (!dictionary || currentGuessWord.length !== wordLength || duplicateRow) return false;
    return !isValidWord(currentGuessWord, dictionary);
  }, [dictionary, currentGuessWord, wordLength, duplicateRow]);

  const scoreboardCells: ScoreboardCell[] = useMemo(
    () =>
      boardViews.map((board) => {
        const tally = boardKnowledgeTally(board.guesses, wordLength, board.target, language);
        const guessedWord = board.words[board.words.length - 1] || board.target;
        return {
          solved: board.solved,
          greens: tally.greens,
          yellows: tally.yellows,
          answer: board.target,
          word: board.solved ? guessedWord : undefined,
          solvedAt: board.solved ? board.words.length : undefined,
        };
      }),
    [boardViews, wordLength, language]
  );

  const calendarFeed = useMemo(() => {
    const others = calendarGames.filter((g) => g.game_date !== selectedPlayDate);
    return [
      ...others.map((g) => ({
        game_date: g.game_date,
        gameEnded: g.completed_at,
        gameStarted: g.updated_at,
        isComplete: g.is_complete === 1,
        isWon: g.is_won === 1,
        guesses: g.guesses || [],
      })),
      {
        game_date: selectedPlayDate,
        gameEnded: isComplete || doomed ? new Date().toISOString() : null,
        gameStarted: '',
        isComplete: isComplete || doomed,
        isWon,
        guesses: boardGuesses.flat(),
      },
    ];
  }, [calendarGames, selectedPlayDate, isComplete, isWon, doomed, boardGuesses]);

  const handleDateChange = (date: string) => {
    const clipped = date > formatDate() ? formatDate() : date;
    setSelectedPlayDate(clipped);
    setCalendarMonth(calendarMonthForSelection(clipped));
    void selectVariantDate(GAME_ID, [language, wordLength, boardCount], clipped);
  };

  const handleLanguageChange = (code: string) => {
    const langConfig = availableLanguages.find((l) => l.code === code);
    const prefs = loadPreferences();
    let nextLength = wordLength;
    if (langConfig && !langConfig.supportedLengths.includes(wordLength)) {
      nextLength = langConfig.supportedLengths[0] || 5;
      onWordLengthChange(nextLength);
    }
    savePreferences({ ...prefs, language: code, wordLength: nextLength, boardCount });
    onLanguageChange(code);
  };

  const handleWordLengthChange = (len: number) => {
    const prefs = loadPreferences();
    savePreferences({ ...prefs, wordLength: len, boardCount });
    onWordLengthChange(len);
  };

  const handleBoardCountChange = (count: number) => {
    const next = clampBoardCount(count);
    const prefs = loadPreferences();
    savePreferences({ ...prefs, boardCount: next });
    onBoardCountChange(next);
  };

  const commitState = useCallback(
    (nextGuesses: string[][], nextCurrent: string, invalid: boolean, complete: boolean, won: boolean) => {
      setBoardGuesses(nextGuesses);
      setCurrentGuess(nextCurrent);
      setInvalidPending(invalid);
      setIsComplete(complete);
      setIsWon(won);
      void persist({
        targets,
        boardGuesses: nextGuesses,
        currentGuess: nextCurrent,
        invalidPending: invalid,
        isComplete: complete,
        isWon: won,
        date: selectedPlayDate,
      });
    },
    [persist, targets, selectedPlayDate]
  );

  const resign = useCallback(() => {
    if (isComplete || !doomed || progress.playFrozen) return;
    commitState(boardGuesses, '', false, true, false);
  }, [isComplete, doomed, progress.playFrozen, commitState, boardGuesses]);

  const handleKeyPress = useCallback(
    (key: string) => {
      if (isComplete || lossPrompt || !dictionary) return;
      if (invalidPending) {
        setInvalidPending(false);
        void persist({
          targets,
          boardGuesses,
          currentGuess,
          invalidPending: false,
          isComplete,
          isWon,
          date: selectedPlayDate,
        });
      }
      const transformed = typedLetter(key.toLowerCase(), currentGuess, wordLength, keyboardRtl, language);
      if (currentGuess.length >= wordLength) return;
      const next = keyboardRtl ? transformed + currentGuess : currentGuess + transformed;
      setInvalidPending(false);
      setCurrentGuess(next);
      void persist({
        targets,
        boardGuesses,
        currentGuess: next,
        invalidPending: false,
        isComplete,
        isWon,
        date: selectedPlayDate,
      });
    },
    [
      isComplete,
      lossPrompt,
      dictionary,
      language,
      currentGuess,
      wordLength,
      keyboardRtl,
      persist,
      targets,
      boardGuesses,
      isWon,
      selectedPlayDate,
      invalidPending,
    ]
  );

  const handleBackspace = useCallback(() => {
    if (isComplete || lossPrompt) return;
    if (!currentGuess.length) return;
    const next = keyboardRtl ? currentGuess.slice(1) : currentGuess.slice(0, -1);
    setInvalidPending(false);
    setCurrentGuess(next);
    void persist({
      targets,
      boardGuesses,
      currentGuess: next,
      invalidPending: false,
      isComplete,
      isWon,
      date: selectedPlayDate,
    });
  }, [isComplete, lossPrompt, currentGuess, keyboardRtl, persist, targets, boardGuesses, isWon, selectedPlayDate]);

  const handleEnter = useCallback((event?: KeyboardEvent) => {
    if (isComplete || lossPrompt || !dictionary) return;
    const rawGuess = keyboardRtl ? [...currentGuess].reverse().join('') : currentGuess;
    const guess = rawGuess.toLowerCase().trim();
    if (guess.length !== wordLength) return;

    if (guessAlreadyUsed(guess, boardGuesses, language)) {
      commitState(boardGuesses, '', false, false, false);
      return;
    }

    if (!isValidWord(guess, dictionary)) {
      commitState(boardGuesses, '', false, false, false);
      return;
    }

    const isDailyStart = boardGuesses.every((g) => g.length === 0);
    const nextGuesses = boardGuesses.map((words, i) => {
      if (boardSolvedAt(words, targets[i], language)) return words;
      const committed = isWinningGuessForLanguage(guess, targets[i], language) ? targets[i] : guess;
      return [...words, committed];
    });
    const born = newlySolvedIndices(boardGuesses, nextGuesses, targets, language);
    const viewed = displayIndices[viewStart];
    const openAfter = openIndices.filter((i) => !born.includes(i));
    if (born.length) {
      const nextEx = [...new Set([...exiting, ...born])];
      setExiting(nextEx);
      const nextOpen = openAfter;
      const nextDisplay = [...new Set([...nextOpen, ...nextEx])].sort((a, b) => a - b);
      const nextStart = windowStartForBoards(nextDisplay, visibleCount, windowStart, born);
      if (nextStart !== windowStart) setWindowStart(nextStart);
    }
    const progress = hydraProgress(targets, nextGuesses, language, boardCount);
    if (!doomed && progress.doomed && !progress.playFrozen) {
      event?.preventDefault();
      setLossPrompt(true);
    }
    if (progress.playFrozen) {
      setDepartTo('end');
    } else if (viewed != null && born.includes(viewed)) {
      setDepartTo(nextOpenBoard(openAfter, viewed));
    }
    commitState(nextGuesses, '', false, progress.playFrozen, progress.won);
    if (progress.playFrozen && progress.won) {
      setWinMessage(formatWinAnnounce(winMessageBase, progress.used, boardCount));
    }
    if (isDailyStart) {
      reportStats({ games: { polyhydra: { [`${language},${wordLength},${boardCount}`]: 1 } } });
    }
  }, [
    isComplete,
    lossPrompt,
    dictionary,
    keyboardRtl,
    currentGuess,
    wordLength,
    boardGuesses,
    targets,
    language,
    boardCount,
    doomed,
    winMessageBase,
    commitState,
    exiting,
    openIndices,
    windowStart,
    visibleCount,
    displayIndices,
    viewStart,
  ]);

  useEffect(() => {
    const scrollEntries = (delta: number) => {
      const entries = boardsViewportRef.current?.querySelector(
        '.hydra-board-entries'
      ) as HTMLElement | null;
      if (!entries) return false;
      const maxScroll = Math.max(0, entries.scrollHeight - entries.clientHeight);
      if (maxScroll <= 0) return false;
      const before = entries.scrollTop;
      entries.scrollTop = Math.max(0, Math.min(maxScroll, before + delta));
      return entries.scrollTop !== before;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (endNotice || lossPrompt) {
        if (e.key === 'Escape') {
          if (lossPrompt) setLossPrompt(false);
          else {
            dismissedEnd.current = endNoticeKey;
            setEndNotice(false);
          }
        }
        return;
      }
      if (view !== 'game' || showCalendar || loading) return;
      const target = e.target as HTMLElement | null;
      const inField =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      // Always claim arrows for board nav / summary↔full — even when a settings
      // <select> is focused, otherwise Up/Down silently change the control instead.
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        if (target?.closest('[data-word-report]')) return;
        e.preventDefault();
        if (inField && target) target.blur();
        if (e.key === 'ArrowLeft') setWindowStart((s) => Math.max(0, s - 1));
        else if (e.key === 'ArrowRight') setWindowStart((s) => Math.min(maxWindowStart, s + 1));
        else if (e.key === 'ArrowDown') {
          if (boardModeRef.current === 'full') scrollEntries(120);
          else selectBoardMode('full', true);
        } else if (boardModeRef.current === 'full') {
          const entries = boardsViewportRef.current?.querySelector(
            '.hydra-board-entries'
          ) as HTMLElement | null;
          if (entries && entries.scrollTop > 1) scrollEntries(-120);
          else selectBoardMode('summary', true);
        } else {
          selectBoardMode('summary', true);
        }
        return;
      }

      if (inField) return;
      if (e.key === 'Enter') handleEnter(e);
      else if (e.key === 'Backspace') handleBackspace();
      else if (e.key.length === 1 && /[a-zA-Zа-яА-ЯёЁ\u0590-\u05FF]/.test(e.key)) {
        handleKeyPress(e.key);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    view,
    showCalendar,
    loading,
    endNotice,
    lossPrompt,
    endNoticeKey,
    handleEnter,
    handleBackspace,
    handleKeyPress,
    maxWindowStart,
    selectBoardMode,
  ]);

  useEffect(() => {
    const el = boardsViewportRef.current;
    if (!el || loading) return;
    const measure = () => {
      const styles = getComputedStyle(el);
      const padX = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const availableWidth = Math.max(0, el.clientWidth - padX);
      const entries = el.querySelector('.hydra-board-entries') as HTMLElement | null;
      if (!entries || availableWidth <= 0) return;
      const entryStyles = getComputedStyle(entries);
      const padY =
        parseFloat(entryStyles.paddingTop) + parseFloat(entryStyles.paddingBottom);
      const availableHeight = Math.max(0, entries.clientHeight - padY);
      // Flex/layout can briefly report a tiny height — don't autoscale from that frame.
      // Summary on a collapsed pane → ask for more space; full must stay playable.
      if (availableHeight < 80) {
        if (boardModeRef.current === 'full' || isCompleteRef.current) {
          setViewportTooSmall(false);
          const scaleW = widthOnlyScale(availableWidth, boardNaturalWidth);
          setBoardScale(Math.max(ABS_MIN_BOARD_SCALE, scaleW || ABS_MIN_BOARD_SCALE));
        } else if (boardModeRef.current === 'summary') {
          setViewportTooSmall(true);
        }
        return;
      }

      const showEntry = !isCompleteRef.current;
      const scaleW = widthOnlyScale(availableWidth, boardNaturalWidth);
      const summaryScale = scaleToFitSummary(
        availableWidth,
        availableHeight,
        boardNaturalWidth,
        wordLength,
        showEntry
      );
      // ≥1080px tall: always allow summary. Shorter: keep a readable floor.
      const rejectBelow =
        (typeof window !== 'undefined' ? window.innerHeight : 0) >= TARGET_FIT_HEIGHT
          ? ABS_MIN_BOARD_SCALE
          : MIN_BOARD_SCALE;

      let mode = boardModeRef.current;
      if (!modeUserOverrideRef.current && !isCompleteRef.current) {
        const fullFits =
          fullBoardPixelHeight(Math.max(ABS_MIN_BOARD_SCALE, scaleW), maxGuesses) <=
          availableHeight + 1;
        if (fullFits) mode = 'full';
        else if (summaryScale >= rejectBelow) mode = 'summary';
        else mode = 'full'; // summary can't fit — play full with scroll
        if (mode !== boardModeRef.current) {
          boardModeRef.current = mode;
          setBoardMode(mode);
        }
      }

      // Keep mobile's chosen full view at summary size when summary can fit.
      if (mode === 'full') {
        setViewportTooSmall(false);
        const matchSummary = phone && modeUserOverrideRef.current &&
          (summaryScale >= rejectBelow || isCompleteRef.current);
        const fullScale = matchSummary ? summaryScale : scaleW;
        setBoardScale(Math.max(ABS_MIN_BOARD_SCALE, fullScale || ABS_MIN_BOARD_SCALE));
        return;
      }

      // Summary: must fit without scroll; otherwise ask for a bigger screen / orientation.
      if (summaryScale < rejectBelow && !isCompleteRef.current) {
        setViewportTooSmall(true);
        setBoardScale(Math.max(ABS_MIN_BOARD_SCALE, Math.min(1, summaryScale || rejectBelow)));
        return;
      }
      setViewportTooSmall(false);
      setBoardScale(Math.max(ABS_MIN_BOARD_SCALE, Math.min(1, summaryScale)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const entries = el.querySelector('.hydra-board-entries');
    if (entries) ro.observe(entries);
    return () => ro.disconnect();
  }, [
    loading,
    boardNaturalWidth,
    maxGuesses,
    wordLength,
    language,
    boardCount,
    selectedPlayDate,
    importTick,
    boardMode,
    isComplete,
    phone,
  ]);

  useEffect(() => {
    setWindowStart((s) => Math.min(s, Math.max(0, displayIndices.length - visibleCount)));
  }, [displayIndices.length, visibleCount]);

  const shiftWindow = useCallback((delta: number) => {
    setWindowStart((s) => Math.max(0, Math.min(maxWindowStart, s + delta)));
  }, [maxWindowStart]);

  const scrollToBoard = (index: number) => {
    const solved = Boolean(boardViews[index]?.solved);
    const gameOver = isComplete && exiting.length === 0;
    const reviewing = solved && !gameOver;
    if (reviewing) {
      setReviewIndex(index);
    } else if (reviewIndex != null) {
      setReviewIndex(null);
    }
    const indices = carouselIndices(
      isComplete,
      exiting,
      targets.length,
      openIndices,
      solvedFlags,
      reviewing ? index : null
    );
    if (!indices.length) return;
    let pos = indices.indexOf(index);
    if (pos < 0) {
      const next = indices.find((i) => i > index);
      pos = next != null ? indices.indexOf(next) : indices.length - 1;
    }
    setWindowStart(pos);
    if (phone && solved) setWordScroll((n) => n + 1);
  };

  useLayoutEffect(() => {
    if (!phone || boardMode !== 'full') return;
    const index = visibleIndices[0];
    const board = index != null ? boardViews[index] : undefined;
    if (!board?.solved || board.guesses.length === 0) return;
    const entries = boardsViewportRef.current?.querySelector('.hydra-board-entries') as HTMLElement | null;
    const row = entries?.querySelectorAll<HTMLElement>('.game-board .row')[board.guesses.length - 1];
    if (!entries || !row) return;
    const entriesRect = entries.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const overflow = rowRect.bottom - (entriesRect.bottom - 8);
    if (overflow > 1) entries.scrollTop += overflow;
  }, [phone, boardMode, boardScale, visibleIndices, boardViews, wordScroll]);

  useEffect(() => {
    const bar = headerBarRef.current;
    return bar ? mountHeaderChrome(bar) : undefined;
  }, [loading]);

  if (loading) return <div className="loading">Loading...</div>;
  if (error) return <div className="error">Error: {error}</div>;

  const priorResults = calendarGames.filter((game) =>
    game.language === language && game.word_length === wordLength && game.board_count === boardCount &&
    game.game_date !== selectedPlayDate && isHydraComplete(game)
  );
  const resultAttempts = priorResults
    .filter((game) => isHydraWon(game))
    .map((game) => Math.max(0, maxGuesses - game.guesses.length));
  let resultLosses = priorResults.filter((game) => !isHydraWon(game)).length;
  if (isWon) resultAttempts.push(attemptsLeft);
  else if (isComplete) resultLosses += 1;
  const attemptsLeftScores = priorResults.map((game) =>
    isHydraWon(game) ? Math.max(0, maxGuesses - game.guesses.length) : -1
  );
  if (isComplete) attemptsLeftScores.push(isWon ? attemptsLeft : -1);
  const averageLeft = attemptsLeftScores.length
    ? attemptsLeftScores.reduce((sum, score) => sum + score, 0) / attemptsLeftScores.length
    : null;

  return (
    <div className="game-container hydra-container">
      {endFlash ? <div className="hydra-end-flash" aria-hidden="true" /> : null}
      {viewportTooSmall ? (
        <div className="hydra-size-gate" role="alert">
          <div className="hydra-size-gate-card">
            <p className="hydra-size-gate-title">Screen too small for summary</p>
            <p className="hydra-size-gate-body">
              Summary needs more space. Use a larger window, change orientation, or continue in
              full board mode (scrollable).
            </p>
            <button
              type="button"
              className="hydra-size-gate-full"
              onClick={() => {
                setViewportTooSmall(false);
                selectBoardMode('full', true);
              }}
            >
              Full board
            </button>
            <a className="hydra-size-gate-home" href="/">
              Wordaholic home
            </a>
          </div>
        </div>
      ) : null}
      <div className="header-section">
        <div className="game-header-bar" ref={headerBarRef} data-header-react="">
          <div className="game-header-side game-header-left" data-header-fit>
            <a href="/" className="header-brand-home" title="Wordaholic home" aria-label="Wordaholic home">
              <img className="header-brand-home-svg" src="/brand/wordaholic-mark.svg" width={34} height={34} alt="" />
            </a>
            <span className="header-game-name" title="Hydra">
              <span data-header-name="full">Hydra</span>
              <span data-header-name="short">H..</span>
            </span>
            <div className="header-icon-cluster" data-header-chrome="icons">
              {isComplete ? (
                <button
                  type="button"
                  className="help-trigger help-trigger--game header-report-button"
                  aria-label="Report questionable words"
                  onClick={() => openMarkedWordReport({
                    game: 'polyhydra',
                    language,
                    questionable: questionableWords(
                      boardGuesses.flat(),
                      !isWon,
                      remainingTargets(targets, boardGuesses, language),
                    ),
                  })}
                >
                  <img src="/icons/alert.svg" alt="" />
                </button>
              ) : (
                <button
                  type="button"
                  className="help-trigger help-trigger--game"
                  aria-label={howToPlayLabel(GAME_ID)}
                  onClick={() => openHelp(helpTopic)}
                >
                  <img src="/icons/help.svg" width={20} height={20} alt="" aria-hidden="true" />
                </button>
              )}
              {onViewChange && (
                <button
                  type="button"
                  className="header-icon-button header-statistics-trigger"
                  data-header-chrome="stat"
                  onClick={() => onViewChange('statistics')}
                  aria-label="Statistics"
                >
                  <img src="/icons/statistics.svg" width={20} height={20} alt="" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="header-more" data-header-chrome="more">
              <button type="button" className="header-icon-button" aria-label="More options" aria-haspopup="menu" aria-expanded="false">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="12" cy="5" r="2"></circle>
                  <circle cx="12" cy="12" r="2"></circle>
                  <circle cx="12" cy="19" r="2"></circle>
                </svg>
              </button>
              <ul className="header-more-menu hidden" role="menu" aria-label="More options">
                {onViewChange ? (
                  <li role="none">
                    <button type="button" role="menuitem" onClick={() => onViewChange('statistics')}>
                      <img src="/icons/statistics.svg" width={18} height={18} alt="" aria-hidden="true" />
                      <span>Statistics</span>
                    </button>
                  </li>
                ) : null}
              </ul>
            </div>
          </div>
          <div className="hydra-score" data-header-fit>
          <div
            className={`hydra-attempts extra-${attemptsTone(progress.burned, doomed, isComplete, isWon)}${
              doomed && !isComplete ? ' is-lost' : ''
            }`}
            aria-label={
              doomed && !isComplete
                ? `Lost. ${wordsLeft} words left, ${attemptsLeft} attempts left`
                : `${wordsLeft} words left to guess, ${attemptsLeft} attempts left`
            }
          >
            <span className="hydra-attempts-stat">
              <span className="hydra-attempts-num">{wordsLeft}</span>
              <span className="hydra-attempts-label">Words</span>
            </span>
            <span className="hydra-attempts-sep" aria-hidden="true" />
            <span className="hydra-attempts-stat">
              <span className="hydra-attempts-num">{attemptsLeft}</span>
              <span className="hydra-attempts-label">Attempts</span>
            </span>
          </div>
          </div>
          <div className="game-header-side game-header-right" data-header-fit>
            <Settings
              language={language}
              wordLength={wordLength}
              boardCount={boardCount}
              availableLanguages={availableLanguages}
              selectedDate={selectedPlayDate}
              onLanguageChange={handleLanguageChange}
              onWordLengthChange={handleWordLengthChange}
              onBoardCountChange={handleBoardCountChange}
              onShowCalendarChange={(show) => {
                if (show) setCalendarMonth(calendarMonthForSelection(selectedPlayDate));
                setShowCalendar(show);
              }}
            />
          </div>
        </div>
        <Scoreboard
          cells={scoreboardCells}
          onSelect={scrollToBoard}
          inView={visibleIndices}
          revealed={isComplete}
        />
      </div>
      <div className={`game-play-area hydra-boards${isComplete ? ' game-play-area--complete' : ''}`}>
        <div
          className="hydra-boards-viewport"
          ref={boardsViewportRef}
          style={{
            ['--hydra-board-w' as string]: `${boardNaturalWidth * boardScale}px`,
            ['--hydra-board-scale' as string]: String(boardScale),
            ['--hydra-known-rows' as string]: String(summaryKnownRows(wordLength)),
          }}
          onPointerDown={(e) => {
            const target = e.target as HTMLElement | null;
            // Don't capture swipes that start on controls (↓/↑, etc.) — capture steals the click.
            if (target?.closest('button, a, input, select, textarea, label')) return;
            swipeRef.current = { x: e.clientX, y: e.clientY, active: true };
            // Full mode needs native vertical scroll — don't capture the pointer.
            if (boardMode !== 'full') {
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }}
          onPointerUp={(e) => {
            const start = swipeRef.current;
            swipeRef.current = null;
            if (!start?.active) return;
            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            const adx = Math.abs(dx);
            const ady = Math.abs(dy);
            if (adx < 40 && ady < 40) return;
            if (ady >= adx) {
              // Vertical swipe changes mode only in summary (full uses scroll).
              if (boardMode === 'full') return;
              selectBoardMode(dy < 0 ? 'summary' : 'full', true);
              return;
            }
            shiftWindow(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => {
            swipeRef.current = null;
          }}
        >
          {viewStart > 0 ? (
            <button
              type="button"
              className="hydra-page-arrow hydra-page-arrow--left"
              aria-label="Previous board"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => shiftWindow(-1)}
            >
              <img src="/icons/arrow.svg" alt="" aria-hidden="true" />
            </button>
          ) : null}
          {viewStart < maxWindowStart ? (
            <button
              type="button"
              className="hydra-page-arrow hydra-page-arrow--right"
              aria-label="Next board"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => shiftWindow(1)}
            >
              <img src="/icons/arrow.svg" alt="" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className={`hydra-mode-switch${boardMode === 'full' ? ' is-full-mode' : ''}`}
            aria-label={boardMode === 'summary' ? 'Show full board' : 'Show summary'}
            aria-expanded={boardMode === 'full'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (boardMode === 'summary') {
                selectBoardMode('full', true);
                return;
              }
              setReviewIndex(null);
              selectBoardMode('summary', true);
            }}
          >
           <img src="/icons/arrow.svg" alt="" aria-hidden="true" />
          </button>
          <div
            className={`hydra-board-entries${boardMode === 'full' ? ' is-full-mode' : ''}${
              departing ? ' is-departing' : ''
            }`}
          >
            {visibleIndices.map((i) => {
              const board = boardViews[i];
              if (!board) return null;
              const leaving = exiting.includes(i);
              return (
                <div
                  key={i}
                  className={`hydra-board-wrap${leaving ? ' is-exiting' : ''}`}
                  onAnimationEnd={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (
                      e.animationName !== 'hydra-solved-depart' &&
                      e.animationName !== 'hydra-solved-depart-reduce'
                    ) {
                      return;
                    }
                    setExiting((ids) => ids.filter((id) => id !== i));
                  }}
                >
                  {boardMode === 'summary' ? (
                    <SummaryBoard
                      guesses={board.guesses}
                      currentGuess={board.solved ? '' : currentGuess}
                      wordLength={wordLength}
                      language={language}
                      invalidRow={invalidRow && !board.solved}
                      duplicateRow={duplicateRow && !board.solved}
                      rtl={keyboardRtl}
                      frozen={(board.solved || isComplete) && !leaving}
                      holdGuess={leaving && board.solved}
                      onReportMissing={
                        invalidRow && !board.solved && visibleIndices.find((index) => !boardViews[index]?.solved) === i
                          ? () => openMissingWordReport({
                              game: 'polyhydra',
                              language,
                              word: currentGuessWord,
                            })
                          : undefined
                      }
                    />
                  ) : (
                    <GameBoard
                      guesses={board.guesses}
                      currentGuess={board.solved ? '' : currentGuess}
                      wordLength={wordLength}
                      maxGuesses={maxGuesses}
                      targetWord={undefined}
                      isComplete={isComplete || board.solved}
                      isWon={board.solved}
                      invalidRow={invalidRow && !board.solved}
                      duplicateRow={duplicateRow && !board.solved}
                      rtl={keyboardRtl}
                      frozen={board.solved}
                      onReportMissing={
                        invalidRow && !board.solved && visibleIndices.find((index) => !boardViews[index]?.solved) === i
                          ? () => openMissingWordReport({
                              game: 'polyhydra',
                              language,
                              word: currentGuessWord,
                            })
                          : undefined
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="hydra-dock">
        <Keyboard
          onKeyPress={handleKeyPress}
          onEnter={handleEnter}
          onBackspace={handleBackspace}
          letterStates={letterStates}
          language={language}
          colorMode="used-unused"
        />
      </div>
      {endNotice || lossPrompt ? (
        <div className="game-modal-overlay game-end-overlay" role="presentation">
          <div
            className="game-modal-card game-end-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-end-title"
          >
            <header className={`game-end-header${isWon && !lossPrompt ? '' : ' is-lost'}`}>
              <button type="button" className="game-modal-close game-end-close" onClick={lossPrompt ? () => setLossPrompt(false) : closeEndNotice} aria-label="Close" autoFocus />
              <div className="game-end-heading">
                <span className="game-end-eyebrow">{isWon && !lossPrompt ? wonEyebrow : lostEyebrow}</span>
                <h2
                  id="game-end-title"
                  className="game-end-message"
                  aria-label={isWon && !lossPrompt ? `${wonTitle}. ${winMessage}` : lossPrompt ? `${lostTitle}.` : `${lostTitle}. ${isComplete && doomed && !progress.playFrozen ? 'Resigned.' : loseMessage}`}
                >
                  {isWon && !lossPrompt ? wonTitle : lostTitle}
                </h2>
              </div>
            </header>
            <div className="game-end-summary">
              <div className="game-end-stat">
                <span className="game-end-stat-value">{wordsLeft}</span>
                <span className="game-end-stat-label">Words left</span>
              </div>
              <div className="game-end-stat">
                <span className="game-end-stat-value">{attemptsLeft}</span>
                <span className="game-end-stat-label">Attempts left</span>
              </div>
              <div className="game-end-stat">
                <span className="game-end-stat-value">{averageLeft == null ? '—' : averageLeft.toFixed(2)}</span>
                <span className="game-end-stat-label">Average left</span>
              </div>
            </div>
            {lossPrompt ? (
              <section className="game-end-content hydra-loss-prompt">
                <p>You have more words remaining than guesses.<br />Would you like to keep playing anyway?</p>
                <div className="hydra-loss-actions">
                  <button type="button" onClick={() => setLossPrompt(false)}>Keep playing</button>
                  <button type="button" onClick={() => { setLossPrompt(false); resign(); }}>Quit</button>
                </div>
              </section>
            ) : (
              <>
                <ResultDistribution
                  title="Attempts Left distribution"
                  values={resultAttempts}
                  minimum={0}
                  maximum={Math.max(maxGuesses - boardCount, ...resultAttempts)}
                  current={isWon ? attemptsLeft : undefined}
                  losses={resultLosses}
                  lossCurrent={!isWon}
                  higherIsBetter
                  hideEmptyAbove={2}
                />
                {isWon ? null : (
                  <section className="game-end-content">
                    <h3 className="game-end-section-title">Remaining words</h3>
                    <ol className="game-end-words">
                      {targets.map((word, i) => {
                        const guesses = boardGuesses[i] || [];
                        const last = guesses[guesses.length - 1];
                        if (last && isWinningGuessForLanguage(last, word, language)) return null;
                        return (
                          <li key={i}>
                            <span className="game-end-index" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                            <span className="game-end-word" dir="auto">{word}</span>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}
      {showCalendar && (
        <div className="game-modal-overlay calendar-popup-overlay" onClick={() => setShowCalendar(false)} role="presentation">
          <div
            className="game-modal-card calendar-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-dialog-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="game-modal-header">
              <h2 id="calendar-dialog-title">Daily games</h2>
              <div className="game-modal-header-actions">
                <button
                  type="button"
                  className="calendar-today-button"
                  onClick={() => {
                    handleDateChange(formatDate());
                    setShowCalendar(false);
                  }}
                >
                  Today
                </button>
                <button type="button" className="game-modal-close" onClick={() => setShowCalendar(false)} aria-label="Close calendar">
                  ×
                </button>
              </div>
            </div>
            <Calendar
              games={calendarFeed}
              currentMonth={calendarMonth}
              onMonthChange={setCalendarMonth}
              onDateClick={(date: string) => {
                handleDateChange(date);
                setShowCalendar(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
