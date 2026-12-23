import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResultDistribution } from './ResultDistribution';

test('distribution counts results and highlights the current winning score', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution title="Guesses" values={[2, 2, 3]} minimum={1} maximum={3} current={2} />
  );
  assert.match(html, /aria-label="3: 1"/);
  assert.match(html, /aria-label="2: 2"/);
  assert.match(html, /aria-label="1: 0"/);
  assert.match(html, /class="game-end-distribution-bar is-current" style="width:100%">2/);
});

test('empty distributions have no highlighted result', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution title="Guesses" values={[]} minimum={1} maximum={2} />
  );
  assert.match(html, /aria-label="2: 0"/);
  assert.match(html, /aria-label="1: 0"/);
  assert.doesNotMatch(html, /is-current/);
});
