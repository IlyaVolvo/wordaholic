/**
 * Realistic world map with selected languages centered on it.
 * Game icons live in the toolbar rail, immediately right of Languages.
 */

import {
  getCountryLanguage,
  playableLanguageCodes,
  fallbackCountryName,
} from './country-languages.js';
import {
  GEO_GAME_COLORS,
  GEO_GAME_IDS,
  GEO_GAME_LABELS,
  fetchGeoLocalities,
  geoTooltipHtml,
  mergeByCoords,
  paintGeoBubbles,
} from './map-geo.js';
import { GAME_ICONS } from './game-icons.js';
import { landForPlace } from './map-project.js';

const SKIP_IDS = new Set(['ocean', 'svg2', 'wh-map-style', 'false']);

/** Persists across gateway re-renders so zoom isn't lost when favorites change. */
const mapView = { scale: 1, x: 0, y: 0 };
/** @type {string | null} */
let selectedCountryId = null;
/** When true, tooltip stays open after leaving the country (click-to-pin). */
let mapTooltipPinned = false;
/** Last pinned selector position in stage coordinates. */
const mapTooltipPos = { left: /** @type {number | null} */ (null), top: /** @type {number | null} */ (null) };
const MIN_SCALE = 1;
const MAX_SCALE = 10;
const TOOLTIP_FOCUS_DELAY_MS = 1000;
const TOUCH_LONG_PRESS_MS = 500;
const TOUCH_LONG_PRESS_MOVE_PX = 10;
const GEO_PANEL_KEY = 'wordaholic.mapActivityPanel';

/** @typedef {'open' | 'panel' | 'off'} GeoPanelMode */

/**
 * Sticky Activity panel mode.
 * - open: panel + dots
 * - panel: panel hidden, dots kept
 * - off: panel hidden, dots cleared
 * First visit (no preference) defaults to panel+dots without the strip.
 * @returns {GeoPanelMode}
 */
function readGeoPanelMode() {
  try {
    const v = localStorage.getItem(GEO_PANEL_KEY);
    if (v === 'open' || v === '1') return 'open';
    if (v === 'off' || v === '0' || v === 'collapsed') return 'off';
    if (v === 'panel') return 'panel';
    return 'panel';
  } catch {
    return 'panel';
  }
}

/**
 * @param {GeoPanelMode} mode
 */
