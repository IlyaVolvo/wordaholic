import React, { useEffect, useLayoutEffect, useState, useRef } from 'react';

export type ScoreboardCell = {
  solved: boolean;
  greens: number;
  yellows: number;
  answer?: string;
  solvedAt?: number;
};

interface ScoreboardProps {
  cells: ScoreboardCell[];
  onSelect: (index: number) => void;
  inView?: number[];
  revealed?: boolean;
}

const INTENSITY_CAP = 5;

function mixKnowledgeStyle(greens: number, yellows: number): React.CSSProperties {
  const g = Math.min(INTENSITY_CAP, Math.max(0, greens)) / INTENSITY_CAP;
  const y = Math.min(INTENSITY_CAP, Math.max(0, yellows)) / INTENSITY_CAP;
  const sum = g + y;
  if (sum <= 0) return { background: '#ffffff', color: '#111' };
  const yellowShare = Math.round((y / sum) * 100);
  const intensity = Math.round(Math.min(1, sum) * 100);
  const background = `color-mix(in oklch, color-mix(in oklch, var(--present) ${yellowShare}%, var(--correct)) ${intensity}%, #ffffff)`;
  const darkText = intensity < 48 || yellowShare > 55;
  return { background, color: darkText ? '#111' : '#fff' };
}

const PHONE_QUERY = '(max-width: 720px)';
const MARK_GAP = 8;

function usePhoneLayout() {
  const [phone, setPhone] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches
  );
  useEffect(() => {
    const media = window.matchMedia(PHONE_QUERY);
    const sync = () => setPhone(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return phone;
}

function needsTwoRows(root: HTMLElement): boolean {
  const cells = [...root.querySelectorAll<HTMLElement>('.hydra-scoreboard-cell')];
  if (cells.length <= 1) return false;
  const style = getComputedStyle(root);
  const available =
    root.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const needed =
    cells.reduce((sum, cell) => sum + cell.offsetWidth, 0) + (cells.length - 1) * MARK_GAP;
  return needed > available + 1;
}

export const Scoreboard: React.FC<ScoreboardProps> = ({
  cells,
  onSelect,
  inView = [],
  revealed = false,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  const [split, setSplit] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const visible = new Set(inView);
  const labeled = !phone && revealed && cells.some((cell) => cell.answer);
  const openCell = phone && open != null ? cells[open] : undefined;
  const openWord = revealed && openCell?.answer ? openCell.answer.toUpperCase() : '';
  const selectedIndex = inView[0];

  useEffect(() => {
    setOpen(null);
  }, [cells.length]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let fitting = false;
    const fit = () => {
      if (fitting) return;
      fitting = true;
      try {
        const shouldSplit = needsTwoRows(root);
        setSplit((prev) => (prev === shouldSplit ? prev : shouldSplit));
      } finally {
        fitting = false;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    return () => ro.disconnect();
  }, [cells, revealed, phone]);

  return (
    <div className={`hydra-scoreboard-block${phone ? ' is-phone' : ''}`}>
      <div
        ref={rootRef}
        className={`hydra-scoreboard${phone ? ' is-phone' : ''}${split ? ' is-split' : ''}${revealed ? ' revealed' : ''}${labeled ? ' is-labeled' : ''}`}
        aria-label="Board progress"
      >
        {(() => {
          const indexed = cells.map((cell, i) => ({ cell, i }));
          const half = Math.ceil(indexed.length / 2);
          const groups = split && indexed.length > 1 ? [indexed.slice(0, half), indexed.slice(half)] : [indexed];
          return groups.map((row, rowIndex) => (
            <div className="hydra-scoreboard-row" key={rowIndex}>
              {row.map(({ cell, i }) => {
                const detail = phone && open === i;
                const showWord = !phone && revealed && Boolean(cell.answer);
                const showCheck = cell.solved && !showWord;
                const attempt =
                  phone || showCheck || !cell.solved || cell.solvedAt == null ? null : cell.solvedAt;
                const tracked = phone && selectedIndex === i;
                const showNm = !phone && !showWord && !showCheck;
                const marker = (
                  cell.solved
                    ? { background: 'var(--correct)', color: '#fff' }
                    : revealed
                      ? { background: '#c62828', color: '#fff' }
                      : mixKnowledgeStyle(cell.greens, cell.yellows)
                ) as React.CSSProperties;
                const style = (
                  showWord ? { ['--hydra-word-len' as string]: cell.answer!.length } : undefined
                ) as React.CSSProperties | undefined;
                return (
                  <button
                    key={i}
                    type="button"
                    className={`hydra-scoreboard-cell${visible.has(i) ? ' in-view' : ''}${
                      cell.solved ? ' guessed' : ''
                    }${revealed && !cell.solved ? ' missed' : ''}${showWord ? ' has-word' : ''}${
                      detail ? ' is-open' : ''
                    }${phone ? ' is-circle' : ''}`}
                    style={style}
                    aria-label={`Board ${i + 1}${
                      showCheck ? ', solved' : ''
                    }${showNm || tracked ? `, ${cell.greens} green, ${cell.yellows} yellow` : ''}${
                      detail && revealed && cell.answer ? `, ${cell.answer}` : ''
                    }${showWord ? `, ${cell.answer}${attempt != null ? `, guess ${attempt}` : ''}` : ''}`}
                    aria-expanded={phone ? detail : undefined}
                    onClick={() => onSelect(i)}
                  >
                    {showWord ? (
                      <span className="hydra-scoreboard-answer">{cell.answer!.toUpperCase()}</span>
                    ) : null}
                    <span className="hydra-scoreboard-top">
                      <span className="hydra-scoreboard-mark" style={marker}>
                        {showCheck ? (
                          <span className="hydra-scoreboard-check" aria-hidden="true">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          </span>
                        ) : (
                          <span className="hydra-scoreboard-id">{i + 1}</span>
                        )}
                        {showNm ? (
                          <span className="hydra-scoreboard-nm">
                            {cell.greens}
                            <span className="hydra-scoreboard-nm-slash" aria-hidden="true">/</span>
                            {cell.yellows}
                          </span>
                        ) : null}
                      </span>
                      {attempt != null ? <span className="hydra-scoreboard-attempt">{attempt}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ));
        })()}
      </div>
      {!phone && openWord ? <div className="hydra-scoreboard-word">{openWord}</div> : null}
    </div>
  );
};
