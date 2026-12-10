/** @type {import('../registry.js').Scene} */
export default {
  id: 'letterix',
  title: 'Letterix',
  summary: 'Falling letters. Move them, drop them, and spell words.',
  start: '/',
  steps: [
    {
      detail: 'glance',
      after: 0,
      callout: {
        selector: '[data-game="letterix"]',
        text: 'Letterix is on the home rail.',
        place: 'bottom',
      },
      do: { type: 'hover', selector: '[data-game="letterix"]', ms: 1000 },
    },
    {
      detail: 'glance',
      do: { type: 'click', selector: '[data-game="letterix"]' },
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
        selector: '.letterix-start',
        text: 'Letters fall into the well. A slide takes half a second, and a double click drops the letter.',
        place: 'bottom',
      },
      do: { type: 'click', selector: '.letterix-start' },
      after: 0,
    },
    {
      detail: 'glance',
      after: 0,
      do: { type: 'wait', selector: '.letterix[data-phase="fall"]' },
    },
    {
      // 2024-06-01 on the 8×12 well deals R, D, I, P, then S, O, T.
      // The first four land as DRIP and clear. S, O, T stay on the floor.
      detail: 'glance',
      callout: {
        selector: '.letterix canvas',
        text: 'Each letter slides into place, then a double click drops it. Four letters spell DRIP. The next three do not make a word.',
        place: 'right',
      },
      do: {
        type: 'letterix-play',
        drops: [
          { dir: -1, steps: 2 },
          { dir: 0, steps: 0 },
          { dir: 1, steps: 5 },
          { dir: 1, steps: 6 },
          { dir: -1, steps: 3 },
          { dir: -1, steps: 6 },
          { dir: 0, steps: 0 },
        ],
      },
      after: 0,
    },
    {
      detail: 'glance',
      after: 0,
      reveal: true,
      callout: {
        selector: '.letterix canvas',
        text: 'DRIP scores and clears. S, O, and T stay on the floor, and the picture holds.',
        place: 'bottom',
      },
      do: { type: 'wait', selector: '.letterix-score strong' },
    },
    {
      detail: 'deep',
      callout: {
        selector: '[aria-label="Choose daily date"]',
        text: 'The day’s letters are fixed. Board size, speed, and the calendar sit in the header.',
        place: 'bottom',
      },
      do: { type: 'wait', ms: 400 },
    },
  ],
};
