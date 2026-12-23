import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Scoreboard } from './Scoreboard';

function markerColors(cells, revealed = false) {
  const html = renderToStaticMarkup(<Scoreboard cells={cells} revealed={revealed} onSelect={() => {}} />);
  return Array.from(html.matchAll(/--score-state-color:([^;"]+)/g), (match) => match[1]);
}

test('scoreboard numbers are white only for solved boards or at least five greens', () => {
  assert.deepEqual(markerColors([
    { solved: true, greens: 0, yellows: 0 },
    { solved: false, greens: 5, yellows: 0 },
    { solved: false, greens: 5, yellows: 2 },
    { solved: false, greens: 4, yellows: 0 },
    { solved: false, greens: 3, yellows: 2 },
    { solved: false, greens: 0, yellows: 0 },
  ]), [
    'var(--color-white)',
    'var(--color-white)',
    'var(--color-white)',
    'var(--color-gray-500)',
    'var(--color-gray-500)',
    'var(--color-gray-500)',
  ]);
});

test('missed red boards use white numbers regardless of green count', () => {
  assert.deepEqual(markerColors([
    { solved: false, greens: 0, yellows: 0 },
    { solved: false, greens: 5, yellows: 0 },
    { solved: true, greens: 5, yellows: 0 },
  ], true), ['var(--color-white)', 'var(--color-white)', 'var(--color-white)']);
});

test('phone scorecards show counts for unsolved boards and a check for solved boards', () => {
  const previousWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const html = renderToStaticMarkup(<Scoreboard cells={[
      { solved: false, greens: 2, yellows: 1 },
      { solved: true, greens: 5, yellows: 0, word: 'crane' },
    ]} onSelect={() => {}} />);
    assert.deepEqual(
      Array.from(html.matchAll(/class="hydra-scoreboard-count">(\d+)</g), (match) => match[1]),
      ['2', '1'],
    );
    assert.match(html, /class="hydra-scoreboard-check" src="\/icons\/check\.svg" alt="" aria-hidden="true"/);
    assert.match(html, /aria-label="Board 2, solved"/);
    assert.doesNotMatch(html, /is-circle|hydra-scoreboard-guess|hydra-scoreboard-id/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('desktop solved boards show the winning word', () => {
  const html = renderToStaticMarkup(<Scoreboard cells={[
    { solved: true, greens: 5, yellows: 0, word: 'crane' },
  ]} onSelect={() => {}} />);
  assert.match(html, /class="hydra-scoreboard-guess">crane</);
  assert.doesNotMatch(html, /hydra-scoreboard-check|hydra-scoreboard-id/);
});
