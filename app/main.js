import { listGames, gameUrl } from './games-contract.js';
import './game-registry.js';
import { loadLanguages } from './shell/languages.js';
import { renderWorldMap, renderGameRail } from './shell/map.js';
import { prepareOffline } from './shell/offline-prep.js';
import { bindSilentUpdates } from './shell/update-ui.js';
import { showUpgradeAnnouncements } from './shell/announcements.js';
import {
  initFavorites,
  getFavoriteLanguages,
  setFavoriteLanguages,
  getLastLanguage,
  setLastLanguage,
} from './i18n-prefs/favorites.js';
import { TELEGRAM_GROUP_URL } from './shell/author.js';
import { openWordReport } from './shell/word-report.js';
import { downloadSiteBackup, exportSiteBackup, importSiteBackup } from './shell/site-backup.js';
import {
  AUTO_EXPORT_STATUS_EVENT,
  applyAutoExportBadge,
  getAutoExportStatus,
  getBackupOrigin,
  openAutoExportPanel,
  runHomeAutoExport,
} from './shell/auto-export.js';
import { reloadLatestFromServer } from './updates/reload-latest.js';
import { openHelp } from './help/dialog.js';
import siteHelp from './help/site/topic.js';
import { reportStats } from './stats/report.js';
import { isShowcaseMode } from './storage/showcase-mode.js';
import { prepareShowcase, startShowcase } from './shell/showcase-boot.js';

const $ = (sel) => document.querySelector(sel);

/** @type {import('./shell/languages.js').LanguageInfo[]} */
let allLanguages = [];

const PREP_FLASH_MS = 2000;

async function showPreparing() {
  const overlay = $('#prep-overlay');
  const label = $('#prep-label');
  if (!overlay || !label) return;
  label.textContent = 'Caching…';
  overlay.hidden = false;
  const flash = setTimeout(() => {
    overlay.hidden = true;
  }, PREP_FLASH_MS);
  try {
    await prepareOffline(() => {});
  } finally {
    clearTimeout(flash);
    overlay.hidden = true;
  }
}

function showView(name) {
  document.querySelectorAll('[data-view]').forEach((el) => {
    el.hidden = el.getAttribute('data-view') !== name;
  });
}

function favoriteLanguageObjects() {
  const fav = new Set(getFavoriteLanguages());
  return allLanguages.filter((l) => fav.has(l.code));
}

function gameNamesForLanguage(lang) {
  return listGames()
    .filter((g) => (lang.games || []).includes(g.id) && (g.languages || []).includes(lang.code))
    .map((g) => g.name);
}

function renderFavoritesChrome() {
  const favorites = favoriteLanguageObjects();
  renderFavoriteChips();
  renderGameRail($('#game-rail'), {
    games: listGames(),
    favoriteLanguages: favorites,
    languages: allLanguages,
    onGameSelect: (gameId, langCodes) => openGame(gameId, langCodes),
  });
}

function renderFavoriteChips() {
  const host = $('#fav-chips');
  if (!host) return;
  const favorites = favoriteLanguageObjects();
  if (!favorites.length) {
    host.innerHTML = `<span class="fav-chips-empty">Click a country to pick languages</span>`;
    return;
  }
  host.innerHTML = favorites
    .map((l) => {
      const gameNames = gameNamesForLanguage(l);
      const tip = gameNames.length
        ? `<span class="fav-chip-tip" role="tooltip">${gameNames
            .map((n) => `<span class="fav-chip-tip-game">${n}</span>`)
            .join('')}</span>`
        : '';
      return `
      <span class="fav-chip" tabindex="0" data-code="${l.code}">
        <span class="fav-chip-flag">${l.flag || ''}</span>
        <span class="fav-chip-name">${l.menu}</span>
        ${tip}
      </span>`;
    })
    .join('');
}

