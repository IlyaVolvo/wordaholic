/** @type {import('../registry.js').Scene} */
export default {
  id: 'polywordlot',
  title: 'PolyWordlot',
  summary: 'A daily hidden word. Guesses mark each letter.',
  start: '/',
  steps: [
    {
      detail: 'glance',
      after: 0,
      callout: {
        selector: '[data-game="polywordlot"]',
        text: 'PolyWordlot is on the home rail.',
        place: 'bottom',
      },
      do: { type: 'hover', selector: '[data-game="polywordlot"]', ms: 1000 },
    },
    {
      detail: 'glance',
      do: { type: 'click', selector: '[data-game="polywordlot"]' },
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
        selector: '.date-display',
        text: 'One hidden word for the day. Two guesses follow.',
        place: 'bottom',
      },
      do: { type: 'wait', selector: '.date-display', text: '2024' },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '.game-board .cell.absent, .game-board .cell.present, .game-board .cell.correct',
        text: 'The first guess is marked on the board. Gray letters are not in the word.',
        place: 'right',
      },
      do: { type: 'press', keys: ['{opener}', 'Enter'] },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '.game-board .cell.correct',
        text: 'The second guess is marked differently. Green is the right letter in that place. Yellow is in the word, but not in that place.',
        place: 'right',
      },
      do: { type: 'press', keys: ['{contrast}', 'Enter'] },
    },
    {
      detail: 'deep',
      callout: {
        selector: '.language-dropdown-trigger',
        text: 'Language follows the favorites from the map.',
        place: 'bottom',
      },
      do: { type: 'click', selector: '.language-dropdown-trigger' },
    },
    {
      detail: 'deep',
      callout: {
        selector: '[aria-label="Number of letters"]',
        text: 'Word length and the calendar are here. The calendar opens any earlier day.',
        place: 'bottom',
      },
      do: { type: 'wait', ms: 400 },
    },
  ],
};
