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
