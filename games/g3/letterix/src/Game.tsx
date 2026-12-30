import React, { useEffect, useMemo, useRef, useState } from 'react';
import { calendarMonthForSelection } from '../../../../app/daily/variantVisit.js';
import { mountHeaderChrome } from '../../../../app/play/header-chrome.js';
import { GameConfig } from '../../../../app/play/GameConfig.jsx';
import { openHelp } from '@wordaholic/help';
import { openMarkedWordReport } from '../../../../app/shell/word-report.js';
import helpTopic from '../help/topic.js';
import { reportStats } from '@wordaholic/stats';
import { setSessionActive } from '@wordaholic/updates';
import type { Lexicon } from './lexicon.ts';
import { contiguousColumnWord, contiguousRowWord, marksColumn, missingUnselect } from './marks.ts';
import { fitCell, localCalendarDate, PARAMS, percentFromUnit, speedFactor, speedUnit, wallThickness } from './params.ts';
import { Calendar } from './Calendar.tsx';
import { formatCompletedAt, formatMonthName, formatPlayDuration, formatRankDate, placeOf, rankedGames, scoreAverages } from './ranking.ts';
import { drawField, drawReveal, pointerToCell, type RevealedLine } from './render.ts';
import {
  dropBlocked,
  hardDrop,
  moveToColumn,
  offerPoints,
  clearMissingWord,
  commitMissingWord,
  pieceAt,
  selectPiece,
  selectTop,
  selectedPiece,
  setCellSize,
  setPaused,
  setSpeedPercent,
  start,
  tick,
  tryMove,
  type Sim,
} from './sim.ts';
import {
  freshSim,
  GAME_ID,
  listLanguageScores,
  listVariantRuns,
  listVariantScores,
  loadRun,
  loadScores,
  storedScore,
  storedPlayMs,
  storedWords,
  loadPrefs,
  savePrefs,
  saveRun,
  saveScores,
  type ScoreRecord,
} from './storage.ts';

type Hud = {
  phase: Sim['phase'];
  paused: boolean;
  score: number;
  points: number;
  seconds: number;
  column: number | null;
  letter: string;
  dropBlocked: boolean;
  choice: Sim['choice'];
  speedPct: number;
};

function notPlaying(sim: Pick<Sim, 'paused' | 'phase'>): boolean {
  return sim.paused || sim.phase === 'ready' || sim.phase === 'over';
}

function inProgress(phase: Sim['phase'] | undefined): boolean {
  return phase === 'fall' || phase === 'decide' || phase === 'settle' || phase === 'flush';
}

function readHud(sim: Sim): Hud {
  const piece = selectedPiece(sim);
  const heldLetter = sim.held ? sim.grid[sim.held.row]?.[sim.held.col] : null;
  return {
    phase: sim.phase,
    paused: sim.paused,
    score: sim.score,
    points: offerPoints(sim),
    seconds: Math.max(0, Math.ceil(sim.decideMsLeft / 100) / 10),
    column: piece ? piece.col + 1 : sim.held && heldLetter ? sim.held.col + 1 : null,
    letter: piece?.letter || heldLetter || '',
    dropBlocked: dropBlocked(sim),
    choice: sim.choice,
    speedPct: sim.speedPct,
  };
}