function writeGeoPanelMode(mode) {
  try {
    localStorage.setItem(GEO_PANEL_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
}

async function loadMapSvg() {
  const res = await fetch('/map/world.svg');
  if (!res.ok) throw new Error('Failed to load world map');
  let svg = await res.text();
  svg = svg.replace(/<\?xml[^>]*>/, '').trim();
  // A <style> inside inlined SVG applies to the whole page; app.css styles the map instead.
  svg = svg.replace(/<style id="wh-map-style">[\s\S]*?<\/style>/, '');
  if (!svg.includes('id="ocean"')) {
    svg = svg.replace(
      /<svg([^>]*)>/,
      `<svg$1><rect id="ocean" width="100%" height="100%" fill="#6fa8c9"/>`
    );
  }
  return svg;
}

/**
 * @param {HTMLElement} container
 * @param {{
 *   favoriteLanguages?: { code: string, menu: string, flag?: string }[],
 *   supportedLanguageCodes?: Set<string> | string[],
 *   languageMenus?: Record<string, string>,
 *   onFavoriteLanguages?: (codes: string[]) => void | Promise<void>,
 *   onUnfavoriteLanguages?: (codes: string[]) => void | Promise<void>,
 *   onExportData?: () => void | Promise<void>,
 *   onImportData?: (file: File) => void | Promise<void>,
 *   onFeedback?: () => void,
 *   onWordReport?: () => void,
 *   onReloadLatest?: () => void | Promise<void>,
 *   onAutoExport?: () => void | Promise<void>,
 *   autoExportEnabled?: boolean,
 *   autoExportOutOfSync?: boolean,
 * }} [opts]
 */
export async function renderWorldMap(container, opts = {}) {
  const favoriteCodes = new Set((opts.favoriteLanguages || []).map((l) => l.code));
  const supported = opts.supportedLanguageCodes instanceof Set
    ? opts.supportedLanguageCodes
    : new Set(opts.supportedLanguageCodes || []);
  /** @type {Record<string, string>} */
  const catalogMenus = opts.languageMenus || {};

  let mapSvg = '';
  try {
    mapSvg = await loadMapSvg();
  } catch (err) {
    console.warn(err);
    mapSvg = `<div class="map-fallback">World map unavailable</div>`;
  }

  const legendRows = GEO_GAME_IDS.map(
    (id) =>
      `<div class="map-geo-legend-row"><span class="map-geo-swatch" style="background:${GEO_GAME_COLORS[id]}"></span>${GEO_GAME_LABELS[id]}</div>`
  ).join('');

  container.innerHTML = `
    <aside class="map-geo-strip" aria-label="Play activity">
      <div class="map-geo-strip-body">
        <div class="map-geo-strip-title" tabindex="0">
          Activity
          <span class="map-geo-strip-tip" role="tooltip">
            Activity dots show where people have played (when you are online). Use From/To to narrow the dates.
            Locations are approximate. If a city is missing or unknown, the dot is placed on that country’s capital. VPN and mobile roaming can shift a player far from where they really are, so the map is a rough picture, not a precise census.
          </span>
        </div>
        <label class="map-geo-date">From (UTC)<input type="date" data-geo-from /></label>
        <label class="map-geo-date">To (UTC)<input type="date" data-geo-to /></label>
        <button type="button" class="map-geo-all" data-geo-all>Clear dates</button>
        <div class="map-geo-legend" aria-hidden="true">${legendRows}</div>
      </div>
      <div class="map-geo-strip-toggles" role="group" aria-label="Hide activity panel">
        <button type="button" class="map-geo-strip-toggle" data-geo-collapse="panel" aria-label="Hide panel, keep activity dots">
          &lt;<span class="map-geo-toggle-tip" role="tooltip">Hide panel, keep activity dots</span>
        </button>
        <button type="button" class="map-geo-strip-toggle" data-geo-collapse="off" aria-label="Hide panel and activity dots">
          &lt;&lt;<span class="map-geo-toggle-tip" role="tooltip">Hide panel and activity dots</span>
        </button>
      </div>
    </aside>
    <div class="map-stage">
      <button type="button" class="map-geo-expand" data-geo-expand hidden aria-label="Show activity panel">
        &gt;<span class="map-geo-toggle-tip" role="tooltip">Show activity panel</span>
      </button>
      <div class="world-map-layer" aria-hidden="true">
        <div class="world-map-svg">${mapSvg}</div>
      </div>
      <div class="map-chrome map-corner-left" role="group" aria-label="Site tools">
        <button type="button" class="map-zoom-btn" data-transfer="feedback" aria-label="Join the Wordaholic group on Telegram">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
          <span class="map-corner-tip" role="tooltip">Join the Wordaholic group on Telegram: ideas, questions, bug reports</span>
        </button>
        <button type="button" class="map-zoom-btn" data-transfer="word-report" aria-label="Report a word">
          <img src="/brand/word-report.png" alt="" />
          <span class="map-corner-tip" role="tooltip">Report a missing or questionable word</span>
        </button>
        <button type="button" class="map-zoom-btn" data-transfer="reload" aria-label="Reload the latest version">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10"></polyline>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
          </svg>
          <span class="map-corner-tip" role="tooltip">Reload the latest version: refreshes the offline copy, keeps your games. Needs internet</span>
        </button>
      </div>
      <div class="map-chrome map-zoom-controls" role="group" aria-label="Map tools">
        <div class="map-transfer-controls">
          <div class="map-transfer-group">
            <button type="button" class="map-zoom-btn map-zoom-btn--auto${
              opts.autoExportEnabled
                ? opts.autoExportOutOfSync
                  ? ' map-zoom-btn--auto-stale'
                  : ' map-zoom-btn--auto-idle'
                : ' map-zoom-btn--auto-off'
            }" data-transfer="auto-export" title="Auto export" aria-label="Auto export">
              <span class="map-auto-letter" aria-hidden="true">A</span>
            </button>
            <button type="button" class="map-zoom-btn" data-transfer="export" title="Export completed games" aria-label="Export completed games">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
            </button>
            <button type="button" class="map-zoom-btn" data-transfer="import" title="Import game data" aria-label="Import game data">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
            </button>
          </div>
          <input data-transfer-file type="file" accept="application/json,.json" hidden />
        </div>
        <div class="map-zoom-stack" role="group" aria-label="Map zoom">
          <button type="button" class="map-zoom-btn" data-zoom="in" title="Zoom in" aria-label="Zoom in">+</button>
          <button type="button" class="map-zoom-btn" data-zoom="out" title="Zoom out" aria-label="Zoom out">−</button>
          <button type="button" class="map-zoom-btn" data-zoom="reset" title="Reset zoom" aria-label="Reset zoom">⌂</button>
        </div>
      </div>
      <div class="map-lang-tooltip" hidden></div>
      <div class="map-geo-tooltip" hidden role="tooltip"></div>
      <div class="map-fav-toast" hidden role="status"></div>
    </div>
  `;

  const svgEl = container.querySelector('.world-map-svg svg');
  if (!svgEl) return;

  svgEl.removeAttribute('width');
  svgEl.removeAttribute('height');
  svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svgEl.setAttribute('width', '100%');
  svgEl.setAttribute('height', '100%');
  svgEl.classList.add('world-map-inline');

  const tooltip = container.querySelector('.map-lang-tooltip');
  const geoTooltip = container.querySelector('.map-geo-tooltip');
  const toast = container.querySelector('.map-fav-toast');
  const stage = container.querySelector('.map-stage');
  const layer = container.querySelector('.world-map-layer');
  const geoStrip = container.querySelector('.map-geo-strip');
  const geoStripBody = container.querySelector('.map-geo-strip-body');
  const geoCollapsePanel = /** @type {HTMLButtonElement | null} */ (
    container.querySelector('[data-geo-collapse="panel"]')
  );
  const geoCollapseOff = /** @type {HTMLButtonElement | null} */ (
    container.querySelector('[data-geo-collapse="off"]')
  );
  const geoExpand = /** @type {HTMLButtonElement | null} */ (container.querySelector('[data-geo-expand]'));
  const geoFrom = /** @type {HTMLInputElement | null} */ (container.querySelector('[data-geo-from]'));
  const geoTo = /** @type {HTMLInputElement | null} */ (container.querySelector('[data-geo-to]'));
  const geoAll = container.querySelector('[data-geo-all]');
  const mapViewEl = container.closest('.map-view');
  if (geoStripBody) geoStripBody.id = 'map-geo-strip-body';
  let toastTimer = 0;
  /** @type {Map<string, ReturnType<typeof mergeByCoords>[number]>} */
  let geoByKey = new Map();
  /** @type {ReturnType<typeof mergeByCoords>} */
  let lastGeoMerged = [];
  let lastPaintedGeoScale = 1;
  let geoFetchGen = 0;
  /** @type {GeoPanelMode} */
  let geoPanelMode = readGeoPanelMode();

  const baseViewBox = (svgEl.getAttribute('viewBox') || '0 0 950 620').split(/[\s,]+/).map(Number);
  const [baseVx, baseVy, baseVw, baseVh] = baseViewBox;

  /**
   * Pan/zoom by rewriting the SVG viewBox so the browser redraws vectors at
   * every scale (a CSS scale on the layer stretches a bitmap and pixelates).
   * mapView stays in stage pixels: screen' = scale * screen + (x, y).
   */
  function applyMapView() {
    if (!layer || !stage) return;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const s = mapView.scale;
    if (w > 0 && h > 0 && baseVw > 0 && baseVh > 0) {
      const k = Math.min(w / baseVw, h / baseVh);
      const ox = (w - baseVw * k) / 2;
      const oy = (h - baseVh * k) / 2;
      const vx = baseVx + ((1 - s) * ox - mapView.x) / (s * k);
      const vy = baseVy + ((1 - s) * oy - mapView.y) / (s * k);
      svgEl.setAttribute('viewBox', `${vx} ${vy} ${baseVw / s} ${baseVh / s}`);
    }
    stage.classList.toggle('map-stage--zoomed', s > 1.01);
    if (s !== lastPaintedGeoScale && lastGeoMerged.length) {
      lastPaintedGeoScale = s;
      renderGeoBubbles(lastGeoMerged);
    }
  }

  /**
   * Zoom toward a stage-local point.
   * @param {number} factor
   * @param {number} originX
   * @param {number} originY
   */
  function zoomAt(factor, originX, originY) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, mapView.scale * factor));
    if (next === mapView.scale) {
      if (next === MIN_SCALE) {
        mapView.x = 0;
        mapView.y = 0;
        applyMapView();
      }
      return;
    }
    const ratio = next / mapView.scale;
    mapView.x = originX - (originX - mapView.x) * ratio;
    mapView.y = originY - (originY - mapView.y) * ratio;
    mapView.scale = next;
    if (mapView.scale <= MIN_SCALE + 0.001) {
      mapView.scale = MIN_SCALE;
      mapView.x = 0;
      mapView.y = 0;
    }
    applyMapView();
  }

  function resetMapView() {
    mapView.scale = MIN_SCALE;
    mapView.x = 0;
    mapView.y = 0;
    applyMapView();
  }

  applyMapView();

  stage?.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.getAttribute('data-zoom');
      if (!stage) return;
      const cx = stage.clientWidth / 2;
      const cy = stage.clientHeight / 2;
      if (action === 'in') zoomAt(1.25, cx, cy);
      else if (action === 'out') zoomAt(1 / 1.25, cx, cy);
      else if (action === 'reset') resetMapView();
    });
  });

  const transferFile = stage?.querySelector('[data-transfer-file]');
  stage?.querySelectorAll('[data-transfer]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.getAttribute('data-transfer');
      if (action === 'reload' && typeof opts.onReloadLatest === 'function') {
        void opts.onReloadLatest();
      } else if (action === 'export' && typeof opts.onExportData === 'function') {
        void opts.onExportData();
      } else if (action === 'import') {
        transferFile?.click();
      } else if (action === 'auto-export' && typeof opts.onAutoExport === 'function') {
        void opts.onAutoExport();
      } else if (action === 'feedback' && typeof opts.onFeedback === 'function') {
        opts.onFeedback();
      } else if (action === 'word-report' && typeof opts.onWordReport === 'function') {
        opts.onWordReport();
      }
    });
  });
  transferFile?.addEventListener('change', () => {
    const file = transferFile.files?.[0];
    if (file && typeof opts.onImportData === 'function') {
      void opts.onImportData(file);
    }
    transferFile.value = '';
  });

  stage?.addEventListener(
    'wheel',
    (e) => {
      if (!stage) return;
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const ox = e.clientX - rect.left;
      const oy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, ox, oy);
    },
    { passive: false }
  );

  /** @type {{ id: number, x: number, y: number, moved: boolean } | null} */
  let pan = null;
  /** @type {{ x: number, y: number, dist: number } | null} */
  let pinch = null;

  stage?.addEventListener('pointerdown', (e) => {
    if (!stage) return;
    if (mapView.scale <= MIN_SCALE) return;
    if (e.target instanceof Element && e.target.closest('.map-chrome, .map-lang-tooltip, .map-geo-tooltip, .map-geo-expand')) return;
    if (e.pointerType === 'touch') return; // touch handled via touch events for pinch
    stage.setPointerCapture(e.pointerId);
    pan = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    stage.classList.add('map-stage--panning');
  });

  stage?.addEventListener('pointermove', (e) => {
    if (!pan || pan.id !== e.pointerId) return;
    const dx = e.clientX - pan.x;
    const dy = e.clientY - pan.y;
    if (!pan.moved && dx * dx + dy * dy < 9) return;
    pan.moved = true;
    pan.x = e.clientX;
    pan.y = e.clientY;
    if (mapView.scale <= MIN_SCALE) return;
    mapView.x += dx;
    mapView.y += dy;
    applyMapView();
  });

  function endPan(e) {
    if (!pan || pan.id !== e.pointerId) return;
    if (pan.moved) suppressClickAfterPan = true;
    pan = null;
    stage?.classList.remove('map-stage--panning');
  }
  let suppressClickAfterPan = false;
  let suppressClickAfterLongPress = false;
  let lastPointerType = 'mouse';
  let geoTooltipPinned = false;
  /** @type {{ x: number, y: number, timer: number, longPressed: boolean } | null} */
  let touchPress = null;
  stage?.addEventListener('pointerup', endPan);
  stage?.addEventListener('pointercancel', endPan);

  stage?.addEventListener(
    'touchstart',
    (e) => {
      if (e.target instanceof Element && e.target.closest('.map-chrome, .map-lang-tooltip, .map-geo-tooltip, .map-geo-expand')) return;
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        pinch = {
          x: (a.clientX + b.clientX) / 2,
          y: (a.clientY + b.clientY) / 2,
          dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        };
        pan = null;
      } else if (e.touches.length === 1 && mapView.scale > MIN_SCALE) {
        const t = e.touches[0];
        pan = { id: -1, x: t.clientX, y: t.clientY, moved: false };
        stage?.classList.add('map-stage--panning');
      }
    },
    { passive: true }
  );

  stage?.addEventListener(
    'touchmove',
    (e) => {
      if (!stage) return;
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const cx = (a.clientX + b.clientX) / 2;
        const cy = (a.clientY + b.clientY) / 2;
        const rect = stage.getBoundingClientRect();
        const factor = dist / (pinch.dist || dist);
        zoomAt(factor, cx - rect.left, cy - rect.top);
        pinch = { x: cx, y: cy, dist };
        return;
      }
      if (pan && e.touches.length === 1 && mapView.scale > MIN_SCALE) {
        e.preventDefault();
        const t = e.touches[0];
        const dx = t.clientX - pan.x;
        const dy = t.clientY - pan.y;
        pan.x = t.clientX;
        pan.y = t.clientY;
        pan.moved = true;
        mapView.x += dx;
        mapView.y += dy;
        applyMapView();
      }
    },
    { passive: false }
  );

  stage?.addEventListener(
    'touchend',
    () => {
      if (pan?.moved) suppressClickAfterPan = true;
      pinch = null;
      pan = null;
      stage?.classList.remove('map-stage--panning');
    },
    { passive: true }
  );

  function clearTouchPress() {
    if (!touchPress) return;
    window.clearTimeout(touchPress.timer);
    touchPress = null;
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   * @returns {SVGElement | null}
   */
  function geoBubbleAtPoint(clientX, clientY) {
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      if (!(el instanceof Element)) continue;
      const bubble = el.closest('.map-geo-bubble');
      if (bubble instanceof SVGElement) return bubble;
    }
    return null;
  }

  /**
   * Coastal place dots can sit just off the country fill; use the place land.
   * @param {SVGElement} bubble
   * @returns {SVGElement | null}
   */
  function countryShapeForBubble(bubble) {
    const key = decodeURIComponent(bubble.getAttribute('data-geo-key') || '');
    const loc = geoByKey.get(key);
    if (!loc) return null;
    const land = landForPlace(loc.country, loc.region, loc.lon, loc.lat);
    if (!land?.path) return null;
    const shape = svgEl.getElementById(land.path);
    return shape instanceof SVGElement ? shape : null;
  }

  function openTouchLanguageSelector(clientX, clientY) {
    let hit = countryAtPoint(clientX, clientY);
    if (!hit || hit === 'tooltip') {
      const bubble = geoBubbleAtPoint(clientX, clientY);
      hit = bubble ? countryShapeForBubble(bubble) : null;
    }
    if (!hit || hit === 'tooltip') return;
    hideGeoTooltip();
    clearHoverTooltipTimer();
    setHoverShape(hit);
    setSelectedShape(hit);
    openLanguageSelector({ clientX, clientY }, hit, { pin: true, reposition: true });
  }

  function handleTouchLongPress() {
    if (!touchPress || touchPress.longPressed) return;
    touchPress.longPressed = true;
    const bubble = geoBubbleAtPoint(touchPress.x, touchPress.y);
    if (bubble) {
      const key = decodeURIComponent(bubble.getAttribute('data-geo-key') || '');
      const loc = geoByKey.get(key);
      if (loc) {
        hideLanguageSelector();
        showGeoTooltip(loc, touchPress.x, touchPress.y);
        geoTooltipPinned = true;
        return;
      }
    }
    openTouchLanguageSelector(touchPress.x, touchPress.y);
  }

  stage?.addEventListener('pointerdown', (e) => {
    lastPointerType = e.pointerType || lastPointerType;
    if (e.pointerType !== 'touch') return;
    if (e.target instanceof Element && e.target.closest('.map-chrome, .map-lang-tooltip, .map-geo-expand')) return;
    if (touchPress) {
      clearTouchPress();
      return;
    }
    const x = e.clientX;
    const y = e.clientY;
    touchPress = {
      x,
      y,
      longPressed: false,
      timer: window.setTimeout(() => handleTouchLongPress(), TOUCH_LONG_PRESS_MS),
    };
  });

  stage?.addEventListener('pointermove', (e) => {
    if (!touchPress || e.pointerType !== 'touch') return;
    const dx = e.clientX - touchPress.x;
    const dy = e.clientY - touchPress.y;
    if (dx * dx + dy * dy > TOUCH_LONG_PRESS_MOVE_PX * TOUCH_LONG_PRESS_MOVE_PX) {
      if (touchPress.longPressed) suppressClickAfterLongPress = true;
      clearTouchPress();
    }
  });

  function endTouchPress(e) {
    if (e.pointerType !== 'touch') return;
    if (touchPress?.longPressed) suppressClickAfterLongPress = true;
    clearTouchPress();
  }
  stage?.addEventListener('pointerup', endTouchPress);
  stage?.addEventListener('pointercancel', endTouchPress);

  stage?.addEventListener('contextmenu', (e) => {
    if (lastPointerType === 'touch') e.preventDefault();
  });

  /** @param {string} message */
  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 2200);
  }

  function hideGeoTooltip() {
    geoTooltipPinned = false;
    if (!geoTooltip) return;
    geoTooltip.hidden = true;
    geoTooltip.innerHTML = '';
  }

  /**
   * @param {ReturnType<typeof mergeByCoords>[number]} loc
   * @param {number} clientX
   * @param {number} clientY
   */
  function showGeoTooltip(loc, clientX, clientY) {
    if (!geoTooltip || !stage) return;
    if (tooltip) tooltip.hidden = true;
    mapTooltipPinned = false;
    geoTooltip.innerHTML = geoTooltipHtml(loc);
    geoTooltip.hidden = false;
    const rect = stage.getBoundingClientRect();
    const left = Math.min(Math.max(8, clientX - rect.left + 12), Math.max(8, stage.clientWidth - 180));
    const top = Math.min(Math.max(8, clientY - rect.top + 12), Math.max(8, stage.clientHeight - 120));
    geoTooltip.style.left = `${left}px`;
    geoTooltip.style.top = `${top}px`;
  }

  /**
   * @param {ReturnType<typeof mergeByCoords>} merged
   */
  function renderGeoBubbles(merged) {
    lastGeoMerged = merged;
    lastPaintedGeoScale = mapView.scale;
    geoByKey = new Map(merged.map((loc) => [loc.key, loc]));
    const group = paintGeoBubbles(svgEl, merged, { zoomScale: mapView.scale });
    group?.querySelectorAll('.map-geo-bubble').forEach((el) => {
      el.addEventListener('pointerenter', (e) => {
        if (e instanceof PointerEvent && e.pointerType === 'touch') return;
        const key = decodeURIComponent(el.getAttribute('data-geo-key') || '');
        const loc = geoByKey.get(key);
        if (!loc || !(e instanceof PointerEvent)) return;
        if (!tooltip?.hidden && mapTooltipPinned) return;
        showGeoTooltip(loc, e.clientX, e.clientY);
      });
      el.addEventListener('pointermove', (e) => {
        if (e instanceof PointerEvent && e.pointerType === 'touch') return;
        const key = decodeURIComponent(el.getAttribute('data-geo-key') || '');
        const loc = geoByKey.get(key);
        if (!loc || !(e instanceof PointerEvent) || geoTooltip?.hidden) return;
        showGeoTooltip(loc, e.clientX, e.clientY);
      });
      el.addEventListener('pointerleave', (e) => {
        if (e instanceof PointerEvent && e.pointerType === 'touch') return;
        if (geoTooltipPinned) return;
        hideGeoTooltip();
      });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (suppressClickAfterPan) {
          suppressClickAfterPan = false;
          return;
        }
        if (suppressClickAfterLongPress) {
          suppressClickAfterLongPress = false;
          return;
        }
        if (!(e instanceof MouseEvent) && !(e instanceof PointerEvent)) return;
        let hit = countryAtPoint(e.clientX, e.clientY);
        if (!hit || hit === 'tooltip') hit = countryShapeForBubble(el);
        if (!hit || hit === 'tooltip') return;
        clearHoverTooltipTimer();
        setHoverShape(hit);
        setSelectedShape(hit);
        openLanguageSelector(e, hit, { pin: true, reposition: true });
      });
    });
  }

  /**
   * @param {GeoPanelMode} mode
   * @param {{ persist?: boolean }} [opts]
   */
  function setGeoPanelMode(mode, opts = {}) {
    const prev = geoPanelMode;
    geoPanelMode = mode;
    const open = mode === 'open';
    const showDots = mode !== 'off';
    container.classList.toggle('map-root--geo-collapsed', !open);
    mapViewEl?.classList.toggle('map-view--geo-collapsed', !open);
    geoStrip?.classList.toggle('map-geo-strip--collapsed', !open);
    if (geoStrip) geoStrip.hidden = !open;
    if (geoStripBody) geoStripBody.hidden = !open;
    if (geoExpand) geoExpand.hidden = open;
    if (opts.persist !== false) writeGeoPanelMode(mode);

    if (!showDots) {
      geoFetchGen += 1;
      renderGeoBubbles([]);
      hideGeoTooltip();
      return;
    }
    if (open || prev === 'off' || !lastGeoMerged.length) {
      void refreshGeoBubbles();
      return;
    }
    // Collapsed with dots kept: redraw current localities (e.g. after resize).
    renderGeoBubbles(lastGeoMerged);
  }

  async function refreshGeoBubbles() {
    if (geoPanelMode === 'off') {
      renderGeoBubbles([]);
      hideGeoTooltip();
      return;
    }
    const gen = ++geoFetchGen;
    const from = geoFrom?.value || '';
    const to = geoTo?.value || '';
    try {
      const data = await fetchGeoLocalities(from, to);
      if (gen !== geoFetchGen || geoPanelMode === 'off') return;
      if (!data) {
        renderGeoBubbles([]);
        hideGeoTooltip();
        return;
      }
      renderGeoBubbles(mergeByCoords(data.localities));
    } catch {
      if (gen !== geoFetchGen || geoPanelMode === 'off') return;
      renderGeoBubbles([]);
      hideGeoTooltip();
    }
  }

  geoCollapsePanel?.addEventListener('click', (e) => {
    e.stopPropagation();
    setGeoPanelMode('panel');
  });
  geoCollapseOff?.addEventListener('click', (e) => {
    e.stopPropagation();
    setGeoPanelMode('off');
  });
  geoExpand?.addEventListener('click', (e) => {
    e.stopPropagation();
    setGeoPanelMode('open');
  });
  /**
   * iOS Safari date Clear restores `defaultValue` instead of "".
   * Keep defaultValue empty so Clear / Clear dates actually empty the fields.
   * @param {HTMLInputElement | null} el
   */
  function wireGeoDateInput(el) {
    if (!el) return;
    el.defaultValue = '';
    el.addEventListener('focus', () => {
      const v = el.value;
      el.defaultValue = '';
      if (v) el.value = v;
    });
    const onEdit = () => {
      const v = el.value;
      el.defaultValue = '';
      if (v && el.value !== v) el.value = v;
      window.clearTimeout(geoDateRefreshTimer);
      geoDateRefreshTimer = window.setTimeout(() => {
        void refreshGeoBubbles();
      }, 0);
    };
    el.addEventListener('change', onEdit);
    el.addEventListener('input', onEdit);
    el.addEventListener('blur', () => {
      el.defaultValue = '';
      if (!el.value) void refreshGeoBubbles();
    });
  }

  /** @type {number} */
  let geoDateRefreshTimer = 0;
  /** @type {number} */
  let geoClearTouchAt = 0;

  function clearGeoDates(e) {
    e.preventDefault();
    e.stopPropagation();
    for (const el of [geoFrom, geoTo]) {
      if (!el) continue;
      el.defaultValue = '';
      el.value = '';
      try {
        el.blur();
      } catch {
        /* ignore */
      }
    }
    window.clearTimeout(geoDateRefreshTimer);
    void refreshGeoBubbles();
  }

  wireGeoDateInput(geoFrom);
  wireGeoDateInput(geoTo);
  geoAll?.addEventListener('click', (e) => {
    // touchend already cleared; ignore the synthetic click.
    if (Date.now() - geoClearTouchAt < 500) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    clearGeoDates(e);
  });
  // iPad: ensure touch activates Clear even if click is swallowed.
  geoAll?.addEventListener(
    'touchend',
    (e) => {
      geoClearTouchAt = Date.now();
      clearGeoDates(e);
    },
    { passive: false }
  );
  if (typeof ResizeObserver !== 'undefined' && stage) {
    let resizeTimer = 0;
    const ro = new ResizeObserver(() => {
      applyMapView();
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (geoPanelMode !== 'off' && lastGeoMerged.length) renderGeoBubbles(lastGeoMerged);
      }, 80);
    });
    ro.observe(stage);
  }
  setGeoPanelMode(geoPanelMode, { persist: false });

  /**
   * @param {string} code
   */
  function languageMenu(code) {
    return catalogMenus[code] || code;
  }

  /**
   * @param {SVGElement} el
   */
  function countryShape(el) {
    if (!(el instanceof SVGElement)) return null;
    if (el.id === 'ocean' || el.tagName.toLowerCase() === 'rect') return null;
    const tag = el.tagName.toLowerCase();
    if (tag !== 'path' && tag !== 'polygon' && tag !== 'polyline') return null;
    const id = el.id;
    if (!id || SKIP_IDS.has(id) || id.startsWith('path-effect') || id.startsWith('path')) return null;
    return el;
  }

  const shapes = [...svgEl.querySelectorAll('path, polygon, polyline')]
    .map((el) => countryShape(el))
    .filter(Boolean);

  for (const shape of shapes) {
    const meta = getCountryLanguage(shape.id);
    const playable = playableLanguageCodes(meta, supported);
    shape.classList.add('map-country');
    if (playable.length) {
      shape.classList.add('map-country--supported');
      shape.style.setProperty('--lang-count', String(playable.length));
      if (playable.some((code) => favoriteCodes.has(code))) {
        shape.classList.add('map-country--favorite');
      }
    }
    shape.style.cursor = 'pointer';
  }

  // Neighbouring outlines in world.svg leave hairline gaps that show ocean when zoomed.
  // A copy of every country, slightly fattened and drawn underneath, fills them.
  const gapFill = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  gapFill.setAttribute('class', 'map-gap-fill');
  gapFill.setAttribute('aria-hidden', 'true');
  for (const shape of shapes) {
    const copy = /** @type {Element} */ (shape.cloneNode(false));
    copy.removeAttribute('id');
    copy.removeAttribute('style');
    copy.setAttribute('class', 'map-gap-path');
    gapFill.appendChild(copy);
  }
  const ocean = svgEl.querySelector('#ocean');
  if (ocean) ocean.after(gapFill);
  else svgEl.prepend(gapFill);

  /**
   * @param {import('./country-languages.js').CountryInfo | null} meta
   */
  function renderLanguageChips(meta) {
    const langs = meta?.languages || [];
    if (!langs.length) {
      return `<span class="map-lang-chip map-lang-chip--muted">Unknown</span>`;
    }
    return langs
      .map((lang) => {
        const playable = Boolean(lang.code && supported.has(lang.code));
        const label = playable ? languageMenu(lang.code) : lang.name;
        if (!playable) {
          return `<span class="map-lang-chip map-lang-chip--muted" title="Not available yet">${label}</span>`;
        }
        const favorited = favoriteCodes.has(lang.code);
        if (favorited) {
          return `<button type="button" class="map-lang-chip map-lang-chip--favorited" data-lang-code="${lang.code}" data-favorited="1" title="Click to remove from favorites">${label}</button>`;
        }
        return `<button type="button" class="map-lang-chip map-lang-chip--playable" data-lang-code="${lang.code}" title="Click to add to favorites">${label}</button>`;
      })
      .join('');
  }

  /**
   * Resolve the country under the pointer. Uses elementsFromPoint so thin
   * borders / zoom transforms still hit reliably.
   * @param {number} clientX
   * @param {number} clientY
   * @returns {SVGElement | null | 'tooltip'}
   */
  function countryAtPoint(clientX, clientY) {
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const el of stack) {
      if (!(el instanceof Element)) continue;
      if (tooltip?.contains(el)) return 'tooltip';
      if (el.closest?.('.map-chrome')) return null;
      // Activity bubbles sit above countries; ignore them so clicks can reach the path.
      if (el.closest?.('.map-geo-bubble, .map-geo-bubbles, .map-geo-tooltip')) continue;
      const shape = countryShape(/** @type {SVGElement} */ (el));
      if (shape) return shape;
      // Walk up in case the event target is a child / use-element wrapper.
      let node = el.parentElement;
      while (node && node !== stage) {
        if (tooltip?.contains(node)) return 'tooltip';
        if (node.closest?.('.map-geo-bubble, .map-geo-bubbles')) break;
        const parentShape = countryShape(/** @type {SVGElement} */ (node));
        if (parentShape) return parentShape;
        node = node.parentElement;
      }
    }
    return null;
  }

  /**
   * @param {{ clientX: number, clientY: number }} e
   * @param {SVGElement} shape
   * @param {{ reposition?: boolean, pin?: boolean }} [opts]
   */
  function openLanguageSelector(e, shape, opts = {}) {
    if (!tooltip || !stage) return;
    hideGeoTooltip();
    const meta = getCountryLanguage(shape.id);
    const country = meta?.country || fallbackCountryName(shape.id);
    const playable = playableLanguageCodes(meta, supported);
    const pin = opts.pin === true;
    const sameCountry = selectedCountryId === shape.id && !tooltip.hidden && mapTooltipPinned === pin;

    if (pin) {
      mapTooltipPinned = true;
      tooltip.classList.add('map-lang-tooltip--pinned');
    } else if (!mapTooltipPinned) {
      tooltip.classList.remove('map-lang-tooltip--pinned');
    }

    let hint = 'Unsupported languages are greyed out';
    if (playable.length) {
      hint = mapTooltipPinned
        ? 'Click a language to select or deselect'
        : 'Click the country to select/deselect language';
    }

    if (!sameCountry || opts.pin) {
      tooltip.innerHTML = `
        <button type="button" class="map-lang-tooltip-close" data-tooltip-close title="Close" aria-label="Close">×</button>
        <div class="map-lang-tooltip-country">${country}</div>
        <div class="map-lang-tooltip-langs">${renderLanguageChips(meta)}</div>
        <div class="map-lang-tooltip-hint">${hint}</div>
      `;
    }
    tooltip.hidden = false;
    selectedCountryId = shape.id;

    const shouldReposition = opts.reposition === true || (!sameCountry && !mapTooltipPinned);
    if (!shouldReposition) {
      if (mapTooltipPos.left != null && mapTooltipPos.top != null) {
        tooltip.style.left = `${mapTooltipPos.left}px`;
        tooltip.style.top = `${mapTooltipPos.top}px`;
      }
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const x = e.clientX - stageRect.left;
    const y = e.clientY - stageRect.top;
    const tipW = tooltip.offsetWidth;
    const tipH = tooltip.offsetHeight;
    const left = Math.min(Math.max(8, x + 14), stageRect.width - tipW - 8);
    const top = Math.min(Math.max(8, y - tipH - 10), stageRect.height - tipH - 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
    mapTooltipPos.left = left;
    mapTooltipPos.top = top;
  }

  function refreshPinnedChips() {
    if (!tooltip || tooltip.hidden || !selectedCountryId) return;
    const langsEl = tooltip.querySelector('.map-lang-tooltip-langs');
    if (!langsEl) return;
    langsEl.innerHTML = renderLanguageChips(getCountryLanguage(selectedCountryId));
  }

  function syncFavoriteCountryStyles() {
    for (const shape of shapes) {
      const meta = getCountryLanguage(shape.id);
      const playable = playableLanguageCodes(meta, supported);
      shape.classList.toggle(
        'map-country--favorite',
        playable.some((code) => favoriteCodes.has(code))
      );
    }
  }

  let hoverShape = null;
  /** @type {SVGElement | null} */
  let selectedShape = null;
  let hoverTooltipTimer = 0;

  function setHoverShape(shape) {
    if (hoverShape === shape) return;
    hoverShape?.classList.remove('map-country--hover');
    hoverShape = shape;
    if (hoverShape) hoverShape.classList.add('map-country--hover');
  }

  function setSelectedShape(shape) {
    selectedShape?.classList.remove('map-country--selected');
    selectedShape = shape;
    selectedShape?.classList.add('map-country--selected');
  }

  function clearHoverTooltipTimer() {
    if (!hoverTooltipTimer) return;
    window.clearTimeout(hoverTooltipTimer);
    hoverTooltipTimer = 0;
  }

  function hideHoverTooltip() {
    clearHoverTooltipTimer();
    if (mapTooltipPinned) return;
    if (tooltip) {
      tooltip.hidden = true;
      tooltip.classList.remove('map-lang-tooltip--pinned');
    }
    selectedShape?.classList.remove('map-country--selected');
    selectedShape = null;
    selectedCountryId = null;
  }

  function hideLanguageSelector() {
    mapTooltipPinned = false;
    hideHoverTooltip();
  }

  /**
   * @param {{ clientX: number, clientY: number }} e
   * @param {SVGElement} shape
   */
  function scheduleHoverTooltip(e, shape) {
    clearHoverTooltipTimer();
    const { clientX, clientY } = e;
    hoverTooltipTimer = window.setTimeout(() => {
      hoverTooltipTimer = 0;
      openLanguageSelector({ clientX, clientY }, shape, { pin: false, reposition: true });
    }, TOOLTIP_FOCUS_DELAY_MS);
  }

  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (pan?.moved) return;
    if (e.target instanceof Element && e.target.closest('.map-chrome')) return;

    const hit = countryAtPoint(e.clientX, e.clientY);

    // Pinned: stay open for chip clicks; only update country hover highlight.
    if (mapTooltipPinned) {
      if (hit === 'tooltip') return;
      setHoverShape(hit && hit !== 'tooltip' ? hit : null);
      return;
    }

    // Focus highlight is immediate; country/language tooltip waits, then hides at once.
    if (hit && hit !== 'tooltip') {
      const changed = hoverShape !== hit;
      setHoverShape(hit);
      if (changed) {
        hideHoverTooltip();
        scheduleHoverTooltip(e, hit);
      }
      return;
    }

    setHoverShape(null);
    hideLanguageSelector();
  });

  stage.addEventListener('pointerleave', () => {
    setHoverShape(null);
    if (!mapTooltipPinned) hideLanguageSelector();
  });

  stage.addEventListener('click', (e) => {
    if (suppressClickAfterPan) {
      suppressClickAfterPan = false;
      return;
    }
    if (suppressClickAfterLongPress) {
      suppressClickAfterLongPress = false;
      return;
    }
    if (e.target instanceof Element && e.target.closest('.map-chrome')) return;
    if (tooltip?.contains(/** @type {Node} */ (e.target))) return;

    const hit = countryAtPoint(e.clientX, e.clientY);
    if (!hit || hit === 'tooltip') {
      hideLanguageSelector();
      hideGeoTooltip();
      return;
    }
    clearHoverTooltipTimer();
    setHoverShape(hit);
    setSelectedShape(hit);
    openLanguageSelector(e, hit, { pin: true, reposition: true });
  });

  tooltip?.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-tooltip-close]')) {
      e.preventDefault();
      e.stopPropagation();
      hideLanguageSelector();
      return;
    }
    const btn = /** @type {HTMLElement | null} */ (e.target.closest('[data-lang-code]'));
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    if (!mapTooltipPinned) return;
    const code = btn.getAttribute('data-lang-code');
    if (!code || !supported.has(code)) return;

    const selected = btn.getAttribute('data-favorited') === '1' || favoriteCodes.has(code);
    if (selected) {
      favoriteCodes.delete(code);
      refreshPinnedChips();
      syncFavoriteCountryStyles();
      if (typeof opts.onUnfavoriteLanguages === 'function') {
        void Promise.resolve(opts.onUnfavoriteLanguages([code])).then(() => {
          showToast(`Removed ${languageMenu(code)} from favorites`);
        });
      }
      return;
    }
    favoriteCodes.add(code);
    refreshPinnedChips();
    syncFavoriteCountryStyles();
    if (typeof opts.onFavoriteLanguages === 'function') {
      void Promise.resolve(opts.onFavoriteLanguages([code])).then(() => {
        showToast(`Added ${languageMenu(code)} to favorites`);
      });
    }
  });

  // Restore pinned selector after a full map rebuild (import, first paint).
  if (selectedCountryId && mapTooltipPinned) {
    const restored = /** @type {SVGElement | null} */ (
      shapes.find((el) => el.id === selectedCountryId) || null
    );
    if (restored) {
      setSelectedShape(restored);
      openLanguageSelector(
        { clientX: 0, clientY: 0 },
        restored,
        { pin: true, reposition: false }
      );
    } else {
      selectedCountryId = null;
      mapTooltipPinned = false;
    }
  }
}

