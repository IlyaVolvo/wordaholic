import React from 'react';

type Props = {
  title: string;
  values: number[];
  minimum: number;
  maximum: number;
  current?: number;
};

export function ResultDistribution({ title, values, minimum, maximum, current }: Props) {
  const counts = Array.from({ length: maximum - minimum + 1 }, (_, index) => {
    const value = maximum - index;
    return { value, count: values.filter((item) => item === value).length };
  });
  const largest = Math.max(1, ...counts.map(({ count }) => count));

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
      </ol>
    </section>
  );
}
