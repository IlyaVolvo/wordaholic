import test from 'node:test';
import assert from 'node:assert/strict';
import { languageMessages, localizedMessage } from './messages.js';

test('overlays game messages on global messages', () => {
  const config = {
    global: {
      messages: { about: { contributorLabel: 'Contributors' }, completed: 'Completed' },
    },
    letterix: {
      messages: { completed: 'Done', overTitle: 'Game Over' },
    },
  };

  assert.deepEqual(languageMessages(config, 'letterix'), {
    about: { contributorLabel: 'Contributors' },
    completed: 'Done',
    overTitle: 'Game Over',
  });
  assert.equal(localizedMessage(languageMessages(config, 'letterix'), 'overTitle'), 'Game Over');
  assert.equal(localizedMessage(languageMessages(config, 'transword'), 'overTitle', 'Game Over'), 'Game Over');
});

test('returns an empty object when messages are missing', () => {
  assert.deepEqual(languageMessages({}, 'polywordlot'), {});
  assert.deepEqual(languageMessages(null, 'polywordlot'), {});
});
