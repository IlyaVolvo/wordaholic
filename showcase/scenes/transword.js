/** @type {import('../registry.js').Scene} */
export default {
  id: 'transword',
  title: 'TransWord',
  summary: 'Change the start word into the target, one real word at a time.',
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
        text: 'The start word has to become the target. Each step is a real word.',
        place: 'bottom',
      },
      do: { type: 'wait', selector: '#btn-help' },
    },
    {
      detail: 'glance',
      callout: {
        selector: '#chain',
        text: 'The scene plays the whole chain, one word at a time, until the target is reached.',
        place: 'right',
      },
      do: { type: 'solve-transword' },
    },
    {
      detail: 'glance',
      reveal: true,
      callout: {
        selector: '#win-overlay',
        text: 'The target is reached. That finishes the game.',
        place: 'bottom',
      },
      do: { type: 'wait', selector: '#win-overlay' },
    },
    {
      detail: 'deep',
      callout: {
        selector: '#difficulty',
        text: 'Difficulty is the length of the chain. One step is enough to see the move.',
        place: 'bottom',
      },
      do: { type: 'wait', ms: 400 },
    },
  ],
};
