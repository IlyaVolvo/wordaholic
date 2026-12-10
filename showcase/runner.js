import { scenes, sceneById } from './registry.js';
import { showcaseDetail, showcaseSceneId } from '/app/storage/showcase-mode.js';
import { SHOWCASE_DATE } from '/app/daily/showcase-date.js';
import { getDailyWord } from '/app/daily/daily-word.js';
import { getHydraDailyWords } from '/app/daily/hydra-words.js';

const SESSION = 'wordaholic.showcaseRun';
const RANK = { glance: 0, tour: 1, deep: 2 };
const DB_NAME = 'wordaholic-showcase';

export { scenes };

function readRun() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION) || 'null');
  } catch {
    return null;
  }
}

function writeRun(run) {
  sessionStorage.setItem(SESSION, JSON.stringify(run));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isVisible(el) {
  if (!(el instanceof Element)) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function find(selector, text) {
  return [...document.querySelectorAll(selector)].find((el) => {
    if (!isVisible(el)) return false;
    if (text && !el.textContent?.includes(text)) return false;
    return true;
  }) || null;
}

async function waitFor(label, test, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const found = test();
    if (found) return found;
    await sleep(50);
  }
  throw new Error(`Showcase timed out waiting for ${label}`);
}

function pointOn(el) {
  const rect = el.getBoundingClientRect();
  for (let r = 1; r <= 6; r += 1) {
    for (let c = 1; c <= 6; c += 1) {
      const x = rect.left + (rect.width * c) / 7;
      const y = rect.top + (rect.height * r) / 7;
      const hit = document.elementsFromPoint(x, y).some((node) => node === el || el.contains(node));
      if (hit) return { x, y };
    }
  }
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function showClickRing(x, y) {
  const layer = ensureLayer();
  const ring = document.createElement('span');
  ring.className = 'showcase-click';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  layer.appendChild(ring);
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      ring.remove();
      resolve();
    };
    ring.addEventListener('animationend', done, { once: true });
    setTimeout(done, 1100);
  });
}

async function clickElement(el) {
  const { x, y } = pointOn(el);
  await showClickRing(x, y);
  if (el.namespaceURI === 'http://www.w3.org/2000/svg') {
    const common = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', common));
    el.dispatchEvent(new MouseEvent('mousedown', common));
    el.dispatchEvent(new PointerEvent('pointerup', common));
    el.dispatchEvent(new MouseEvent('mouseup', common));
    el.dispatchEvent(new MouseEvent('click', common));
    return;
  }
  el.click();
}

function pressKey(key) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  (document.body || window).dispatchEvent(event);
}

function letterixSim() {
  const root = document.querySelector('#root');
  const key = root && Object.keys(root).find((name) => name.startsWith('__reactContainer'));
  if (!root || !key) return null;
  const seen = new Set();
  let sim = null;
  const walk = (node, depth) => {
    if (!node || depth > 40 || seen.has(node) || sim) return;
    seen.add(node);
    let state = node.memoizedState;
    for (let i = 0; state && i < 50; i += 1) {
      const value = state.memoizedState;
      if (value?.current?.grid && value.current.falling) sim = value.current;
      state = state.next;
    }
    walk(node.child, depth + 1);
    walk(node.sibling, depth + 1);
  };
  walk(root[key], 0);
  return sim;
}

function letterixPiecePoint(sim) {
  const piece = sim?.falling?.find((item) => item.kind === 'play' && item.selected);
  const canvas = document.querySelector('.letterix canvas.field-base');
  if (!piece || !(canvas instanceof HTMLCanvasElement)) return null;
  const cell = sim.A;
  const wall = Math.max(4, Math.round(cell * 0.16));
  const width = sim.W * cell + wall * 2;
  const height = (sim.H + sim.E) * cell + wall;
  const px = wall + piece.col * cell + cell / 2;
  const py = height - wall - piece.yPx - cell / 2;
  const rect = canvas.getBoundingClientRect();
  return {
    canvas,
    x: rect.left + (px / width) * rect.width,
    y: rect.top + (py / height) * rect.height,
  };
}

