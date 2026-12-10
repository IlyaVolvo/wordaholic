/** @type {import('../registry.js').Scene} */
export default {
  id: 'hydra',
  title: 'Hydra',
  summary: 'Four guesses from a played game, then the furthest board.',
  start: '/?replay=2026-11-23',
  steps: [
    {
      detail: 'glance',
      after: 0,
      callout: {
        selector: '[data-game="polyhydra"]',
        text: 'Hydra is on the home rail.',
        place: 'bottom',
      },
      do: { type: 'hover', selector: '[data-game="polyhydra"]', ms: 1000 },
    },
    {
      detail: 'glance',
      do: { type: 'click', selector: '[data-game="polyhydra"]' },
    },
    {
      detail: 'glance',
      callout: {
        selector: 'button[aria-label^="Language:"]',
        text: 'Open the language menu.',
        place: 'bottom',
      },
      do: { type: 'click', selector: 'button[aria-label^="Language:"]' },
      after: 1000,
    },
    {
      detail: 'glance',
      callout: {
        selector: 'button[aria-label^="Language:"]',
        text: 'Select English.',
        place: 'bottom',
      },
      do: { type: 'click', selector: '.language-dropdown-option', text: 'English' },
      after: 1000,
    },
    {
      detail: 'glance',
      after: 0,
      do: { type: 'wait-english' },
    },
    {
      detail: 'glance',
      callout: {
        selector: '[aria-label="Board progress"]',
        text: 'One guess is played on every board at once. Four guesses from a played game follow.',
        place: 'top',
      },
      do: { type: 'wait', selector: '.date-display', text: 'Nov' },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '[aria-label="Board progress"]',
        text: 'Spare is the opening guess. Every board takes the same word.',
        place: 'top',
      },
      do: { type: 'press', keys: ['s', 'p', 'a', 'r', 'e', 'Enter'] },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '[aria-label="Board progress"]',
        text: 'Cloud is the next guess.',
        place: 'top',
      },
      do: { type: 'press', keys: ['c', 'l', 'o', 'u', 'd', 'Enter'] },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '.hydra-scoreboard-cell.guessed',
        text: 'Scoop is one of the words. That board is solved.',
        place: 'top',
      },
      do: { type: 'press', keys: ['s', 'c', 'o', 'o', 'p', 'Enter'] },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '[aria-label="Board progress"]',
        text: 'Prune is the fourth guess.',
        place: 'top',
      },
      do: { type: 'press', keys: ['p', 'r', 'u', 'n', 'e', 'Enter'] },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '.hydra-scoreboard-cell:not(.guessed)[aria-label*="4 green"]',
        text: 'This open board has four letters in place. It is the furthest along.',
        place: 'bottom',
      },
      do: { type: 'click', selector: '.hydra-scoreboard-cell:not(.guessed)[aria-label*="4 green"]' },
    },
    {
      detail: 'deep',
      callout: {
        selector: '[aria-label="Number of boards"]',
        text: 'Board count is part of the game you chose. More boards, more words, a longer solve.',
        place: 'bottom',
      },
      do: { type: 'wait', ms: 400 },
    },
  ],
};
