import React, { useEffect, useMemo, useRef, useState } from 'react';
import { calendarMonthForSelection } from '../../../../app/daily/variantVisit.js';
import { showcasePinnedDate } from '../../../../app/daily/showcase-date.js';
import { mountHeaderChrome } from '../../../../app/play/header-chrome.js';
import { GameConfig } from '../../../../app/play/GameConfig.jsx';
import { openHelp } from '@wordaholic/help';
import { openMarkedWordReport } from '../../../../app/shell/word-report.js';
import helpTopic from '../help/topic.js';
import { reportStats } from '@wordaholic/stats';
import { setSessionActive } from '@wordaholic/updates';
import type { Lexicon } from './lexicon.ts';
import { contiguousColumnWord, contiguousRowWord, marksColumn, missingUnselect } from './marks.ts';
import { fitCell, localCalendarDate, PARAMS, percentFromUnit, speedUnit } from './params.ts';
import { Calendar } from './Calendar.tsx';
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
}> = ({
  lex,
  language,
  languages,
  onLanguageChange,
  initialW,
  initialH,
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
  const [date, setDate] = useState(() => showcasePinnedDate() || localCalendarDate());
  const [hud, setHud] = useState<Hud | null>(null);
  const [scores, setScores] = useState<ScoreRecord | null>(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => calendarMonthForSelection(localCalendarDate()));
  const [showStats, setShowStats] = useState(false);
  const [openMenu, setOpenMenu] = useState<'language' | 'width' | 'height' | 'language-menu' | 'width-menu' | 'height-menu' | 'language-sheet' | 'width-sheet' | 'height-sheet' | null>(null);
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
  const [history, setHistory] = useState<{ language: string; W: number; H: number; rows: ScoreRecord[] } | null>(null);
  const [pausedRuns, setPausedRuns] = useState<{ language: string; W: number; H: number; runs: { date: string; score: number }[] } | null>(null);
  const [statsLanguage, setStatsLanguage] = useState(language);
  const [statsRows, setStatsRows] = useState<ScoreRecord[]>([]);
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const anchorRef = useRef<{ r: number; c: number } | null>(null);
  const revealRef = useRef<RevealedLine | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const endDragRef = useRef<{ pointerId: number; x: number; y: number; ox: number; oy: number } | null>(null);
  const [endShift, setEndShift] = useState({ x: 0, y: 0 });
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
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const sim = simRef.current;
      if (!sim) return;
      const target = event.target as HTMLElement | null;
      if (target instanceof HTMLInputElement && target.type === 'range') {
        if (notPlaying(sim) && event.key !== 'p' && event.key !== 'P') return;
      } else if (target?.closest('.letterix-speedbar')) {
        if (event.key !== 'p' && event.key !== 'P') return;
      } else if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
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
    const speedLabel = 'Falling speed increase';
    const allowSpeedEdit = (target: EventTarget | null) =>
      Boolean(simRef.current && notPlaying(simRef.current)) &&
      target instanceof HTMLInputElement &&
      target.getAttribute('aria-label') === speedLabel;
    const inWordReport = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('[data-word-report]'));
    const hideKeyboard = () => {
      const vk = (navigator as Navigator & { virtualKeyboard?: { hide: () => void } }).virtualKeyboard;
      vk?.hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (allowSpeedEdit(event.target) || inWordReport(event.target)) return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
      target.blur();
      hideKeyboard();
    };
    const onTouchStart = (event: TouchEvent) => {
      if (allowSpeedEdit(event.target) || inWordReport(event.target)) return;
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
  const showTransport = Boolean(hud && inProgress(hud.phase));
  const beforeStart = !hud || hud.phase === 'ready';
  useEffect(() => {
    if (locked) setConfigOpen(false);
  }, [locked]);

  useEffect(() => {
    if (!beforeStart) setSpeedExpanded(false);
  }, [beforeStart]);

  useEffect(() => {
    if (!speedExpanded) return;
    const onPointer = (event: PointerEvent) => {
      const root = speedStartRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      setSpeedExpanded(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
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
    if (!showCalendar) return;
    let cancel = false;
    void Promise.all([listVariantScores(language, W, H), listVariantRuns(language, W, H)]).then(([rows, runs]) => {
      if (cancel) return;
      setHistory({ language, W, H, rows });
      setPausedRuns({ language, W, H, runs });
    });
    return () => {
      cancel = true;
    };
  }, [showCalendar, language, W, H, scores]);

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
    if (hud?.phase !== 'over') setEndShift({ x: 0, y: 0 });
  }, [hud?.phase]);

  function onEndPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    endDragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, ox: endShift.x, oy: endShift.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onEndPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = endDragRef.current;
    const stage = slotRef.current;
    const popup = endRef.current;
    if (!drag || !stage || !popup || drag.pointerId !== event.pointerId) return;
    const stageRect = stage.getBoundingClientRect();
    const box = popup.getBoundingClientRect();
    const limitX = Math.max(0, stageRect.width / 2 - Math.min(28, box.width / 2));
    const limitY = Math.max(0, stageRect.height / 2 - Math.min(28, box.height / 2));
    const x = Math.min(limitX, Math.max(-limitX, drag.ox + event.clientX - drag.x));
    const y = Math.min(limitY, Math.max(-limitY, drag.oy + event.clientY - drag.y));
    setEndShift({ x, y });
  }

  function onEndPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (endDragRef.current?.pointerId === event.pointerId) endDragRef.current = null;
  }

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
  const canMove = hud?.phase === 'fall' && !hud.paused;
  const canDrop = !hud?.paused && hud?.phase === 'fall' && Boolean(hud.letter) && !hud.dropBlocked;
  const setup = !hud || notPlaying(hud);
  const speedShown = Math.round(hud?.phase === 'over' ? speedPref : hud?.speedPct ?? speedPref);
  const speedLabel = speedShown > 0 ? `Speed +${speedShown}%` : 'Speed Normal';
  const isToday = !date || date === localCalendarDate();
  const endWords = storedWords(scores);

  return (
    <div className="letterix" data-phase={hud?.phase || 'ready'}>
      <header className="header-section">
        <div className="game-header-bar" ref={headerBarRef} data-header-react="">
          <div className="header-cluster">
            <div className="header-cluster-fit" data-header-fit>
            <Tip label="Wordaholic home">
              <a href="/" className="header-brand-home" aria-label="Wordaholic home">
                <img className="header-brand-home-svg" src="/brand/wordaholic-mark.svg" width={34} height={34} alt="" />
              </a>
            </Tip>
            <Tip label="Letterix">
              <span className="header-game-name" title="Letterix">
                <span data-header-name="full">Letterix</span>
                <span data-header-name="short">L..</span>
              </span>
            </Tip>
            <div className="header-icon-cluster" data-header-chrome="icons">
              {hud?.phase === 'over' ? (
                <Tip label="Report words">
                  <button
                    type="button"
                    className="help-trigger help-trigger--game header-report-button"
                    aria-label="Report words"
                    onClick={openReport}
                  >
                    <img src="/brand/word-report.png" alt="" />
                  </button>
                </Tip>
              ) : (
                <Tip label="Manual">
                  <button type="button" className="help-trigger help-trigger--game" aria-label="Manual" disabled={playing} onClick={() => { if (playing) return; openHelp(helpTopic); }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                    </svg>
                  </button>
                </Tip>
              )}
              <Tip label="Statistics">
                <button type="button" className="header-icon-button" aria-label="Statistics" disabled={playing} onClick={() => { if (playing) return; setStatsLanguage(language); setShowStats(true); }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="18" y1="20" x2="18" y2="10" />
                    <line x1="12" y1="20" x2="12" y2="4" />
                    <line x1="6" y1="20" x2="6" y2="14" />
                  </svg>
                </button>
              </Tip>
            </div>
            <div className="header-more" data-header-chrome="more">
              <button type="button" className="header-icon-button" title="Game menu" aria-label="Game menu" aria-haspopup="menu" aria-expanded="false" disabled={playing}>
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
                      <img src="/brand/word-report.png" alt="" width={18} height={18} />
                      <span>Report</span>
                    </button>
                  ) : (
                    <button type="button" role="menuitem" disabled={playing} onClick={() => { if (playing) return; openHelp(helpTopic); }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                      </svg>
                      <span>Manual</span>
                    </button>
                  )}
                </li>
                <li role="none">
                  <button type="button" role="menuitem" disabled={playing} onClick={() => { if (playing) return; setStatsLanguage(language); setShowStats(true); }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="18" y1="20" x2="18" y2="10" />
                      <line x1="12" y1="20" x2="12" y2="4" />
                      <line x1="6" y1="20" x2="6" y2="14" />
                    </svg>
                    <span>Statistics</span>
                  </button>
                </li>
              </ul>
            </div>
            </div>
          </div>
          <div className="letterix-score-group">
          <div className="letterix-score-anchor">
          {beforeStart ? (
            <div className="letterix-speed-start" ref={speedStartRef}>
              <span className="letterix-speed-start-label">{speedLabel}</span>
              <button
                type="button"
                className={`letterix-speed-circle${speedExpanded ? ' is-open' : ''}`}
                aria-expanded={speedExpanded}
                aria-label={speedLabel}
                onClick={() => setSpeedExpanded((open) => !open)}
              />
              {speedExpanded && <SpeedBar value={speedShown} onChange={changeSpeed} />}
            </div>
          ) : (
            <>
          {hud?.phase !== 'over' && (paused || speedShown > 0) && (
            <div className="letterix-speed-adjust">
              {speedShown > 0 && <span className="letterix-speed-bump" aria-hidden="true">bump</span>}
              <span className="letterix-speed-readout" aria-label={speedShown > 0 ? `Speed bump ${speedShown}%` : 'Speed bump 0%'}>
                {speedShown}%
              </span>
              {paused && <SpeedBar value={speedShown} onChange={changeSpeed} />}
            </div>
          )}
          {showTransport && (
            <button
              type="button"
              className="letterix-playstop"
              aria-label={paused ? 'Resume' : 'Stop'}
              onClick={() => {
                const sim = simRef.current;
                if (!sim) return;
                if (sim.paused) chooseReveal(null);
                setPaused(sim, !sim.paused);
              }}
            >
              {paused ? (
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M4 2.2v9.6l8-4.8-8-4.8z" fill="currentColor" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="2.4" y="2" width="3" height="10" rx="0.6" fill="currentColor" />
                  <rect x="8.6" y="2" width="3" height="10" rx="0.6" fill="currentColor" />
                </svg>
              )}
            </button>
          )}
          <Tip label="Current score" className="letterix-score-tip">
            <div className="letterix-score" data-header-fit>
              <strong data-score={hud?.score ?? 0}>{(hud?.score ?? 0).toLocaleString('en-US')}</strong>
            </div>
          </Tip>
            </>
          )}
          </div>
          </div>
          <div className="header-right">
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
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <line x1="4" y1="8" x2="20" y2="8" />
                <line x1="4" y1="16" x2="20" y2="16" />
                <circle cx="8" cy="8" r="2.2" fill="currentColor" />
                <circle cx="16" cy="16" r="2.2" fill="currentColor" />
              </svg>
            </button>
            <div className="settings header-def">
              <div className="header-def-inline">
                <div data-header-def="date" className="toolbar-mode">
                  <Tip label="Calendar">
                    <button
                      type="button"
                      className={`date-picker-btn${isToday ? ' is-today' : ''}`}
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
                  </Tip>
                </div>
                <div data-header-def="language" className="toolbar-picks">
                  <Tip label="Language">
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
                  </Tip>
                </div>
                <div data-header-def="other" className="toolbar-picks">
                  <Tip label="Width">
                    <PickMenu
                      label="Width"
                      open={openMenu === 'width'}
                      disabled={locked}
                      onToggle={() => setOpenMenu((menu) => (menu === 'width' ? null : 'width'))}
                      trigger={<span className="letterix-config-value">{W}</span>}
                      options={widths.map((n) => ({ value: String(n), selected: n === W, label: <span>{n}</span> }))}
                      onPick={(value) => setSize('W', Number(value))}
                    />
                  </Tip>
                  <Tip label="Height">
                    <PickMenu
                      label="Height"
                      open={openMenu === 'height'}
                      disabled={locked}
                      onToggle={() => setOpenMenu((menu) => (menu === 'height' ? null : 'height'))}
                      trigger={<span className="letterix-config-value">{H}</span>}
                      options={heights.map((n) => ({ value: String(n), selected: n === H, label: <span>{n}</span> }))}
                      onPick={(value) => setSize('H', Number(value))}
                    />
                  </Tip>
                </div>
                <div data-header-def="more">
                  <button
                    type="button"
                    className="header-icon-button header-def-trigger"
                    data-header-def-trigger=""
                    title="Game settings"
                    aria-label="Game settings"
                    aria-haspopup="menu"
                    aria-expanded="false"
                    disabled={playing}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <line x1="4" y1="8" x2="20" y2="8" />
                      <line x1="4" y1="16" x2="20" y2="16" />
                      <circle cx="8" cy="8" r="2.2" fill="currentColor" />
                      <circle cx="16" cy="16" r="2.2" fill="currentColor" />
                    </svg>
                  </button>
                  <GameConfig
                    menu
                    date={(
                      <button
                        type="button"
                        className={`date-picker-btn${isToday ? ' is-today' : ''}`}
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
                        value: (
                          <PickMenu
                            label="Width"
                            open={openMenu === 'width-menu'}
                            disabled={locked}
                            onToggle={() => setOpenMenu((menu) => (menu === 'width-menu' ? null : 'width-menu'))}
                            trigger={<span>{W}</span>}
                            options={widths.map((n) => ({ value: String(n), selected: n === W, label: <span>{n}</span> }))}
                            onPick={(value) => setSize('W', Number(value))}
                          />
                        ),
                      },
                      {
                        name: 'Height',
                        value: (
                          <PickMenu
                            label="Height"
                            open={openMenu === 'height-menu'}
                            disabled={locked}
                            onToggle={() => setOpenMenu((menu) => (menu === 'height-menu' ? null : 'height-menu'))}
                            trigger={<span>{H}</span>}
                            options={heights.map((n) => ({ value: String(n), selected: n === H, label: <span>{n}</span> }))}
                            onPick={(value) => setSize('H', Number(value))}
                          />
                        ),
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
            className="letterix-config-sheet"
            date={(
              <button
                type="button"
                className={`date-picker-btn${isToday ? ' is-today' : ''}`}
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
                value: (
                  <PickMenu
                    label="Width"
                    open={openMenu === 'width-sheet'}
                    onToggle={() => setOpenMenu((menu) => (menu === 'width-sheet' ? null : 'width-sheet'))}
                    trigger={<span className="letterix-config-value">{W}</span>}
                    options={widths.map((n) => ({ value: String(n), selected: n === W, label: <span>{n}</span> }))}
                    onPick={(value) => setSize('W', Number(value))}
                  />
                ),
              },
              {
                name: 'Height',
                value: (
                  <PickMenu
                    label="Height"
                    open={openMenu === 'height-sheet'}
                    onToggle={() => setOpenMenu((menu) => (menu === 'height-sheet' ? null : 'height-sheet'))}
                    trigger={<span className="letterix-config-value">{H}</span>}
                    options={heights.map((n) => ({ value: String(n), selected: n === H, label: <span>{n}</span> }))}
                    onPick={(value) => setSize('H', Number(value))}
                  />
                ),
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
        {(!hud || hud.phase === 'ready') && (
          <button type="button" className="letterix-start" onClick={() => { const sim = simRef.current; if (sim) begin(sim); }}>
            Start
          </button>
        )}
        {hud?.phase === 'over' && (
          <div
            ref={endRef}
            className="letterix-end"
            role="status"
            style={{ transform: `translate(calc(-50% + ${endShift.x}px), calc(-50% + ${endShift.y}px))` }}
          >
            <div
              className="letterix-end-handle"
              title="Drag to move"
              onPointerDown={onEndPointerDown}
              onPointerMove={onEndPointerMove}
              onPointerUp={onEndPointerUp}
              onPointerCancel={onEndPointerUp}
            >
              <span>Game over</span>
              <strong>{hud.score}</strong>
            </div>
            {endWords.length > 0 && (
              <ol
                className="letterix-end-words"
                style={{ ['--end-digits' as string]: String(endWords.length).length }}
              >
                {endWords.map((word, index) => (
                  <li key={`${index}-${word}`}>
                    <span className="letterix-end-index" aria-hidden="true">{index + 1}.</span>
                    <span className="letterix-end-word">{word}</span>
                  </li>
                ))}
              </ol>
            )}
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
        <div className="game-modal-overlay" onClick={() => setShowCalendar(false)} role="presentation">
          <div className="game-modal-card calendar-modal-card" role="dialog" aria-modal="true" aria-label="Daily games" onClick={(event) => event.stopPropagation()}>
            <div className="game-modal-header">
              <div className="calendar-heading">
                <h2>Daily games</h2>
                <p className="calendar-config">
                  {languages.find((lang) => lang.code === language)?.flag || ''}{' '}
                  {languages.find((lang) => lang.code === language)?.name || language}
                  {' · '}
                  {W} × {H}
                </p>
              </div>
              <div className="game-modal-header-actions">
                <button type="button" className="calendar-today-button" onClick={() => pickDate(localCalendarDate())}>Today</button>
                <button type="button" className="game-modal-close" aria-label="Close calendar" onClick={() => setShowCalendar(false)}>×</button>
              </div>
            </div>
            <Calendar results={dayResults} selected={date} month={calendarMonth} onMonthChange={setCalendarMonth} onDateClick={pickDate} />
          </div>
        </div>
      )}
      {showStats && (
        <div className="game-modal-overlay" onClick={() => setShowStats(false)} role="presentation">
          <div className="game-modal-card stats-modal-card" role="dialog" aria-modal="true" aria-label="Statistics" onClick={(event) => event.stopPropagation()}>
            <div className="game-modal-header">
              <h2>Statistics</h2>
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

function SpeedBar({
  value,
  onChange,
}: {
  value: number;
  onChange: (percent: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  function percentAt(clientY: number) {
    const box = ref.current?.getBoundingClientRect();
    if (!box || box.height <= 0) return null;
    const ratio = (clientY - box.top) / box.height;
    return Math.min(PARAMS.speedMax, Math.max(0, Math.round(ratio * PARAMS.speedMax)));
  }
  function apply(clientY: number) {
    const next = percentAt(clientY);
    if (next != null) onChange(next);
  }
  return (
    <div
      ref={ref}
      className="letterix-speedbar"
      style={{ ['--speed' as string]: `${Math.min(100, (value / PARAMS.speedMax) * 100)}%` }}
      role="slider"
      tabIndex={0}
      aria-label="Falling speed increase"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={PARAMS.speedMax}
      aria-valuenow={value}
      aria-valuetext={value > 0 ? `${value}% bump` : 'Normal speed'}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        apply(event.clientY);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        apply(event.clientY);
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 10 : 1;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          onChange(Math.min(PARAMS.speedMax, value + step));
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          onChange(Math.max(0, value - step));
        } else if (event.key === 'Home') {
          event.preventDefault();
          event.stopPropagation();
          onChange(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          event.stopPropagation();
          onChange(PARAMS.speedMax);
        }
      }}
    >
      <span className="letterix-speedbar-fill" />
      <span className="letterix-speedbar-thumb" />
    </div>
  );
}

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
        className="language-dropdown-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
      >
        {trigger}
        <span className="language-dropdown-chevron" aria-hidden="true">{open ? '▲' : '▼'}</span>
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
