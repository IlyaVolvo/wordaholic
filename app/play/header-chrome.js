/**
 * Collapse header chrome when the top row cannot hold every control.
 *
 * 1. `header-chrome-compact` — stats icons → ⋯ menu (manual stays)
 * 2. `header-chrome-short-name` — game title uses its short label
 * 3. `header-chrome-tight` — live-stat titles clip; date is icon-only (today brighter)
 * 4. `header-chrome-stats-tip` — live play stats move into a target tooltip
 * Hydra also uses `header-chrome-stack-stats` when the centered score overlaps
 * the letter-count control: Words/Attempts labels move under the numbers.
 * 5. `data-def-overflow` — definition controls fold into a dropdown,
 *    least important first: other settings → language → date
 *
 * Paired bars (`data-header-pair`) skip that cascade. When the gap between
 * `[data-header-pair-left]` (statistics) and `[data-header-pair-right]`
 * (letter count, language, date) is small, both groups collapse together.
 * The Wordaholic mark, game name, and manual stay on the bar.
 *
 * Markup:
 *   [data-header-chrome="icons"]  — manual and stats icon buttons
 *   [data-header-chrome="stat"]   — stats icons hidden while compact
 *   [data-header-chrome="more"]   — ⋯ trigger + .header-more-menu
 *   [data-header-fit]             — row pieces that must not overlap
 *   [data-header-live]            — play stats that can become a target tooltip
 *   [data-header-live-home]       — restore targets for those stats
 *   [data-header-live-tip]        — tooltip host under the target
 *   [data-header-def="other"|"language"|"date"] — definition groups
 *   [data-header-def-home]        — vanilla restore targets (not React)
 *   [data-header-def="more"]      — definition overflow trigger + menu
 *   [data-header-react]           — React owns its nodes; do not move them
 *   [data-def-min]                — least overflow level to keep (other|language|date)
 */

import { showUpgradeAnnouncements } from '../shell/announcements.js';

import { applyRegisteredGameConfig } from './game-config.js';

const DEF_STEPS = ['other', 'language', 'date'];
const CONFIG_ORDER = ['date', 'language', 'other'];
const DEF_RANK = { other: 1, language: 2, date: 3 };
/** Collapse paired statistics and configuration before the two groups sit flush. */
const PAIR_GAP = 32;

function box(el) {
  if (!el || el.getClientRects().length === 0) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return null;
  return r;
}

function overlaps(a, b) {
  return a.left < b.right - 6 && b.left < a.right - 6 && a.top < b.bottom - 4 && b.top < a.bottom - 4;
}

