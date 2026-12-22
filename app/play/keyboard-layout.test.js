import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardSizing } from './keyboard-layout.js';

test('accounts for actions on their configured rows and ignores hidden actions', () => {
  const layout = [['a', 'b', 'c'], ['d', '', 'e', 'f']];
  const sizing = keyboardSizing(layout, {
    enter: { position: 'start', row: 0 },
    backspace: { position: 'none', row: 1 },
  });

  assert.equal(sizing.maxRowKeys, 4);
  assert.match(sizing.mobileKeyWidth, / - 2 \* var\(--space-xs\)/);
});

test('uses the last row for unspecified action rows', () => {
  const sizing = keyboardSizing([['a', 'b', 'c'], ['d', 'e']], {
    enter: { position: 'start' },
    backspace: { position: 'end' },
  });

  assert.equal(sizing.maxRowKeys, 4);
});

test('handles an empty layout', () => {
  const sizing = keyboardSizing([], {
    enter: { position: 'start' },
    backspace: { position: 'end' },
  });

  assert.equal(sizing.maxRowKeys, 1);
  assert.equal(sizing.mobileKeyWidth, '100cqi');
});