function clickCanvas(canvas, x, y, type) {
  canvas.dispatchEvent(new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    view: window,
    detail: type === 'dblclick' ? 2 : 1,
  }));
}

/** Slide the falling letter. The whole move lasts half a second, then a double click drops it. */
async function letterixDrop(move) {
  const steps = move.steps || 0;
  const key = move.dir < 0 ? 'ArrowLeft' : 'ArrowRight';
  if (steps > 0) {
    const gap = 500 / steps;
    for (let i = 0; i < steps; i += 1) {
      pressKey(key);
      await sleep(gap);
    }
  }
  const first = letterixPiecePoint(letterixSim());
  if (!first) throw new Error('No falling letter to drop');
  showClickRing(first.x, first.y);
  clickCanvas(first.canvas, first.x, first.y, 'click');
  await sleep(320);
  const second = letterixPiecePoint(letterixSim());
  if (!second) throw new Error('The letter was gone before the second click');
  showClickRing(second.x, second.y);
  clickCanvas(second.canvas, second.x, second.y, 'click');
  clickCanvas(second.canvas, second.x, second.y, 'dblclick');
  await sleep(200);
}

async function waitForLetterixPiece() {
  const start = Date.now();
  while (Date.now() - start < 4000) {
    const sim = letterixSim();
    if (sim?.phase === 'fall' && sim.falling?.some((item) => item.kind === 'play' && item.selected)) return;
    await sleep(40);
  }
  throw new Error('Letterix did not deal the next letter');
}

async function playLetterix(drops) {
  for (const move of drops) {
    await waitForLetterixPiece();
    await letterixDrop(move);
  }
  const sim = letterixSim();
  if (!sim || sim.score <= 0) throw new Error('Letterix did not score a word');
  const piled = sim.grid?.[0]?.some(Boolean);
  if (!piled) throw new Error('Letterix did not leave letters on the floor');
  sim.paused = true;
  document.documentElement.dataset.showcaseHold = '1';
}

async function settleOverlay() {
  const overlay = document.querySelector('#prep-overlay');
  if (!(overlay instanceof HTMLElement)) return;
  const start = Date.now();
  while (!overlay.hidden && Date.now() - start < 20000) await sleep(80);
  await sleep(150);
}

function ensureLayer() {
  let layer = document.querySelector('.showcase-layer');
  if (layer) return layer;
  const style = document.createElement('style');
  style.textContent = `
    .showcase-layer { position: fixed; inset: 0; z-index: 4000; pointer-events: none; }
    .showcase-layer .help-callout { position: fixed; z-index: 4001; max-width: 16rem; }
    html[data-showcase-hold] .field.is-paused .field-base { filter: none; }
    html[data-showcase-hold] .letterix-speed-adjust { display: none; }
    .showcase-click {
      position: fixed;
      z-index: 4002;
      width: 36px;
      height: 36px;
      border: 3px solid #c45c26;
      border-radius: 50%;
      background: rgba(196, 92, 38, 0.14);
      box-shadow: 0 0 0 6px rgba(196, 92, 38, 0.18);
      pointer-events: none;
      animation: showcase-click-shrink 1s cubic-bezier(0.2, 0.7, 0.3, 1) both;
    }
    @keyframes showcase-click-shrink {
      0% { transform: translate(-50%, -50%) scale(6); opacity: 0; }
      20% { opacity: 1; }
      100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
    }
  `;
  document.head.appendChild(style);
  layer = document.createElement('div');
  layer.className = 'showcase-layer';
  document.body.appendChild(layer);
  return layer;
}

