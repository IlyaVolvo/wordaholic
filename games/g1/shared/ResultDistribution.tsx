import React from 'react';

type Props = {
  title: string;
  values: number[];
  minimum: number;
  maximum: number;
  current?: number;
  losses?: number;
  lossCurrent?: boolean;
  higherIsBetter?: boolean;
  hideEmptyAbove?: number;
};

export function ResultDistribution({
  title,
  values,
  minimum,
  maximum,
  current,
  losses,
  lossCurrent,
  higherIsBetter = false,
  hideEmptyAbove,
}: Props) {
  const counts = Array.from({ length: maximum - minimum + 1 }, (_, index) => {
    const value = higherIsBetter ? maximum - index : minimum + index;
    return { value, count: values.filter((item) => item === value).length };
  }).filter(({ value, count }) => hideEmptyAbove == null || value <= hideEmptyAbove || count > 0);
  const largest = Math.max(1, ...counts.map(({ count }) => count), losses ?? 0);

  return (
    <section className="game-end-content">
      <h3 className="game-end-section-title">{title}</h3>
      <ol className="game-end-distribution">
        {counts.map(({ value, count }) => (
          <li key={value} aria-label={`${value}: ${count}`}>
            <span className="game-end-distribution-label">{value}</span>
            <span className="game-end-distribution-track">
              <span
                className={`game-end-distribution-bar${current === value ? ' is-current' : ''}`}
                style={{ width: `${(count / largest) * 100}%` }}
              >
                {count}
              </span>
            </span>
          </li>
        ))}
        {losses == null ? null : (
          <li aria-label={`Loss: ${losses}`}>
            <span className="game-end-distribution-label">Loss</span>
            <span className="game-end-distribution-track">
              <span
                className={`game-end-distribution-bar${lossCurrent ? ' is-current is-loss' : ''}`}
                style={{ width: `${(losses / largest) * 100}%` }}
              >
                {losses}
              </span>
            </span>
          </li>
        )}
      </ol>
    </section>
  );
}