function overlapsStrict(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function isDefPiece(el) {
  return el.matches('.header-right, .game-header-right')
    || !!el.closest('.header-right, .game-header-right');
}

function isLivePiece(el) {
  return el.matches('[data-header-live]') || !!el.closest('[data-header-live]');
}

function scoreCollides(bar) {
  const scoreEl = bar.querySelector('.hydra-score');
  const score = box(scoreEl);
  if (!score) return false;
  return [...bar.querySelectorAll('[data-header-fit]')]
    .filter((el) => el !== scoreEl)
    .map((el) => box(el))
    .filter(Boolean)
    .some((piece) => overlapsStrict(score, piece));
}

function headerCrowded(bar, mode = 'all') {
  if (rowCollides(bar, mode)) return true;
  return mode === 'all' && scoreCollides(bar);
}

function rowCollides(bar, mode = 'all') {
  if (bar.scrollWidth > bar.clientWidth + 2) return true;
  const pieces = [...bar.querySelectorAll('[data-header-fit]')]
    .map((el) => ({ el, box: box(el) }))
    .filter((piece) => piece.box);
  for (let i = 0; i < pieces.length; i += 1) {
    for (let j = i + 1; j < pieces.length; j += 1) {
      if (!overlaps(pieces[i].box, pieces[j].box)) continue;
      if (mode === 'def' && !isDefPiece(pieces[i].el) && !isDefPiece(pieces[j].el)) continue;
      if (mode === 'live' && !isLivePiece(pieces[i].el) && !isLivePiece(pieces[j].el)) continue;
      return true;
    }
  }
  return false;
}

function setMoreOpen(bar, open) {
  const more = bar.querySelector('[data-header-chrome="more"]');
  const menu = more?.querySelector('.header-more-menu');
  const trigger = more?.querySelector('[aria-haspopup="menu"]');
  menu?.classList.toggle('hidden', !open);
  trigger?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function clearDefMenuPlace(menu) {
  menu.style.top = '';
  menu.style.minHeight = '';
  menu.style.left = '';
  menu.style.right = '';
  menu.style.width = '';
}

function placeDefMenu(bar, menu) {
  const scoreboard = bar.closest('.hydra-container')?.querySelector('.hydra-scoreboard-block');
  const header = bar.closest('.header-section') || bar;
  if (scoreboard) {
    const top = bar.getBoundingClientRect().bottom;
    const bottom = scoreboard.getBoundingClientRect().bottom;
    menu.style.left = '0';
    menu.style.right = '0';
    menu.style.width = '100%';
    menu.style.top = `${Math.round(top)}px`;
    menu.style.minHeight = `${Math.max(0, Math.round(bottom - top))}px`;
    return;
  }
  menu.style.minHeight = '';
  menu.style.left = '';
  menu.style.right = '';
  menu.style.width = '';
  const narrow = window.matchMedia('(max-width: 720px)').matches;
  if (!narrow) {
    menu.style.top = '';
    return;
  }
  menu.style.top = `${Math.round(header.getBoundingClientRect().bottom)}px`;
}

function setDefOpen(bar, open) {
  const menu = bar.querySelector('[data-header-def-menu]');
  const trigger = bar.querySelector('[data-header-def-trigger]');
  if (!menu || !trigger) return;
  menu.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) placeDefMenu(bar, menu);
  else clearDefMenuPlace(menu);
}

function isDefOpen(bar) {
  return !!bar.querySelector('[data-header-def-menu]')?.classList.contains('is-open');
}

function defHidden(key, level) {
  if (!level) return false;
  if (level === 'date') return true;
  if (level === 'language') return key === 'other' || key === 'language';
  return key === 'other';
}

function syncDefinitionHomes(bar) {
  if (bar.hasAttribute('data-header-react')) return;
  const level = bar.getAttribute('data-def-overflow') || '';
  if (applyRegisteredGameConfig(bar, {
    date: defHidden('date', level),
    language: defHidden('language', level),
    parameters: defHidden('other', level),
  })) return;
  const menu = bar.querySelector('[data-header-def-menu]');
  if (!menu) return;
  for (const key of CONFIG_ORDER) {
    const el = bar.querySelector(`[data-header-def="${key}"]`);
    const home = bar.querySelector(`[data-header-def-home="${key}"]`);
    if (!el || !home) continue;
    const dest = defHidden(key, level) ? menu : home;
    if (el.parentElement !== dest) dest.appendChild(el);
  }
}

function syncLiveTip(bar) {
  const tip = bar.querySelector('[data-header-live-tip]');
  if (!tip) return;
  const on = bar.classList.contains('header-chrome-stats-tip');
  for (const el of bar.querySelectorAll('[data-header-live]')) {
    const key = el.getAttribute('data-header-live');
    const home = key ? bar.querySelector(`[data-header-live-home="${key}"]`) : null;
    const dest = on ? tip : home;
    if (dest && el.parentElement !== dest) dest.appendChild(el);
  }
  const wrap = bar.querySelector('.header-target-wrap');
  if (wrap) {
    if (on) wrap.setAttribute('aria-describedby', tip.id || 'header-live-tip');
    else wrap.removeAttribute('aria-describedby');
  }
  if (!on) wrap?.classList.remove('is-tip-open');
}

function setStatsTip(bar, on) {
  bar.classList.toggle('header-chrome-stats-tip', on);
  syncLiveTip(bar);
}

function pairGap(bar) {
  const left = box(bar.querySelector('[data-header-pair-left]'));
  const right = box(bar.querySelector('[data-header-pair-right]'));
  if (!left || !right) return null;
  return right.left - left.right;
}

/** Statistics menu and configuration menu, together, while the gap is small. */
function applyPaired(bar) {
  const gap = pairGap(bar);
  const crowded = gap == null ? rowCollides(bar, 'all') : gap < PAIR_GAP;
  if (!crowded) return;
  if (bar.querySelector('[data-header-chrome="stat"]')) {
    bar.classList.add('header-chrome-compact');
  }
  setDefOverflow(bar, 'date');
  if (rowCollides(bar, 'all') && bar.querySelector('[data-header-name="short"]')) {
    bar.classList.add('header-chrome-short-name');
  }
}

function setDefOverflow(bar, level) {
  if (level) bar.setAttribute('data-def-overflow', level);
  else bar.removeAttribute('data-def-overflow');
  syncDefinitionHomes(bar);
}

/**
 * @param {HTMLElement | null} bar
 * @returns {() => void}
 */
export function mountHeaderChrome(bar) {
  if (!bar) return () => {};

  const apply = () => {
    bar.classList.remove(
      'header-chrome-compact',
      'header-chrome-short-name',
      'header-chrome-tight',
      'header-chrome-stats-tip',
      'header-chrome-stack-stats'
    );
    setMoreOpen(bar, false);
    setDefOpen(bar, false);
    setDefOverflow(bar, '');
    syncLiveTip(bar);
    if (scoreCollides(bar)) bar.classList.add('header-chrome-stack-stats');
    if (bar.hasAttribute('data-header-pair')) {
      applyPaired(bar);
      return;
    }
    const min = bar.getAttribute('data-def-min') || '';
    const collapseAll = bar.getAttribute('data-def-collapse') === 'all';
    if (!headerCrowded(bar, 'all')) {
      if (min) setDefOverflow(bar, min);
      return;
    }
    bar.classList.add('header-chrome-compact');
    if (headerCrowded(bar, 'all') && bar.querySelector('[data-header-name="short"]')) {
      bar.classList.add('header-chrome-short-name');
    }
    if (headerCrowded(bar, 'all')) bar.classList.add('header-chrome-tight');
    const toolbar = bar.ownerDocument.getElementById('toolbar');
    if (toolbar) toolbar.classList.toggle('header-chrome-tight', rowCollides(toolbar, 'all'));
    if (
      !collapseAll
      && bar.querySelector('[data-header-live]')
      && (rowCollides(bar, 'live') || rowCollides(bar, 'def'))
    ) {
      setStatsTip(bar, true);
    }
    for (const step of DEF_STEPS) {
      if (!rowCollides(bar, 'def')) break;
      setDefOverflow(bar, collapseAll ? 'date' : step);
      if (collapseAll) break;
    }
    const current = bar.getAttribute('data-def-overflow') || '';
    if ((DEF_RANK[min] || 0) > (DEF_RANK[current] || 0)) setDefOverflow(bar, min);
  };

  const onBarClick = (event) => {
    const defTrigger = event.target.closest('[data-header-def-trigger]');
    if (defTrigger && bar.contains(defTrigger)) {
      event.stopPropagation();
      setMoreOpen(bar, false);
      setDefOpen(bar, !isDefOpen(bar));
      return;
    }
    const more = bar.querySelector('[data-header-chrome="more"]');
    const moreTrigger = event.target.closest('[aria-haspopup="menu"]');
    if (moreTrigger && more?.contains(moreTrigger)) {
      event.stopPropagation();
      setDefOpen(bar, false);
      const menu = more.querySelector('.header-more-menu');
      setMoreOpen(bar, !!menu?.classList.contains('hidden'));
      return;
    }
    if (event.target.closest('[data-header-action], [role="menuitem"]')) {
      setMoreOpen(bar, false);
    }
    const wrap = event.target.closest('.header-target-wrap');
    if (wrap && bar.contains(wrap) && bar.classList.contains('header-chrome-stats-tip')) {
      wrap.classList.toggle('is-tip-open');
    }
  };

  const onDocClick = (event) => {
    const more = bar.querySelector('[data-header-chrome="more"]');
    if (more && !more.contains(event.target)) setMoreOpen(bar, false);
    const def = bar.querySelector('[data-header-def="more"]');
    if (def && !def.contains(event.target)) setDefOpen(bar, false);
    const wrap = bar.querySelector('.header-target-wrap');
    if (wrap && !wrap.contains(event.target)) wrap.classList.remove('is-tip-open');
  };

  bar.addEventListener('click', onBarClick);
  document.addEventListener('click', onDocClick);
  window.addEventListener('resize', apply);
  const ro = new ResizeObserver(apply);
  ro.observe(bar);
  const toolbar = bar.ownerDocument.getElementById('toolbar');
  if (toolbar) ro.observe(toolbar);
  apply();
  requestAnimationFrame(() => {
    apply();
    void showUpgradeAnnouncements();
  });

  return () => {
    bar.removeEventListener('click', onBarClick);
    document.removeEventListener('click', onDocClick);
    window.removeEventListener('resize', apply);
    ro.disconnect();
  };
}