function showCallout(callout) {
  const layer = ensureLayer();
  layer.replaceChildren();
  if (!callout?.text) return;
  const target = callout.selector ? find(callout.selector) : null;
  const bubble = document.createElement('div');
  bubble.className = 'help-callout';
  bubble.dataset.place = callout.place || 'bottom';
  bubble.textContent = callout.text;
  layer.appendChild(bubble);
  if (!target) {
    bubble.style.left = '50%';
    bubble.style.top = '12%';
    bubble.style.transform = 'translateX(-50%)';
    return;
  }
  const rect = target.getBoundingClientRect();
  const place = bubble.dataset.place;
  const gap = 10;
  if (place === 'top') {
    bubble.style.left = `${rect.left + rect.width / 2}px`;
    bubble.style.top = `${rect.top - gap}px`;
    bubble.style.transform = 'translate(-50%, -100%)';
  } else if (place === 'left') {
    bubble.style.left = `${rect.left - gap}px`;
    bubble.style.top = `${rect.top + rect.height / 2}px`;
    bubble.style.transform = 'translate(-100%, -50%)';
  } else if (place === 'right') {
    bubble.style.left = `${rect.right + gap}px`;
    bubble.style.top = `${rect.top + rect.height / 2}px`;
    bubble.style.transform = 'translate(0, -50%)';
  } else {
    bubble.style.left = `${rect.left + rect.width / 2}px`;
    bubble.style.top = `${rect.bottom + gap}px`;
    bubble.style.transform = 'translate(-50%, 0)';
  }
}

function clearCallout() {
  document.querySelector('.showcase-layer')?.replaceChildren();
}

async function answerDictionary(length) {
  const response = await fetch(`/games/g1/data/languages/English/answers-${length}.txt`);
  if (!response.ok) throw new Error(`Could not load English answers-${length}`);
  const words = (await response.text())
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0].toLowerCase())
    .filter(Boolean)
    .sort();
  return { language: 'en', wordLength: length, answerWords: words };
}

function letterStates(guess, target) {
  const states = Array(guess.length).fill('absent');
  const left = target.split('');
  for (let i = 0; i < guess.length; i += 1) {
    if (guess[i] !== target[i]) continue;
    states[i] = 'correct';
    left[i] = '';
  }
  for (let i = 0; i < guess.length; i += 1) {
    if (states[i] === 'correct') continue;
    const at = left.indexOf(guess[i]);
    if (at < 0) continue;
    states[i] = 'present';
    left[at] = '';
  }
  return states;
}

async function showcaseAnswers() {
  const dictionary = await answerDictionary(5);
  const daily = getDailyWord(dictionary, SHOWCASE_DATE).toLowerCase();
  const opener = dictionary.answerWords.find((word) => word !== daily) || daily;
  const contrast = dictionary.answerWords.find((word) => {
    if (word === daily || word === opener) return false;
    const states = letterStates(word, daily);
    return states.includes('correct') && states.includes('present');
  }) || daily;
  return { daily, opener, contrast };
}

async function expandKey(key) {
  if (key === '{daily}' || key === '{opener}' || key === '{contrast}') {
    const words = await showcaseAnswers();
    const word = key === '{opener}' ? words.opener : key === '{contrast}' ? words.contrast : words.daily;
    return word.split('');
  }
  if (key === '{hydra-miss}' || key === '{hydra-miss2}' || key === '{hydra}') {
    const dictionary = await answerDictionary(5);
    const boards = document.querySelector('select[aria-label="Number of boards"]');
    const count = boards instanceof HTMLSelectElement ? Number(boards.value) || 16 : 16;
    const secrets = getHydraDailyWords(dictionary, SHOWCASE_DATE, count).map((word) => word.toLowerCase());
    const secretSet = new Set(secrets);
    const misses = dictionary.answerWords.filter((word) => !secretSet.has(word));
    const word = key === '{hydra}' ? secrets[0] : key === '{hydra-miss2}' ? misses[1] : misses[0];
    return (word || '').split('');
  }
  return [key];
}

async function pressKeys(keys, gap = 200) {
  for (const key of keys) {
    const expanded = await expandKey(key);
    for (const part of expanded) {
      pressKey(part);
      await sleep(gap);
    }
  }
  await sleep(Math.min(gap + 50, 250));
}

