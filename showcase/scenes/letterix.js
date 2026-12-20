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
        text: 'Letters fall into the well. A circle rides with the letter, and a double ring drops it.',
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
      // 2024-06-01 on the 8×12 well. No word forms in the opening.
      // S slides from the top of column 6 onto column 7. STIR then scores down column 1.
      // After more letters, ADIOS finishes on the second row when I lands in the middle.
      detail: 'glance',
      callout: {
        selector: '.letterix canvas',
        text: 'The circle moves with the letter. A double ring drops one onto the stack while letters left alone keep falling. A letter on top can slide. STIR scores down a column. ADIOS then finishes on the second row when its middle letter lands.',
        place: 'right',
      },
      do: {
        type: 'letterix-play',
        actions: [
          { drop: 1, wait: 180 },
          { drop: 6, wait: 260 },
          { drop: 1, wait: 520 },
          { drop: 7, wait: 0 },
          { drop: 6, wait: 300 },
          { slide: { row: 1, from: 6, to: 7 } },
          { drop: 6, nodrop: true },
          { drop: 1, wait: 640 },
          { drop: 4, wait: 80 },
          { drop: 4, wait: 220 },
          { drop: 3, wait: 400 },
          { drop: 1, wait: 480 },
          { drop: 5, wait: 120 },
          { drop: 0, wait: 240 },
          { drop: 0, nodrop: true },
          { drop: 3, wait: 0 },
          { drop: 5, wait: 360 },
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
        text: 'ADIOS stays lit on the second row. Its middle letter, I, is what finished the word. STIR already scored down the column.',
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
    {
      detail: 'glance',
      do: { type: 'attention', selector: '.letterix-score strong' },
    },
  ],
};
