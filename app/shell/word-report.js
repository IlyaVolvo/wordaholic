/**
 * Home-map popup: missing or questionable word report.
 * Sends game, language, action, an optional name, and one entry per word.
 * Each entry is that word and its own comment. A comment may be blank.
 * No account is attached. A blank name is sent as anonymous. A blank comment is sent as "No message provided".
 */

const WORD_RE = /^(?=.*\p{L})[\p{L}\p{M}'’ʼ-]+$/u;
const MAX_COMMENT = 500;
const COMMENT_PROMPT = {
  missing: 'Explain why this word should be added',
  questionable: 'Explain why this word should be removed',
};
const NAME_INPUT = `<input type="text" name="name" maxlength="80" autocomplete="name" dir="auto" value="anonymous" placeholder="anonymous" />`;

/**
 * @param {string} [action]
 */
function commentField(action) {
  const prompt = COMMENT_PROMPT[action] || '';
  return `<label class="word-report-field">
          Comment
          <textarea name="comment" maxlength="${MAX_COMMENT}" rows="3" dir="auto" placeholder="${prompt}"></textarea>
        </label>`;
}

/**
 * Empty is allowed. Too long is refused.
 * @param {unknown} raw
 * @returns {string | null}
 */
function readComment(raw) {
  const comment = String(raw || '').trim();
  if (comment.length > MAX_COMMENT || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(comment)) return null;
  return comment;
}

/**
 * @param {string} name
 */
function sentAnonymously(name) {
  const value = String(name || '').trim();
  return !value || value.toLowerCase() === 'anonymous';
}

/**
 * Selecting the default name lets a reporter type over it, or leave it.
 * @param {HTMLInputElement | null} input
 */
function bindNameField(input) {
  input?.addEventListener('focus', () => {
    if (input.value.trim().toLowerCase() === 'anonymous') input.select();
  });
}

/**
 * Visible box the icon must stay inside. Overflow on an ancestor clips it.
 * @param {HTMLElement} element
 */
function clipBox(element) {
  let left = 0;
  let right = window.innerWidth;
  let node = element.parentElement;
  while (node) {
    const style = getComputedStyle(node);
    const overflow = style.overflowX;
    if (overflow === 'hidden' || overflow === 'clip' || overflow === 'auto' || overflow === 'scroll') {
      const rect = node.getBoundingClientRect();
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    node = node.parentElement;
  }
  return { left, right };
}

/**
 * Keep the icon on the right of the word. Move it above when that side is clipped.
 * @param {HTMLElement} button
 */
function coversAnotherBoard(button, box) {
  const own = button.closest('.game-board');
  for (const board of document.querySelectorAll('.game-board')) {
    if (board === own) continue;
    const rect = board.getBoundingClientRect();
    const overlaps = box.right > rect.left + 2
      && box.left < rect.right - 2
      && box.bottom > rect.top + 2
      && box.top < rect.bottom - 2;
    if (overlaps) return true;
  }
  return false;
}

export function placeMissingReport(button) {
  if (!(button instanceof HTMLElement) || button.hidden) return;
  button.classList.remove('is-above');
  const box = button.getBoundingClientRect();
  if (box.width < 1) return;
  const limit = clipBox(button);
  const clipped = box.right > limit.right - 2 || box.left < limit.left + 2;
  if (clipped || coversAnotherBoard(button, box)) button.classList.add('is-above');
}

/**
 * @param {HTMLElement} button
 * @returns {() => void}
 */
export function bindMissingReport(button) {
  const place = () => placeMissingReport(button);
  place();
  const observer = new ResizeObserver(place);
  let node = button.parentElement;
  while (node) {
    observer.observe(node);
    node = node.parentElement;
  }
  window.addEventListener('resize', place);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', place);
  };
}

const MAX_WORDS = 40;

/**
 * @returns {string}
 */
function wordRowHtml() {
  return `<div class="word-report-row" data-word-row>
          <input type="text" name="word" maxlength="64" autocomplete="off" dir="auto" aria-label="Word" placeholder="Word" />
          <input type="text" name="comment" maxlength="${MAX_COMMENT}" autocomplete="off" dir="auto" aria-label="Comment" placeholder="" />
          <button type="button" class="word-report-remove" data-remove-word aria-label="Remove this word">×</button>
        </div>`;
}

/**
 * One row is one word. A blank row is skipped. A comment without a word is refused.
 * Spaces and commas do not split a row into several words.
 * @param {HTMLElement} host
 * @returns {{ entries: { word: string, comment: string }[] } | { error: string }}
 */
function collectEntries(host) {
  /** @type {{ word: string, comment: string }[]} */
  const entries = [];
  for (const row of host.querySelectorAll('[data-word-row]')) {
    const wordInput = row.querySelector('input[name="word"]');
    const commentInput = row.querySelector('input[name="comment"]');
    const word = wordInput instanceof HTMLInputElement ? wordInput.value.trim() : '';
    const comment = readComment(commentInput instanceof HTMLInputElement ? commentInput.value : '');
    if (comment == null) return { error: 'Comment is too long' };
    if (!word && !comment) continue;
    if (!word) return { error: 'Enter the word for this comment' };
    if (word.length > 64 || !WORD_RE.test(word)) return { error: 'Enter one word on each line' };
    entries.push({ word, comment });
  }
  if (!entries.length) return { error: 'Enter a word' };
  if (entries.length > MAX_WORDS) return { error: 'Too many words' };
  return { entries };
}

/**
 * @param {HTMLElement} host
 */
function bindWordRows(host) {
  const rows = host.querySelector('[data-word-rows]');
  const add = host.querySelector('[data-add-word]');
  const sync = () => {
    const list = rows?.querySelectorAll('[data-word-row]') || [];
    list.forEach((row) => {
      const remove = row.querySelector('[data-remove-word]');
      if (remove instanceof HTMLButtonElement) remove.hidden = list.length < 2;
    });
    if (add instanceof HTMLButtonElement) add.disabled = list.length >= MAX_WORDS;
  };
  const addRow = () => {
    if (!rows || rows.querySelectorAll('[data-word-row]').length >= MAX_WORDS) return;
    rows.insertAdjacentHTML('beforeend', wordRowHtml());
    const chosen = host.querySelector('input[name="action"]:checked');
    const prompt = chosen instanceof HTMLInputElement ? COMMENT_PROMPT[chosen.value] || '' : '';
    const box = rows.querySelector('[data-word-row]:last-child input[name="comment"]');
    if (box instanceof HTMLInputElement) box.placeholder = prompt;
    const word = rows.querySelector('[data-word-row]:last-child input[name="word"]');
    if (word instanceof HTMLInputElement) word.focus();
    sync();
  };
  if (rows) rows.insertAdjacentHTML('beforeend', wordRowHtml());
  add?.addEventListener('click', addRow);
  rows?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('[data-remove-word]');
    if (!(button instanceof HTMLButtonElement) || button.hidden) return;
    button.closest('[data-word-row]')?.remove();
    sync();
  });
  rows?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.name !== 'word' && target.name !== 'comment') return;
    event.preventDefault();
    const row = target.closest('[data-word-row]');
    const next = row?.nextElementSibling;
    if (next instanceof HTMLElement) {
      const word = next.querySelector('input[name="word"]');
      if (word instanceof HTMLInputElement) word.focus();
      return;
    }
    addRow();
  });
  sync();
}