function keepShowcaseOnLinks() {
  if (document.documentElement.dataset.showcaseGuard) return;
  document.documentElement.dataset.showcaseGuard = '1';
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest('a[href]');
      if (!link) return;
      let url;
      try {
        url = new URL(link.getAttribute('href') || '', location.origin);
      } catch {
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      if (link.hasAttribute('download')) return;
      if (url.origin !== location.origin) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (url.searchParams.get('showcase') === '1') return;
      event.preventDefault();
      event.stopPropagation();
      const current = new URLSearchParams(location.search);
      url.searchParams.set('showcase', '1');
      if (current.get('scene')) url.searchParams.set('scene', current.get('scene'));
      if (current.get('detail')) url.searchParams.set('detail', current.get('detail'));
      location.assign(`${url.pathname}${url.search}${url.hash}`);
    },
    true
  );
}

async function resetDemo() {
  await new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
  // Game scenes open in Russian, with English also available, so the in-game
  // menu can select English. The map favorites are not part of the scene.
  const game = ['polywordlot', 'hydra', 'transword', 'letterix'].includes(showcaseSceneId());
  localStorage.setItem(
    'showcase.wordaholic.favoriteLanguages',
    JSON.stringify(game ? ['ru', 'en'] : ['en'])
  );
  localStorage.setItem('showcase.wordaholic.lastLanguage', game ? 'ru' : 'en');
}

export async function prepareShowcaseRun() {
  keepShowcaseOnLinks();
  const scene = showcaseSceneId();
  const detail = showcaseDetail();
  const saved = readRun();
  if (saved && saved.scene === scene && saved.detail === detail && saved.step > 0) return;
  await resetDemo();
  writeRun({ scene, detail, step: 0, backup: null });
}

async function stashExport() {
  const { exportSiteBackup } = await import('/app/shell/site-backup.js');
  const payload = await exportSiteBackup();
  const run = readRun();
  run.backup = JSON.stringify(payload);
  writeRun(run);
  const button = await waitFor('export', () => find('[data-transfer="export"]'));
  await clickElement(button);
}