export const Game: React.FC<{
  lex: Lexicon;
  language: string;
  languages: { code: string; name: string; flag: string }[];
  onLanguageChange: (code: string) => void;
  initialW: number;
  initialH: number;
  endTitle: string;
  endEyebrow: string;
  completedWord: string;
  durationWord: string;
}> = ({
  lex,
  language,
  languages,
  onLanguageChange,
  initialW,
  initialH,
  endTitle,
  endEyebrow,
  completedWord,
  durationWord,
}) => {
  const headerBarRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const revealCanvasRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<Sim | null>(null);
  const scoresRef = useRef<ScoreRecord | null>(null);
  const liveRef = useRef(false);
  const savedRev = useRef(-1);
  const [W, setW] = useState(initialW);
  const [H, setH] = useState(initialH);
  const [date, setDate] = useState(localCalendarDate);
  const [hud, setHud] = useState<Hud | null>(null);
  const [scores, setScores] = useState<ScoreRecord | null>(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => calendarMonthForSelection(localCalendarDate()));
  const [showStats, setShowStats] = useState(false);
  const [openMenu, setOpenMenu] = useState<'language' | 'language-menu' | 'language-sheet' | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const stickySpeedRef = useRef(0);
  const dragRef = useRef<{
    yFromFloor: number;
    pieceId: number | null;
    pieceY: number | null;
    fallenPx: number;
    dropped: boolean;
    column: number;
    columnUnits: number;
  } | null>(null);
  const [speedPref, setSpeedPref] = useState(0);
  const [speedExpanded, setSpeedExpanded] = useState(false);
  const speedStartRef = useRef<HTMLDivElement>(null);
  const speedButtonRef = useRef<HTMLButtonElement>(null);
  const speedMenuRef = useRef<HTMLDivElement>(null);
  const [history, setHistory] = useState<{ language: string; W: number; H: number; rows: ScoreRecord[] } | null>(null);
  const [pausedRuns, setPausedRuns] = useState<{ language: string; W: number; H: number; runs: { date: string; score: number }[] } | null>(null);
  const [statsLanguage, setStatsLanguage] = useState(language);
  const [statsRows, setStatsRows] = useState<ScoreRecord[]>([]);
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const anchorRef = useRef<{ r: number; c: number } | null>(null);
  const revealRef = useRef<RevealedLine | null>(null);
  const [showEnd, setShowEnd] = useState(false);
  const [justFinished, setJustFinished] = useState(false);
  const resultButtonRef = useRef<HTMLButtonElement>(null);
  const tapRef = useRef<{
    row: number;
    col: number;
    x: number;
    y: number;
    columnUnits: number;
    yFromFloor: number;
    top: boolean;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    let cancel = false;
    simRef.current = null;
    setHud(null);
    anchorRef.current = null;
    revealRef.current = null;
    tapRef.current = null;
    setAnchor(null);
    setJustFinished(false);
    void (async () => {
      const [saved, record, prefs] = await Promise.all([
        loadRun(language, W, H, date, lex),
        loadScores(language, W, H, date),
        loadPrefs(),
      ]);
      if (cancel) return;
      const remembered = percentFromUnit(prefs?.speed ?? 0);
      stickySpeedRef.current = remembered;
      const sim =
        saved ||
        freshSim({
          W,
          H,
          language,
          date,
          lex,
          A: PARAMS.Amin,
        });
      if (!saved) {
        setSpeedPercent(sim, remembered);
        setSpeedPref(remembered);
      } else if (sim.phase !== 'over') setSpeedPref(sim.speedPct);
      else setSpeedPref(remembered);
      const finishedScore = storedScore(record);
      if (finishedScore != null && sim.phase === 'ready') {
        sim.phase = 'over';
        sim.score = finishedScore;
        sim.words = storedWords(record);
      }
      const slot = slotRef.current;
      if (slot && slot.clientWidth > 8 && slot.clientHeight > 8) {
        setCellSize(sim, fitCell(slot.clientWidth, slot.clientHeight, sim.W, sim.H));
      }
      simRef.current = sim;
      liveRef.current = sim.phase !== 'ready' && sim.phase !== 'over';
      savedRev.current = sim.phase === 'ready' ? -1 : sim.revision;
      scoresRef.current = record;
      setScores(record);
      setHud(readHud(sim));
      void savePrefs(W, H, speedUnit(stickySpeedRef.current));
    })();
    return () => {
      cancel = true;
    };
  }, [W, H, date, language, lex]);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    const apply = () => {
      const sim = simRef.current;
      if (!sim || slot.clientWidth < 8 || slot.clientHeight < 8) return;
      setCellSize(sim, fitCell(slot.clientWidth, slot.clientHeight, sim.W, sim.H));
    };
    const observer = new ResizeObserver(apply);
    observer.observe(slot);
    apply();
    return () => observer.disconnect();
  }, [W, H]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let lastSig = '';
    const loop = (now: number) => {
      const sim = simRef.current;
      const canvas = canvasRef.current;
        if (sim && canvas) {
        tick(sim, now - last);
        last = now;
        const ctx = canvas.getContext('2d');
        const revealCanvas = revealCanvasRef.current;
        const revealCtx = revealCanvas?.getContext('2d') ?? null;
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const slot = slotRef.current;
          if (slot && slot.clientWidth > 8 && slot.clientHeight > 8) {
            setCellSize(sim, fitCell(slot.clientWidth, slot.clientHeight, sim.W, sim.H));
          }
          const width = canvasFieldWidth(sim);
          const height = canvasFieldHeight(sim);
          const bw = Math.max(1, Math.round(width * dpr));
          const bh = Math.max(1, Math.round(height * dpr));
          if (canvas.width !== bw || canvas.height !== bh) {
            canvas.width = bw;
            canvas.height = bh;
          }
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
          canvas.style.setProperty('--entry-height', `${sim.E * sim.A}px`);
          canvas.style.setProperty('--field-wall', `${wallThickness(sim.A)}px`);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawField(ctx, sim, now, anchorRef.current, revealRef.current);
          if (revealCanvas && revealCtx) {
            if (revealCanvas.width !== bw || revealCanvas.height !== bh) {
              revealCanvas.width = bw;
              revealCanvas.height = bh;
            }
            revealCanvas.style.width = `${width}px`;
            revealCanvas.style.height = `${height}px`;
            revealCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawReveal(revealCtx, sim, anchorRef.current, revealRef.current);
          }
        }
        const next = readHud(sim);
        const sig = `${next.phase}|${next.paused}|${next.score}|${next.points}|${next.seconds}|${next.column}|${next.letter}|${next.dropBlocked}|${next.choice}|${next.speedPct}`;
        if (sig !== lastSig) {
          lastSig = sig;
          setHud(next);
        }
        if (sim.phase !== 'ready' && sim.revision !== savedRev.current) {
          savedRev.current = sim.revision;
          void saveRun(sim);
        }
        if (sim.phase === 'over' && liveRef.current) {
          liveRef.current = false;
          const finished = sim;
          setJustFinished(true);
          void loadScores(finished.language, finished.W, finished.H, finished.date).then(async (existing) => {
            const record = await saveScores(finished, existing);
            scoresRef.current = record;
            setScores(record);
            reportStats({ games: { [GAME_ID]: { [`${finished.language},${finished.W},${finished.H}`]: 1 } } });
          });
        }
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    setSessionActive(GAME_ID, Boolean(hud && hud.phase !== 'ready' && hud.phase !== 'over'));
    return () => setSessionActive(GAME_ID, false);
  }, [hud]);

  useEffect(() => {
    const bar = headerBarRef.current;
    return bar ? mountHeaderChrome(bar) : undefined;
  }, [hud?.phase, hud?.paused, hud?.score, hud?.speedPct]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const sim = simRef.current;
      if (!sim) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (!notPlaying(sim)) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          tryMove(sim, -1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          tryMove(sim, 1);
        } else if (event.key === ' ') {
          event.preventDefault();
          hardDrop(sim);
        }
        return;
      }
      if (event.key === 'p' || event.key === 'P') {
        event.preventDefault();
        if (sim.paused) chooseReveal(null);
        setPaused(sim, !sim.paused);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const inWordReport = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('[data-word-report]'));
    const hideKeyboard = () => {
      const vk = (navigator as Navigator & { virtualKeyboard?: { hide: () => void } }).virtualKeyboard;
      vk?.hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (inWordReport(event.target)) return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
      target.blur();
      hideKeyboard();
    };
    const onTouchStart = (event: TouchEvent) => {
      if (inWordReport(event.target)) return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
      event.preventDefault();
      target.blur();
    };
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('touchstart', onTouchStart, true);
    };
  }, []);

  const paused = Boolean(hud?.paused);
  const locked = !paused && inProgress(hud?.phase);
  const configShown = configOpen && !locked;
  const playing = Boolean(hud && !notPlaying(hud));
  const showTransport = Boolean(hud && !paused && inProgress(hud.phase));
  const beforeStart = !hud || hud.phase === 'ready';
  useEffect(() => {
    if (locked) setConfigOpen(false);
  }, [locked]);

  useEffect(() => {
    if (playing) setSpeedExpanded(false);
  }, [playing]);

  useEffect(() => {
    if (!speedExpanded) return;
    const onPointer = (event: PointerEvent) => {
      const root = speedStartRef.current;
      const menu = speedMenuRef.current;
      if (event.target instanceof Node && (root?.contains(event.target) || menu?.contains(event.target))) return;
      setSpeedExpanded(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setSpeedExpanded(false);
      speedButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [speedExpanded]);

  const dayResults = useMemo(() => {
    const map = new Map<string, { score: number; paused?: boolean }>();
    const runs = pausedRuns && pausedRuns.language === language && pausedRuns.W === W && pausedRuns.H === H
      ? pausedRuns.runs
      : [];
    for (const run of runs) map.set(run.date, { score: run.score, paused: true });
    const sim = simRef.current;
    if (sim && sim.language === language && sim.W === W && sim.H === H && inProgress(sim.phase)) {
      const existing = map.get(sim.date);
      if (!existing || existing.paused) map.set(sim.date, { score: sim.score, paused: true });
    }
    const rows = history && history.language === language && history.W === W && history.H === H ? history.rows : [];
    for (const row of rows) {
      const score = storedScore(row);
      if (score != null) map.set(row.game_date, { score });
    }
    return map;
  }, [pausedRuns, history, hud, language, W, H]);
  const statTable = useMemo(() => buildStatTable(statsRows, localCalendarDate()), [statsRows]);
  const statWidths = useMemo(() => axisValues(PARAMS.Wmin, PARAMS.Wmax), []);
  const statHeights = useMemo(() => axisValues(PARAMS.Hmin, PARAMS.Hmax), []);

  useEffect(() => {
    if (!showCalendar && hud?.phase !== 'over') return;
    let cancel = false;
    void Promise.all([listVariantScores(language, W, H), listVariantRuns(language, W, H)]).then(([rows, runs]) => {
      if (cancel) return;
      setHistory({ language, W, H, rows });
      setPausedRuns({ language, W, H, runs });
    });
    return () => {
      cancel = true;
    };
  }, [showCalendar, hud?.phase, language, W, H, scores]);

  useEffect(() => {
    if (!showStats) return;
    let cancel = false;
    void listLanguageScores(statsLanguage).then((rows) => {
      if (!cancel) setStatsRows(rows);
    });
    return () => {
      cancel = true;
    };
  }, [showStats, statsLanguage]);

  function nudge(dir: -1 | 1) {
    const sim = simRef.current;
    if (sim) tryMove(sim, dir);
  }

  function dropOrStart() {
    const sim = simRef.current;
    if (!sim || sim.paused) return;
    if (sim.phase !== 'ready' && sim.phase !== 'decide') hardDrop(sim);
  }

  async function persistInProgress() {
    const sim = simRef.current;
    if (!sim || !inProgress(sim.phase)) return;
    await saveRun(sim);
  }

  function pickDate(next: string) {
    if (locked) return;
    if (!next || next > localCalendarDate()) return;
    void (async () => {
      const sim = simRef.current;
      if (sim && sim.date !== next) await persistInProgress();
      setDate(next);
      setShowCalendar(false);
    })();
  }

  function switchLanguage(code: string) {
    if (code === language || locked) return;
    void (async () => {
      await persistInProgress();
      onLanguageChange(code);
    })();
  }

  function begin(sim: Sim) {
    start(sim);
    liveRef.current = true;
    setHud(readHud(sim));
  }

  function chooseAnchor(cell: { r: number; c: number } | null) {
    anchorRef.current = cell;
    setAnchor(cell);
  }

  function chooseReveal(line: RevealedLine | null) {
    const prev = revealRef.current;
    const same = Boolean(prev && line && prev.axis === line.axis && prev.index === line.index);
    revealRef.current = line;
    if (!same) chooseAnchor(null);
  }

  function tapSettledLetter(row: number, col: number) {
    const sim = simRef.current;
    if (!sim || sim.phase === 'ready') return;
    const line = revealRef.current;
    if (sim.paused) {
      if (!line) return;
      if (line.axis === 'row' && row !== line.index) return;
      if (line.axis === 'col' && col !== line.index) return;
    }
    const letter = sim.grid[row]?.[col];
    if (!letter) return;
    if (sim.bonus[row]?.[col]?.missing) {
      const run = missingUnselect(sim.grid, (r, c) => Boolean(sim.bonus[r]?.[c]?.missing), row, col, sim.rtl, sim);
      if (run) clearMissingWord(sim, run.word, run.cells);
      chooseAnchor(null);
      return;
    }
    const current = anchorRef.current;
    if (current && current.r === row && current.c === col) {
      chooseAnchor(null);
      return;
    }
    if (current && sim.grid[current.r]?.[current.c]) {
      const columns = marksColumn(Boolean(sim.paused && line?.axis === 'col'), sim.phase === 'over', current.c, col);
      const run = columns
        ? contiguousColumnWord(sim.grid, { row: current.r, col: current.c }, { row, col }, sim)
        : contiguousRowWord(sim.grid, { row: current.r, col: current.c }, { row, col }, sim.rtl, sim);
      if (run) {
        commitMissingWord(sim, run.word, run.cells);
        chooseAnchor(null);
        return;
      }
    }
    chooseAnchor({ r: row, c: col });
  }

  function beginDrag(sim: Sim, canvas: HTMLCanvasElement, event: React.PointerEvent<HTMLCanvasElement>, pending: NonNullable<typeof tapRef.current>) {
    const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
    const piece = pieceAt(sim, pending.col, pending.yFromFloor);
    const grabbed = piece ? (selectPiece(sim, piece.id), true) : selectTop(sim, pending.row, pending.col);
    if (!grabbed) return false;
    chooseAnchor(null);
    canvas.dataset.drag = '1';
    dragRef.current = {
      yFromFloor: pending.yFromFloor,
      pieceId: piece?.id ?? null,
      pieceY: piece?.yPx ?? null,
      fallenPx: 0,
      dropped: false,
      column: piece?.col ?? pending.col,
      columnUnits: pending.columnUnits,
    };
    moveToColumn(sim, pending.col + dragSteps(hit.columnUnits - pending.columnUnits));
    dropIfSwipedDown(sim, hit.yFromFloor);
    return true;
  }

  function openReport() {
    const sim = simRef.current;
    const normalize = sim?.normalize ?? ((word: string) => word.toLowerCase());
    const scored = mergeWords([...(sim?.words ?? []), ...storedWords(scores)], normalize);
    const questionableMarked = (sim?.marks ?? []).filter((mark) => mark.kind === 'questionable').map((mark) => mark.word);
    const missing = (sim?.marks ?? []).filter((mark) => mark.kind === 'missing').map((mark) => mark.word);
    openMarkedWordReport({
      game: 'letterix',
      language,
      questionable: mergeWords([...scored, ...questionableMarked], normalize),
      questionableChecked: questionableMarked,
      missing: mergeWords(missing, normalize),
    });
  }

  useEffect(() => {
    setShowEnd(hud?.phase === 'over');
  }, [hud?.phase, language, W, H, date]);

  useEffect(() => {
    if (!showEnd || hud?.phase !== 'over') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShowEnd(false);
      resultButtonRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showEnd, hud?.phase]);

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;
    if (sim.paused) {
      const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
      const rows = sim.H + sim.E;
      if (hit.columnUnits < 0 || hit.columnUnits >= sim.W) {
        if (hit.row >= 0 && hit.row < rows) chooseReveal({ axis: 'row', index: hit.row });
        return;
      }
      if (hit.row < 0) {
        chooseReveal({ axis: 'col', index: hit.col });
        return;
      }
      if (hit.row >= rows) return;
      const shown = revealRef.current;
      // Keep a shown column so a double-click can mark the word down that column.
      if (shown?.axis === 'col' && shown.index === hit.col) return;
      const letter = Boolean(sim.grid[hit.row]?.[hit.col]);
      chooseReveal(letter ? { axis: 'row', index: hit.row } : { axis: 'col', index: hit.col });
      return;
    }
    const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
    const inside =
      hit.columnUnits >= 0 &&
      hit.columnUnits < sim.W &&
      hit.row >= 0 &&
      hit.row < sim.H + sim.E;
    const piece = inside ? pieceAt(sim, hit.col, hit.yFromFloor) : null;
    if (piece) {
      tapRef.current = null;
      selectPiece(sim, piece.id);
      canvas.setPointerCapture(event.pointerId);
      canvas.dataset.drag = '1';
      dragRef.current = {
        yFromFloor: hit.yFromFloor,
        pieceId: piece.id,
        pieceY: piece.yPx,
        fallenPx: 0,
        dropped: false,
        column: piece.col,
        columnUnits: hit.columnUnits,
      };
      return;
    }
    dragRef.current = null;
    const settled = inside && Boolean(sim.grid[hit.row]?.[hit.col]);
    if (!settled || sim.phase === 'ready' || sim.phase === 'over') return;
    let top = true;
    for (let r = sim.grid.length - 1; r >= 0; r--) {
      if (sim.grid[r][hit.col]) {
        top = r === hit.row;
        break;
      }
    }
    const movableTop = top && sim.phase === 'fall';
    if (movableTop) {
      selectTop(sim, hit.row, hit.col);
      chooseAnchor(null);
    }
    tapRef.current = {
      row: hit.row,
      col: hit.col,
      x: event.clientX,
      y: event.clientY,
      columnUnits: hit.columnUnits,
      yFromFloor: hit.yFromFloor,
      top: movableTop,
      moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
  }

  /** Columns the letter should shift so a half-cell of finger travel snaps either way. */
  function dragSteps(delta: number): number {
    if (delta === 0) return 0;
    return Math.trunc(delta + Math.sign(delta) * 0.5);
  }

  /**
   * A downward drag of five cells or more, beyond the grabbed letter's own fall, drops it.
   * Finger travel that only follows the letter while it is held does not count.
   */
  function dropIfSwipedDown(sim: Sim, yFromFloor: number) {
    const drag = dragRef.current;
    if (!drag || drag.dropped || !sim.A) return;
    if (drag.pieceId != null && drag.pieceY != null) {
      const grabbed = sim.falling.find((item) => item.id === drag.pieceId);
      if (grabbed) drag.fallenPx = Math.max(drag.fallenPx, drag.pieceY - grabbed.yPx);
    }
    const cellsDown = (drag.yFromFloor - yFromFloor - drag.fallenPx) / sim.A;
    if (cellsDown < 5 || sim.phase !== 'fall' || dropBlocked(sim)) return;
    drag.dropped = true;
    hardDrop(sim);
  }

  function onDoubleClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas || sim.phase === 'ready') return;
    const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
    if (sim.paused || sim.phase === 'over') {
      tapSettledLetter(hit.row, hit.col);
      return;
    }
    const piece = pieceAt(sim, hit.col, hit.yFromFloor);
    if (piece) {
      if (sim.phase !== 'fall') return;
      selectPiece(sim, piece.id);
      hardDrop(sim);
      return;
    }
    tapSettledLetter(hit.row, hit.col);
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;
    const pending = tapRef.current;
    if (pending && canvas.dataset.drag !== '1') {
      const travel = Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
      if (travel < Math.max(8, sim.A * 0.35)) return;
      pending.moved = true;
      if (pending.top) beginDrag(sim, canvas, event, pending);
      return;
    }
    if (canvas.dataset.drag !== '1') return;
    const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
    const drag = dragRef.current;
    if (!drag || drag.dropped) return;
    moveToColumn(sim, drag.column + dragSteps(hit.columnUnits - drag.columnUnits));
    dropIfSwipedDown(sim, hit.yFromFloor);
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;
    if (tapRef.current) tapRef.current = null;
    if (canvas.dataset.drag !== '1') return;
    const hit = pointerToCell(sim, canvas, event.clientX, event.clientY);
    const drag = dragRef.current;
    if (drag && !drag.dropped) {
      moveToColumn(sim, drag.column + dragSteps(hit.columnUnits - drag.columnUnits));
      dropIfSwipedDown(sim, hit.yFromFloor);
    }
    canvas.dataset.drag = '';
    dragRef.current = null;
  }

  function changeSpeed(next: number) {
    const sim = simRef.current;
    if (!sim || !Number.isFinite(next)) return;
    const clamped = Math.min(PARAMS.speedMax, Math.max(0, Math.round(next)));
    stickySpeedRef.current = clamped;
    setSpeedPref(clamped);
    void savePrefs(W, H, speedUnit(clamped));
    if (sim.phase === 'over') return;
    setSpeedPercent(sim, clamped);
    setHud(readHud(sim));
  }

  const widths = sizeOptions(PARAMS.Wmin, PARAMS.Wmax, W);
  const heights = sizeOptions(PARAMS.Hmin, PARAMS.Hmax, H);
  const sizeControl = (axis: 'W' | 'H') => (
    <div className="setting-field">
      <select
        className="header-dropdown"
        aria-label={axis === 'W' ? 'Width' : 'Height'}
        value={axis === 'W' ? W : H}
        disabled={locked}
        onChange={(event) => setSize(axis, Number(event.target.value))}
      >
        {(axis === 'W' ? widths : heights).map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </div>
  );
  const canMove = hud?.phase === 'fall' && !hud.paused;
  const canDrop = !hud?.paused && hud?.phase === 'fall' && Boolean(hud.letter) && !hud.dropBlocked;
  const setup = !hud || notPlaying(hud);
  const score = hud?.score ?? 0;
  const scoreDigits = String(score);
  const scorePadding = '0'.repeat(Math.max(0, 5 - scoreDigits.length));
  const speedShown = Math.round(hud?.phase === 'over' ? speedPref : hud?.speedPct ?? speedPref);
  const speedOptions = Array.from({ length: 11 }, (_, index) => index * 10);
  if (!speedOptions.includes(speedShown)) speedOptions.push(speedShown);
  speedOptions.sort((a, b) => a - b);
  const speedMultiplier = (percent: number) => String(Number(speedFactor(percent).toFixed(2)));
  const isToday = !date || date === localCalendarDate();
  const endWords = simRef.current?.phase === 'over' ? simRef.current.words : storedWords(scores);
  const today = localCalendarDate();
  const variantRows = history && history.language === language && history.W === W && history.H === H ? history.rows : [];
  const rankingRows = (() => {
    if (hud?.phase !== 'over') return variantRows;
    if (variantRows.some((row) => row.game_date === date)) return variantRows;
    return [
      ...variantRows,
      {
        id: `pending:${date}`,
        gameId: GAME_ID,
        kind: 'game' as const,
        language,
        W,
        H,
        game_date: date,
        score: hud.score,
        is_complete: 1 as const,
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      },
    ];
  })();
  const rankingReady = Boolean(history && history.language === language && history.W === W && history.H === H);
  const ranked = rankedGames(rankingRows, today);
  const endRank = rankingReady && hud?.phase === 'over' ? placeOf(ranked, date, hud.score) : null;
  const endAverages = rankingReady ? scoreAverages(ranked, today) : null;
  const bestThree = ranked.slice(0, 3);
  const playMs = storedPlayMs(scores) ?? (simRef.current?.playMs && simRef.current.playMs > 0 ? simRef.current.playMs : null);
  const completedLabel = formatCompletedAt(scores?.completed_at);
  const showCompleted = hud?.phase === 'over' && !justFinished && Boolean(completedLabel);
  const showDuration = hud?.phase === 'over' && Boolean(playMs);
  const showPastMeta = showCompleted || showDuration;

  return (
    <div className="letterix game-container" data-phase={hud?.phase || 'ready'} data-playing={playing || undefined}>
      <header className="header-section">
        <div className="game-header-bar" ref={headerBarRef} data-header-react="">
          <div className="header-cluster game-header-side game-header-left">
            <div className="header-cluster-fit" data-header-fit>
              <a href="/" className="header-brand-home" aria-label="Wordaholic home">
                <img className="header-brand-home-svg" src="/brand/wordaholic-mark.svg" width={34} height={34} alt="" />
              </a>
              <span className="header-game-name">
                Lettrix
              </span>
            <div className="header-icon-cluster" data-header-chrome="icons">
              {hud?.phase === 'over' ? (
                <button
                  type="button"
                  className="help-trigger help-trigger--game header-report-button"
                  aria-label="Report words"
                  onClick={openReport}
                >
                  <img src="/icons/alert.svg" alt="" />
                </button>
              ) : (
                <button type="button" className="help-trigger help-trigger--game" aria-label="Manual" disabled={playing} onClick={() => { if (playing) return; openHelp(helpTopic); }}>
                  <img src="/icons/help.svg" width={20} height={20} alt="" aria-hidden="true" />
                </button>
              )}
              <button type="button" className="header-icon-button header-statistics-trigger" data-header-chrome="stat" aria-label="Statistics" disabled={playing} onClick={() => { if (playing) return; setStatsLanguage(language); setShowStats(true); }}>
                <img src="/icons/statistics.svg" width={20} height={20} alt="" aria-hidden="true" />
              </button>
            </div>
            <div className="header-more" data-header-chrome="more">
              <button type="button" className="header-icon-button" aria-label="Game menu" aria-haspopup="menu" aria-expanded="false" disabled={playing}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="12" cy="5" r="2"></circle>
                  <circle cx="12" cy="12" r="2"></circle>
                  <circle cx="12" cy="19" r="2"></circle>
                </svg>
              </button>
              <ul className="header-more-menu hidden" role="menu" aria-label="Game menu">
                <li role="none">
                  {hud?.phase === 'over' ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={openReport}
                    >
                      <img src="/icons/alert.svg" alt="" width={18} height={18} />
                      <span>Report</span>
                    </button>
                  ) : (
                    <button type="button" role="menuitem" disabled={playing} onClick={() => { if (playing) return; openHelp(helpTopic); }}>
                      <img src="/icons/help.svg" width={18} height={18} alt="" aria-hidden="true" />
                      <span>Manual</span>
                    </button>
                  )}
                </li>
                <li role="none">
                  <button type="button" role="menuitem" disabled={playing} onClick={() => { if (playing) return; setStatsLanguage(language); setShowStats(true); }}>
                    <img src="/icons/statistics.svg" width={18} height={18} alt="" aria-hidden="true" />
                    <span>Statistics</span>
                  </button>
                </li>
              </ul>
            </div>
            </div>
          </div>
          <div className="letterix-score-group">
          <div className="letterix-score-anchor">
          <div className="letterix-score-lockup" data-header-fit ref={speedStartRef}>
            {hud?.phase === 'over' ? (
              <button ref={resultButtonRef} type="button" className="letterix-score letterix-score--results" aria-label={`Score ${score}. View game results`} onClick={() => setShowEnd(true)}>
                <strong data-score={score}><span className="letterix-score-padding" aria-hidden="true">{scorePadding}</span>{scoreDigits}</strong>
              </button>
            ) : (
              <div className="letterix-score" aria-label={`Score ${score}`}>
                <strong data-score={score}><span className="letterix-score-padding" aria-hidden="true">{scorePadding}</span>{scoreDigits}</strong>
              </div>
            )}
            <button
              ref={speedButtonRef}
              type="button"
              className="letterix-speed-trigger"
              aria-label={`Speed boost ${speedShown}%`}
              aria-haspopup="dialog"
              aria-expanded={speedExpanded}
              disabled={!hud || playing}
              onClick={() => setSpeedExpanded((open) => !open)}
            >
              <img src="/icons/lightning.svg" width={14} height={20} alt="" aria-hidden="true" />
              <span>{speedShown}%</span>
              <span className="letterix-speed-chevron" aria-hidden="true">▼</span>
            </button>
          </div>
          {speedExpanded && !playing && (
            <div ref={speedMenuRef} className="language-dropdown-list letterix-speed-menu" role="dialog" aria-labelledby="letterix-speed-heading">
              <div className="letterix-speed-columns">
                <span id="letterix-speed-heading">Speed Boost</span>
                <span>Score Multiplier</span>
              </div>
              <div className="letterix-speed-options">
                {speedOptions.map((percent) => (
                  <button
                    key={percent}
                    type="button"
                    className={`language-dropdown-option letterix-speed-option${percent === speedShown ? ' selected' : ''}`}
                    aria-label={`${percent}% speed boost, ×${speedMultiplier(percent)} score multiplier`}
                    aria-pressed={percent === speedShown}
                    autoFocus={percent === speedShown}
                    onClick={() => {
                      changeSpeed(percent);
                      setSpeedExpanded(false);
                      speedButtonRef.current?.focus();
                    }}
                  >
                    <span>{percent}%</span>
                    <span>×{speedMultiplier(percent)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {showTransport && (
            <div className="letterix-pause-fit" data-header-fit>
              <button
                type="button"
                className="letterix-playstop"
                aria-label="Pause"
                onClick={() => {
                  const sim = simRef.current;
                  if (!sim) return;
                  setPaused(sim, true);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="2.4" y="2" width="3" height="10" rx="0.6" fill="currentColor" />
                  <rect x="8.6" y="2" width="3" height="10" rx="0.6" fill="currentColor" />
                </svg>
              </button>
            </div>
          )}
          </div>
          </div>
          <div className="header-right game-header-side game-header-right">
            <div className="header-right-fit" data-header-fit>
            <button
              type="button"
              className="header-icon-button letterix-config-toggle"
              aria-label="Configuration"
              aria-haspopup="menu"
              aria-expanded={configShown}
              disabled={locked}
              onClick={() => {
                if (locked) return;
                setOpenMenu(null);
                setConfigOpen((open) => !open);
              }}
            >
              <img src="/icons/settings.svg" width={20} height={20} alt="" aria-hidden="true" />
            </button>
            <div className="settings header-def">
              <div className="header-def-inline">
                <div data-header-def="date" className="toolbar-mode">
                    <button
                      type="button"
                      className={`date-picker-btn header-dropdown${isToday ? ' is-today' : ''}`}
                      aria-label="Choose daily date"
                      disabled={locked}
                      onClick={() => {
                        if (locked) return;
                        setCalendarMonth(calendarMonthForSelection(date));
                        setShowCalendar(true);
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <rect x="3" y="4" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
                        <line x1="3" y1="8" x2="17" y2="8" stroke="currentColor" strokeWidth="1.5" />
                        <line x1="7" y1="4" x2="7" y2="8" stroke="currentColor" strokeWidth="1.5" />
                        <line x1="13" y1="4" x2="13" y2="8" stroke="currentColor" strokeWidth="1.5" />
                      </svg>
                      <span className="date-display">{formatDateDisplay(date)}</span>
                    </button>
                </div>
                <div data-header-def="language" className="toolbar-picks">
                    <PickMenu
                      label={`Language: ${languages.find((lang) => lang.code === language)?.name || language}`}
                      open={openMenu === 'language'}
                      disabled={locked}
                      onToggle={() => setOpenMenu((menu) => (menu === 'language' ? null : 'language'))}
                      trigger={<span className="language-dropdown-flag" aria-hidden="true">{languages.find((lang) => lang.code === language)?.flag || '🇺🇸'}</span>}
                      options={languages.map((lang) => ({
                        value: lang.code,
                        selected: lang.code === language,
                        label: (
                          <>
                            <span className="language-dropdown-flag" aria-hidden="true">{lang.flag}</span>
                            <span>{lang.name}</span>
                          </>
                        ),
                      }))}
                      onPick={switchLanguage}
                    />
                </div>
                <div data-header-def="other" className="toolbar-picks letterix-grid-size">
                  {sizeControl('W')}
                  <span aria-hidden="true">×</span>
                  {sizeControl('H')}
                </div>
                <div data-header-def="more">
                  <button
                    type="button"
                    className="header-icon-button header-def-trigger"
                    data-header-def-trigger=""
                    aria-label="Game settings"
                    aria-haspopup="menu"
                    aria-expanded="false"
                    disabled={playing}
                  >
                    <img src="/icons/settings.svg" width={20} height={20} alt="" aria-hidden="true" />
                  </button>
                  <GameConfig
                    menu
                    date={(
                      <button
                        type="button"
                        className={`date-picker-btn header-dropdown${isToday ? ' is-today' : ''}`}
                        aria-label="Choose daily date"
                        disabled={locked}
                        onClick={() => {
                          if (locked) return;
                          setCalendarMonth(calendarMonthForSelection(date));
                          setShowCalendar(true);
                        }}
                      >
                        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                          <rect x="3" y="4" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
                          <line x1="3" y1="8" x2="17" y2="8" stroke="currentColor" strokeWidth="1.5" />
                          <line x1="7" y1="4" x2="7" y2="8" stroke="currentColor" strokeWidth="1.5" />
                          <line x1="13" y1="4" x2="13" y2="8" stroke="currentColor" strokeWidth="1.5" />
                        </svg>
                        <span className="date-display">{formatDateDisplay(date)}</span>
                      </button>
                    )}
                    language={(
                      <PickMenu
                        label={`Language: ${languages.find((lang) => lang.code === language)?.name || language}`}
                        open={openMenu === 'language-menu'}
                        disabled={locked}
                        onToggle={() => setOpenMenu((menu) => (menu === 'language-menu' ? null : 'language-menu'))}
                        trigger={(
                          <>
                            <span className="language-dropdown-flag" aria-hidden="true">{languages.find((lang) => lang.code === language)?.flag || '🇺🇸'}</span>
                            <span>{languages.find((lang) => lang.code === language)?.name || language}</span>
                          </>
                        )}
                        options={languages.map((lang) => ({
                          value: lang.code,
                          selected: lang.code === language,
                          label: (
                            <>
                              <span className="language-dropdown-flag" aria-hidden="true">{lang.flag}</span>
                              <span>{lang.name}</span>
                            </>
                          ),
                        }))}
                        onPick={switchLanguage}
                      />
                    )}
                    parameters={[
                      {
                        name: 'Width',
                        value: sizeControl('W'),
                      },
                      {
                        name: 'Height',
                        value: sizeControl('H'),
                      },
                    ]}
                  />
                </div>
              </div>
            </div>
            </div>
          </div>
        </div>
        {configShown && (
          <GameConfig
            className="header-def-menu is-open letterix-config-sheet"
            date={(
              <button
                type="button"
                className={`date-picker-btn header-dropdown${isToday ? ' is-today' : ''}`}
                aria-label="Choose daily date"
                onClick={() => {
                  setCalendarMonth(calendarMonthForSelection(date));
                  setShowCalendar(true);
                }}
              >
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="3" y="4" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
                  <line x1="3" y1="8" x2="17" y2="8" stroke="currentColor" strokeWidth="1.5" />
                  <line x1="7" y1="4" x2="7" y2="8" stroke="currentColor" strokeWidth="1.5" />
                  <line x1="13" y1="4" x2="13" y2="8" stroke="currentColor" strokeWidth="1.5" />
                </svg>
                <span className="date-display">{formatDateDisplay(date)}</span>
              </button>
            )}
            language={(
              <PickMenu
                label={`Language: ${languages.find((lang) => lang.code === language)?.name || language}`}
                open={openMenu === 'language-sheet'}
                onToggle={() => setOpenMenu((menu) => (menu === 'language-sheet' ? null : 'language-sheet'))}
                trigger={(
                  <>
                    <span className="language-dropdown-flag" aria-hidden="true">{languages.find((lang) => lang.code === language)?.flag || '🇺🇸'}</span>
                    <span>{languages.find((lang) => lang.code === language)?.name || language}</span>
                  </>
                )}
                options={languages.map((lang) => ({
                  value: lang.code,
                  selected: lang.code === language,
                  label: (
                    <>
                      <span className="language-dropdown-flag" aria-hidden="true">{lang.flag}</span>
                      <span>{lang.name}</span>
                    </>
                  ),
                }))}
                onPick={switchLanguage}
              />
            )}
            parameters={[
              {
                name: 'Width',
                value: sizeControl('W'),
              },
              {
                name: 'Height',
                value: sizeControl('H'),
              },
            ]}
          />
        )}
      </header>
      <div className="stage" ref={slotRef}>
        <div className={`field${hud?.paused ? ' is-paused' : ''}`}>
          <canvas
            ref={canvasRef}
            className="field-base"
            data-falling={hud?.letter || ''}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={onDoubleClick}
          />
          <canvas ref={revealCanvasRef} className="field-reveal" aria-hidden="true" />
        </div>
        {(beforeStart || paused) && (
          <button type="button" className="letterix-start" aria-label={paused ? 'Resume game' : 'Start game'} onClick={() => {
            const sim = simRef.current;
            if (!sim) return;
            if (sim.paused) {
              chooseReveal(null);
              setPaused(sim, false);
            } else if (sim.phase === 'ready') begin(sim);
          }}>
            <img src="/icons/play.svg" width={108} height={108} alt="" aria-hidden="true" />
          </button>
        )}
        {hud?.phase === 'over' && showEnd && (
          <div className="game-modal-overlay game-end-overlay" role="presentation">
            <div className="game-modal-card game-end-card" role="dialog" aria-modal="true" aria-labelledby="letterix-end-title">
              <header className="game-end-header is-game-over">
                <button type="button" className="game-modal-close game-end-close" onClick={() => { setShowEnd(false); resultButtonRef.current?.focus(); }} aria-label="Close" autoFocus />
                <div className="game-end-heading">
                  <span className="game-end-eyebrow" dir="auto">{endEyebrow}</span>
                  <h2 id="letterix-end-title" className="game-end-message" dir="auto">{endTitle}</h2>
                  {showPastMeta && (
                    <p className="letterix-end-meta" dir="auto">
                      {showCompleted ? `${completedWord} ${completedLabel}` : ''}
                      {showCompleted && showDuration ? ' · ' : ''}
                      {showDuration ? `${durationWord} ${formatPlayDuration(playMs)}` : ''}
                    </p>
                  )}
                </div>
              </header>
              <div className="game-end-summary">
                <div className="game-end-stat">
                  <span className="game-end-stat-value">{hud.score}</span>
                  <span className="game-end-stat-label">Points</span>
                </div>
                <div className="game-end-stat">
                  <span className="game-end-stat-value">{endWords.length}</span>
                  <span className="game-end-stat-label">Words</span>
                </div>
                <div className="game-end-stat">
                  <span className="game-end-stat-value">{endRank ?? '—'}</span>
                  <span className="game-end-stat-label">Rank</span>
                </div>
              </div>
              <section className="game-end-content">
                <h3 className="game-end-section-title">Word list</h3>
                {endWords.length > 0 ? (
                  <div className="letterix-end-words-scroll">
                    <ol className="game-end-words letterix-end-words" dir={lex.rtl ? 'rtl' : 'ltr'}>
                      {endWords.map((word, index) => (
                        <li key={`${index}-${word}`}>
                          <span className="game-end-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                          <span className="game-end-word" dir="auto">{word}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : <p className="game-end-feedback">No words recorded.</p>}
              </section>
              <section className="game-end-content letterix-end-ranks">
                <div className="letterix-end-best">
                  <h3 className="game-end-section-title">Best results</h3>
                  <table className="letterix-end-table">
                    <thead>
                      <tr>
                        <th scope="col">Place</th>
                        <th scope="col">Score</th>
                        <th scope="col">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(rankingReady ? bestThree : []).map((game) => {
                        const place = placeOf(ranked, game.date, game.score);
                        return (
                          <tr key={game.date} className={game.date === date ? 'is-current' : undefined}>
                            <td><PlaceMark place={place} cup={place <= 3} /></td>
                            <td>{game.score}</td>
                            <td>{formatRankDate(game.date)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="letterix-end-averages">
                  <h3 className="game-end-section-title">Averages</h3>
                  <table className="letterix-end-table">
                    <thead>
                      <tr>
                        <th scope="col">Period</th>
                        <th scope="col">Average</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">Life</th>
                        <td>{endAverages?.life ?? '—'}</td>
                      </tr>
                      <tr>
                        <th scope="row">2 weeks</th>
                        <td>{endAverages?.twoWeeks ?? '—'}</td>
                      </tr>
                      <tr>
                        <th scope="row">4 weeks</th>
                        <td>{endAverages?.fourWeeks ?? '—'}</td>
                      </tr>
                      <tr>
                        <th scope="row">This {formatMonthName(today)}</th>
                        <td>{endAverages?.month ?? '—'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
      <div className={`letterix-keys${!hud || hud.phase === 'ready' || hud.phase === 'over' ? ' letterix-keys--idle' : ''}`}>
        <div className="keys-center">
        <Tip label="Move left">
          <button type="button" aria-label="Move left" disabled={!canMove} onClick={() => nudge(-1)}>←</button>
        </Tip>
        <Tip label="Drop">
          <button type="button" className="space" data-action="drop" aria-label="Drop" disabled={!canDrop} onClick={dropOrStart}>
            Space
          </button>
        </Tip>
        <Tip label="Move right">
          <button type="button" aria-label="Move right" disabled={!canMove} onClick={() => nudge(1)}>→</button>
        </Tip>
        </div>
      </div>
      {showCalendar && (
        <div className="game-modal-overlay calendar-popup-overlay" onClick={() => setShowCalendar(false)} role="presentation">
          <div className="game-modal-card calendar-modal-card" role="dialog" aria-modal="true" aria-labelledby="calendar-dialog-title" onClick={(event) => event.stopPropagation()}>
            <div className="game-modal-header">
              <h2 id="calendar-dialog-title">Daily games</h2>
              <div className="game-modal-header-actions">
                <button type="button" className="calendar-today-button" onClick={() => pickDate(localCalendarDate())}>Today</button>
                <button type="button" className="game-modal-close" aria-label="Close calendar" onClick={() => setShowCalendar(false)}>×</button>
              </div>
            </div>
            <Calendar results={dayResults} month={calendarMonth} onMonthChange={setCalendarMonth} onDateClick={pickDate} />
          </div>
        </div>
      )}
      {showStats && (
        <div className="game-modal-overlay" onClick={() => setShowStats(false)} role="presentation">
          <div className="game-modal-card stats-modal-card" role="dialog" aria-modal="true" aria-labelledby="letterix-stats-dialog-title" onClick={(event) => event.stopPropagation()}>
            <div className="game-modal-header">
              <h2 id="letterix-stats-dialog-title">Statistics</h2>
              <button type="button" className="game-modal-close" aria-label="Close statistics" onClick={() => setShowStats(false)}>×</button>
            </div>
            <div className="stats-lang">
              <select
                aria-label="Statistics language"
                value={statsLanguage}
                onChange={(event) => setStatsLanguage(event.target.value)}
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code}>{lang.flag} {lang.name}</option>
                ))}
              </select>
            </div>
            <p className="stats-legend">Each cell, top to bottom: 2 weeks, 4 weeks, life</p>
            <div className="stats-scroll">
            <table className="stats-table">
              <thead>
                <tr>
                  <th rowSpan={2} scope="col">Height</th>
                  <th colSpan={statWidths.length} scope="colgroup">Width</th>
                </tr>
                <tr>
                  {statWidths.map((width) => (
                    <th key={width} scope="col">{width}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {statHeights.map((height) => (
                  <tr key={height}>
                    <th scope="row">{height}</th>
                    {statWidths.map((width) => {
                      const cell = statTable.find((row) => row.W === width && row.H === height);
                      const values = [cell?.twoWeeks, cell?.fourWeeks, cell?.forever];
                      return (
                        <td key={width} aria-label={`Width ${width}, height ${height}`}>
                          <span className="stats-cell">
                            {values.map((value, index) => (
                              <span key={index}>{value ?? ''}</span>
                            ))}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  function setSize(axis: 'W' | 'H', value: number) {
    if (!Number.isFinite(value) || locked) return;
    const next = axis === 'W'
      ? Math.max(PARAMS.Wmin, Math.min(PARAMS.Wmax, Math.round(value)))
      : Math.max(PARAMS.Hmin, Math.min(PARAMS.Hmax, Math.round(value)));
    if ((axis === 'W' ? W : H) === next) return;
    void (async () => {
      await persistInProgress();
      if (axis === 'W') setW(next);
      else setH(next);
    })();
  }

};

function PickMenu({
  label,
  open,
  disabled,
  trigger,
  options,
  onToggle,
  onPick,
}: {
  label: string;
  open: boolean;
  disabled?: boolean;
  trigger: React.ReactNode;
  options: { value: string; selected: boolean; label: React.ReactNode }[];
  onToggle: () => void;
  onPick: (value: string) => void;
}) {
  return (
    <div className="language-dropdown">
      <button
        type="button"
        className="language-dropdown-trigger header-dropdown"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
      >
        {trigger}
        <span className="language-dropdown-chevron" aria-hidden="true">▼</span>
      </button>
      {open && !disabled && (
        <ul className="language-dropdown-list" role="listbox" aria-label={label}>
          {options.map((option) => (
            <li
              key={option.value}
              className={`language-dropdown-option${option.selected ? ' selected' : ''}`}
              role="option"
              aria-selected={option.selected}
              onClick={() => {
                onToggle();
                if (!option.selected) onPick(option.value);
              }}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlaceMark({ place, cup }: { place: number; cup: boolean }) {
  if (!place) return <>—</>;
  const tone = place === 1 ? 'is-gold' : place === 2 ? 'is-silver' : place === 3 ? 'is-bronze' : '';
  return (
    <span className={`letterix-place${cup && tone ? ` ${tone}` : ''}`}>
      {cup && tone ? (
        <svg className="letterix-cup" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 2h8v1.2c1.7.3 3 1.6 3 3.3 0 1.8-1.4 3.2-3.2 3.4C11.2 11.2 10 12 8.8 12.2V13H11v1.5H5V13h2.2v-.8C6 12 4.8 11.2 4.2 9.9 2.4 9.7 1 8.3 1 6.5c0-1.7 1.3-3 3-3.3V2zm0 2.6C3.2 4.9 2.5 5.6 2.5 6.5c0 .9.6 1.6 1.5 1.8V4.6zm8 3.7c.9-.2 1.5-.9 1.5-1.8 0-.9-.7-1.6-1.5-1.9v3.7z" />
        </svg>
      ) : null}
      {place}
    </span>
  );
}

function Tip({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <span className={className ? `tip ${className}` : 'tip'}>
      {children}
      <span className="tip-label" role="tooltip">{label}</span>
    </span>
  );
}

type StatAverages = { W: number; H: number; twoWeeks: number | null; fourWeeks: number | null; forever: number | null };

function dayScore(row: ScoreRecord): number | null {
  return storedScore(row);
}

function shiftIsoDate(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  date.setDate(date.getDate() + days);
  const nextMonth = String(date.getMonth() + 1).padStart(2, '0');
  const nextDay = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${nextMonth}-${nextDay}`;
}

function axisValues(min: number, max: number): number[] {
  const values: number[] = [];
  for (let n = min; n <= max; n++) values.push(n);
  return values;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function buildStatTable(rows: ScoreRecord[], today: string): StatAverages[] {
  const twoWeeks = shiftIsoDate(today, -13);
  const fourWeeks = shiftIsoDate(today, -27);
  const table: StatAverages[] = [];
  for (let W = PARAMS.Wmin; W <= PARAMS.Wmax; W++) {
    for (let H = PARAMS.Hmin; H <= PARAMS.Hmax; H++) {
      const scores = rows
        .filter((row) => Number(row.W) === W && Number(row.H) === H)
        .map((row) => ({ date: String(row.game_date), score: dayScore(row) }))
        .filter((row): row is { date: string; score: number } => row.score != null && row.date <= today);
      const windowMean = (from: string) => mean(scores.filter((row) => row.date >= from).map((row) => row.score));
      table.push({
        W,
        H,
        twoWeeks: windowMean(twoWeeks),
        fourWeeks: windowMean(fourWeeks),
        forever: mean(scores.map((row) => row.score)),
      });
    }
  }
  return table;
}

function sizeOptions(min: number, max: number, current: number): number[] {
  const lo = Math.min(min, current);
  const hi = Math.max(min, max, current);
  const values: number[] = [];
  for (let n = lo; n <= hi; n++) values.push(n);
  return values;
}

function formatDateDisplay(selectedDate: string): string {
  const today = localCalendarDate();
  if (!selectedDate || selectedDate === today) return 'today';
  const [yearStr, monthStr, dayStr] = selectedDate.split('-');
  const selected = new Date(Number(yearStr), Number(monthStr) - 1, Number(dayStr));
  const [ty, tm, td] = today.split('-');
  const todayDate = new Date(Number(ty), Number(tm) - 1, Number(td));
  const diffDays = Math.round((todayDate.getTime() - selected.getTime()) / 86400000);
  if (diffDays === 1) return 'yesterday';
  const startOfWeek = new Date(todayDate);
  startOfWeek.setDate(todayDate.getDate() - todayDate.getDay());
  const endOfWeek = new Date(startOfWeek);
  endOfWeek.setDate(startOfWeek.getDate() + 6);
  if (selected >= startOfWeek && selected <= endOfWeek) return selected.toLocaleDateString('en-US', { weekday: 'long' });
  const month = selected.toLocaleDateString('en-US', { month: 'short' });
  const day = selected.getDate();
  if (selected.getFullYear() === todayDate.getFullYear()) return `${month} ${day}`;
  return `${month} ${day}, ${selected.getFullYear()}`;
}

function mergeWords(words: string[], normalize: (word: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const word = String(raw || '').trim();
    const key = normalize(word);
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}

function canvasFieldWidth(sim: Sim): number {
  return sim.W * sim.A + Math.max(4, Math.round(sim.A * 0.16)) * 2;
}

function canvasFieldHeight(sim: Sim): number {
  return (sim.H + sim.E) * sim.A + Math.max(4, Math.round(sim.A * 0.16));
}

function offerCell(sim: Sim, row: number, col: number): boolean {
  return sim.offer.some((match) => match.cells.some((cell) => cell.r === row && cell.c === col));
}