/**
 * @param {{ code: string, menu: string, flag?: string }[]} languages
 * @param {{ id: string, name: string }[]} games
 */
export function openWordReport(languages, games) {
  document.querySelector('[data-word-report]')?.remove();
  const host = document.createElement('div');
  host.className = 'update-dialog';
  host.dataset.wordReport = '';
  host.innerHTML = `
    <div class="update-dialog-backdrop" data-close></div>
    <div class="update-dialog-card" role="dialog" aria-modal="true" aria-labelledby="word-report-title">
      <h2 id="word-report-title">Report a word</h2>
      <p class="update-lead">Pick a game and a language, say whether the words are missing or questionable, then send.</p>
      <form data-word-report-form>
        <label class="word-report-field">
          Name
          ${NAME_INPUT}
        </label>
        <label class="word-report-field">
          Game
          <select name="game" required>
            <option value="" selected disabled>Select a game</option>
          </select>
        </label>
        <label class="word-report-field">
          Language
          <select name="language" required>
            <option value="" selected disabled>Select a language</option>
          </select>
        </label>
        <fieldset class="word-report-field">
          <legend>Missing or questionable</legend>
          <div class="word-report-choices">
            <label><input type="radio" name="action" value="missing" required /> Missing</label>
            <label><input type="radio" name="action" value="questionable" /> Questionable</label>
          </div>
        </fieldset>
        <fieldset class="word-report-field">
          <legend>Words</legend>
          <div class="word-report-rows" data-word-rows></div>
          <button type="button" class="btn word-report-add" data-add-word>Add word</button>
        </fieldset>
        <p class="word-report-error" data-word-report-error hidden></p>
        <div class="update-actions">
          <button type="submit" class="btn primary" data-word-report-send>Send report</button>
          <button type="button" class="btn" data-close>Cancel</button>
        </div>
      </form>
    </div>
  `;

  const gameSelect = /** @type {HTMLSelectElement | null} */ (host.querySelector('select[name="game"]'));
  for (const game of games) {
    if (!game?.id) continue;
    const option = document.createElement('option');
    option.value = game.id;
    option.textContent = game.name;
    gameSelect?.appendChild(option);
  }

  const select = /** @type {HTMLSelectElement | null} */ (host.querySelector('select[name="language"]'));
  for (const lang of languages) {
    if (!lang?.code) continue;
    const option = document.createElement('option');
    option.value = lang.code;
    option.textContent = lang.flag ? `${lang.flag} ${lang.menu}` : lang.menu;
    select?.appendChild(option);
  }

  const close = () => {
    document.removeEventListener('keydown', onKey);
    host.remove();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  host.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-close]')) close();
  });
  host.querySelector('[data-word-report-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    void sendReport(host);
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(host);
  const homeName = /** @type {HTMLInputElement | null} */ (host.querySelector('input[name="name"]'));
  bindWordRows(host);
  host.querySelectorAll('input[name="action"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!(input instanceof HTMLInputElement)) return;
      const prompt = COMMENT_PROMPT[input.value] || '';
      host.querySelectorAll('[data-word-row] input[name="comment"]').forEach((box) => {
        if (box instanceof HTMLInputElement) box.placeholder = prompt;
      });
    });
  });
  bindNameField(homeName);
  homeName?.focus();
}