async function importStash() {
  const run = readRun();
  if (!run?.backup) throw new Error('Import has no backup from the export step');
  const input = await waitFor('import file', () => document.querySelector('[data-transfer-file]'));
  const file = new File([run.backup], 'wordaholic-backup.json', { type: 'application/json' });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function solveTransword() {
  for (let i = 0; i < 8; i += 1) {
    const win = document.querySelector('#win-overlay');
    if (win && !win.classList.contains('hidden')) return;
    const help = find('#btn-help');
    if (!help) break;
    await clickElement(help);
    await sleep(350);
  }
}

function englishReady() {
  const button = [...document.querySelectorAll('button[aria-label^="Language:"]')].find((el) => {
    return isVisible(el) && (el.getAttribute('aria-label') || '').includes('English');
  });
  if (!button) return false;
  const loading = document.querySelector('#loading, .loading');
  if (loading && isVisible(loading)) return false;
  if (document.querySelector('.keyboard')) {
    const latin = [...document.querySelectorAll('.keyboard .key, #keyboard .key, #keyboard button')].some((el) => {
      return isVisible(el) && el.textContent?.trim() === 'A';
    });
    if (!latin) return false;
  }
  if (document.querySelector('.letterix')) {
    const sim = letterixSim();
    if (!sim || sim.language !== 'en' || sim.phase !== 'ready') return false;
    if (!find('.letterix-start')) return false;
  }
  if (document.querySelector('#btn-help') && !find('#btn-help')) return false;
  return true;
}

/**
 * @param {import('./registry.js').Action | undefined} action
 */
async function runAction(action) {
  const step = action || { type: 'wait' };
  if (step.type === 'wait') {
    if (step.selector) {
      await waitFor(step.selector, () => {
        const el = find(step.selector);
        if (!el) return null;
        if (step.text && !el.textContent?.includes(step.text)) return null;
        return el;
      });
    }
    if (step.ms) await sleep(step.ms);
    return false;
  }
  if (step.type === 'wait-english') {
    let stableSince = 0;
    await waitFor('English', () => {
      if (!englishReady()) {
        stableSince = 0;
        return null;
      }
      const now = Date.now();
      if (!stableSince) stableSince = now;
      return now - stableSince >= 600 ? true : null;
    }, 25000);
    return false;
  }
  if (step.type === 'click' || step.type === 'hover') {
    const el = await waitFor(step.text ? `${step.selector} ${step.text}` : step.selector, () => find(step.selector, step.text));
    if (step.type === 'hover') {
      el.classList.add('is-showcase-hover');
      const { x, y } = pointOn(el);
      const move = { bubbles: true, clientX: x, clientY: y, view: window };
      el.dispatchEvent(new PointerEvent('pointermove', move));
      el.dispatchEvent(new MouseEvent('mouseover', move));
      await sleep(step.ms ?? 1000);
      return false;
    }
    const navigates = el.matches('[data-game]');
    await clickElement(el);
    await settleOverlay();
    return navigates;
  }
  if (step.type === 'type') {
    const el = await waitFor(step.selector, () => find(step.selector));
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      throw new Error(`Cannot type into ${step.selector}`);
    }
    el.focus();
    el.value = step.text || '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return false;
  }
  if (step.type === 'select') {
    const el = await waitFor(step.selector, () => find(step.selector));
    if (!(el instanceof HTMLSelectElement)) throw new Error(`Cannot select ${step.selector}`);
    el.value = step.value || '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return false;
  }
  if (step.type === 'press') {
    await pressKeys(step.keys || [], step.gap);
    return false;
  }
  if (step.type === 'letterix-play') {
    await playLetterix(step.drops || []);
    return false;
  }
  if (step.type === 'export') {
    await stashExport();
    return false;
  }
  if (step.type === 'import') {
    await importStash();
    await sleep(600);
    return false;
  }
  if (step.type === 'solve-transword') {
    await solveTransword();
    return false;
  }
  if (step.type === 'goto') {
    const url = new URL(step.path || '/', location.origin);
    const current = new URLSearchParams(location.search);
    url.searchParams.set('showcase', '1');
    if (current.get('scene')) url.searchParams.set('scene', current.get('scene'));
    if (current.get('detail')) url.searchParams.set('detail', current.get('detail'));
    location.assign(`${url.pathname}${url.search}${url.hash}`);
    return true;
  }
  throw new Error(`Unknown showcase action ${step.type}`);
}

function fail(error) {
  console.error(error);
  document.documentElement.dataset.showcase = 'error';
  window.__showcaseError = error instanceof Error ? error.message : String(error);
  window.__showcaseDone = true;
}

export async function startShowcaseRun() {
  if (window.__showcaseStarted) return;
  window.__showcaseStarted = true;
  try {
    const run = readRun();
    const scene = sceneById(run?.scene || showcaseSceneId());
    if (!scene) throw new Error('Unknown showcase scene');
    const detail = run?.detail || showcaseDetail();
    const steps = scene.steps.filter((step) => RANK[step.detail] <= RANK[detail]);
    const narrate = detail !== 'glance';
    let index = run?.step || 0;
    while (index < steps.length) {
      const step = steps[index];
      const next = { ...readRun(), step: index + 1 };
      writeRun(next);
      if (narrate && !step.reveal && step.callout) {
        if (step.callout.selector) {
          await waitFor(step.callout.selector, () => find(step.callout.selector));
        }
        showCallout(step.callout);
      }
      const left = await runAction(step.do);
      if (left) return;
      if (step.reveal && step.callout?.selector) {
        await waitFor(step.callout.selector, () => find(step.callout.selector), 25000);
        if (narrate) showCallout(step.callout);
      }
      await settleOverlay();
      // A step sets after: 0 when a pause would break it, as with falling Letterix letters.
      const hold = typeof step.after === 'number' ? step.after : (narrate ? 5000 : 2000);
      await sleep(hold);
      index += 1;
    }
    clearCallout();
    await sleep(600);
    document.documentElement.dataset.showcase = 'done';
    window.__showcaseDone = true;
  } catch (error) {
    fail(error);
  }
}