async function renderGateway() {
  const favorites = favoriteLanguageObjects();
  renderFavoritesChrome();
  const languageMenus = Object.fromEntries(allLanguages.map((l) => [l.code, l.menu]));
  let autoExportEnabled = false;
  let autoExportOutOfSync = false;
  try {
    const status = await getAutoExportStatus();
    autoExportEnabled = status.enabled;
    autoExportOutOfSync = status.outOfSync;
  } catch {
    autoExportEnabled = false;
    autoExportOutOfSync = false;
  }
  await renderWorldMap($('#map-root'), {
    favoriteLanguages: favorites,
    supportedLanguageCodes: allLanguages.map((l) => l.code),
    languageMenus,
    autoExportEnabled,
    autoExportOutOfSync,
    onFavoriteLanguages: async (codes) => {
      const current = getFavoriteLanguages();
      const added = codes.filter((code) => !current.includes(code));
      if (!added.length) return;
      const next = [...current, ...added];
      await setFavoriteLanguages(next);
      reportStats({ languages: Object.fromEntries(added.map((code) => [code, 1])) });
      renderFavoritesChrome();
      showPreparing().catch((err) => console.warn('Offline prep failed', err));
    },
    onUnfavoriteLanguages: async (codes) => {
      const remove = new Set(codes);
      const current = getFavoriteLanguages();
      const removed = current.filter((code) => remove.has(code));
      if (!removed.length) return;
      const next = current.filter((code) => !remove.has(code));
      await setFavoriteLanguages(next);
      reportStats({ languages: Object.fromEntries(removed.map((code) => [code, 1])) });
      renderFavoritesChrome();
      showPreparing().catch((err) => console.warn('Offline prep failed', err));
    },
    onExportData: async () => {
      try {
        let origin;
        try {
          origin = await getBackupOrigin();
        } catch {
          origin = undefined;
        }
        const payload = await exportSiteBackup({ origin });
        await downloadSiteBackup(payload);
      } catch (err) {
        console.error(err);
        alert(err instanceof Error ? err.message : 'Export failed');
      }
    },
    onAutoExport: () => {
      void openAutoExportPanel();
    },
    onImportData: async (file) => {
      try {
        const text = await file.text();
        let payload;
        try {
          payload = JSON.parse(text);
        } catch {
          throw new Error('File is not valid JSON');
        }
        await importSiteBackup(payload);
        await renderGateway();
        showPreparing().catch((err) => console.warn('Offline prep failed', err));
        if (!isShowcaseMode()) {
          runHomeAutoExport().catch((err) => console.warn('Auto export failed', err));
        }
        if (!isShowcaseMode()) alert('Import complete');
      } catch (err) {
        console.error(err);
        alert(err instanceof Error ? err.message : 'Import failed');
      }
    },
    onReloadLatest: async () => {
      try {
        await reloadLatestFromServer();
      } catch (err) {
        console.error(err);
        alert(err instanceof Error ? err.message : 'Reload failed');
      }
    },
    onFeedback: () => {
      window.open(TELEGRAM_GROUP_URL, '_blank', 'noopener,noreferrer');
    },
    onWordReport: () => {
      openWordReport(
        allLanguages,
        listGames().map((game) => ({ id: game.id, name: game.name }))
      );
    },
  });
}

/**
 * Launch game in its own UI with preferred languages passed through.
 * @param {string} gameId
 * @param {string[]} langCodes
 */
function openGame(gameId, langCodes) {
  const game = listGames().find((g) => g.id === gameId);
  if (!game || !langCodes.length) return;

  const last = getLastLanguage();
  const primary = langCodes.includes(last) ? last : langCodes[0];
  void setLastLanguage(primary);
  const qs = new URLSearchParams({
    lang: primary,
    langs: langCodes.join(','),
  });
  if (isShowcaseMode()) {
    const current = new URLSearchParams(location.search);
    qs.set('showcase', '1');
    const scene = current.get('scene');
    const detail = current.get('detail');
    if (scene) qs.set('scene', scene);
    if (detail) qs.set('detail', detail);
    const replay = current.get('replay');
    if (replay) qs.set('replay', replay);
  }
  location.href = `${gameUrl(gameId)}?${qs.toString()}`;
}

async function paintHome() {
  allLanguages = await loadLanguages();
  await renderGateway();
  showView('map');
  reportStats({ homeHits: 1 });
  if (!isShowcaseMode()) {
    runHomeAutoExport().catch((err) => console.warn('Auto export failed', err));
  }
}

let chromeBound = false;

function bindChrome() {
  if (chromeBound) return;
  chromeBound = true;

  const aboutDialog = $('#about-dialog');
  const openAbout = async () => {
    aboutDialog.hidden = false;
    try {
      const res = await fetch('/deployment-manifest.json', { cache: 'no-store' });
      if (res.ok) {
        const manifest = await res.json();
        const commitEl = $('#about-commit');
        const builtEl = $('#about-built');
        if (commitEl) commitEl.textContent = manifest.commit || '—';
        if (builtEl) {
          builtEl.textContent = manifest.builtAt
            ? new Date(manifest.builtAt).toLocaleString()
            : '—';
        }
      }
    } catch {
      /* keep placeholders */
    }
  };
  const closeAbout = () => {
    aboutDialog.hidden = true;
  };
  $('#btn-about')?.addEventListener('click', () => {
    void openAbout();
  });
  $('#btn-howto')?.addEventListener('click', () => {
    openHelp(siteHelp);
  });
  aboutDialog?.querySelectorAll('[data-about-close]').forEach((el) => {
    el.addEventListener('click', closeAbout);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (aboutDialog && !aboutDialog.hidden) closeAbout();
    document.querySelector('[data-auto-export-panel]')?.remove();
  });

  window.addEventListener(AUTO_EXPORT_STATUS_EVENT, () => {
    void getAutoExportStatus()
      .then((status) => {
        applyAutoExportBadge(document.querySelector('[data-transfer="auto-export"]'), status);
      })
      .catch(() => {});
  });
}

async function boot() {
  await prepareShowcase();
  bindChrome();
  await paintHome();

  try {
    const before = getFavoriteLanguages().join(',');
    await initFavorites();
    if (getFavoriteLanguages().join(',') !== before) {
      await renderGateway();
    }
  } catch (err) {
    console.warn('Favorites init failed', err);
  }

  if (!isShowcaseMode()) {
    showPreparing().catch((err) => console.warn('Offline prep failed', err));
  }
  await bindSilentUpdates();
  if (!isShowcaseMode()) {
    showUpgradeAnnouncements().catch((err) => console.warn('Announcements failed', err));
  }
  await startShowcase();
}

window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  void paintHome().catch((err) => console.warn('Restore home failed', err));
});

boot().catch((err) => {
  console.error(err);
  const label = $('#prep-label');
  if (label) {
    label.textContent = `Startup error: ${err.message}`;
    $('#prep-overlay').hidden = false;
  }
});
