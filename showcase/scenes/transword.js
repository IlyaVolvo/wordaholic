/** @type {import('../registry.js').Scene} */
export default {
  id: 'transword',
  title: 'TransWord',
  summary: 'Type a word, take two wrong steps, return, then reach the target.',
  start: '/',
  steps: [
    {
      detail: 'glance',
      after: 0,
      callout: {
        selector: '[data-game="transword"]',
        text: 'TransWord is on the home rail.',
        place: 'bottom',
      },
      do: { type: 'hover', selector: '[data-game="transword"]', ms: 1000 },
    },
    {
      detail: 'glance',
      do: { type: 'click', selector: '[data-game="transword"]' },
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
        selector: '#target-word',
        text: 'The start word has to become the target. Each next word is typed. Help stays unused.',
        place: 'bottom',
      },
      do: { type: 'wait', selector: '#word-input' },
    },
    {
      detail: 'glance',
      after: 0,
      do: { type: 'play-transword' },
    },
    {
      detail: 'deep',
      callout: {
        selector: '#difficulty',
        text: 'Difficulty is the length of the chain. Medium is four or five steps.',
        place: 'bottom',
      },
      do: { type: 'wait', ms: 400 },
    },
  ],
};
