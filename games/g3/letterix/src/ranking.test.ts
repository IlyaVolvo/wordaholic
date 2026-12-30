import assert from 'node:assert/strict';
import test from 'node:test';
import { averageScore, formatPlayDuration, formatRankDate, placeOf, rankedGames, scoreAverages } from './ranking.ts';

function row(date: string, score: number) {
  return {
    game_date: date,
    score,
    updated_at: `${date}T12:00:00.000Z`,
    completed_at: `${date}T12:00:00.000Z`,
  };
}

test('ranking keeps games through today and orders by score', () => {
  const ranked = rankedGames(
    [row('2026-11-09', 414), row('2026-12-31', 900), row('2026-11-20', 371), row('2026-11-08', 27)],
    '2026-12-30',
  );
  assert.deepEqual(ranked.map((game) => game.date), ['2026-11-09', '2026-11-20', '2026-11-08']);
  assert.equal(placeOf(ranked, '2026-11-20', 371), 2);
  assert.equal(averageScore(ranked), 271);
});

test('tied scores share a place', () => {
  const ranked = rankedGames([row('2026-11-09', 100), row('2026-11-20', 100), row('2026-11-08', 40)], '2026-12-30');
  assert.equal(placeOf(ranked, '2026-11-09', 100), 1);
  assert.equal(placeOf(ranked, '2026-11-20', 100), 1);
  assert.equal(placeOf(ranked, '2026-11-08', 40), 3);
});

test('averages cover life, two weeks, four weeks, and this calendar month', () => {
  const ranked = rankedGames(
    [row('2026-12-30', 214), row('2026-12-10', 100), row('2026-11-20', 371), row('2026-11-09', 414)],
    '2026-12-30',
  );
  assert.deepEqual(scoreAverages(ranked, '2026-12-30'), {
    life: 275,
    twoWeeks: 214,
    fourWeeks: 157,
    month: 157,
  });
});

test('rank dates and play duration stay compact', () => {
  assert.equal(formatRankDate('2026-03-16'), '3/16/2026');
  assert.equal(formatPlayDuration(75_000), '1:15');
  assert.equal(formatPlayDuration(3_661_000), '1:01:01');
});