/**
 * @param {HTMLElement} host
 */
async function sendReport(host) {
  const form = /** @type {HTMLFormElement | null} */ (host.querySelector('[data-word-report-form]'));
  const errorEl = host.querySelector('[data-word-report-error]');
  const sendBtn = /** @type {HTMLButtonElement | null} */ (host.querySelector('[data-word-report-send]'));
  if (!form || !errorEl) return;
  const data = new FormData(form);
  const game = String(data.get('game') || '');
  const language = String(data.get('language') || '');
  const action = String(data.get('action') || '');
  const name = String(data.get('name') || '').trim().replace(/\s+/g, ' ');
  const collected = collectEntries(host);
  const showError = (message) => {
    errorEl.hidden = false;
    errorEl.textContent = message;
  };
  if (!game) {
    showError('Choose a game');
    return;
  }
  if (!language) {
    showError('Choose a language');
    return;
  }
  if (action !== 'missing' && action !== 'questionable') {
    showError('Choose missing or questionable');
    return;
  }
  if ('error' in collected) {
    showError(collected.error);
    return;
  }
  if (name.length > 80) {
    showError('Name is too long');
    return;
  }
  errorEl.hidden = true;
  if (sendBtn) sendBtn.disabled = true;
  try {
    const res = await fetch('/api/word-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, language, action, name, entries: collected.entries }),
    });
    /** @type {{ ok?: boolean, error?: string }} */
    let body = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    if (!res.ok || !body.ok) {
      showError(body.error || 'Could not send the report');
      if (sendBtn) sendBtn.disabled = false;
      return;
    }
  } catch {
    showError('You need to be online to send a report');
    if (sendBtn) sendBtn.disabled = false;
    return;
  }
  const card = host.querySelector('.update-dialog-card');
  if (!card) return;
  card.innerHTML = `
    <h2 id="word-report-title">Report sent</h2>
    <p class="update-lead">Thanks. The report was sent${sentAnonymously(name) ? ' anonymously' : ''}.</p>
    <div class="update-actions">
      <button type="button" class="btn primary" data-close>Close</button>
    </div>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureReportStyles() {
  if (document.getElementById('word-report-inline-style')) return;
  const style = document.createElement('style');
  style.id = 'word-report-inline-style';
  style.textContent = `
    [data-word-report].update-dialog {
      position: fixed;
      inset: 0;
      z-index: 200;
      display: grid;
      place-items: center;
      padding: 1rem;
      font-family: "DM Sans", system-ui, sans-serif;
      color: #14232b;
    }
    [data-word-report] .update-dialog-backdrop {
      position: absolute;
      inset: 0;
      background: rgba(20, 35, 43, 0.45);
    }
    [data-word-report] .update-dialog-card {
      position: relative;
      z-index: 1;
      width: min(400px, 100%);
      max-height: min(80dvh, 560px);
      overflow: auto;
      background: #fff;
      border-radius: 16px;
      padding: 1.25rem 1.35rem;
      box-shadow: 0 20px 50px rgba(20, 35, 43, 0.28);
    }
    [data-word-report] .update-dialog-card h2 {
      margin: 0 0 0.7rem;
      font-size: 1.35rem;
    }
    [data-word-report] .word-report-word {
      margin: 0 0 0.85rem;
      font-size: 1.35rem;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    [data-word-report] .word-report-field {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      margin: 0 0 0.85rem;
      font-weight: 600;
      font-size: 0.92rem;
    }
    [data-word-report] .word-report-field input,
    [data-word-report] .word-report-field textarea {
      font: inherit;
      font-weight: 400;
      border: 1px solid #c4c7ca;
      border-radius: 10px;
      padding: 0.5rem 0.65rem;
    }
    [data-word-report] .word-report-field textarea {
      resize: vertical;
      min-height: 4.5rem;
    }
    [data-word-report] .word-report-error {
      margin: 0 0 0.35rem;
      color: #b42318;
      font-size: 0.9rem;
    }
    [data-word-report] .update-actions,
    [data-word-report] .word-report-send-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      margin-top: 0.85rem;
    }
    [data-word-report] .btn {
      font: inherit;
      border: 1px solid #c4c7ca;
      background: #fff;
      color: #14232b;
      border-radius: 10px;
      padding: 0.55rem 0.9rem;
      cursor: pointer;
    }
    [data-word-report] .btn.primary {
      background: #c45c26;
      border-color: transparent;
      color: #fff;
    }
    [data-word-report] .btn:disabled {
      background: #d5d8dc;
      color: #6b7280;
      cursor: default;
    }
    [data-word-report] .word-report-tabs {
      display: flex;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
    }
    [data-word-report] .word-report-tabs[hidden] { display: none; }
    [data-word-report] .word-report-tabs button {
      font: inherit;
      font-weight: 700;
      border: 1px solid #c4c7ca;
      background: #fff;
      color: #14232b;
      border-radius: 999px;
      padding: 0.4rem 0.85rem;
      cursor: pointer;
    }
    [data-word-report] .word-report-tabs button.is-active {
      background: #1a5f86;
      border-color: transparent;
      color: #fff;
    }
    [data-word-report] .word-report-list {
      list-style: none;
      margin: 0;
      padding: 0;
      max-height: 20rem;
      overflow: auto;
    }
    [data-word-report] .word-report-list label {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.28rem 0;
      font-weight: 600;
    }
    [data-word-report] .word-report-list label.is-marked {
      color: #b42318;
    }
    [data-word-report] .word-report-item {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
      padding: 0.35rem 0;
    }
    [data-word-report] .word-report-item input[type="text"] {
      font: inherit;
      font-weight: 400;
      width: 100%;
      border: 1px solid #c4c7ca;
      border-radius: 10px;
      padding: 0.4rem 0.55rem;
    }
    [data-word-report] .word-report-send-row input {
      flex: 1;
      min-width: 8rem;
      font: inherit;
      font-weight: 400;
      border: 1px solid #c4c7ca;
      border-radius: 10px;
      padding: 0.5rem 0.65rem;
    }
  `;
  document.head.appendChild(style);
}

/**
 * @param {HTMLElement} host
 * @param {{ game: string, language: string, action: string, name: string, entries: { word: string, comment: string }[] }} payload
 * @param {HTMLButtonElement | null} sendBtn
 * @param {Element | null} errorEl
 */
async function postReport(host, payload, sendBtn, errorEl) {
  const showError = (message) => {
    if (!errorEl) return;
    errorEl.hidden = false;
    errorEl.textContent = message;
  };
  if (sendBtn) sendBtn.disabled = true;
  try {
    const res = await fetch('/api/word-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    /** @type {{ ok?: boolean, error?: string }} */
    let body = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    if (!res.ok || !body.ok) {
      showError(body.error || 'Could not send the report');
      if (sendBtn) sendBtn.disabled = false;
      return;
    }
  } catch {
    showError('You need to be online to send a report');
    if (sendBtn) sendBtn.disabled = false;
    return;
  }
  const card = host.querySelector('.update-dialog-card');
  if (!card) return;
  card.innerHTML = `
    <h2 id="word-report-title">Report sent</h2>
    <p class="update-lead">Thanks. The report was sent${sentAnonymously(payload.name) ? ' anonymously' : ''}.</p>
    <div class="update-actions">
      <button type="button" class="btn primary" data-close>Close</button>
    </div>
  `;
}

/**
 * @param {{ game: string, language: string, word: string }} report
 */
export function openMissingWordReport(report) {
  ensureReportStyles();
  document.querySelector('[data-word-report]')?.remove();
  const word = String(report.word || '').trim();
  const host = document.createElement('div');
  host.className = 'update-dialog';
  host.dataset.wordReport = '';
  host.innerHTML = `
    <div class="update-dialog-backdrop" data-close></div>
    <div class="update-dialog-card" role="dialog" aria-modal="true" aria-labelledby="word-report-title">
      <h2 id="word-report-title">Report a missing word</h2>
      <p class="word-report-word" dir="auto">${escapeHtml(word)}</p>
      <label class="word-report-field">
        Name
        ${NAME_INPUT}
      </label>
      ${commentField('missing')}
      <p class="word-report-error" data-word-report-error hidden></p>
      <div class="update-actions">
        <button type="button" class="btn primary" data-word-report-send>Send report</button>
        <button type="button" class="btn" data-close>Cancel</button>
      </div>
    </div>
  `;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    host.remove();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  host.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-close]')) close();
  });
  const nameInput = /** @type {HTMLInputElement | null} */ (host.querySelector('input[name="name"]'));
  const commentInput = /** @type {HTMLTextAreaElement | null} */ (host.querySelector('textarea[name="comment"]'));
  const sendBtn = /** @type {HTMLButtonElement | null} */ (host.querySelector('[data-word-report-send]'));
  const errorEl = host.querySelector('[data-word-report-error]');
  bindNameField(nameInput);
  let confirmed = false;
  const refresh = () => {
    confirmed = false;
    if (sendBtn) sendBtn.textContent = 'Send report';
  };
  nameInput?.addEventListener('input', refresh);
  commentInput?.addEventListener('input', refresh);
  sendBtn?.addEventListener('click', () => {
    const name = nameInput?.value.trim().replace(/\s+/g, ' ') || '';
    const comment = readComment(commentInput?.value);
    if (name.length > 80) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = 'Name is too long';
      }
      return;
    }
    if (comment == null) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = 'Comment is too long';
      }
      return;
    }
    if (!confirmed) {
      confirmed = true;
      if (sendBtn) sendBtn.textContent = 'Send this word?';
      if (errorEl) errorEl.hidden = true;
      return;
    }
    void postReport(host, {
      game: report.game,
      language: report.language,
      action: 'missing',
      name,
      entries: [{ word, comment }],
    }, sendBtn, errorEl);
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(host);
  nameInput?.focus();
}

const REPORT_TITLES = {
  questionable: 'Mark Questionable Words',
  missing: 'Report missing words',
};

/**
 * Shared end-of-game word report. Each game passes its own lists.
 * A list with no words is omitted. When both lists have words, two buttons switch between them.
 * Send reports only the open list. Each checked word keeps its own comment. A comment may be blank.
 * Name starts as anonymous.
 * @param {{
 *   game: string,
 *   language: string,
 *   questionable?: string[],
 *   questionableChecked?: string[],
 *   missing?: string[],
 * }} report
 */
export function openMarkedWordReport(report) {
  ensureReportStyles();
  document.querySelector('[data-word-report]')?.remove();
  const questionable = uniqueWords(report.questionable);
  const missing = uniqueWords(report.missing);
  const checked = {
    questionable: new Set(uniqueWords(report.questionableChecked).map((word) => word.toLowerCase())),
    missing: new Set(missing.map((word) => word.toLowerCase())),
  };
  const lists = { questionable, missing };
  /** @type {('questionable' | 'missing')[]} */
  const tabs = [];
  if (questionable.length) tabs.push('questionable');
  if (missing.length) tabs.push('missing');
  if (!tabs.length) tabs.push('questionable');
  let active = tabs[0];
  const host = document.createElement('div');
  host.className = 'update-dialog';
  host.dataset.wordReport = '';
  host.innerHTML = `
    <div class="update-dialog-backdrop" data-close></div>
    <div class="update-dialog-card" role="dialog" aria-modal="true" aria-labelledby="word-report-title">
      <h2 id="word-report-title"></h2>
      <div class="word-report-tabs" data-report-tabs ${tabs.length > 1 ? '' : 'hidden'}>
        <button type="button" data-report-tab="questionable">Questionable</button>
        <button type="button" data-report-tab="missing">Missing</button>
      </div>
      <ul class="word-report-list"></ul>
      <p class="word-report-error" data-word-report-error hidden></p>
      <div class="word-report-send-row">
        ${NAME_INPUT}
        <button type="button" class="btn primary" data-word-report-send disabled>Send</button>
      </div>
    </div>
  `;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    host.remove();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  host.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-close]')) close();
  });
  const title = host.querySelector('#word-report-title');
  const list = host.querySelector('.word-report-list');
  const sendBtn = /** @type {HTMLButtonElement | null} */ (host.querySelector('[data-word-report-send]'));
  const errorEl = host.querySelector('[data-word-report-error]');
  const nameInput = /** @type {HTMLInputElement | null} */ (host.querySelector('input[name="name"]'));
  /** @type {{ questionable: Map<string, string>, missing: Map<string, string> }} */
  const comments = { questionable: new Map(), missing: new Map() };
  bindNameField(nameInput);
  const paint = () => {
    if (title) title.textContent = REPORT_TITLES[active];
    host.querySelectorAll('[data-report-tab]').forEach((button) => {
      if (!(button instanceof HTMLButtonElement)) return;
      const on = button.dataset.reportTab === active;
      button.classList.toggle('is-active', on);
      button.hidden = !tabs.includes(/** @type {'questionable' | 'missing'} */ (button.dataset.reportTab));
    });
    const words = lists[active];
    const prompt = COMMENT_PROMPT[active] || '';
    if (list) {
      list.innerHTML = words.length
        ? words.map((word) => {
          const saved = comments[active].get(word.toLowerCase()) || '';
          return `
          <li>
            <div class="word-report-item">
              <label>
                <input type="checkbox" value="${escapeHtml(word)}" ${checked[active].has(word.toLowerCase()) ? 'checked' : ''} />
                <span dir="auto">${escapeHtml(word)}</span>
              </label>
              <input type="text" name="comment" maxlength="${MAX_COMMENT}" dir="auto" placeholder="${escapeHtml(prompt)}" aria-label="Comment for ${escapeHtml(word)}" value="${escapeHtml(saved)}" />
            </div>
          </li>`;
        }).join('')
        : '<li>No words in this game.</li>';
    }
    refresh();
  };
  const refresh = () => {
    let any = false;
    host.querySelectorAll('.word-report-list label').forEach((label) => {
      const box = label.querySelector('input');
      const marked = box instanceof HTMLInputElement && box.checked;
      label.classList.toggle('is-marked', marked);
      if (box instanceof HTMLInputElement) {
        const key = box.value.toLowerCase();
        if (marked) checked[active].add(key);
        else checked[active].delete(key);
      }
      if (marked) any = true;
    });
    if (sendBtn) sendBtn.disabled = !any;
  };
  const rememberComments = () => {
    host.querySelectorAll('.word-report-item').forEach((item) => {
      const box = item.querySelector('input[type="checkbox"]');
      const note = item.querySelector('input[name="comment"]');
      if (!(box instanceof HTMLInputElement) || !(note instanceof HTMLInputElement) || !box.value) return;
      comments[active].set(box.value.toLowerCase(), note.value);
    });
  };
  list?.addEventListener('change', refresh);
  list?.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.name !== 'comment') return;
    const box = target.closest('.word-report-item')?.querySelector('input[type="checkbox"]');
    if (!(box instanceof HTMLInputElement) || !box.value) return;
    comments[active].set(box.value.toLowerCase(), target.value);
  });
  host.querySelector('[data-report-tabs]')?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.dataset.reportTab) return;
    const next = target.dataset.reportTab === 'missing' ? 'missing' : 'questionable';
    if (!tabs.includes(next) || next === active) return;
    rememberComments();
    active = next;
    paint();
  });
  sendBtn?.addEventListener('click', () => {
    /** @type {{ word: string, comment: string }[]} */
    const entries = [];
    let commentError = false;
    host.querySelectorAll('.word-report-item').forEach((item) => {
      const box = item.querySelector('input[type="checkbox"]');
      const note = item.querySelector('input[name="comment"]');
      if (!(box instanceof HTMLInputElement) || !box.checked || !box.value) return;
      const comment = readComment(note instanceof HTMLInputElement ? note.value : '');
      if (comment == null) {
        commentError = true;
        return;
      }
      entries.push({ word: box.value, comment });
    });
    if (!entries.length || commentError) {
      if (commentError && errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = 'Comment is too long';
      }
      return;
    }
    const name = nameInput?.value.trim().replace(/\s+/g, ' ') || '';
    if (errorEl) errorEl.hidden = true;
    void postReport(host, {
      game: report.game,
      language: report.language,
      action: active,
      name,
      entries,
    }, sendBtn, errorEl);
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(host);
  paint();
}

/**
 * @param {string[] | undefined} words
 */
function uniqueWords(words) {
  const seen = new Set();
  const out = [];
  for (const raw of words || []) {
    const word = String(raw || '').trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}