export { GAME_ICONS };

/**
 * @param {HTMLElement} rail
 * @param {{ games: {id:string,name:string,languages?:string[]}[], favoriteLanguages: {code:string,menu:string,games:string[]}[], languages?: {code:string,menu:string,games:string[]}[], onGameSelect: (gameId: string, langCodes: string[]) => void }} opts
 */
export function renderGameRail(rail, opts) {
  const { games, favoriteLanguages, languages, onGameSelect } = opts;
  const catalog = languages || favoriteLanguages;
  const byCode = new Map(catalog.map((l) => [l.code, l]));
  const playable = games
    .map((game) => {
      const supported = (game.languages || [])
        .map((code) => byCode.get(code))
        .filter((l) => l && (l.games || []).includes(game.id));
      const langs = supported.filter((l) => favoriteLanguages.some((f) => f.code === l.code));
      if (!langs.length) return null;
      return { game, langs, supported };
    })
    .filter(Boolean);

  if (!favoriteLanguages.length || !playable.length) {
    rail.innerHTML = '';
    return;
  }

  rail.innerHTML = playable
    .map(({ game, supported }) => {
      const langLabel = supported.map((l) => l.menu).join(', ');
      const icon = GAME_ICONS[game.id] || GAME_ICONS.polywordlot;
      const tipLangs = supported
        .map((l) => `<span class="rail-game-tip-lang">${l.menu}</span>`)
        .join('');
      return `
        <button type="button" class="rail-game" data-game="${game.id}"
          aria-label="${game.name}. Languages: ${langLabel}">
          <span class="map-game-icon">${icon}</span>
          <span class="map-game-name">${game.name}</span>
          <span class="rail-game-tip" role="tooltip">${tipLangs}</span>
        </button>`;
    })
    .join('');

  rail.querySelectorAll('.rail-game').forEach((el) => {
    el.addEventListener('click', () => {
      const gameId = el.getAttribute('data-game');
      const entry = playable.find((p) => p.game.id === gameId);
      if (!entry) return;
      onGameSelect(
        gameId,
        entry.langs.map((l) => l.code)
      );
    });
  });
}
