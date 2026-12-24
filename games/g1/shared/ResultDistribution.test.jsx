import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResultDistribution } from './ResultDistribution';

function labels(html) {
  return [...html.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]);
}

test('distribution counts results and highlights the current winning score', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution title="Guesses" values={[2, 2, 3]} minimum={1} maximum={3} current={2} />
  );
  assert.deepEqual(labels(html), ['1: 0', '2: 2', '3: 1']);
  assert.match(html, /class="game-end-distribution-bar is-current" style="width:100%">2/);
});

test('empty distributions have no highlighted result', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution title="Guesses" values={[]} minimum={1} maximum={2} />
  );
  assert.deepEqual(labels(html), ['1: 0', '2: 0']);
  assert.doesNotMatch(html, /is-current/);
});

test('best results appear first and losses appear last', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution title="Guesses" values={[1, 2]} minimum={1} maximum={3} losses={1} />
  );
  assert.deepEqual(labels(html), ['1: 1', '2: 1', '3: 0', 'Loss: 1']);
});

test('hydra hides empty rare attempt rows and keeps loss at the bottom', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution
      title="Attempts"
      values={[2, 1, 1, 0]}
      minimum={0}
      maximum={5}
      current={2}
      losses={2}
      higherIsBetter
      hideEmptyAbove={2}
    />
  );
  assert.deepEqual(labels(html), ['2: 1', '1: 2', '0: 1', 'Loss: 2']);
});

test('hydra still shows a rare attempt row when it has a completed game', () => {
  const html = renderToStaticMarkup(
    <ResultDistribution
      title="Attempts"
      values={[4]}
      minimum={0}
      maximum={5}
      current={4}
      losses={0}
      higherIsBetter
      hideEmptyAbove={2}
    />
  );
  assert.deepEqual(labels(html), ['4: 1', '2: 0', '1: 0', '0: 0', 'Loss: 0']);
});
