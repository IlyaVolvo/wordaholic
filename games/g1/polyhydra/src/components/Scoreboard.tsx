import React, { useEffect, useLayoutEffect, useState, useRef } from 'react';

export type ScoreboardCell = {
  solved: boolean;
  greens: number;
  yellows: number;
  answer?: string;
  /** Winning guess, shown in place of the solved check. */
  word?: string;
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
  if (sum <= 0) return { background: 'var(--color-white)', color: 'var(--color-gray-500)' };
  const yellowShare = Math.round((y / sum) * 100);
  const intensity = Math.round(Math.min(1, sum) * 100);
  const background = `color-mix(in oklch, color-mix(in oklch, var(--color-yellow) ${yellowShare}%, var(--color-green)) ${intensity}%, var(--color-white))`;
  const color = greens >= INTENSITY_CAP ? 'var(--color-white)' : 'var(--color-gray-500)';
  return { background, color };
}

const PHONE_QUERY = '(max-width: 720px)';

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

function needsTwoRows(root: HTMLElement, phone: boolean): boolean {
  const cells = [...root.querySelectorAll<HTMLElement>('.hydra-scoreboard-cell')];
  if (cells.length <= 1) return false;
  const style = getComputedStyle(root);
  const available =
    root.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const row = root.querySelector<HTMLElement>('.hydra-scoreboard-row');
  const gap = row ? parseFloat(getComputedStyle(row).columnGap) || 0 : 0;
  const needed =
    cells.reduce((sum, cell) => sum + (phone ? parseFloat(getComputedStyle(cell).flexBasis) : cell.offsetWidth), 0) +
    (cells.length - 1) * gap;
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
  const visible = new Set(inView);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let fitting = false;
    const fit = () => {
      if (fitting) return;
      fitting = true;
      try {
        const shouldSplit = needsTwoRows(root, phone);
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
        className={`hydra-scoreboard${phone ? ' is-phone' : ''}${split ? ' is-split' : ''}${revealed ? ' revealed' : ''}`}
        aria-label="Board progress"
      >
        {(() => {
          const indexed = cells.map((cell, i) => ({ cell, i }));
          const half = Math.ceil(indexed.length / 2);
          const groups = split && indexed.length > 1 ? [indexed.slice(0, half), indexed.slice(half)] : [indexed];
          return groups.map((row, rowIndex) => (
            <div className="hydra-scoreboard-row" key={rowIndex}>
              {row.map(({ cell, i }) => {
                const guessedWord = cell.solved ? (cell.word || '').trim() : '';
                const showWord = !phone && guessedWord.length > 0;
                const showCheck = phone && cell.solved;
                const marker = (
                  cell.solved
                    ? { background: 'var(--color-green)', color: 'var(--color-white)' }
                    : revealed
                      ? { background: 'var(--color-red)', color: 'var(--color-white)' }
                      : mixKnowledgeStyle(cell.greens, cell.yellows)
                ) as React.CSSProperties;
                const scoreboardStyle = {
                  '--score-state-background': marker.background,
                  '--score-state-color': marker.color,
                } as React.CSSProperties;
                return (
                  <button
                    key={i}
                    type="button"
                    className={`hydra-scoreboard-cell${visible.has(i) ? ' in-view' : ''}${
                      showWord ? ' guessed' : ''
                    }${revealed && !cell.solved ? ' missed' : ''}`}
                    aria-label={`Board ${i + 1}${
                      cell.solved
                        ? `, solved${showWord ? `, ${guessedWord.toLocaleUpperCase()}` : ''}`
                        : revealed
                          ? ', missed'
                          : `, ${cell.greens} green, ${cell.yellows} yellow`
                    }`}
                    onClick={() => onSelect(i)}
                  >
                    <span className="hydra-scoreboard-top">
                      <span
                        className={`hydra-scoreboard-mark${showWord ? ' guessed' : ''}${showCheck ? ' is-phone-solved' : ''}`}
                        style={scoreboardStyle}
                      >
                        {showWord ? (
                          <span className="hydra-scoreboard-guess">{guessedWord}</span>
                        ) : showCheck ? (
                          <img className="hydra-scoreboard-check" src="/icons/check.svg" alt="" aria-hidden="true" />
                        ) : (
                          <>
                            <span className="hydra-scoreboard-column hydra-scoreboard-column--green">
                              <span className="hydra-scoreboard-bar" aria-hidden="true" />
                              <span className="hydra-scoreboard-count">{cell.greens}</span>
                            </span>
                            <span className="hydra-scoreboard-column hydra-scoreboard-column--yellow">
                              <span className="hydra-scoreboard-bar" aria-hidden="true" />
                              <span className="hydra-scoreboard-count">{cell.yellows}</span>
                            </span>
                          </>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ));
        })()}
      </div>
    </div>
  );
};
