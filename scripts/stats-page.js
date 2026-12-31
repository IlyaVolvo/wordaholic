import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  combineGameMatrix,
  combineTotals,
  formatCountry,
  gameCountryLabel,
  gamePlaceLabel,
  groupStatsRows,
  parseStatsGroup,
  parseStatsTab,
  parseTrendInterval,
  parseTrendsView,
  trendBucketDateRange,
  TREND_INTERVALS,
} from './stats-combine.js';
import { STATS_GAMES, STATS_GAME_IDS } from './stats-games.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGUAGE_MENU = new Map(
  fs.readdirSync(path.join(ROOT, 'word-data'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const file = path.join(ROOT, 'word-data', entry.name, 'language.json');
      if (!fs.existsSync(file)) return [];
      const meta = JSON.parse(fs.readFileSync(file, 'utf8')).global || {};
      return meta.code ? [[meta.code, meta.menu]] : [];
    }),
);

/**
 * @param {string} code
 */
function languageDisplayName(code) {
  return LANGUAGE_MENU.get(code) || code || 'Unknown';
}

const STATS_HELP =
  'Hours are UTC. Location is country · city, region (and ISP).\n' +
  'Languages is how many distinct language codes appear in games from that IP.\n' +
  'Games is how many games were played (language + length and other settings; repeats count). Totals and Trends use the same count.\n' +
  'Hover or tap an IP for permutation keys, or a language count for those codes.\n' +
  'Click a column header to sort (numeric columns start high-to-low).\n' +
  'Numeric filters keep rows with a count greater than the value (default 0; use -1 to include zeros).\n' +
  'Homehits only keeps networks with home hits and no games, including polywordlot, transword, polyhydra, and letterix. Those count filters are disabled while it is checked. Unchecked, it has no effect. Country, place, ISP, and language still apply.\n' +
  'Place and ISP match any part of the name; multiple words all have to match. Filters apply as you change them.\n' +
  'Country can be several at once; none selected means all. Search matches country names and codes the same way Place and ISP do. Select all and Deselect all apply to the countries currently shown in that list.\n' +
  'Language works the same way: none selected means all; only games played in the selected languages are counted, for the games total and each game. Search matches language names and codes. Select all and Deselect all apply to the languages currently shown in that list.\n' +
  'Group on Totals defaults to country and can roll the same filtered networks up by country, city, or language. City is country plus city; a missing city stays in that country as city unknown. Unknown geo is one Unknown row.\n' +
  'Grouped languages are the union of codes, not a sum of counts. Language grouping splits plays by the language in each puzzle key; a network that played two languages appears in both, and the languages count column is hidden. An IP, country, or city opens Trends filtered to that value. A language name is not a link. An IP in the ISP field matches that network exactly.\n' +
  'City totals follow coarse IP geo (Starlink often Seattle, T-Mobile San Francisco).\n' +
  'Export CSV downloads the rows currently visible under those filters (not the totals row).\n' +
  'Clear filters resets Country, Language, Place, ISP, Homehits, and count filters. Group and the date range stay as they are.\n' +
  'Clear Calendar empties From/To and reloads the full range (Safari’s calendar Reset does not).\n' +
  'Use the arrow on the view row to hide or show Country, Language, Place, ISP, and, on Totals and Trends, the count filters. From/To dates and Group (or Interval on Trends) stay visible.\n' +
  'Trends uses the same filters: only events from matching networks are counted. Language limits those counts to games in the selected languages.\n' +
  'Trends shows activity by UTC clock hour (always 24 rows, each hour summed across days in the range), or by day, week, or month for the From/To window (empty = all available).\n' +
  'Played only removes intervals with no games played, including clock hours that summed to zero. Clear filters leaves it on.\n' +
  'Under Trends, Table is newest-first with a sticky total row; click a date, week, or month to open Totals for that interval grouped by city. Graph plots games total and each game as separate colored lines (hover for values).\n' +
  'Games lists each played configuration with the language removed (wordlot,5, hydra,5,16). Columns are languages; a blank cell means that configuration was not played in that language. Hover or tap a count for the places. The Tooltip menu chooses countries, cities, or networks; City is the default. Dates, Country, Language, Place, and ISP apply. Count filters and Homehits only do not.\n' +
  'GET /api/stats is the raw 24h JSON dump.';

/** @typedef {{ key: string, label: string, shortLabel?: string, type: 'text' | 'num' }} StatsColumn */

/** Short header text when the stats table is narrow. */
const COLUMN_SHORT_LABELS = {
  languages: 'lang',
  polywordlot: 'wordlot',
  polyhydra: 'hydra',
  transword: 'trans',
  letterix: 'ltrix',
};

/**
 * @param {StatsColumn} col
 */
function columnHeaderMarkup(col) {
  const short = col.shortLabel || COLUMN_SHORT_LABELS[col.key];
  if (!short || short === col.label) return esc(col.label);
  return (
    `<span class="col-label-full">${esc(col.label)}</span>` +
    `<span class="col-label-short">${esc(short)}</span>`
  );
}

/** @type {StatsColumn[]} */
const COLUMNS = [
  { key: 'ip', label: 'IP', type: 'text' },
  { key: 'location', label: 'location', type: 'text' },
  { key: 'addrs', label: 'addrs', type: 'num' },
  { key: 'languages', label: 'languages', shortLabel: 'lang', type: 'num' },
  { key: 'games', label: 'games', type: 'num' },
  ...STATS_GAMES.map((g) => ({
    key: g.id,
    label: g.id,
    shortLabel: COLUMN_SHORT_LABELS[g.id],
    type: /** @type {'num'} */ ('num'),
  })),
  { key: 'homeHits', label: 'homeHits', type: 'num' },
];

const GT_KEYS = ['languages', 'games', ...STATS_GAMES.map((g) => g.id)];
const HOME_GT_OFF = ['games', ...STATS_GAMES.map((g) => g.id)];
const GT_MAX = 9999;
const GT_MIN = -1;
const GROUP_OPTIONS = [
  { id: 'network', label: 'Network' },
  { id: 'country', label: 'Country' },
  { id: 'city', label: 'City' },
  { id: 'language', label: 'Language' },
];

/**
 * @param {'network' | 'country' | 'city' | 'language'} group
 * @returns {StatsColumn[]}
 */
function totalsColumns(group) {
  if (group === 'network') return COLUMNS;
  const first = group === 'city' ? 'city' : group === 'language' ? 'language' : 'country';
  return [
    { key: 'label', label: first, type: 'text' },
    { key: 'networks', label: 'networks', type: 'num' },
    ...COLUMNS.slice(2),
  ];
}

/** @type {StatsColumn[]} */
const TREND_COLUMNS = [
  { key: 'bucket', label: 'interval', type: 'text' },
  { key: 'games', label: 'games', type: 'num' },
  ...STATS_GAMES.map((g) => ({
    key: g.id,
    label: g.id,
    shortLabel: COLUMN_SHORT_LABELS[g.id],
    type: /** @type {'num'} */ ('num'),
  })),
];

/** Line colors for Trends graph (total + each game). */
const TREND_SERIES_COLORS = {
  games: '#2563eb',
  polywordlot: '#0d9488',
  transword: '#c2410c',
  polyhydra: '#7c3aed',
  letterix: '#0f766e',
};

/**
 * @param {number} n
 */
function trendCell(n) {
  const v = Number(n) || 0;
  return v > 0 ? esc(String(v)) : '';
}

/**
 * @param {string} value
 */
function foldText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Partial, case-insensitive match. Space-separated tokens are ANDed.
 * Hyphens/punctuation are ignored so "t mobile" matches "T-Mobile".
 *
 * @param {string} haystack
 * @param {string} query
 */
export function smartMatch(haystack, query) {
  const q = foldText(query).trim();
  if (!q) return true;
  const hayFold = foldText(haystack);
  const hayComp = hayFold.replace(/[^a-z0-9]+/g, '');
  for (const tok of q.split(/\s+/).filter(Boolean)) {
    const tokComp = tok.replace(/[^a-z0-9]+/g, '');
    if (hayFold.includes(tok)) continue;
    if (tokComp.length >= 2 && hayComp.includes(tokComp)) continue;
    return false;
  }
  return true;
}

/**
 * @param {URLSearchParams | { get?: Function, has?: Function } | null | undefined} params
 * @param {string} key
 * @param {number | null} whenMissing
 * @returns {number | null}
 */
function parseGt(params, key, whenMissing) {
  if (!params || typeof params.has !== 'function' || !params.has(key)) return whenMissing;
  const raw = String(params.get(key) ?? '').trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return whenMissing;
  if (n > GT_MAX) return GT_MAX;
  if (n < GT_MIN) return GT_MIN;
  return n;
}

/**
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {string} key
 */
function gtValue(row, key) {
  if (key === 'languages') return row.languages;
  if (key === 'games') return row.games;
  return row.byGame?.[key] ?? 0;
}

/**
 * Count only plays in `languages`. Empty list leaves the row unchanged.
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {string[]} languages
 */
function sliceRowPlays(row, languages) {
  if (!row || !languages || !languages.length) return row;
  const want = new Set(languages.map((c) => String(c || '').toLowerCase()));
  /** @type {Record<string, { games: number, byGame: Record<string, number> }>} */
  const playsByLang = {};
  /** @type {Record<string, number>} */
  const byGame = Object.fromEntries(STATS_GAME_IDS.map((id) => [id, 0]));
  let games = 0;
  /** @type {string[]} */
  const languageCodes = [];
  for (const [code, metrics] of Object.entries(row.playsByLang || {})) {
    const key = String(code || '').toLowerCase();
    if (!want.has(key) || !metrics) continue;
    languageCodes.push(code);
    playsByLang[code] = metrics;
    games += metrics.games || 0;
    for (const id of STATS_GAME_IDS) byGame[id] += metrics.byGame?.[id] || 0;
  }
  languageCodes.sort();
  return {
    ...row,
    games,
    byGame,
    languages: languageCodes.length,
    languageCodes,
    playsByLang,
  };
}

/**
 * @param {URLSearchParams | { get?: Function, getAll?: Function, has?: Function } | null | undefined} params
 * @returns {string[]}
 */
function parseCountryCodes(params) {
  /** @type {string[]} */
  const raw = [];
  if (params && typeof params.getAll === 'function') {
    for (const v of params.getAll('country')) raw.push(String(v || ''));
  } else if (params && typeof params.get === 'function') {
    const v = params.get('country');
    if (v) raw.push(String(v));
  }
  /** @type {string[]} */
  const codes = [];
  const seen = new Set();
  for (const part of raw) {
    for (const token of part.split(/[,\s]+/)) {
      const code = token.trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

/**
 * @param {URLSearchParams | { get?: Function, getAll?: Function, has?: Function } | null | undefined} params
 * @returns {string[]}
 */
function parseLanguageCodes(params) {
  /** @type {string[]} */
  const raw = [];
  if (params && typeof params.getAll === 'function') {
    for (const v of params.getAll('language')) raw.push(String(v || ''));
  } else if (params && typeof params.get === 'function') {
    const v = params.get('language');
    if (v) raw.push(String(v));
  }
  /** @type {string[]} */
  const codes = [];
  const seen = new Set();
  for (const part of raw) {
    for (const token of part.split(/[,\s]+/)) {
      const code = token.trim().toLowerCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

/**
 * @param {URLSearchParams | { get?: Function, has?: Function } | null | undefined} params
 */
export function parseStatsFilters(params) {
  /** @type {Record<string, number | null>} */
  const gt = {};
  for (const key of GT_KEYS) {
    const whenMissing = key === 'languages' || key === 'games' ? 0 : null;
    gt[key] = parseGt(params, `gt_${key}`, whenMissing);
  }
  return {
    countries: parseCountryCodes(params),
    languages: parseLanguageCodes(params),
    place: String(params?.get?.('place') || '').trim(),
    isp: String(params?.get?.('isp') || '').trim(),
    homeHitsOnly: Boolean(params?.get?.('homeHitsOnly')),
    playedOnly: Boolean(params?.get?.('playedOnly')),
    gt,
  };
}

/**
 * @param {import('./stats-combine.js').StatsRow[]} rows
 */
export function countriesFromRows(rows) {
  /** @type {Map<string, string>} */
  const byCode = new Map();
  for (const row of rows || []) {
    const code = row.geo?.country;
    if (!code) continue;
    if (!byCode.has(code)) byCode.set(code, formatCountry(code) || code);
  }
  return [...byCode.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}

/**
 * @param {import('./stats-combine.js').StatsRow[]} rows
 */
export function languagesFromRows(rows) {
  /** @type {Map<string, string>} */
  const byCode = new Map();
  for (const row of rows || []) {
    for (const raw of row.languageCodes || []) {
      const code = String(raw || '').trim().toLowerCase();
      if (!code || byCode.has(code)) continue;
      byCode.set(code, languageDisplayName(code));
    }
  }
  return [...byCode.entries()].sort((a, b) => a[1].localeCompare(b[1]));
}

/**
 * ISP text matches the organization name. A query that equals the row IP selects that network.
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {string} query
 */
function ispQueryMatches(row, query) {
  if (!query) return true;
  if (row.ip && row.ip === query) return true;
  const ispHay = row.geo?.asOrg || row.location || '';
  return smartMatch(ispHay, query);
}

/**
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {ReturnType<typeof parseStatsFilters>} filters
 */
function rowMatchesFilters(row, filters) {
  if (filters.countries.length) {
    const code = (row.geo?.country || '').toUpperCase();
    if (!filters.countries.includes(code)) return false;
  }
  if (filters.languages.length) {
    const have = new Set((row.languageCodes || []).map((c) => String(c || '').toLowerCase()));
    if (!filters.languages.some((code) => have.has(code))) return false;
  }
  if (filters.place) {
    const geo = row.geo;
    const placeHay = geo ? `${geo.city} ${geo.region}` : row.location || '';
    if (!smartMatch(placeHay, filters.place)) return false;
  }
  if (filters.isp && !ispQueryMatches(row, filters.isp)) return false;
  if (filters.homeHitsOnly) {
    if (!(row.homeHits > 0 && row.games === 0)) return false;
    for (const game of STATS_GAMES) {
      if ((row.byGame?.[game.id] || 0) > 0) return false;
    }
    return true;
  }
  const view = sliceRowPlays(row, filters.languages);
  for (const key of GT_KEYS) {
    const min = filters.gt[key];
    if (min == null) continue;
    if (!(gtValue(view, key) > min)) return false;
  }
  return true;
}

/**
 * @param {import('./stats-combine.js').StatsRow[]} rows
 * @param {ReturnType<typeof parseStatsFilters>} filters
 */
export function applyStatsFilters(rows, filters) {
  return (rows || [])
    .filter((row) => rowMatchesFilters(row, filters))
    .map((row) => sliceRowPlays(row, filters.languages));
}

/**
 * Network identity keys that pass the Totals/Trends filter.
 * @param {import('./stats-combine.js').StatsRow[]} rows
 * @param {URLSearchParams | { get?: Function, getAll?: Function, has?: Function } | null | undefined} params
 */
export function trendIdentityAllowIds(rows, params) {
  return new Set(applyStatsFilters(rows, parseStatsFilters(params)).map((row) => row.ip));
}

/**
 * Language codes to count on Trends. Empty selection means all languages.
 * @param {URLSearchParams | { get?: Function, getAll?: Function, has?: Function } | null | undefined} params
 */
export function trendLanguageAllow(params) {
  const codes = parseLanguageCodes(params);
  return codes.length ? new Set(codes) : null;
}

/**
 * @param {URLSearchParams} params
 * @param {ReturnType<typeof parseStatsFilters>} filters
 */
function writeStatsFilterParams(params, filters) {
  if (filters.countries.length) params.set('country', filters.countries.join(','));
  if (filters.languages.length) params.set('language', filters.languages.join(','));
  if (filters.place) params.set('place', filters.place);
  if (filters.isp) params.set('isp', filters.isp);
  if (filters.homeHitsOnly) params.set('homeHitsOnly', '1');
  if (filters.playedOnly) params.set('playedOnly', '1');
  for (const key of GT_KEYS) {
    const n = filters.gt[key];
    if (n == null) continue;
    params.set(`gt_${key}`, String(n));
  }
}

/**
 * Trends URL for one Totals cell. `patch` replaces country, place, or ISP; other filters stay.
 * @param {{ filters: ReturnType<typeof parseStatsFilters>, from: string, to: string, interval: string }} jump
 * @param {{ country?: string, place?: string, isp?: string }} patch
 */
function trendJumpHref(jump, patch) {
  const params = new URLSearchParams();
  params.set('tab', 'trends');
  if (jump.from) params.set('from', jump.from);
  if (jump.to) params.set('to', jump.to);
  params.set('interval', jump.interval || 'days');
  writeStatsFilterParams(params, {
    countries:
      patch.country !== undefined
        ? patch.country
          ? [String(patch.country).toUpperCase()]
          : []
        : jump.filters.countries,
    languages: jump.filters.languages,
    place: patch.place !== undefined ? patch.place : jump.filters.place,
    isp: patch.isp !== undefined ? patch.isp : jump.filters.isp,
    homeHitsOnly: jump.filters.homeHitsOnly,
    playedOnly: jump.filters.playedOnly,
    gt: jump.filters.gt,
  });
  return `/stats?${params.toString()}`;
}

/**
 * @param {string} value
 */
function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {string} visible
 * @param {string} tipText
 * @param {string} tipId
 */
function tipCell(visible, tipText, tipId) {
  if (!tipText) return esc(visible);
  return `<span class="tip-cell"><button type="button" class="tip-trigger" aria-describedby="${tipId}" title="${esc(
    tipText
  )}">${esc(visible)}</button><span id="${tipId}" class="tip" role="tooltip">${esc(tipText)}</span></span>`;
}

/**
 * @param {StatsColumn} col
 * @param {import('./stats-combine.js').StatsRow} row
 */
function columnSortValue(col, row) {
  if (col.key === 'ip') return row.ip;
  if (col.key === 'location') return row.location || '';
  if (col.key === 'addrs') return row.addrs;
  if (col.key === 'languages') return row.languages;
  if (col.key === 'games') return row.games;
  if (col.key === 'homeHits') return row.homeHits;
  return row.byGame?.[col.key] ?? 0;
}

/**
 * @param {StatsColumn} col
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {number} index
 * @param {{ filters: ReturnType<typeof parseStatsFilters>, from: string, to: string, interval: string }} [jump]
 */
function columnDisplay(col, row, index, jump) {
  const langCodes = row.languageCodes || [];
  const langTip = langCodes.map((code) => LANGUAGE_MENU.get(code) || code).join('\n');
  if (col.key === 'ip') {
    const tip = row.perms || 'No game permutations';
    const href = jump && row.ip ? trendJumpHref(jump, { isp: row.ip }) : '';
    const shown = href ? `<a class="trend-date" href="${esc(href)}">${esc(row.ip)}</a>` : esc(row.ip);
    return `<span class="tip-cell">${shown}<span id="perm-${index}" class="tip" role="tooltip">${esc(tip)}</span></span>`;
  }
  if (col.key === 'location') return esc(row.location);
  if (col.key === 'languages') return tipCell(String(row.languages), langTip, `lang-${index}`);
  if (col.key === 'addrs') return esc(row.addrs);
  if (col.key === 'games') return esc(row.games);
  if (col.key === 'homeHits') return esc(row.homeHits);
  return esc(row.byGame?.[col.key] ?? 0);
}

/**
 * @param {StatsColumn} col
 * @param {ReturnType<typeof combineTotals>} totals
 * @param {number} networkCount
 * @param {'network' | 'country' | 'city' | 'language'} [group]
 * @param {number} [groupCount]
 */
function totalDisplay(col, totals, networkCount, group = 'network', groupCount = 0) {
  const totalLangTip = (totals.languageCodes || []).map((code) => LANGUAGE_MENU.get(code) || code).join('\n');
  if (col.key === 'ip') return esc(`(${networkCount} network${networkCount === 1 ? '' : 's'})`);
  if (col.key === 'label') {
    const unit =
      group === 'city'
        ? groupCount === 1
          ? 'city'
          : 'cities'
        : group === 'language'
          ? groupCount === 1
            ? 'language'
            : 'languages'
          : groupCount === 1
            ? 'country'
            : 'countries';
    return esc(`(${groupCount} ${unit})`);
  }
  if (col.key === 'location') return '';
  if (col.key === 'networks') return esc(networkCount);
  if (col.key === 'languages') return tipCell(String(totals.languages), totalLangTip, 'lang-total');
  if (col.key === 'addrs') return esc(totals.addrs);
  if (col.key === 'games') return esc(totals.games);
  if (col.key === 'homeHits') return esc(totals.homeHits);
  return esc(totals.byGame?.[col.key] ?? 0);
}

/**
 * @param {StatsColumn} col
 * @param {import('./stats-combine.js').StatsGroupedRow} row
 * @param {number} index
 * @param {'country' | 'city'} group
 */
function groupedColumnSortValue(col, row) {
  if (col.key === 'label') return row.label;
  if (col.key === 'networks') return row.networks;
  if (col.key === 'addrs') return row.addrs;
  if (col.key === 'languages') return row.languages;
  if (col.key === 'games') return row.games;
  if (col.key === 'homeHits') return row.homeHits;
  return row.byGame?.[col.key] ?? 0;
}

/**
 * @param {StatsColumn} col
 * @param {import('./stats-combine.js').StatsGroupedRow} row
 * @param {number} index
 * @param {'country' | 'city' | 'language'} group
 * @param {{ filters: ReturnType<typeof parseStatsFilters>, from: string, to: string, interval: string }} [jump]
 */
function groupedColumnDisplay(col, row, index, group, jump) {
  const langCodes = row.languageCodes || [];
  const langTip = langCodes.map((code) => LANGUAGE_MENU.get(code) || code).join('\n');
  if (col.key === 'label') {
    if (group === 'language' || !jump) return esc(row.label);
    if (group === 'country' && row.country) {
      return `<a class="trend-date" href="${esc(trendJumpHref(jump, { country: row.country }))}">${esc(row.label)}</a>`;
    }
    if (group === 'city' && (row.country || row.city)) {
      return `<a class="trend-date" href="${esc(
        trendJumpHref(jump, { country: row.country || '', place: row.city || '' })
      )}">${esc(row.label)}</a>`;
    }
    return esc(row.label);
  }
  if (col.key === 'networks') return esc(row.networks);
  if (col.key === 'languages') return tipCell(String(row.languages), langTip, `glang-${index}`);
  if (col.key === 'addrs') return esc(row.addrs);
  if (col.key === 'games') return esc(row.games);
  if (col.key === 'homeHits') return esc(row.homeHits);
  return esc(row.byGame?.[col.key] ?? 0);
}

/**
 * @param {StatsColumn} col
 * @param {string} inner
 * @param {string | number} sortValue
 */
function dataCell(col, inner, sortValue, extra = '') {
  const cls = col.type === 'num' ? ' class="n"' : '';
  return `<td${cls} data-sort="${esc(sortValue)}" data-col="${esc(col.key)}"${extra}>${inner}</td>`;
}

/**
 * @param {{ key: string, label: string }} row
 * @param {'hours' | 'days' | 'weeks' | 'months'} interval
 */
function trendDateLink(row, interval, filters) {
  const range = trendBucketDateRange(row.key, interval);
  const label = esc(row.label);
  if (!range) return label;
  const p = new URLSearchParams({
    tab: 'totals',
    group: 'city',
    from: range.from,
    to: range.to,
  });
  writeStatsFilterParams(p, filters);
  return `<a class="trend-date" href="/stats?${esc(p.toString())}">${label}</a>`;
}

/**
 * Compact per-language play counts for client rollup: `ru:polywordlot=1,polyhydra=3 en:polywordlot=2`.
 * @param {import('./stats-combine.js').StatsRow['playsByLang']} [playsByLang]
 */
function encodeLangPlays(playsByLang) {
  if (!playsByLang) return '';
  return Object.keys(playsByLang)
    .sort()
    .map((code) => {
      const m = playsByLang[code];
      const parts = STATS_GAME_IDS.filter((id) => m?.byGame?.[id]).map((id) => `${id}=${m.byGame[id]}`);
      return parts.length ? `${code}:${parts.join(',')}` : '';
    })
    .filter(Boolean)
    .join(' ');
}

/**
 * @param {import('./stats-combine.js').StatsRow} row
 */
function rowDataAttrs(row) {
  const geo = row.geo;
  const place = geo ? `${geo.city} ${geo.region}` : row.location || '';
  const isp = geo?.asOrg || row.location || '';
  const parts = [
    `data-grain="network"`,
    `data-ip="${esc(row.ip)}"`,
    `data-country="${esc(geo?.country || '')}"`,
    `data-city="${esc(geo?.city || '')}"`,
    `data-place="${esc(place)}"`,
    `data-isp="${esc(isp)}"`,
    `data-langs="${esc((row.languageCodes || []).join(' '))}"`,
    `data-languages="${esc(row.languages)}"`,
    `data-games="${esc(row.games)}"`,
    `data-homehits="${esc(row.homeHits)}"`,
    `data-addrs="${esc(row.addrs)}"`,
    `data-location="${esc(row.location || '')}"`,
    `data-perms="${esc(row.perms || '')}"`,
  ];
  const langPlays = encodeLangPlays(row.playsByLang);
  if (langPlays) parts.push(`data-lang-plays="${esc(langPlays)}"`);
  for (const g of STATS_GAMES) {
    parts.push(`data-game-${esc(g.id)}="${esc(row.byGame?.[g.id] ?? 0)}"`);
  }
  return parts.join(' ');
}

const SORT_SCRIPT = `(function () {
  var table = document.getElementById('stats-table');
  if (!table || !table.tHead || !table.tBodies[0]) return;
  var tbody = table.tBodies[0];
  var headers = table.tHead.querySelectorAll('th[data-type]');
  var currentCol = 0;
  var currentDir = 1;
  Array.prototype.forEach.call(headers, function (th, index) {
    var sort = th.getAttribute('aria-sort');
    if (sort === 'descending') {
      currentCol = index;
      currentDir = -1;
    } else if (sort === 'ascending') {
      currentCol = index;
      currentDir = 1;
    }
  });

  function cellKey(row, index, type) {
    var cell = row.cells[index];
    var raw = cell ? cell.getAttribute('data-sort') : '';
    if (raw == null) raw = '';
    if (type === 'num') {
      var n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    }
    return raw;
  }

  function sortBy(index, type, dir) {
    var all = Array.prototype.slice.call(tbody.rows);
    var emptyRow = null;
    var hidden = [];
    var rows = [];
    for (var i = 0; i < all.length; i++) {
      var row = all[i];
      if (row.getAttribute('data-empty') === '1') {
        emptyRow = row;
        continue;
      }
      if (row.hidden) hidden.push(row);
      else rows.push(row);
    }
    if (!rows.length) return;
    rows.sort(function (a, b) {
      var av = cellKey(a, index, type);
      var bv = cellKey(b, index, type);
      var cmp;
      if (type === 'num') cmp = av - bv;
      else cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      if (cmp === 0) cmp = cellKey(a, 0, 'text').localeCompare(cellKey(b, 0, 'text'), undefined, { numeric: true });
      return cmp * dir;
    });
    for (var r = 0; r < rows.length; r++) tbody.appendChild(rows[r]);
    for (var h = 0; h < hidden.length; h++) tbody.appendChild(hidden[h]);
    if (emptyRow) tbody.appendChild(emptyRow);
  }

  Array.prototype.forEach.call(headers, function (th, index) {
    var btn = th.querySelector('button.sort');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var type = th.getAttribute('data-type') || 'text';
      var firstDir = type === 'num' ? -1 : 1;
      var dir = currentCol === index ? -currentDir : firstDir;
      currentCol = index;
      currentDir = dir;
      sortBy(index, type, dir);
      Array.prototype.forEach.call(headers, function (h) { h.removeAttribute('aria-sort'); });
      th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending');
    });
  });

  function pinTotals() {
    var legend = table.tHead && table.tHead.rows[0];
    if (!legend) return;
    table.style.setProperty('--stats-legend-h', legend.getBoundingClientRect().height + 'px');
  }
  pinTotals();
  var legendRow = table.tHead && table.tHead.rows[0];
  if (legendRow && window.ResizeObserver) {
    new ResizeObserver(pinTotals).observe(legendRow);
  }
  window.addEventListener('resize', pinTotals);
})();`;

const COLLAPSE_SCRIPT = `(function () {
  var form = document.getElementById('stats-filters');
  var btn = form && form.querySelector('[data-toggle-filters]');
  if (!form || !btn) return;
  var key = 'wordaholic-stats-filters-collapsed';
  function setCollapsed(on) {
    form.classList.toggle('filters-collapsed', on);
    btn.setAttribute('aria-expanded', on ? 'false' : 'true');
    btn.title = on ? 'Show filters' : 'Hide filters';
    btn.textContent = on ? '▸' : '▾';
    try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) {}
  }
  try { if (localStorage.getItem(key) === '1') setCollapsed(true); } catch (e) {}
  btn.addEventListener('click', function () {
    setCollapsed(!form.classList.contains('filters-collapsed'));
  });
})();`;

/** Opens a table tooltip downward when the sticky header would cover its first line. */
const TIP_SCRIPT = `(function () {
  var table = document.getElementById('stats-table');
  var wrap = document.querySelector('.stats-table-wrap');
  if (!table || !wrap) return;
  function stickyBottom() {
    var head = table.tHead;
    var total = head && head.querySelector('tr.total');
    var el = total || (head && head.rows[0]);
    return el ? el.getBoundingClientRect().bottom : wrap.getBoundingClientRect().top;
  }
  function place(cell) {
    var tip = cell.querySelector('.tip');
    if (!tip) return;
    cell.classList.remove('tip-below');
    var above = tip.getBoundingClientRect();
    if (above.height < 1) return;
    var limit = stickyBottom();
    if (above.top >= limit - 0.5) return;
    var cellRect = cell.getBoundingClientRect();
    var spaceBelow = wrap.getBoundingClientRect().bottom - cellRect.bottom;
    if (spaceBelow >= 18) cell.classList.add('tip-below');
  }
  function cellFrom(target) {
    var cell = target && target.closest && target.closest('.tip-cell');
    return cell && table.contains(cell) ? cell : null;
  }
  table.addEventListener('mouseover', function (e) { var cell = cellFrom(e.target); if (cell) place(cell); });
  table.addEventListener('focusin', function (e) { var cell = cellFrom(e.target); if (cell) place(cell); });
  table.addEventListener('mouseout', function (e) {
    var cell = cellFrom(e.target);
    if (!cell) return;
    if (e.relatedTarget && cell.contains(e.relatedTarget)) return;
    cell.classList.remove('tip-below');
  });
})();`;

const FILTER_SCRIPT = `(function () {
  var form = document.getElementById('stats-filters');
  var table = document.getElementById('stats-table');
  if (!form || !table || !table.tBodies[0]) return;
  var tbody = table.tBodies[0];
  var totalsRow = table.querySelector('tr.total');
  var home = form.querySelector('[name=homeHitsOnly]');
  var fromEl = form.querySelector('[name=from]');
  var toEl = form.querySelector('[name=to]');
  var off = ${JSON.stringify(HOME_GT_OFF)};
  var gtKeys = ${JSON.stringify(GT_KEYS)};
  var gameIds = ${JSON.stringify(STATS_GAMES.map((g) => g.id))};
  var langNames = ${JSON.stringify(Object.fromEntries(LANGUAGE_MENU))};
  var debounceTimer = null;

  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
  }
  function compact(s) {
    return fold(s).replace(/[^a-z0-9]+/g, '');
  }
  function smartMatch(hay, query) {
    var q = fold(query).trim();
    if (!q) return true;
    var hayFold = fold(hay);
    var hayComp = compact(hay);
    var tokens = q.split(/\\s+/);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (!tok) continue;
      var tokComp = compact(tok);
      if (hayFold.indexOf(tok) !== -1) continue;
      if (tokComp.length >= 2 && hayComp.indexOf(tokComp) !== -1) continue;
      return false;
    }
    return true;
  }
  function numAttr(row, name) {
    var n = Number(row.getAttribute(name) || '0');
    return isFinite(n) ? n : 0;
  }
  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function countryLabel(code) {
    if (!code) return '';
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
    } catch (e) {
      return code;
    }
  }
  function groupedLabel(group, country, city) {
    var name = countryLabel(country);
    if (group === 'country') return name || 'Unknown';
    if (!country && !city) return 'Unknown';
    if (!city) return name ? name + ' (city unknown)' : 'Unknown';
    return name ? city + ', ' + name : city;
  }
  function currentGroup() {
    var el = form.querySelector('[name=group]');
    var v = el ? String(el.value || '') : 'country';
    if (v === 'network' || v === 'city' || v === 'language') return v;
    return 'country';
  }
  function setHeaders(group) {
    var labels = group === 'country' ? ['country', 'networks'] : group === 'city' ? ['city', 'networks'] : group === 'language' ? ['language', 'networks'] : ['IP', 'location'];
    var types = group === 'network' ? ['text', 'text'] : ['text', 'num'];
    var ths = table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].cells : [];
    for (var i = 0; i < 2 && i < ths.length; i++) {
      ths[i].setAttribute('data-type', types[i]);
      if (types[i] === 'num') ths[i].classList.add('n');
      else ths[i].classList.remove('n');
      var btn = ths[i].querySelector('button.sort');
      if (btn) btn.textContent = labels[i];
      ths[i].removeAttribute('aria-sort');
    }
    if (ths[0]) ths[0].setAttribute('aria-sort', 'ascending');
  }
  function numTd(value, col) {
    return '<td class="n" data-sort="' + escHtml(value) + '" data-col="' + escHtml(col || '') + '">' + escHtml(value) + '</td>';
  }
  function trendHref(patch) {
    var params = new URLSearchParams();
    params.set('tab', 'trends');
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    params.set('interval', new URL(location.href).searchParams.get('interval') || 'days');
    var countries = patch.country != null ? (patch.country ? [String(patch.country).toUpperCase()] : []) : selectedCountryCodes();
    var languages = selectedLanguageCodes();
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    var place = patch.place != null ? patch.place : (placeEl ? placeEl.value : '');
    var isp = patch.isp != null ? patch.isp : (ispEl ? ispEl.value : '');
    if (countries.length) params.set('country', countries.join(','));
    if (languages.length) params.set('language', languages.join(','));
    if (place) params.set('place', place);
    if (isp) params.set('isp', isp);
    if (home && home.checked) params.set('homeHitsOnly', '1');
    else {
      for (var gi = 0; gi < gtKeys.length; gi++) {
        var gtEl = form.querySelector('[name="gt_' + gtKeys[gi] + '"]');
        if (!gtEl || gtEl.disabled) continue;
        var raw = String(gtEl.value || '').trim();
        if (raw) params.set('gt_' + gtKeys[gi], raw);
      }
    }
    var playedNow = new URL(location.href).searchParams.get('playedOnly');
    if (playedNow) params.set('playedOnly', playedNow);
    return '/stats?' + params.toString();
  }
  function langLabel(code) {
    return langNames[code] || code || 'Unknown';
  }
  function parseLangPlays(row) {
    var raw = String(row.getAttribute('data-lang-plays') || '');
    var out = {};
    if (!raw) return out;
    var packs = raw.split(/\\s+/);
    for (var i = 0; i < packs.length; i++) {
      var p = packs[i];
      if (!p) continue;
      var colon = p.indexOf(':');
      if (colon < 1) continue;
      var code = p.slice(0, colon);
      var rest = p.slice(colon + 1);
      var byGame = {};
      var games = 0;
      var j;
      for (j = 0; j < gameIds.length; j++) byGame[gameIds[j]] = 0;
      var parts = rest.split(',');
      for (var k = 0; k < parts.length; k++) {
        var eq = parts[k].indexOf('=');
        if (eq < 1) continue;
        var id = parts[k].slice(0, eq);
        var n = Number(parts[k].slice(eq + 1)) || 0;
        if (gameIds.indexOf(id) === -1) continue;
        byGame[id] = n;
        games += n;
      }
      if (games) out[code] = { games: games, byGame: byGame };
    }
    return out;
  }
  function slicedPlayMetrics(row, languages) {
    var byGame = {};
    var j;
    for (j = 0; j < gameIds.length; j++) byGame[gameIds[j]] = 0;
    if (!languages || !languages.length) {
      for (j = 0; j < gameIds.length; j++) byGame[gameIds[j]] = numAttr(row, 'data-game-' + gameIds[j]);
      var allCodes = String(row.getAttribute('data-langs') || '').split(/\\s+/).filter(Boolean);
      return { games: numAttr(row, 'data-games'), byGame: byGame, langs: allCodes };
    }
    var want = {};
    for (j = 0; j < languages.length; j++) want[String(languages[j] || '').toLowerCase()] = true;
    var plays = parseLangPlays(row);
    var langs = [];
    var games = 0;
    var codes = Object.keys(plays);
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i];
      if (!want[String(code || '').toLowerCase()]) continue;
      langs.push(code);
      games += plays[code].games;
      for (j = 0; j < gameIds.length; j++) {
        byGame[gameIds[j]] += plays[code].byGame[gameIds[j]] || 0;
      }
    }
    langs.sort();
    return { games: games, byGame: byGame, langs: langs };
  }
  function paintPlayCells(row, metrics) {
    var gamesTd = row.querySelector('[data-col="games"]');
    if (gamesTd) {
      gamesTd.setAttribute('data-sort', String(metrics.games));
      gamesTd.textContent = String(metrics.games);
    }
    for (var j = 0; j < gameIds.length; j++) {
      var id = gameIds[j];
      var td = row.querySelector('[data-col="' + id + '"]');
      if (!td) continue;
      var n = metrics.byGame[id] || 0;
      td.setAttribute('data-sort', String(n));
      td.textContent = String(n);
    }
    var langTd = row.querySelector('[data-col="languages"]');
    var langTip = metrics.langs.map(function (code) { return langNames[code] || code; }).join('\\n');
    setTipCell(langTd, metrics.langs.length, langTip);
    if (langTd) langTd.setAttribute('data-sort', String(metrics.langs.length));
  }
  function rollupLanguages(visible) {
    var buckets = {};
    var order = [];
    var i;
    var j;
    for (i = 0; i < visible.length; i++) {
      var row = visible[i];
      var plays = parseLangPlays(row);
      var codes = Object.keys(plays);
      var langFilter = selectedLanguageCodes();
      for (var c = 0; c < codes.length; c++) {
        var code = codes[c];
        if (langFilter.length && langFilter.indexOf(String(code || '').toLowerCase()) === -1) continue;
        if (!buckets[code]) {
          buckets[code] = {
            networks: 0,
            addrs: 0,
            games: 0,
            homeHits: 0,
            byGame: {}
          };
          for (j = 0; j < gameIds.length; j++) buckets[code].byGame[gameIds[j]] = 0;
          order.push(code);
        }
        var b = buckets[code];
        var m = plays[code];
        b.networks += 1;
        b.addrs += numAttr(row, 'data-addrs');
        b.homeHits += numAttr(row, 'data-homehits');
        b.games += m.games;
        for (j = 0; j < gameIds.length; j++) {
          b.byGame[gameIds[j]] += m.byGame[gameIds[j]] || 0;
        }
      }
    }
    var items = order.map(function (key) {
      var bucket = buckets[key];
      return {
        key: key,
        label: langLabel(key),
        country: '',
        city: '',
        networks: bucket.networks,
        addrs: bucket.addrs,
        games: bucket.games,
        homeHits: bucket.homeHits,
        byGame: bucket.byGame,
        languages: 1,
        langCodes: [key]
      };
    });
    items.sort(function (a, b) {
      return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
    });
    return items;
  }
  function rollup(visible, group) {
    if (group === 'language') return rollupLanguages(visible);
    var buckets = {};
    var order = [];
    var i;
    var j;
    for (i = 0; i < visible.length; i++) {
      var row = visible[i];
      var country = String(row.getAttribute('data-country') || '');
      var city = String(row.getAttribute('data-city') || '');
      var key = group === 'country' ? country : country + '\\n' + city;
      if (!buckets[key]) {
        buckets[key] = {
          country: country,
          city: group === 'city' ? city : '',
          networks: 0,
          addrs: 0,
          games: 0,
          homeHits: 0,
          byGame: {},
          langs: {}
        };
        for (j = 0; j < gameIds.length; j++) buckets[key].byGame[gameIds[j]] = 0;
        order.push(key);
      }
      var b = buckets[key];
      var metrics = slicedPlayMetrics(row, selectedLanguageCodes());
      b.networks += 1;
      b.addrs += numAttr(row, 'data-addrs');
      b.games += metrics.games;
      b.homeHits += numAttr(row, 'data-homehits');
      for (j = 0; j < gameIds.length; j++) {
        b.byGame[gameIds[j]] += metrics.byGame[gameIds[j]] || 0;
      }
      for (var c = 0; c < metrics.langs.length; c++) {
        if (metrics.langs[c]) b.langs[metrics.langs[c]] = true;
      }
    }
    var unknownKey = group === 'country' ? '' : '\\n';
    var items = order.map(function (key) {
      var bucket = buckets[key];
      var langCodes = Object.keys(bucket.langs).sort();
      return {
        key: key,
        label: groupedLabel(group, bucket.country, bucket.city),
        country: bucket.country,
        city: bucket.city,
        networks: bucket.networks,
        addrs: bucket.addrs,
        games: bucket.games,
        homeHits: bucket.homeHits,
        byGame: bucket.byGame,
        languages: langCodes.length,
        langCodes: langCodes
      };
    });
    items.sort(function (a, b) {
      if (a.key === unknownKey && b.key !== unknownKey) return 1;
      if (b.key === unknownKey && a.key !== unknownKey) return -1;
      return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
    });
    return items;
  }
  function makeGroupedRow(item, group) {
    var tr = document.createElement('tr');
    tr.setAttribute('data-grouped', '1');
    tr.setAttribute('data-country', item.country);
    tr.setAttribute('data-city', item.city);
    tr.setAttribute('data-networks', String(item.networks));
    tr.setAttribute('data-addrs', String(item.addrs));
    tr.setAttribute('data-languages', String(item.languages));
    tr.setAttribute('data-langs', item.langCodes.join(' '));
    tr.setAttribute('data-games', String(item.games));
    tr.setAttribute('data-homehits', String(item.homeHits));
    var j;
    for (j = 0; j < gameIds.length; j++) {
      tr.setAttribute('data-game-' + gameIds[j], String(item.byGame[gameIds[j]] || 0));
    }
    var langTip = item.langCodes.map(function (code) { return langNames[code] || code; }).join('\\n');
    var labelInner = escHtml(item.label);
    if (group === 'country' && item.country) {
      labelInner = '<a class="trend-date" href="' + escHtml(trendHref({ country: item.country })) + '">' + escHtml(item.label) + '</a>';
    } else if (group === 'city' && (item.country || item.city)) {
      labelInner = '<a class="trend-date" href="' + escHtml(trendHref({ country: item.country || '', place: item.city || '' })) + '">' + escHtml(item.label) + '</a>';
    }
    var langInner = '<span class="tip-cell"><button type="button" class="tip-trigger" title="' +
      escHtml(langTip) + '">' + escHtml(item.languages) + '</button><span class="tip" role="tooltip">' +
      escHtml(langTip) + '</span></span>';
    var html = '<td data-sort="' + escHtml(item.label) + '" data-col="label">' + labelInner + '</td>' +
      numTd(item.networks, 'networks') + numTd(item.addrs, 'addrs') +
      '<td class="n" data-sort="' + escHtml(item.languages) + '" data-col="languages">' + langInner + '</td>' +
      numTd(item.games, 'games');
    for (j = 0; j < gameIds.length; j++) html += numTd(item.byGame[gameIds[j]] || 0, gameIds[j]);
    html += numTd(item.homeHits, 'homeHits');
    tr.innerHTML = html;
    return tr;
  }
  function syncDisabled() {
    var on = !!(home && home.checked);
    for (var i = 0; i < off.length; i++) {
      var el = form.querySelector('[name="gt_' + off[i] + '"]');
      if (el) el.disabled = on;
    }
  }
  function parseGtField(key) {
    var el = form.querySelector('[name="gt_' + key + '"]');
    if (!el || el.disabled) return null;
    var raw = String(el.value || '').trim();
    var fallback = key === 'languages' || key === 'games' ? 0 : null;
    if (!raw) return fallback;
    var n = Number(raw);
    return isFinite(n) ? n : fallback;
  }
  function setTipCell(td, visible, tip) {
    if (!td) return;
    var btn = td.querySelector('.tip-trigger');
    var tipEl = td.querySelector('.tip');
    if (btn) {
      btn.textContent = String(visible);
      btn.setAttribute('title', tip || '');
      if (tipEl) tipEl.textContent = tip || '';
    } else {
      td.textContent = String(visible);
    }
  }
  function pinTotals() {
    var legend = table.tHead && table.tHead.rows[0];
    if (!legend) return;
    table.style.setProperty('--stats-legend-h', legend.getBoundingClientRect().height + 'px');
  }
  function updateTotals(visible, group, groupCount) {
    if (!totalsRow) return;
    var n = visible.length;
    var addrs = 0;
    var games = 0;
    var homeHits = 0;
    var byGame = {};
    var langs = {};
    var i;
    var j;
    for (j = 0; j < gameIds.length; j++) byGame[gameIds[j]] = 0;
    var langFilter = selectedLanguageCodes();
    for (i = 0; i < visible.length; i++) {
      var row = visible[i];
      var metrics = slicedPlayMetrics(row, langFilter);
      addrs += numAttr(row, 'data-addrs');
      games += metrics.games;
      homeHits += numAttr(row, 'data-homehits');
      for (j = 0; j < gameIds.length; j++) {
        byGame[gameIds[j]] += metrics.byGame[gameIds[j]] || 0;
      }
      for (var c = 0; c < metrics.langs.length; c++) {
        if (metrics.langs[c]) langs[metrics.langs[c]] = true;
      }
    }
    var langList = Object.keys(langs).sort();
    var langTip = langList.map(function (code) { return langNames[code] || code; }).join('\\n');
    var first = totalsRow.cells[0];
    var second = totalsRow.cells[1];
    if (group === 'country' || group === 'city' || group === 'language') {
      var one = group === 'city' ? 'city' : group === 'language' ? 'language' : 'country';
      var many = group === 'city' ? 'cities' : group === 'language' ? 'languages' : 'countries';
      if (first) {
        first.classList.remove('n');
        first.textContent = '(' + groupCount + ' ' + (groupCount === 1 ? one : many) + ')';
      }
      if (second) {
        second.classList.add('n');
        second.textContent = String(n);
      }
    } else {
      if (first) {
        first.classList.remove('n');
        first.textContent = '(' + n + ' network' + (n === 1 ? '' : 's') + ')';
      }
      if (second) {
        second.classList.remove('n');
        second.textContent = '';
      }
    }
    var cell = function (key) { return totalsRow.querySelector('[data-col="' + key + '"]'); };
    var addrsTd = cell('addrs');
    if (addrsTd) addrsTd.textContent = String(addrs);
    setTipCell(cell('languages'), langList.length, langTip);
    var gamesTd = cell('games');
    if (gamesTd) gamesTd.textContent = String(games);
    var homeTd = cell('homeHits');
    if (homeTd) homeTd.textContent = String(homeHits);
    for (j = 0; j < gameIds.length; j++) {
      var gTd = cell(gameIds[j]);
      if (gTd) gTd.textContent = String(byGame[gameIds[j]]);
    }
  }
  function countryBoxes() {
    return form.querySelectorAll('input[name=country][type=checkbox]');
  }
  function selectedCountryCodes() {
    var codes = [];
    var boxes = countryBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toUpperCase());
    }
    return codes;
  }
  function setCountrySelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toUpperCase();
      if (code) want[code] = true;
    }
    var boxes = countryBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toUpperCase()];
    }
    updateCountrySummary();
  }
  function updateCountrySummary() {
    var el = form.querySelector('[data-country-summary]');
    if (!el) return;
    var boxes = countryBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select countries';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' countries';
  }
  function countryOptionLabels() {
    return form.querySelectorAll('.country-filter-options label.check');
  }
  function filterCountryList() {
    var input = form.querySelector('[data-country-search]');
    var q = input ? String(input.value || '') : '';
    var labels = countryOptionLabels();
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-country-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-country-empty]');
    if (empty) {
      if (shown) empty.classList.remove('is-on');
      else empty.classList.add('is-on');
    }
  }
  function visibleCountryBoxes() {
    var out = [];
    var labels = countryOptionLabels();
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=country]');
      if (box) out.push(box);
    }
    return out;
  }
  function setVisibleCountries(on) {
    var boxes = visibleCountryBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = !!on;
    updateCountrySummary();
    apply();
  }
  function bindCountryFilterDismiss() {
    var details = form.querySelector('.country-filter');
    if (!details) return;
    document.addEventListener('pointerdown', function (e) {
      if (!details.open) return;
      if (details.contains(e.target)) return;
      details.open = false;
    }, true);
  }
  function languageBoxes() {
    return form.querySelectorAll('input[name=language][type=checkbox]');
  }
  function selectedLanguageCodes() {
    var codes = [];
    var boxes = languageBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toLowerCase());
    }
    return codes;
  }
  function setLanguageSelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toLowerCase();
      if (code) want[code] = true;
    }
    var boxes = languageBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toLowerCase()];
    }
    updateLanguageSummary();
  }
  function updateLanguageSummary() {
    var el = form.querySelector('[data-language-summary]');
    if (!el) return;
    var boxes = languageBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select languages';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' languages';
  }
  function languageOptionLabels() {
    return form.querySelectorAll('.language-filter-options label.check');
  }
  function filterLanguageList() {
    var input = form.querySelector('[data-language-search]');
    var q = input ? String(input.value || '') : '';
    var labels = languageOptionLabels();
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-language-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-language-empty]');
    if (empty) {
      if (shown) empty.classList.remove('is-on');
      else empty.classList.add('is-on');
    }
  }
  function visibleLanguageBoxes() {
    var out = [];
    var labels = languageOptionLabels();
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=language]');
      if (box) out.push(box);
    }
    return out;
  }
  function setVisibleLanguages(on) {
    var boxes = visibleLanguageBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = !!on;
    updateLanguageSummary();
    apply();
  }
  function bindLanguageFilterDismiss() {
    var details = form.querySelector('.language-filter');
    if (!details) return;
    document.addEventListener('pointerdown', function (e) {
      if (!details.open) return;
      if (details.contains(e.target)) return;
      details.open = false;
    }, true);
  }
  function rowHasLanguage(row, languages) {
    if (!languages.length) return true;
    var raw = String(row.getAttribute('data-langs') || '').split(/\\s+/);
    for (var i = 0; i < raw.length; i++) {
      var code = String(raw[i] || '').toLowerCase();
      if (code && languages.indexOf(code) !== -1) return true;
    }
    return false;
  }
  function apply() {
    syncDisabled();
    var group = currentGroup();
    table.classList.toggle('group-language', group === 'language');
    var countries = selectedCountryCodes();
    var languages = selectedLanguageCodes();
    var place = String((form.querySelector('[name=place]') || {}).value || '').trim();
    var isp = String((form.querySelector('[name=isp]') || {}).value || '').trim();
    var homeOnly = !!(home && home.checked);
    var oldGrouped = tbody.querySelectorAll('tr[data-grouped="1"]');
    for (var r = 0; r < oldGrouped.length; r++) oldGrouped[r].remove();
    var visible = [];
    var emptyRow = null;
    var rows = tbody.rows;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (row.getAttribute('data-empty') === '1') {
        emptyRow = row;
        continue;
      }
      if (row.getAttribute('data-grouped') === '1' || row.getAttribute('data-grain') !== 'network') continue;
      var ok = true;
      if (countries.length) {
        var rowCountry = String(row.getAttribute('data-country') || '').toUpperCase();
        if (countries.indexOf(rowCountry) === -1) ok = false;
      }
      if (ok && !rowHasLanguage(row, languages)) ok = false;
      if (ok && place && !smartMatch(row.getAttribute('data-place') || '', place)) ok = false;
      if (ok && isp && (row.getAttribute('data-ip') || '') !== isp && !smartMatch(row.getAttribute('data-isp') || '', isp)) ok = false;
      var metrics = slicedPlayMetrics(row, languages);
      if (ok && homeOnly) {
        if (!(numAttr(row, 'data-homehits') > 0 && numAttr(row, 'data-games') === 0)) ok = false;
        for (var g = 0; g < gameIds.length && ok; g++) {
          if (numAttr(row, 'data-game-' + gameIds[g]) > 0) ok = false;
        }
      } else if (ok) {
        for (var k = 0; k < gtKeys.length; k++) {
          var key = gtKeys[k];
          var min = parseGtField(key);
          if (min == null) continue;
          var cur = key === 'languages' ? metrics.langs.length : key === 'games' ? metrics.games : (metrics.byGame[key] || 0);
          if (!(cur > min)) {
            ok = false;
            break;
          }
        }
      }
      paintPlayCells(row, metrics);
      if (ok) visible.push(row);
      row.hidden = group === 'network' ? !ok : true;
    }
    var groupCount = 0;
    if (group !== 'network') {
      var items = rollup(visible, group);
      groupCount = items.length;
      for (var gi = 0; gi < items.length; gi++) {
        tbody.insertBefore(makeGroupedRow(items[gi], group), emptyRow);
      }
    }
    if (emptyRow) emptyRow.hidden = (group === 'network' ? visible.length : groupCount) > 0;
    setHeaders(group);
    updateTotals(visible, group, groupCount);
    pinTotals();
    updateCountrySummary();
    updateLanguageSummary();
    var ipLinks = tbody.querySelectorAll('tr[data-grain="network"] a.trend-date');
    for (var li = 0; li < ipLinks.length; li++) {
      var hostRow = ipLinks[li].closest('tr');
      var ip = hostRow ? hostRow.getAttribute('data-ip') || '' : '';
      if (ip) ipLinks[li].setAttribute('href', trendHref({ isp: ip }));
    }
    syncUrl();
  }
  function syncUrl() {
    var params = new URLSearchParams();
    params.set('tab', 'totals');
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    var countries = selectedCountryCodes();
    var languages = selectedLanguageCodes();
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    if (countries.length) params.set('country', countries.join(','));
    if (languages.length) params.set('language', languages.join(','));
    if (placeEl && placeEl.value) params.set('place', placeEl.value);
    if (ispEl && ispEl.value) params.set('isp', ispEl.value);
    var tipNow = new URL(location.href).searchParams.get('tip');
    if (tipNow === 'country' || tipNow === 'network') params.set('tip', tipNow);
    var groupEl = form.querySelector('[name=group]');
    if (groupEl && groupEl.value && groupEl.value !== 'country') params.set('group', groupEl.value);
    for (var i = 0; i < gtKeys.length; i++) {
      var el = form.querySelector('[name="gt_' + gtKeys[i] + '"]');
      if (!el || el.disabled) continue;
      var raw = String(el.value || '').trim();
      if (raw) params.set('gt_' + gtKeys[i], raw);
    }
    if (home && home.checked) params.set('homeHitsOnly', '1');
    var playedNow = new URL(location.href).searchParams.get('playedOnly');
    if (playedNow) params.set('playedOnly', playedNow);
    var qs = params.toString();
    var next = '/stats' + (qs ? '?' + qs : '');
    if (next !== location.pathname + location.search) history.replaceState(null, '', next);
    syncTabHrefs(params);
  }
  function syncTabHrefs(params) {
    var links = document.querySelectorAll('.stats-tabs > a');
    if (!links.length) return;
    var tot = new URLSearchParams(params);
    tot.set('tab', 'totals');
    tot.delete('interval');
    tot.delete('view');
    if (links[0]) links[0].setAttribute('href', '/stats?' + tot.toString());
    var tr = new URLSearchParams(params);
    tr.set('tab', 'trends');
    tr.delete('group');
    if (!tr.get('interval')) tr.set('interval', 'days');
    if (links[1]) links[1].setAttribute('href', '/stats?' + tr.toString());
    var gm = new URLSearchParams(params);
    gm.set('tab', 'games');
    gm.delete('interval');
    gm.delete('view');
    gm.delete('group');
    if (links[2]) links[2].setAttribute('href', '/stats?' + gm.toString());
  }
  function datesChanged() {
    var url = new URL(location.href);
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    return from !== (url.searchParams.get('from') || '') || to !== (url.searchParams.get('to') || '');
  }
  function goWithDates() {
    syncUrl();
    location.reload();
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (datesChanged()) goWithDates();
    else apply();
  });
  form.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-country-search') != null) {
      filterCountryList();
      return;
    }
    if (t && t.getAttribute && t.getAttribute('data-language-search') != null) {
      filterLanguageList();
      return;
    }
    var name = t && t.name;
    if (name === 'from' || name === 'to') {
      if (datesChanged()) goWithDates();
      return;
    }
    if (!name) return;
    if (name === 'place' || name === 'isp') {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(apply, 80);
      return;
    }
    apply();
  });
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.getAttribute && (t.getAttribute('data-country-search') != null || t.getAttribute('data-language-search') != null)) return;
    var name = t && t.name;
    if (name === 'from' || name === 'to') {
      if (datesChanged()) goWithDates();
      return;
    }
    apply();
  });
  var clearBtn = form.querySelector('[data-clear-filters]');
  if (clearBtn) {
    clearBtn.addEventListener('click', function (e) {
      e.preventDefault();
      var placeEl = form.querySelector('[name=place]');
      var ispEl = form.querySelector('[name=isp]');
      setCountrySelection([]);
      setLanguageSelection([]);
      var searchEl = form.querySelector('[data-country-search]');
      if (searchEl) searchEl.value = '';
      filterCountryList();
      var langSearchEl = form.querySelector('[data-language-search]');
      if (langSearchEl) langSearchEl.value = '';
      filterLanguageList();
      if (placeEl) placeEl.value = '';
      if (ispEl) ispEl.value = '';
      if (home) home.checked = false;
      for (var i = 0; i < gtKeys.length; i++) {
        var el = form.querySelector('[name="gt_' + gtKeys[i] + '"]');
        if (!el) continue;
        el.value = gtKeys[i] === 'languages' || gtKeys[i] === 'games' ? '0' : '';
      }
      apply();
    });
  }
  var clearCal = form.querySelector('[data-clear-calendar]');
  var clearCalTouchAt = 0;
  function clearCalendar(e) {
    e.preventDefault();
    e.stopPropagation();
    var url = new URL(location.href);
    url.searchParams.delete('from');
    url.searchParams.delete('to');
    var next = url.pathname + url.search;
    if (next === location.pathname + location.search) {
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
      return;
    }
    location.href = next;
  }
  if (clearCal) {
    clearCal.addEventListener('click', function (e) {
      if (Date.now() - clearCalTouchAt < 500) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      clearCalendar(e);
    });
    clearCal.addEventListener('touchend', function (e) {
      clearCalTouchAt = Date.now();
      clearCalendar(e);
    }, { passive: false });
  }
  var countryAll = form.querySelector('[data-country-all]');
  var countryNone = form.querySelector('[data-country-none]');
  if (countryAll) {
    countryAll.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleCountries(true);
    });
  }
  if (countryNone) {
    countryNone.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleCountries(false);
    });
  }
  var languageAll = form.querySelector('[data-language-all]');
  var languageNone = form.querySelector('[data-language-none]');
  if (languageAll) {
    languageAll.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleLanguages(true);
    });
  }
  if (languageNone) {
    languageNone.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleLanguages(false);
    });
  }
  var legendRow = table.tHead && table.tHead.rows[0];
  if (legendRow && window.ResizeObserver) {
    new ResizeObserver(pinTotals).observe(legendRow);
  }
  window.addEventListener('resize', pinTotals);
  bindCountryFilterDismiss();
  bindLanguageFilterDismiss();
  var tabsNav = document.querySelector('.stats-tabs');
  if (tabsNav) {
    tabsNav.addEventListener('pointerdown', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a || !tabsNav.contains(a)) return;
      syncUrl();
    }, true);
  }
  apply();
})();`;

const CSV_SCRIPT = `(function () {
  var form = document.getElementById('stats-filters');
  var table = document.getElementById('stats-table');
  var btn = document.querySelector('[data-export-csv]');
  if (!form || !table || !table.tBodies[0] || !btn) return;
  var tbody = table.tBodies[0];
  var networkHeaders = ${JSON.stringify(COLUMNS.map((c) => c.label))};
  var networkKeys = ${JSON.stringify(COLUMNS.map((c) => c.key))};
  var restHeaders = ${JSON.stringify(COLUMNS.slice(2).map((c) => c.label))};
  var restKeys = ${JSON.stringify(COLUMNS.slice(2).map((c) => c.key))};
  var gameIds = ${JSON.stringify(STATS_GAMES.map((g) => g.id))};

  function currentGroup() {
    var el = form.querySelector('[name=group]');
    var v = el ? String(el.value || '') : 'country';
    if (v === 'network' || v === 'city' || v === 'language') return v;
    return 'country';
  }
  function columns() {
    var group = currentGroup();
    if (group === 'network') return { headers: networkHeaders, keys: networkKeys };
    var restH = restHeaders;
    var restK = restKeys;
    if (group === 'language') {
      restH = restHeaders.filter(function (h, i) { return restKeys[i] !== 'languages'; });
      restK = restKeys.filter(function (k) { return k !== 'languages'; });
    }
    var first = group === 'country' ? 'country' : group === 'city' ? 'city' : 'language';
    return {
      headers: [first, 'networks'].concat(restH),
      keys: ['label', 'networks'].concat(restK)
    };
  }
  function csvEscape(value) {
    var s = String(value == null ? '' : value);
    if (/[",\\n\\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function numAttr(row, name) {
    var n = Number(row.getAttribute(name) || '0');
    return isFinite(n) ? n : 0;
  }
  function firstCellText(row) {
    var cell = row.cells[0];
    if (!cell) return '';
    var btn = cell.querySelector('a.trend-date') || cell.querySelector('.tip-trigger');
    return (btn ? btn.textContent : cell.textContent) || '';
  }
  function cellValue(row, key) {
    if (key === 'ip' || key === 'label') return firstCellText(row);
    if (key === 'location') return row.cells[1] ? row.cells[1].textContent : '';
    if (key === 'networks') return numAttr(row, 'data-networks');
    if (key === 'addrs') return numAttr(row, 'data-addrs');
    if (key === 'languages') return numAttr(row, 'data-languages');
    if (key === 'games') return numAttr(row, 'data-games');
    if (key === 'homeHits') return numAttr(row, 'data-homehits');
    if (gameIds.indexOf(key) !== -1) return numAttr(row, 'data-game-' + key);
    return '';
  }
  function filename() {
    var fromEl = form.querySelector('[name=from]');
    var toEl = form.querySelector('[name=to]');
    var from = fromEl && fromEl.value ? fromEl.value : 'all';
    var to = toEl && toEl.value ? toEl.value : 'all';
    var group = currentGroup();
    var prefix = group === 'network' ? 'wordaholic-stats-' : 'wordaholic-stats-' + group + '-';
    return prefix + from + '-to-' + to + '.csv';
  }
  btn.addEventListener('click', function () {
    var cols = columns();
    var lines = [cols.headers.map(csvEscape).join(',')];
    var rows = tbody.rows;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (row.getAttribute('data-empty') === '1') continue;
      if (row.hidden) continue;
      var out = [];
      for (var k = 0; k < cols.keys.length; k++) out.push(csvEscape(cellValue(row, cols.keys[k])));
      lines.push(out.join(','));
    }
    var blob = new Blob([lines.join('\\n') + '\\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename();
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
})();`;

/**
 * @param {string} gameId
 */
function gamesShortLabel(gameId) {
  return COLUMN_SHORT_LABELS[gameId] || gameId;
}

/**
 * @param {unknown} value
 * @returns {'country' | 'city' | 'network'}
 */
function parseGameTip(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'country' || v === 'network') return v;
  return 'city';
}

/**
 * @param {{ cities?: string[], countries?: string[], networks?: string[] } | null | undefined} cell
 * @param {'country' | 'city' | 'network'} mode
 */
function gameTipLines(cell, mode) {
  if (!cell) return [];
  if (mode === 'country') return cell.countries || [];
  if (mode === 'network') return cell.networks || [];
  return cell.cities || [];
}

/**
 * Country, place, and ISP only. Count thresholds and Homehits do not apply.
 * @param {import('./stats-combine.js').StatsRow} row
 * @param {ReturnType<typeof parseStatsFilters>} filters
 */
function rowMatchesGameFilters(row, filters) {
  if (filters.countries.length) {
    const code = (row.geo?.country || '').toUpperCase();
    if (!filters.countries.includes(code)) return false;
  }
  if (filters.place) {
    const geo = row.geo;
    const placeHay = geo ? `${geo.city} ${geo.region}` : row.location || '';
    if (!smartMatch(placeHay, filters.place)) return false;
  }
  if (filters.isp && !ispQueryMatches(row, filters.isp)) return false;
  return true;
}

/**
 * @param {import('./stats-combine.js').StatsRow[]} rows
 * @param {ReturnType<typeof parseStatsFilters>} filters
 */
function gamesMatrixFor(rows, filters) {
  const matched = (rows || []).filter((row) => rowMatchesGameFilters(row, filters));
  return combineGameMatrix(matched, {
    languages: filters.languages,
    shortLabel: gamesShortLabel,
    languageName: languageDisplayName,
  });
}

/**
 * @param {import('./stats-combine.js').StatsRow[]} rows
 */
function gamesNetworkPayload(rows) {
  return (rows || []).map((row) => {
    const geo = row.geo;
    return {
      country: geo?.country || '',
      place: geo ? `${geo.city} ${geo.region}` : row.location || '',
      isp: geo?.asOrg || row.location || '',
      placeLabel: gamePlaceLabel(geo),
      countryLabel: gameCountryLabel(geo),
      ip: row.ip || '',
      counts: row.permCounts || {},
    };
  });
}

/**
 * Live Games table. Same pivot as combineGameMatrix; count filters stay in the URL and are ignored here.
 * @param {ReturnType<typeof gamesNetworkPayload>} networks
 */
function gamesClientScript(networks) {
  const payload = JSON.stringify({
    networks,
    gameOrder: STATS_GAME_IDS,
    shortLabels: Object.fromEntries(STATS_GAMES.map((g) => [g.id, gamesShortLabel(g.id)])),
    langNames: Object.fromEntries(LANGUAGE_MENU),
  }).replace(/</g, '\\u003c');
  return `(function () {
  var payload = ${payload};
  var form = document.getElementById('stats-filters');
  var table = document.getElementById('stats-table');
  if (!form || !table || !table.tHead || !table.tBodies[0]) return;
  var networks = payload.networks || [];
  var gameOrder = payload.gameOrder || [];
  var shortLabels = payload.shortLabels || {};
  var langNames = payload.langNames || {};
  var sortKey = '';
  var sortDir = 1;
  var debounceTimer = null;
  var fromEl = form.querySelector('[name=from]');
  var toEl = form.querySelector('[name=to]');

  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
  }
  function compact(s) {
    return fold(s).replace(/[^a-z0-9]+/g, '');
  }
  function smartMatch(hay, query) {
    var q = fold(query).trim();
    if (!q) return true;
    var hayFold = fold(hay);
    var hayComp = compact(hay);
    var tokens = q.split(/\\s+/);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (!tok) continue;
      var tokComp = compact(tok);
      if (hayFold.indexOf(tok) !== -1) continue;
      if (tokComp.length >= 2 && hayComp.indexOf(tokComp) !== -1) continue;
      return false;
    }
    return true;
  }
  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function compareRest(a, b) {
    var as = String(a).split(',');
    var bs = String(b).split(',');
    var n = Math.max(as.length, bs.length);
    var i;
    for (i = 0; i < n; i++) {
      if (i >= as.length) return -1;
      if (i >= bs.length) return 1;
      var av = Number(as[i]);
      var bv = Number(bs[i]);
      if (av !== bv) return av - bv;
    }
    return 0;
  }
  function countryBoxes() {
    return form.querySelectorAll('.country-filter-options input[name=country]');
  }
  function selectedCountryCodes() {
    var codes = [];
    var boxes = countryBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toUpperCase());
    }
    return codes;
  }
  function setCountrySelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toUpperCase();
      if (code) want[code] = true;
    }
    var boxes = countryBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toUpperCase()];
    }
    updateCountrySummary();
  }
  function updateCountrySummary() {
    var el = form.querySelector('[data-country-summary]');
    if (!el) return;
    var boxes = countryBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select countries';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' countries';
  }
  function filterCountryList() {
    var input = form.querySelector('[data-country-search]');
    var q = input ? String(input.value || '') : '';
    var labels = form.querySelectorAll('.country-filter-options label.check');
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-country-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-country-empty]');
    if (empty) empty.classList.toggle('is-on', !shown);
  }
  function visibleCountryBoxes() {
    var out = [];
    var labels = form.querySelectorAll('.country-filter-options label.check');
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=country]');
      if (box) out.push(box);
    }
    return out;
  }
  function languageBoxes() {
    return form.querySelectorAll('input[name=language][type=checkbox]');
  }
  function selectedLanguageCodes() {
    var codes = [];
    var boxes = languageBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toLowerCase());
    }
    return codes;
  }
  function setLanguageSelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toLowerCase();
      if (code) want[code] = true;
    }
    var boxes = languageBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toLowerCase()];
    }
    updateLanguageSummary();
  }
  function updateLanguageSummary() {
    var el = form.querySelector('[data-language-summary]');
    if (!el) return;
    var boxes = languageBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select languages';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' languages';
  }
  function filterLanguageList() {
    var input = form.querySelector('[data-language-search]');
    var q = input ? String(input.value || '') : '';
    var labels = form.querySelectorAll('.language-filter-options label.check');
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-language-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-language-empty]');
    if (empty) empty.classList.toggle('is-on', !shown);
  }
  function visibleLanguageBoxes() {
    var out = [];
    var labels = form.querySelectorAll('.language-filter-options label.check');
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=language]');
      if (box) out.push(box);
    }
    return out;
  }
  function bindDismiss(selector) {
    var details = form.querySelector(selector);
    if (!details) return;
    document.addEventListener('pointerdown', function (e) {
      if (!details.open) return;
      if (details.contains(e.target)) return;
      details.open = false;
    }, true);
  }
  function networkOk(net, countries, place, isp) {
    if (countries.length && countries.indexOf(String(net.country || '').toUpperCase()) === -1) return false;
    if (place && !smartMatch(net.place || '', place)) return false;
    if (isp && !smartMatch(net.isp || '', isp)) return false;
    return true;
  }
  function buildMatrix(countries, languages, place, isp) {
    var allow = null;
    if (languages && languages.length) {
      allow = {};
      for (var i = 0; i < languages.length; i++) allow[String(languages[i] || '').toLowerCase()] = true;
    }
    var configs = {};
    var langSet = {};
    for (var n = 0; n < networks.length; n++) {
      var net = networks[n];
      if (!networkOk(net, countries, place, isp)) continue;
      var counts = net.counts || {};
      for (var key in counts) {
        if (!Object.prototype.hasOwnProperty.call(counts, key)) continue;
        var count = Number(counts[key]) || 0;
        if (count <= 0) continue;
        var colon = key.indexOf(':');
        if (colon < 1) continue;
        var gameId = key.slice(0, colon);
        if (gameOrder.indexOf(gameId) === -1) continue;
        var perm = key.slice(colon + 1);
        var comma = perm.indexOf(',');
        if (comma < 1) continue;
        var lang = perm.slice(0, comma).trim().toLowerCase();
        var rest = perm.slice(comma + 1);
        if (!lang || !rest) continue;
        if (allow && !allow[lang]) continue;
        langSet[lang] = true;
        var configKey = gameId + ':' + rest;
        var slot = configs[configKey];
        if (!slot) {
          slot = {
            gameId: gameId,
            rest: rest,
            label: (shortLabels[gameId] || gameId) + ',' + rest,
            byLang: {}
          };
          configs[configKey] = slot;
        }
        var cell = slot.byLang[lang];
        if (!cell) {
          cell = { count: 0, cities: {}, countries: {}, networks: {} };
          slot.byLang[lang] = cell;
        }
        cell.count += count;
        if (net.placeLabel) cell.cities[net.placeLabel] = true;
        if (net.countryLabel) cell.countries[net.countryLabel] = true;
        cell.networks[net.ip || 'Unknown'] = true;
      }
    }
    var columns = Object.keys(langSet).map(function (code) {
      return { code: code, label: langNames[code] || code };
    });
    columns.sort(function (a, b) {
      return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.code.localeCompare(b.code);
    });
    var rows = Object.keys(configs).map(function (k) { return configs[k]; });
    rows.sort(function (a, b) {
      var ga = gameOrder.indexOf(a.gameId);
      var gb = gameOrder.indexOf(b.gameId);
      if (ga !== gb) return ga - gb;
      return compareRest(a.rest, b.rest);
    });
    var totals = {};
    for (var c = 0; c < columns.length; c++) totals[columns[c].code] = 0;
    var outRows = rows.map(function (slot) {
      var byLang = {};
      for (var code in slot.byLang) {
        if (!Object.prototype.hasOwnProperty.call(slot.byLang, code)) continue;
        var item = slot.byLang[code];
        function lines(map) {
          return Object.keys(map).sort(function (x, y) {
            return x.localeCompare(y, undefined, { sensitivity: 'base' });
          });
        }
        byLang[code] = {
          count: item.count,
          cities: lines(item.cities),
          countries: lines(item.countries),
          networks: lines(item.networks)
        };
        totals[code] += item.count;
      }
      return { label: slot.label, byLang: byLang };
    });
    return { columns: columns, rows: outRows, totals: totals };
  }
  function tipField() {
    var el = form.querySelector('[name=tip]');
    var v = el ? String(el.value || '') : '';
    if (v === 'country') return 'countries';
    if (v === 'network') return 'networks';
    return 'cities';
  }
  function tipHtml(visible, tip, id) {
    return '<span class="tip-cell"><button type="button" class="tip-trigger" aria-describedby="' + id + '" title="' + escHtml(tip) + '">' + escHtml(visible) + '</button><span id="' + id + '" class="tip" role="tooltip">' + escHtml(tip) + '</span></span>';
  }
  function cellHtml(num, sort, col, inner) {
    var cls = num ? ' class="n"' : '';
    return '<td' + cls + ' data-sort="' + escHtml(sort) + '" data-col="' + escHtml(col) + '">' + inner + '</td>';
  }
  function render(matrix) {
    var cols = [{ key: 'game', label: 'game', type: 'text' }].concat(matrix.columns.map(function (col) {
      return { key: col.code, label: col.label, type: 'num' };
    }));
    var head = '<tr>';
    for (var h = 0; h < cols.length; h++) {
      var col = cols[h];
      var cls = col.type === 'num' ? ' class="n"' : '';
      head += '<th' + cls + ' data-type="' + col.type + '" data-col="' + escHtml(col.key) + '"><button type="button" class="sort">' + escHtml(col.label) + '</button></th>';
    }
    head += '</tr>';
    var nRows = matrix.rows.length;
    if (nRows) {
      head += '<tr class="total">';
      head += cellHtml(false, '', 'game', escHtml('(' + nRows + ' configuration' + (nRows === 1 ? '' : 's') + ')'));
      for (var t = 0; t < matrix.columns.length; t++) {
        var code = matrix.columns[t].code;
        var total = matrix.totals[code] || 0;
        head += cellHtml(true, total, code, escHtml(String(total)));
      }
      head += '</tr>';
    }
    table.tHead.innerHTML = head;
    var body = '';
    for (var r = 0; r < matrix.rows.length; r++) {
      var row = matrix.rows[r];
      body += '<tr>' + cellHtml(false, row.label, 'game', escHtml(row.label));
      for (var c = 0; c < matrix.columns.length; c++) {
        var lang = matrix.columns[c].code;
        var item = row.byLang[lang];
        var count = item ? item.count : 0;
        var tipList = item ? (item[tipField()] || []) : [];
        var inner = count ? tipHtml(String(count), tipList.join('\\n'), 'g-' + r + '-' + lang) : '';
        body += cellHtml(true, count, lang, inner);
      }
      body += '</tr>';
    }
    if (!nRows) body = '<tr data-empty="1"><td colspan="' + cols.length + '">No games in this range.</td></tr>';
    table.tBodies[0].innerHTML = body;
  }
  function cellKey(row, index, type) {
    var cell = row.cells[index];
    var raw = cell ? cell.getAttribute('data-sort') : '';
    if (raw == null) raw = '';
    if (type === 'num') {
      var n = Number(raw);
      return isFinite(n) ? n : 0;
    }
    return raw;
  }
  function sortBody() {
    var headRow = table.tHead.rows[0];
    if (!headRow) return;
    var index = -1;
    var type = 'text';
    var i;
    for (i = 0; i < headRow.cells.length; i++) {
      var th = headRow.cells[i];
      if (sortKey && th.getAttribute('data-col') === sortKey) {
        index = i;
        type = th.getAttribute('data-type') || 'text';
        th.setAttribute('aria-sort', sortDir > 0 ? 'ascending' : 'descending');
      } else {
        th.removeAttribute('aria-sort');
      }
    }
    if (index < 0) return;
    var tbody = table.tBodies[0];
    var all = Array.prototype.slice.call(tbody.rows);
    var emptyRow = null;
    var rows = [];
    for (i = 0; i < all.length; i++) {
      if (all[i].getAttribute('data-empty') === '1') emptyRow = all[i];
      else rows.push(all[i]);
    }
    rows.sort(function (a, b) {
      var av = cellKey(a, index, type);
      var bv = cellKey(b, index, type);
      var cmp = type === 'num' ? av - bv : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      if (cmp === 0) cmp = String(cellKey(a, 0, 'text')).localeCompare(String(cellKey(b, 0, 'text')), undefined, { numeric: true });
      return cmp * sortDir;
    });
    for (i = 0; i < rows.length; i++) tbody.appendChild(rows[i]);
    if (emptyRow) tbody.appendChild(emptyRow);
  }
  function bindSort() {
    var headers = table.tHead.querySelectorAll('th[data-type]');
    Array.prototype.forEach.call(headers, function (th) {
      var btn = th.querySelector('button.sort');
      if (!btn) return;
      btn.addEventListener('click', function () {
        var key = th.getAttribute('data-col') || '';
        var type = th.getAttribute('data-type') || 'text';
        var firstDir = type === 'num' ? -1 : 1;
        sortDir = sortKey === key ? -sortDir : firstDir;
        sortKey = key;
        paint();
      });
    });
  }
  function pinTotals() {
    var legend = table.tHead && table.tHead.rows[0];
    if (!legend) return;
    table.style.setProperty('--stats-legend-h', legend.getBoundingClientRect().height + 'px');
  }
  function copyPreserved(params, dropCounts) {
    var current = new URL(location.href).searchParams;
    current.forEach(function (value, key) {
      var countKey = key.indexOf('gt_') === 0 || key === 'homeHitsOnly';
      if (dropCounts && countKey) return;
      if (countKey || key === 'group' || key === 'interval' || key === 'view' || key === 'playedOnly') {
        if (!params.has(key)) params.append(key, value);
      }
    });
  }
  function pageParams(dropCounts) {
    var params = new URLSearchParams();
    params.set('tab', 'games');
    if (fromEl && fromEl.value) params.set('from', fromEl.value);
    if (toEl && toEl.value) params.set('to', toEl.value);
    var countries = selectedCountryCodes();
    var languages = selectedLanguageCodes();
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    if (countries.length) params.set('country', countries.join(','));
    if (languages.length) params.set('language', languages.join(','));
    if (placeEl && placeEl.value) params.set('place', placeEl.value);
    if (ispEl && ispEl.value) params.set('isp', ispEl.value);
    var tipEl = form.querySelector('[name=tip]');
    var tipNow = tipEl ? String(tipEl.value || '') : '';
    if (tipNow === 'country' || tipNow === 'network') params.set('tip', tipNow);
    copyPreserved(params, dropCounts);
    return params;
  }
  function syncTabHrefs(params) {
    var links = document.querySelectorAll('.stats-tabs > a');
    if (!links.length) return;
    var tot = new URLSearchParams(params);
    tot.set('tab', 'totals');
    tot.delete('interval');
    tot.delete('view');
    if (links[0]) links[0].setAttribute('href', '/stats?' + tot.toString());
    var tr = new URLSearchParams(params);
    tr.set('tab', 'trends');
    tr.delete('group');
    if (!tr.get('interval')) tr.set('interval', 'days');
    if (links[1]) links[1].setAttribute('href', '/stats?' + tr.toString());
    var gm = new URLSearchParams(params);
    gm.set('tab', 'games');
    gm.delete('interval');
    gm.delete('view');
    gm.delete('group');
    if (links[2]) links[2].setAttribute('href', '/stats?' + gm.toString());
  }
  function syncUrl(dropCounts) {
    var params = pageParams(dropCounts);
    var qs = params.toString();
    var next = '/stats' + (qs ? '?' + qs : '');
    if (next !== location.pathname + location.search) history.replaceState(null, '', next);
    syncTabHrefs(params);
  }
  function paint() {
    var place = String((form.querySelector('[name=place]') || {}).value || '').trim();
    var isp = String((form.querySelector('[name=isp]') || {}).value || '').trim();
    render(buildMatrix(selectedCountryCodes(), selectedLanguageCodes(), place, isp));
    sortBody();
    bindSort();
    pinTotals();
    syncUrl(false);
  }
  function datesChanged() {
    var url = new URL(location.href);
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    return from !== (url.searchParams.get('from') || '') || to !== (url.searchParams.get('to') || '');
  }
  function goWithDates() {
    syncUrl(false);
    location.reload();
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (datesChanged()) goWithDates();
    else paint();
  });
  form.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-country-search') != null) {
      filterCountryList();
      return;
    }
    if (t && t.getAttribute && t.getAttribute('data-language-search') != null) {
      filterLanguageList();
      return;
    }
    var name = t && t.name;
    if (name === 'from' || name === 'to') {
      if (datesChanged()) goWithDates();
      return;
    }
    if (!name) return;
    if (name === 'place' || name === 'isp') {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(paint, 80);
      return;
    }
    paint();
  });
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.getAttribute && (t.getAttribute('data-country-search') != null || t.getAttribute('data-language-search') != null)) return;
    var name = t && t.name;
    if (name === 'from' || name === 'to') {
      if (datesChanged()) goWithDates();
      return;
    }
    paint();
  });
  var countryAll = form.querySelector('[data-country-all]');
  var countryNone = form.querySelector('[data-country-none]');
  if (countryAll) countryAll.addEventListener('click', function () {
    var boxes = visibleCountryBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = true;
    updateCountrySummary();
    paint();
  });
  if (countryNone) countryNone.addEventListener('click', function () {
    var boxes = visibleCountryBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = false;
    updateCountrySummary();
    paint();
  });
  var languageAll = form.querySelector('[data-language-all]');
  var languageNone = form.querySelector('[data-language-none]');
  if (languageAll) languageAll.addEventListener('click', function () {
    var boxes = visibleLanguageBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = true;
    updateLanguageSummary();
    paint();
  });
  if (languageNone) languageNone.addEventListener('click', function () {
    var boxes = visibleLanguageBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = false;
    updateLanguageSummary();
    paint();
  });
  bindDismiss('.country-filter');
  bindDismiss('.language-filter');
  var clearBtn = form.querySelector('[data-clear-filters]');
  if (clearBtn) clearBtn.addEventListener('click', function (e) {
    e.preventDefault();
    setCountrySelection([]);
    setLanguageSelection([]);
    var searchEl = form.querySelector('[data-country-search]');
    if (searchEl) searchEl.value = '';
    filterCountryList();
    var langSearchEl = form.querySelector('[data-language-search]');
    if (langSearchEl) langSearchEl.value = '';
    filterLanguageList();
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    if (placeEl) placeEl.value = '';
    if (ispEl) ispEl.value = '';
    sortKey = '';
    sortDir = 1;
    render(buildMatrix([], [], '', ''));
    bindSort();
    pinTotals();
    syncUrl(true);
  });
  var clearCal = form.querySelector('[data-clear-calendar]');
  if (clearCal) clearCal.addEventListener('click', function (e) {
    e.preventDefault();
    var url = new URL(location.href);
    url.searchParams.delete('from');
    url.searchParams.delete('to');
    var next = url.pathname + url.search;
    if (next === location.pathname + location.search) {
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
      return;
    }
    location.href = next;
  });
  function csvEscape(value) {
    var s = String(value == null ? '' : value);
    if (/[",\\n\\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  var exportBtn = document.querySelector('[data-export-csv]');
  if (exportBtn) exportBtn.addEventListener('click', function () {
    var head = table.tHead.rows[0];
    var headers = [];
    var h;
    for (h = 0; h < head.cells.length; h++) {
      var btn = head.cells[h].querySelector('button.sort');
      headers.push(btn ? btn.textContent : head.cells[h].textContent);
    }
    var lines = [headers.map(csvEscape).join(',')];
    var rows = table.tBodies[0].rows;
    for (var r = 0; r < rows.length; r++) {
      if (rows[r].hidden || rows[r].getAttribute('data-empty') === '1') continue;
      var cells = [];
      for (var c = 0; c < rows[r].cells.length; c++) {
        var tipBtn = rows[r].cells[c].querySelector('.tip-trigger');
        var text = tipBtn ? tipBtn.textContent : rows[r].cells[c].textContent;
        cells.push(String(text || '').trim());
      }
      lines.push(cells.map(csvEscape).join(','));
    }
    var from = fromEl && fromEl.value ? fromEl.value : 'all';
    var to = toEl && toEl.value ? toEl.value : 'all';
    var blob = new Blob([lines.join('\\n') + '\\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wordaholic-games-' + from + '-to-' + to + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  bindSort();
  pinTotals();
  if (window.ResizeObserver) new ResizeObserver(pinTotals).observe(table.tHead);
  window.addEventListener('resize', pinTotals);
})();`;
}

/**
 * @param {ReturnType<typeof parseStatsFilters>} filters
 * @param {string} key
 */
function gtInputValue(filters, key) {
  const n = filters.gt[key];
  if (n == null) return '';
  return String(n);
}

/**
 * @param {{
 *   rows: import('./stats-combine.js').StatsRow[],
 *   trends?: { key: string, label: string, games: number, byGame: Record<string, number> }[],
 *   from?: string,
 *   to?: string,
 *   params?: URLSearchParams | { get?: Function, has?: Function },
 *   backfillRemaining?: number,
 * }} opts
 */
export function renderStatsHtml(opts) {
  const allRows = opts.rows || [];
  const trendRows = opts.trends || [];
  const filters = parseStatsFilters(opts.params);
  const tab = parseStatsTab(opts.params?.get?.('tab'));
  const interval = parseTrendInterval(opts.params?.get?.('interval'));
  const group = parseStatsGroup(opts.params?.get?.('group'));
  const filtered = applyStatsFilters(allRows, filters);
  const totals = combineTotals(filtered);
  const from = opts.from || '';
  const to = opts.to || '';
  const remaining = opts.backfillRemaining || 0;
  const countryOptions = countriesFromRows(allRows);
  for (const code of filters.countries) {
    if (!countryOptions.some(([c]) => c === code)) {
      countryOptions.unshift([code, formatCountry(code) || code]);
    }
  }
  const languageOptions = languagesFromRows(allRows);
  for (const code of filters.languages) {
    if (!languageOptions.some(([c]) => c === code)) {
      languageOptions.unshift([code, languageDisplayName(code)]);
    }
  }
  const homeHitsOnly = filters.homeHitsOnly;
  const isTrends = tab === 'trends';
  const isGames = tab === 'games';

  const countrySummaryText = !filters.countries.length
    ? 'Select countries'
    : countryOptions.length && filters.countries.length === countryOptions.length
      ? 'All'
      : filters.countries.length <= 2
        ? filters.countries
            .map((code) => {
              const hit = countryOptions.find(([c]) => c === code);
              return hit ? hit[1] : formatCountry(code) || code;
            })
            .join(', ')
        : `${filters.countries.length} countries`;
  const countryFilter = `<details class="country-filter">
        <summary><span>Country</span><span data-country-summary>${esc(countrySummaryText)}</span></summary>
        <div class="country-filter-list">
          <input type="search" data-country-search placeholder="Search countries" autocomplete="off"/>
          <div class="country-filter-actions">
            <button type="button" data-country-all>Select all</button>
            <button type="button" data-country-none>Deselect all</button>
          </div>
          <div class="country-filter-options">
${countryOptions
  .map(
    ([code, label]) =>
      `          <label class="check" data-country-hay="${esc(`${code} ${label}`)}"><input type="checkbox" name="country" value="${esc(
        code
      )}"${filters.countries.includes(code) ? ' checked' : ''}/>${esc(label)}</label>`
  )
  .join('\n')}
          </div>
          <p class="country-filter-empty" data-country-empty>No matching countries</p>
        </div>
      </details>`;

  const languageSummaryText = !filters.languages.length
    ? 'Select languages'
    : languageOptions.length && filters.languages.length === languageOptions.length
      ? 'All'
      : filters.languages.length <= 2
        ? filters.languages
            .map((code) => {
              const hit = languageOptions.find(([c]) => c === code);
              return hit ? hit[1] : languageDisplayName(code);
            })
            .join(', ')
        : `${filters.languages.length} languages`;
  const languageFilter = `<details class="language-filter">
        <summary><span>Language</span><span data-language-summary>${esc(languageSummaryText)}</span></summary>
        <div class="language-filter-list">
          <input type="search" data-language-search placeholder="Search languages" autocomplete="off"/>
          <div class="language-filter-actions">
            <button type="button" data-language-all>Select all</button>
            <button type="button" data-language-none>Deselect all</button>
          </div>
          <div class="language-filter-options">
${languageOptions
  .map(
    ([code, label]) =>
      `          <label class="check" data-language-hay="${esc(`${code} ${label}`)}"><input type="checkbox" name="language" value="${esc(
        code
      )}"${filters.languages.includes(code) ? ' checked' : ''}/>${esc(label)}</label>`
  )
  .join('\n')}
          </div>
          <p class="language-filter-empty" data-language-empty>No matching languages</p>
        </div>
      </details>`;

  const gtFields = GT_KEYS.map((key) => {
    const disabled = homeHitsOnly && HOME_GT_OFF.includes(key) ? ' disabled' : '';
    const shown = gtInputValue(filters, key);
    return `<label>${esc(key)}<span class="gt-field"><span aria-hidden="true">&gt;</span><input type="number" name="gt_${esc(
      key
    )}" value="${esc(shown)}" placeholder="0" min="${GT_MIN}" max="${GT_MAX}" step="1"${disabled}/></span></label>`;
  }).join('\n      ');

  const filterEntries = `<div id="stats-filter-entries" class="stats-filter-entries">
          ${countryFilter}
          ${languageFilter}
          <label>Place<input type="text" name="place" value="${esc(filters.place)}" autocomplete="off"/></label>
          <label>ISP<input type="text" name="isp" value="${esc(filters.isp)}" autocomplete="off"/></label>
          ${gtFields}
          <span class="stats-filter-end">
            <label class="check"><input type="checkbox" name="homeHitsOnly" value="1"${homeHitsOnly ? ' checked' : ''}/> Homehits only</label>
          </span>
        </div>`;

  const browseFilters = `<div id="stats-filter-entries" class="stats-filter-entries">
          ${countryFilter}
          ${languageFilter}
          <label>Place<input type="text" name="place" value="${esc(filters.place)}" autocomplete="off"/></label>
          <label>ISP<input type="text" name="isp" value="${esc(filters.isp)}" autocomplete="off"/></label>
        </div>`;

  const qsBase = (extra = {}) => {
    const p = new URLSearchParams();
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    writeStatsFilterParams(p, filters);
    const gameTip = parseGameTip(opts.params?.get?.('tip'));
    if (gameTip !== 'city') p.set('tip', gameTip);
    for (const [k, v] of Object.entries(extra)) {
      if (v) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `?${s.replace(/&/g, '&amp;')}` : '';
  };

  const tabs = `<nav class="stats-tabs" aria-label="Stats views">
      <a href="/stats${qsBase({ tab: 'totals' })}"${isTrends || isGames ? '' : ' aria-current="page"'}>Totals</a>
      <a href="/stats${qsBase({ tab: 'trends', interval })}"${isTrends ? ' aria-current="page"' : ''}>Trends</a>
      <a href="/stats${qsBase({ tab: 'games' })}"${isGames ? ' aria-current="page"' : ''}>Games</a>
      <span class="stats-tabs-end">
        <button type="button" data-clear-filters>Clear filters</button>
        <button type="button" data-toggle-filters aria-expanded="true" aria-controls="stats-filter-entries" title="Hide filters">▾</button>
      </span>
    </nav>`;

  const notice = remaining
    ? `<p class="note">Still loading ${remaining} archived hour${remaining === 1 ? '' : 's'} from storage. Refresh shortly.</p>`
    : '';

  const sharedDates = `<label>From (UTC)<input type="date" name="from" value="${esc(from)}"/></label>
      <label>To (UTC)<input type="date" name="to" value="${esc(to)}"/></label>
      <input type="hidden" name="tab" value="${esc(tab)}"/>`;

  const styles = `
    :root { color-scheme: light dark; }
    html, body { height: 100%; }
    body {
      font: 14px/1.4 system-ui, sans-serif;
      margin: 0;
      padding: 1rem;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .stats-chrome { flex: 0 0 auto; }
    .stats-table-wrap { flex: 1; min-height: 0; overflow: auto; }
    h1 { font-size: 1.15rem; margin: 0; }
    h1 .tip-trigger { font: inherit; font-size: inherit; font-weight: inherit; }
    .stats-head {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      width: 100%;
      flex: 1 0 100%;
      margin: 0 0 0.35rem;
    }
    .stats-actions { display: flex; align-items: center; gap: 0.65rem; margin-left: auto; }
    .stats-tabs {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      flex: 1 0 100%;
      margin: 0 0 0.5rem;
    }
    .stats-tabs a {
      color: inherit;
      text-decoration: none;
      font-weight: 600;
      padding: 0.15rem 0;
      border-bottom: 2px solid transparent;
    }
    .stats-tabs a[aria-current="page"] {
      border-bottom-color: currentColor;
    }
    .stats-tabs-end {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .stats-filter-body {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      align-items: end;
      width: 100%;
    }
    .stats-filter-body-split {
      flex-direction: column;
      flex-wrap: nowrap;
      align-items: stretch;
      gap: 0.55rem;
    }
    .stats-filter-range,
    .stats-filter-entries {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      align-items: end;
      width: 100%;
    }
    .stats-filter-entries {
      padding: 0.45rem 0.6rem 0.2rem;
      border-radius: 0.35rem;
      background: color-mix(in srgb, currentColor 8%, Canvas);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    }
    form.filters-collapsed .stats-filter-entries { display: none; }
    form { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: end; margin-bottom: 0.65rem; }
    label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 12px; }
    label.check { flex-direction: row; align-items: center; gap: 0.35rem; padding-bottom: 0.15rem; }
    .stats-filter-end {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding-bottom: 0.15rem;
    }
    .stats-chrome button[data-export-csv],
    .stats-chrome button[data-clear-filters],
    .stats-chrome button[data-clear-calendar],
    .stats-chrome button[data-toggle-filters] {
      font: inherit;
      font-weight: 500;
      color: inherit;
      cursor: pointer;
      padding: 0.35rem 0.75rem;
      border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
      border-radius: 0.3rem;
      background: color-mix(in srgb, currentColor 14%, Canvas);
    }
    .stats-chrome button[data-toggle-filters] {
      padding: 0.2rem 0.55rem;
      line-height: 1;
      font-size: 1rem;
    }
    .stats-chrome button[data-export-csv]:hover,
    .stats-chrome button[data-clear-filters]:hover,
    .stats-chrome button[data-clear-calendar]:hover,
    .stats-chrome button[data-toggle-filters]:hover {
      background: color-mix(in srgb, currentColor 22%, Canvas);
    }
    .stats-chrome button[data-export-csv]:active,
    .stats-chrome button[data-clear-filters]:active,
    .stats-chrome button[data-clear-calendar]:active,
    .stats-chrome button[data-toggle-filters]:active {
      background: color-mix(in srgb, currentColor 28%, Canvas);
    }
    input[type="text"], input[type="date"], select { font: inherit; min-width: 7rem; }
    .country-filter,
    .language-filter {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      font-size: 12px;
    }
    .country-filter > summary,
    .language-filter > summary {
      list-style: none;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }
    .country-filter > summary::-webkit-details-marker,
    .country-filter > summary::marker,
    .language-filter > summary::-webkit-details-marker,
    .language-filter > summary::marker { display: none; content: none; }
    .country-filter [data-country-summary],
    .language-filter [data-language-summary] {
      font: inherit;
      font-size: 14px;
      min-width: 7rem;
      max-width: 16rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 0.15rem 0.4rem;
      border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
      border-radius: 0.2rem;
      background: Canvas;
    }
    .country-filter-list,
    .language-filter-list {
      position: absolute;
      left: 0;
      top: 100%;
      z-index: 12;
      min-width: 14rem;
      max-height: 18rem;
      display: flex;
      flex-direction: column;
      margin-top: 0.15rem;
      padding: 0.4rem 0.5rem 0.45rem;
      background: Canvas;
      color: CanvasText;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      box-shadow: 0 4px 16px color-mix(in srgb, currentColor 18%, transparent);
    }
    .country-filter [data-country-search],
    .language-filter [data-language-search] {
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
      font-size: 13px;
    }
    .country-filter-actions,
    .language-filter-actions {
      display: flex;
      gap: 0.35rem;
      margin: 0.35rem 0;
    }
    .country-filter-actions button,
    .language-filter-actions button {
      font: inherit;
      font-size: 12px;
      padding: 0.15rem 0.4rem;
      color: inherit;
      cursor: pointer;
      border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
      border-radius: 0.25rem;
      background: color-mix(in srgb, currentColor 10%, Canvas);
    }
    .country-filter-options,
    .language-filter-options {
      overflow: auto;
      min-height: 0;
      max-height: 11rem;
    }
    .country-filter-list .check,
    .language-filter-list .check { padding-bottom: 0.2rem; white-space: nowrap; }
    .country-filter-options .check[hidden],
    .language-filter-options .check[hidden] { display: none; }
    .country-filter-empty,
    .language-filter-empty {
      display: none;
      margin: 0.35rem 0 0;
      font-size: 12px;
      color: color-mix(in srgb, currentColor 70%, transparent);
    }
    .country-filter-empty.is-on,
    .language-filter-empty.is-on { display: block; }
    input[type="number"] {
      font: inherit;
      box-sizing: border-box;
      width: 4.25em;
      min-width: 0;
      max-width: 4.25em;
      padding: 0.15rem 0.2rem;
    }
    .gt-field { display: flex; align-items: center; gap: 0.2rem; }
    table { border-collapse: separate; border-spacing: 0; width: 100%; }
    #stats-table.stats-games { width: max-content; max-width: 100%; }
    #stats-table.stats-games th,
    #stats-table.stats-games td { white-space: nowrap; }
    #stats-table.group-language th[data-col="languages"],
    #stats-table.group-language td[data-col="languages"] { display: none; }
    th, td { text-align: left; padding: 0.35rem 0.5rem; border-bottom: 1px solid color-mix(in srgb, currentColor 18%, transparent); vertical-align: top; }
    th { font-size: 12px; }
    thead th {
      position: sticky;
      top: 0;
      z-index: 6;
      background: Canvas;
      box-shadow: inset 0 -1px 0 color-mix(in srgb, currentColor 18%, transparent);
    }
    thead tr.total td {
      position: sticky;
      top: var(--stats-legend-h, 2.4rem);
      z-index: 6;
      background: Canvas;
      box-shadow: inset 0 -1px 0 color-mix(in srgb, currentColor 18%, transparent);
    }
    td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
    th button.sort {
      background: none; border: 0; padding: 0; font: inherit; color: inherit;
      cursor: pointer; text-align: inherit; width: 100%;
    }
    th.n button.sort { text-align: right; }
    th[aria-sort="ascending"] button.sort::after { content: " \\25B2"; font-size: 0.7em; }
    th[aria-sort="descending"] button.sort::after { content: " \\25BC"; font-size: 0.7em; }
    .col-label-short { display: none; }
    @media (max-width: 1100px) {
      .col-label-full { display: none; }
      .col-label-short { display: inline; }
      th, td { padding: 0.3rem 0.28rem; }
      td.n, th.n {
        width: 1%;
        white-space: nowrap;
        padding-left: 0.18rem;
        padding-right: 0.22rem;
      }
    }
    tr.total { font-weight: 600; }
    tbody tr:hover, tbody tr:focus-within { position: relative; z-index: 5; }
    .note { color: color-mix(in srgb, currentColor 70%, transparent); font-size: 13px; }
    .tip-cell { position: relative; display: inline-block; }
    .tip-trigger { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: help; text-decoration: underline dotted; text-underline-offset: 0.2em; }
    .tip {
      display: none;
      position: absolute;
      left: 0;
      bottom: calc(100% + 0.25rem);
      z-index: 6;
      max-width: min(24rem, 80vw);
      width: max-content;
      padding: 0.4rem 0.55rem;
      background: Canvas;
      color: CanvasText;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      box-shadow: 0 4px 16px color-mix(in srgb, currentColor 18%, transparent);
      white-space: pre;
      font-size: 12px;
      font-weight: 400;
      pointer-events: none;
    }
    .stats-chrome .tip {
      top: calc(100% + 0.25rem);
      bottom: auto;
      white-space: pre-wrap;
      max-width: min(36rem, 90vw);
      z-index: 8;
    }
    td.n .tip { left: auto; right: 0; }
    .tip-cell.tip-below .tip { top: calc(100% + 0.25rem); bottom: auto; }
    .tip-cell:hover .tip, .tip-cell:focus-within .tip { display: block; }
    a.trend-date {
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
    a.trend-date:hover { text-decoration-thickness: 2px; }
    .stats-subtabs {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      margin: 0 0 0.55rem;
    }
    .stats-subtabs a {
      color: inherit;
      text-decoration: none;
      font-weight: 600;
      font-size: 13px;
      padding: 0.1rem 0;
      border-bottom: 2px solid transparent;
    }
    .stats-subtabs a[aria-current="page"] {
      border-bottom-color: currentColor;
    }
    .stats-chart-wrap {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      box-sizing: border-box;
      padding: 0.25rem 0.25rem 0.5rem;
    }
    .stats-chart-svg {
      width: 100%;
      height: 100%;
      min-height: 16rem;
      display: block;
      touch-action: none;
    }
    .stats-chart-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem 1rem;
      margin: 0 0 0.45rem;
      font-size: 12px;
    }
    .stats-chart-legend span {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    .stats-chart-swatch {
      width: 0.85rem;
      height: 0.28rem;
      border-radius: 1px;
      background: currentColor;
    }
    .stats-chart-tip {
      display: none;
      position: absolute;
      z-index: 6;
      min-width: 9rem;
      max-width: min(18rem, 80vw);
      padding: 0.4rem 0.55rem;
      background: Canvas;
      color: CanvasText;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      box-shadow: 0 4px 16px color-mix(in srgb, currentColor 18%, transparent);
      font-size: 12px;
      white-space: pre;
      pointer-events: none;
    }
    .stats-chart-tip.is-on { display: block; }
    .stats-chart-empty {
      color: color-mix(in srgb, currentColor 70%, transparent);
      font-size: 13px;
      padding: 1rem 0.25rem;
    }
  `;

  if (isTrends) {
    const trendsView = parseTrendsView(opts.params?.get?.('view'));
    const isGraph = trendsView === 'graph';

    const intervalSelect = `<label>Interval<select name="interval">
${TREND_INTERVALS.map(
  (id) => `        <option value="${esc(id)}"${id === interval ? ' selected' : ''}>${esc(id)}</option>`
).join('\n')}
      </select></label>
      <label class="check"><input type="checkbox" name="playedOnly" value="1"${filters.playedOnly ? ' checked' : ''}/> Played only</label>
      <input type="hidden" name="view" value="${esc(trendsView)}"/>`;

    const subtabs = `<nav class="stats-subtabs" aria-label="Trends display">
      <a href="/stats${qsBase({ tab: 'trends', interval, view: 'table' })}"${
        isGraph ? '' : ' aria-current="page"'
      }>Table</a>
      <a href="/stats${qsBase({ tab: 'trends', interval, view: 'graph' })}"${
        isGraph ? ' aria-current="page"' : ''
      }>Graph</a>
    </nav>`;

    const shownTrends = filters.playedOnly
      ? trendRows.filter((r) => (Number(r.games) || 0) > 0)
      : trendRows;

    const headerRow = TREND_COLUMNS.map((col, i) => {
      const cls = col.type === 'num' ? ' class="n"' : '';
      const aria = i === 0 ? ' aria-sort="descending"' : '';
      return `        <th${cls} data-type="${col.type}"${aria}><button type="button" class="sort">${columnHeaderMarkup(col)}</button></th>`;
    }).join('\n');

    const tableRows = [...shownTrends].reverse();
    const bodyRows = tableRows
      .map((r) => {
        const cells = [
          dataCell(TREND_COLUMNS[0], trendDateLink(r, interval, filters), r.key),
          dataCell(TREND_COLUMNS[1], trendCell(r.games), r.games),
          ...STATS_GAME_IDS.map((id, i) =>
            dataCell(TREND_COLUMNS[i + 2], trendCell(r.byGame?.[id] || 0), r.byGame?.[id] || 0)
          ),
        ].join('\n');
        return `<tr>\n${cells}\n</tr>`;
      })
      .join('\n');

    const trendSum = {
      games: 0,
      byGame: Object.fromEntries(STATS_GAME_IDS.map((id) => [id, 0])),
    };
    for (const r of shownTrends) {
      trendSum.games += Number(r.games) || 0;
      for (const id of STATS_GAME_IDS) {
        trendSum.byGame[id] += Number(r.byGame?.[id]) || 0;
      }
    }
    const nBuckets = shownTrends.length;
    const trendTotalRow = nBuckets
      ? `<tr class="total">
${dataCell(TREND_COLUMNS[0], esc(`(${nBuckets} interval${nBuckets === 1 ? '' : 's'})`), '')}
${dataCell(TREND_COLUMNS[1], esc(String(trendSum.games)), trendSum.games, ' data-col="games"')}
${STATS_GAME_IDS.map(
  (id, i) =>
    dataCell(
      TREND_COLUMNS[i + 2],
      esc(String(trendSum.byGame[id] || 0)),
      trendSum.byGame[id] || 0,
      ` data-col="${esc(id)}"`
    )
).join('\n')}
</tr>`
      : '';

    const emptyNote = filters.playedOnly ? 'No games in this range.' : 'No hours in this range.';
    const emptyRow = shownTrends.length
      ? ''
      : `<tr data-empty="1"><td colspan="${TREND_COLUMNS.length}">${esc(emptyNote)}</td></tr>`;

    const chartSeries = [
      { id: 'games', label: 'games', color: TREND_SERIES_COLORS.games },
      ...STATS_GAMES.map((g) => ({
        id: g.id,
        label: g.id,
        color: TREND_SERIES_COLORS[g.id] || '#666',
      })),
    ];
    const chartPayload = {
      labels: shownTrends.map((r) => r.label),
      series: chartSeries.map((s) => ({
        ...s,
        values: shownTrends.map((r) =>
          s.id === 'games' ? Number(r.games) || 0 : Number(r.byGame?.[s.id]) || 0
        ),
      })),
    };

    const legend = chartSeries
      .map(
        (s) =>
          `<span style="color:${esc(s.color)}"><i class="stats-chart-swatch" aria-hidden="true"></i>${esc(
            s.label
          )}</span>`
      )
      .join('');

    const chartBlock = shownTrends.length
      ? `<div class="stats-chart-wrap" id="stats-chart-wrap">
      <div class="stats-chart-legend">${legend}</div>
      <svg class="stats-chart-svg" id="stats-chart" role="img" aria-label="Trends chart"></svg>
      <div class="stats-chart-tip" id="stats-chart-tip" role="tooltip"></div>
    </div>`
      : `<p class="stats-chart-empty">${esc(emptyNote)}</p>`;

    const TRENDS_CSV = `(function () {
  var btn = document.querySelector('[data-export-csv]');
  var form = document.getElementById('stats-filters');
  if (!btn) return;
  var headers = ${JSON.stringify(TREND_COLUMNS.map((c) => c.label))};
  var payload = ${JSON.stringify(chartPayload)};
  function csvEscape(value) {
    var s = String(value == null ? '' : value);
    if (/[",\\n\\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  btn.addEventListener('click', function () {
    var lines = [headers.map(csvEscape).join(',')];
    for (var i = payload.labels.length - 1; i >= 0; i--) {
      var cells = [payload.labels[i]];
      for (var s = 0; s < payload.series.length; s++) {
        cells.push(payload.series[s].values[i] || 0);
      }
      lines.push(cells.map(csvEscape).join(','));
    }
    var fromEl = form && form.querySelector('[name=from]');
    var toEl = form && form.querySelector('[name=to]');
    var from = fromEl && fromEl.value ? fromEl.value : 'all';
    var to = toEl && toEl.value ? toEl.value : 'all';
    var blob = new Blob([lines.join('\\n') + '\\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wordaholic-trends-' + from + '-to-' + to + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
})();`;

    const TRENDS_NAV = `(function () {
  var form = document.getElementById('stats-filters');
  if (!form) return;
  var home = form.querySelector('[name=homeHitsOnly]');
  var off = ${JSON.stringify(HOME_GT_OFF)};
  var gtKeys = ${JSON.stringify(GT_KEYS)};
  var debounceTimer = null;
  var clearBtn = form.querySelector('[data-clear-calendar]');
  var clearTouchAt = 0;
  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
  }
  function compact(s) {
    return fold(s).replace(/[^a-z0-9]+/g, '');
  }
  function smartMatch(hay, query) {
    var q = fold(query).trim();
    if (!q) return true;
    var hayFold = fold(hay);
    var hayComp = compact(hay);
    var tokens = q.split(/\\s+/);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (!tok) continue;
      var tokComp = compact(tok);
      if (hayFold.indexOf(tok) !== -1) continue;
      if (tokComp.length >= 2 && hayComp.indexOf(tokComp) !== -1) continue;
      return false;
    }
    return true;
  }
  function syncDisabled() {
    var on = !!(home && home.checked);
    for (var i = 0; i < off.length; i++) {
      var el = form.querySelector('[name="gt_' + off[i] + '"]');
      if (el) el.disabled = on;
    }
  }
  function countryBoxes() {
    return form.querySelectorAll('.country-filter-options input[name=country]');
  }
  function selectedCountryCodes() {
    var codes = [];
    var boxes = countryBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toUpperCase());
    }
    return codes;
  }
  function setCountrySelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toUpperCase();
      if (code) want[code] = true;
    }
    var boxes = countryBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toUpperCase()];
    }
    updateCountrySummary();
  }
  function updateCountrySummary() {
    var el = form.querySelector('[data-country-summary]');
    if (!el) return;
    var boxes = countryBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select countries';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' countries';
  }
  function countryOptionLabels() {
    return form.querySelectorAll('.country-filter-options label.check');
  }
  function filterCountryList() {
    var input = form.querySelector('[data-country-search]');
    var q = input ? String(input.value || '') : '';
    var labels = countryOptionLabels();
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-country-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-country-empty]');
    if (empty) {
      if (shown) empty.classList.remove('is-on');
      else empty.classList.add('is-on');
    }
  }
  function visibleCountryBoxes() {
    var out = [];
    var labels = countryOptionLabels();
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=country]');
      if (box) out.push(box);
    }
    return out;
  }
  function setVisibleCountries(on) {
    var boxes = visibleCountryBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = !!on;
    updateCountrySummary();
    go();
  }
  function bindCountryFilterDismiss() {
    var details = form.querySelector('.country-filter');
    if (!details) return;
    document.addEventListener('pointerdown', function (e) {
      if (!details.open) return;
      if (details.contains(e.target)) return;
      details.open = false;
    }, true);
  }
  function languageBoxes() {
    return form.querySelectorAll('.language-filter-options input[name=language]');
  }
  function selectedLanguageCodes() {
    var codes = [];
    var boxes = languageBoxes();
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) codes.push(String(boxes[i].value || '').toLowerCase());
    }
    return codes;
  }
  function setLanguageSelection(codes) {
    var want = {};
    for (var i = 0; i < codes.length; i++) {
      var code = String(codes[i] || '').toLowerCase();
      if (code) want[code] = true;
    }
    var boxes = languageBoxes();
    for (var j = 0; j < boxes.length; j++) {
      boxes[j].checked = !!want[String(boxes[j].value || '').toLowerCase()];
    }
    updateLanguageSummary();
  }
  function updateLanguageSummary() {
    var el = form.querySelector('[data-language-summary]');
    if (!el) return;
    var boxes = languageBoxes();
    var names = [];
    for (var i = 0; i < boxes.length; i++) {
      if (!boxes[i].checked) continue;
      var lab = boxes[i].closest ? boxes[i].closest('label') : boxes[i].parentNode;
      names.push(lab ? String(lab.textContent || '').trim() : String(boxes[i].value || ''));
    }
    if (!names.length) el.textContent = 'Select languages';
    else if (names.length === boxes.length) el.textContent = 'All';
    else if (names.length <= 2) el.textContent = names.join(', ');
    else el.textContent = names.length + ' languages';
  }
  function languageOptionLabels() {
    return form.querySelectorAll('.language-filter-options label.check');
  }
  function filterLanguageList() {
    var input = form.querySelector('[data-language-search]');
    var q = input ? String(input.value || '') : '';
    var labels = languageOptionLabels();
    var shown = 0;
    for (var i = 0; i < labels.length; i++) {
      var hay = labels[i].getAttribute('data-language-hay') || labels[i].textContent || '';
      var ok = smartMatch(hay, q);
      labels[i].hidden = !ok;
      if (ok) shown += 1;
    }
    var empty = form.querySelector('[data-language-empty]');
    if (empty) {
      if (shown) empty.classList.remove('is-on');
      else empty.classList.add('is-on');
    }
  }
  function visibleLanguageBoxes() {
    var out = [];
    var labels = languageOptionLabels();
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].hidden) continue;
      var box = labels[i].querySelector('input[name=language]');
      if (box) out.push(box);
    }
    return out;
  }
  function setVisibleLanguages(on) {
    var boxes = visibleLanguageBoxes();
    for (var i = 0; i < boxes.length; i++) boxes[i].checked = !!on;
    updateLanguageSummary();
    go();
  }
  function bindLanguageFilterDismiss() {
    var details = form.querySelector('.language-filter');
    if (!details) return;
    document.addEventListener('pointerdown', function (e) {
      if (!details.open) return;
      if (details.contains(e.target)) return;
      details.open = false;
    }, true);
  }
  function navParams() {
    var params = new URLSearchParams();
    params.set('tab', 'trends');
    var fromEl = form.querySelector('[name=from]');
    var toEl = form.querySelector('[name=to]');
    var intervalEl = form.querySelector('[name=interval]');
    var viewEl = form.querySelector('[name=view]');
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    if (fromEl && fromEl.value) params.set('from', fromEl.value);
    if (toEl && toEl.value) params.set('to', toEl.value);
    if (intervalEl && intervalEl.value) params.set('interval', intervalEl.value);
    if (viewEl && viewEl.value) params.set('view', viewEl.value);
    var countries = selectedCountryCodes();
    var languages = selectedLanguageCodes();
    if (countries.length) params.set('country', countries.join(','));
    if (languages.length) params.set('language', languages.join(','));
    if (placeEl && placeEl.value) params.set('place', placeEl.value);
    if (ispEl && ispEl.value) params.set('isp', ispEl.value);
    var tipNow = new URL(location.href).searchParams.get('tip');
    if (tipNow === 'country' || tipNow === 'network') params.set('tip', tipNow);
    for (var i = 0; i < gtKeys.length; i++) {
      var el = form.querySelector('[name="gt_' + gtKeys[i] + '"]');
      if (!el || el.disabled) continue;
      var raw = String(el.value || '').trim();
      if (raw) params.set('gt_' + gtKeys[i], raw);
    }
    if (home && home.checked) params.set('homeHitsOnly', '1');
    var played = form.querySelector('[name=playedOnly]');
    if (played && played.checked) params.set('playedOnly', '1');
    return params;
  }
  function go() {
    syncDisabled();
    location.href = '/stats?' + navParams().toString();
  }
  function syncTabHrefs(params) {
    var links = document.querySelectorAll('.stats-tabs > a');
    if (!links.length) return;
    var tot = new URLSearchParams(params);
    tot.set('tab', 'totals');
    tot.delete('interval');
    tot.delete('view');
    if (links[0]) links[0].setAttribute('href', '/stats?' + tot.toString());
    var tr = new URLSearchParams(params);
    tr.set('tab', 'trends');
    tr.delete('group');
    if (!tr.get('interval')) tr.set('interval', 'days');
    if (links[1]) links[1].setAttribute('href', '/stats?' + tr.toString());
    var gm = new URLSearchParams(params);
    gm.set('tab', 'games');
    gm.delete('interval');
    gm.delete('view');
    gm.delete('group');
    if (links[2]) links[2].setAttribute('href', '/stats?' + gm.toString());
  }
  function clearCalendar(e) {
    e.preventDefault();
    e.stopPropagation();
    var url = new URL(location.href);
    url.searchParams.delete('from');
    url.searchParams.delete('to');
    var next = url.pathname + url.search;
    if (next === location.pathname + location.search) {
      var fromEl = form.querySelector('[name=from]');
      var toEl = form.querySelector('[name=to]');
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
      return;
    }
    location.href = next;
  }
  function clearFilters(e) {
    e.preventDefault();
    var placeEl = form.querySelector('[name=place]');
    var ispEl = form.querySelector('[name=isp]');
    setCountrySelection([]);
    setLanguageSelection([]);
    var searchEl = form.querySelector('[data-country-search]');
    if (searchEl) searchEl.value = '';
    filterCountryList();
    var langSearchEl = form.querySelector('[data-language-search]');
    if (langSearchEl) langSearchEl.value = '';
    filterLanguageList();
    if (placeEl) placeEl.value = '';
    if (ispEl) ispEl.value = '';
    if (home) home.checked = false;
    for (var i = 0; i < gtKeys.length; i++) {
      var el = form.querySelector('[name="gt_' + gtKeys[i] + '"]');
      if (!el) continue;
      el.value = gtKeys[i] === 'languages' || gtKeys[i] === 'games' ? '0' : '';
    }
    go();
  }
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.getAttribute && (t.getAttribute('data-country-search') != null || t.getAttribute('data-language-search') != null)) return;
    var name = t && t.name;
    if (!name) return;
    go();
  });
  form.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-country-search') != null) {
      filterCountryList();
      return;
    }
    if (t && t.getAttribute && t.getAttribute('data-language-search') != null) {
      filterLanguageList();
      return;
    }
    var name = t && t.name;
    if (name === 'place' || name === 'isp') {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(go, 80);
      return;
    }
    if (name === 'from' || name === 'to') go();
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    go();
  });
  if (clearBtn) {
    clearBtn.addEventListener('click', function (e) {
      if (Date.now() - clearTouchAt < 500) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      clearCalendar(e);
    });
    clearBtn.addEventListener('touchend', function (e) {
      clearTouchAt = Date.now();
      clearCalendar(e);
    }, { passive: false });
  }
  var clearFiltersBtn = form.querySelector('[data-clear-filters]');
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener('click', clearFilters);
  }
  var countryAll = form.querySelector('[data-country-all]');
  var countryNone = form.querySelector('[data-country-none]');
  if (countryAll) {
    countryAll.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleCountries(true);
    });
  }
  if (countryNone) {
    countryNone.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleCountries(false);
    });
  }
  var languageAll = form.querySelector('[data-language-all]');
  var languageNone = form.querySelector('[data-language-none]');
  if (languageAll) {
    languageAll.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleLanguages(true);
    });
  }
  if (languageNone) {
    languageNone.addEventListener('click', function (e) {
      e.preventDefault();
      setVisibleLanguages(false);
    });
  }
  syncDisabled();
  bindCountryFilterDismiss();
  bindLanguageFilterDismiss();
  updateCountrySummary();
  updateLanguageSummary();
  var tabsNav = document.querySelector('.stats-tabs');
  if (tabsNav) {
    tabsNav.addEventListener('pointerdown', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a || !tabsNav.contains(a)) return;
      syncTabHrefs(navParams());
    }, true);
  }
  syncTabHrefs(navParams());
})();`;

    const TRENDS_CHART = `(function () {
  var wrap = document.getElementById('stats-chart-wrap');
  var svg = document.getElementById('stats-chart');
  var tip = document.getElementById('stats-chart-tip');
  if (!wrap || !svg || !tip) return;
  var data = ${JSON.stringify(chartPayload)};
  if (!data.labels.length) return;

  var pad = { t: 12, r: 16, b: 44, l: 44 };
  var guide = null;
  var points = [];

  function maxValue() {
    var m = 0;
    for (var s = 0; s < data.series.length; s++) {
      for (var i = 0; i < data.series[s].values.length; i++) {
        var v = data.series[s].values[i] || 0;
        if (v > m) m = v;
      }
    }
    return m || 1;
  }

  function niceMax(v) {
    if (v <= 1) return 1;
    var exp = Math.pow(10, Math.floor(Math.log10(v)));
    var n = Math.ceil(v / exp);
    if (n <= 2) return 2 * exp;
    if (n <= 5) return 5 * exp;
    return 10 * exp;
  }

  function svgEl(name, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  function draw() {
    var rect = wrap.getBoundingClientRect();
    var legendH = (wrap.querySelector('.stats-chart-legend') || {}).offsetHeight || 0;
    var W = Math.max(320, Math.floor(rect.width));
    var H = Math.max(260, Math.floor(rect.height - legendH - 8));
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    points = [];

    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;
    var n = data.labels.length;
    var yMax = niceMax(maxValue());
    var xAt = function (i) {
      return n === 1 ? pad.l + plotW / 2 : pad.l + (plotW * i) / (n - 1);
    };
    var yAt = function (v) {
      return pad.t + plotH * (1 - v / yMax);
    };

    svg.appendChild(
      svgEl('rect', {
        x: pad.l,
        y: pad.t,
        width: plotW,
        height: plotH,
        fill: 'none',
        stroke: 'color-mix(in srgb, currentColor 22%, transparent)',
      })
    );

    for (var tick = 0; tick <= 4; tick++) {
      var yv = (yMax * tick) / 4;
      var y = yAt(yv);
      svg.appendChild(
        svgEl('line', {
          x1: pad.l,
          y1: y,
          x2: pad.l + plotW,
          y2: y,
          stroke: 'color-mix(in srgb, currentColor 12%, transparent)',
          'stroke-width': '1',
        })
      );
      var yl = svgEl('text', {
        x: pad.l - 6,
        y: y + 3,
        'text-anchor': 'end',
        fill: 'currentColor',
        'font-size': '11',
      });
      yl.textContent = String(Math.round(yv));
      svg.appendChild(yl);
    }

    var labelStep = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(plotW / 72))));
    for (var i = 0; i < n; i++) {
      if (i % labelStep !== 0 && i !== n - 1) continue;
      var xl = svgEl('text', {
        x: xAt(i),
        y: H - 12,
        'text-anchor': 'middle',
        fill: 'currentColor',
        'font-size': '10',
      });
      xl.textContent = data.labels[i];
      svg.appendChild(xl);
    }

    guide = svgEl('line', {
      x1: 0,
      y1: pad.t,
      x2: 0,
      y2: pad.t + plotH,
      stroke: 'color-mix(in srgb, currentColor 35%, transparent)',
      'stroke-width': '1',
      'stroke-dasharray': '3 3',
      visibility: 'hidden',
    });
    svg.appendChild(guide);

    for (var s = 0; s < data.series.length; s++) {
      var series = data.series[s];
      var d = [];
      for (var j = 0; j < n; j++) {
        var x = xAt(j);
        var y2 = yAt(series.values[j] || 0);
        d.push((j ? 'L' : 'M') + x.toFixed(1) + ' ' + y2.toFixed(1));
        points.push({ i: j, s: s, x: x, y: y2, color: series.color });
      }
      svg.appendChild(
        svgEl('path', {
          d: d.join(' '),
          fill: 'none',
          stroke: series.color,
          'stroke-width': '2',
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        })
      );
    }

    for (var p = 0; p < points.length; p++) {
      var pt = points[p];
      svg.appendChild(
        svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: 3.2,
          fill: pt.color,
          stroke: 'Canvas',
          'stroke-width': '1',
          'data-i': String(pt.i),
        })
      );
    }

    var hit = svgEl('rect', {
      x: pad.l,
      y: pad.t,
      width: plotW,
      height: plotH,
      fill: 'transparent',
    });
    svg.appendChild(hit);

    function nearestIndex(clientX) {
      var bounds = svg.getBoundingClientRect();
      var scaleX = W / Math.max(1, bounds.width);
      var x = (clientX - bounds.left) * scaleX;
      var best = 0;
      var bestDist = Infinity;
      for (var k = 0; k < n; k++) {
        var dx = Math.abs(xAt(k) - x);
        if (dx < bestDist) {
          bestDist = dx;
          best = k;
        }
      }
      return best;
    }

    function showTip(index, clientX, clientY) {
      var lines = [data.labels[index]];
      for (var s = 0; s < data.series.length; s++) {
        lines.push(data.series[s].label + ': ' + (data.series[s].values[index] || 0));
      }
      tip.textContent = lines.join('\\n');
      tip.classList.add('is-on');
      guide.setAttribute('x1', String(xAt(index)));
      guide.setAttribute('x2', String(xAt(index)));
      guide.setAttribute('visibility', 'visible');
      var wrapBox = wrap.getBoundingClientRect();
      var left = clientX - wrapBox.left + 12;
      var top = clientY - wrapBox.top + 12;
      tip.style.left = '0px';
      tip.style.top = '0px';
      var tipW = tip.offsetWidth;
      var tipH = tip.offsetHeight;
      if (left + tipW > wrapBox.width - 4) left = clientX - wrapBox.left - tipW - 12;
      if (top + tipH > wrapBox.height - 4) top = clientY - wrapBox.top - tipH - 12;
      tip.style.left = Math.max(4, left) + 'px';
      tip.style.top = Math.max(4, top) + 'px';
    }

    function hideTip() {
      tip.classList.remove('is-on');
      guide.setAttribute('visibility', 'hidden');
    }

    hit.addEventListener('pointermove', function (e) {
      showTip(nearestIndex(e.clientX), e.clientX, e.clientY);
    });
    hit.addEventListener('pointerleave', hideTip);
  }

  draw();
  window.addEventListener('resize', function () {
    window.clearTimeout(window.__statsChartResize);
    window.__statsChartResize = window.setTimeout(draw, 80);
  });
})();`;

    const mainPane = isGraph
      ? chartBlock
      : `<div class="stats-table-wrap">
  <table id="stats-table">
    <thead>
      <tr>
${headerRow}
      </tr>
      ${trendTotalRow}
    </thead>
    <tbody>
${bodyRows}
${emptyRow}
    </tbody>
  </table>
  </div>`;

    const scripts = isGraph
      ? `<script>${COLLAPSE_SCRIPT}</script>
  <script>${TRENDS_NAV}</script>
  <script>${TRENDS_CSV}</script>
  <script>${TRENDS_CHART}</script>`
      : `<script>${SORT_SCRIPT}</script>
  <script>${COLLAPSE_SCRIPT}</script>
  <script>${TIP_SCRIPT}</script>
  <script>${TRENDS_NAV}</script>
  <script>${TRENDS_CSV}</script>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Wordaholic stats — Trends</title>
  <link rel="icon" href="/brand/wordaholic-stats.svg" type="image/svg+xml"/>
  <style>${styles}</style>
</head>
<body>
  <div class="stats-chrome">
    <form id="stats-filters" method="get" action="/stats">
      <div class="stats-head">
        <h1>${tipCell('Stats', STATS_HELP, 'stats-help')}</h1>
        <div class="stats-actions">
          <button type="button" data-export-csv>Export CSV</button>
        </div>
      </div>
      ${tabs}
      ${subtabs}
      <div id="stats-filter-body" class="stats-filter-body stats-filter-body-split">
        <div class="stats-filter-range">
          ${sharedDates}
          <button type="button" data-clear-calendar>Clear Calendar</button>
          ${intervalSelect}
        </div>
        ${filterEntries}
      </div>
    </form>
    ${notice}
  </div>
  ${mainPane}
  ${scripts}
</body>
</html>
`;
  }

  if (isGames) {
    const matrix = gamesMatrixFor(allRows, filters);
    const gameCols = [
      /** @type {StatsColumn} */ ({ key: 'game', label: 'game', type: 'text' }),
      ...matrix.columns.map((col) => /** @type {StatsColumn} */ ({ key: col.code, label: col.label, type: 'num' })),
    ];
    const headerRow = gameCols
      .map((col) => {
        const cls = col.type === 'num' ? ' class="n"' : '';
        return `        <th${cls} data-type="${col.type}" data-col="${esc(col.key)}"><button type="button" class="sort">${esc(col.label)}</button></th>`;
      })
      .join('\n');
    const bodyRows = matrix.rows
      .map((row, i) => {
        const cells = [
          dataCell(gameCols[0], esc(row.label), row.label),
          ...matrix.columns.map((col, j) => {
            const cell = row.byLang[col.code];
            const count = cell?.count || 0;
            const tipLines = gameTipLines(cell, parseGameTip(opts.params?.get?.('tip')));
            const inner = count ? tipCell(String(count), tipLines.join('\n'), `g-${i}-${col.code}`) : '';
            return dataCell(gameCols[j + 1], inner, count);
          }),
        ].join('\n');
        return `<tr>\n${cells}\n</tr>`;
      })
      .join('\n');
    const nRows = matrix.rows.length;
    const totalRow = nRows
      ? `<tr class="total">
${dataCell(gameCols[0], esc(`(${nRows} configuration${nRows === 1 ? '' : 's'})`), '')}
${matrix.columns
  .map((col, j) => dataCell(gameCols[j + 1], esc(String(matrix.totals[col.code] || 0)), matrix.totals[col.code] || 0))
  .join('\n')}
</tr>`
      : '';
    const emptyRow = nRows
      ? ''
      : `<tr data-empty="1"><td colspan="${gameCols.length}">No games in this range.</td></tr>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Wordaholic stats — Games</title>
  <link rel="icon" href="/brand/wordaholic-stats.svg" type="image/svg+xml"/>
  <style>${styles}</style>
</head>
<body>
  <div class="stats-chrome">
    <form id="stats-filters" method="get" action="/stats">
      <div class="stats-head">
        <h1>${tipCell('Stats', STATS_HELP, 'stats-help')}</h1>
        <div class="stats-actions">
          <button type="button" data-export-csv>Export CSV</button>
        </div>
      </div>
      ${tabs}
      <div id="stats-filter-body" class="stats-filter-body stats-filter-body-split">
        <div class="stats-filter-range">
          ${sharedDates}
          <button type="button" data-clear-calendar>Clear Calendar</button>
          <label>Tooltip<select name="tip" aria-label="Tooltip">
            <option value="country"${parseGameTip(opts.params?.get?.('tip')) === 'country' ? ' selected' : ''}>Country</option>
            <option value="city"${parseGameTip(opts.params?.get?.('tip')) === 'city' ? ' selected' : ''}>City</option>
            <option value="network"${parseGameTip(opts.params?.get?.('tip')) === 'network' ? ' selected' : ''}>Network</option>
          </select></label>
        </div>
        ${browseFilters}
      </div>
    </form>
    ${notice}
  </div>
  <div class="stats-table-wrap">
  <table id="stats-table" class="stats-games">
    <thead>
      <tr>
${headerRow}
      </tr>
      ${totalRow}
    </thead>
    <tbody>
${bodyRows}
${emptyRow}
    </tbody>
  </table>
  </div>
  <script>${gamesClientScript(gamesNetworkPayload(allRows))}</script>
  <script>${COLLAPSE_SCRIPT}</script>
  <script>${TIP_SCRIPT}</script>
</body>
</html>
`;
  }

  const jump = { filters, from, to, interval };
  const columns = totalsColumns(group);
  const groupedRaw = group === 'network' ? [] : groupStatsRows(filtered, group);
  const grouped =
    group === 'language'
      ? groupedRaw
          .filter((r) => !filters.languages.length || filters.languages.includes(String(r.key || '').toLowerCase()))
          .map((r) => ({ ...r, label: languageDisplayName(r.key) }))
          .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }))
      : groupedRaw;
  const networkRows = allRows
    .map((r, i) => {
      const match = rowMatchesFilters(r, filters);
      const hide = group !== 'network' || !match;
      const view = sliceRowPlays(r, filters.languages);
      const cells = COLUMNS.map((col) => dataCell(col, columnDisplay(col, view, i, jump), columnSortValue(col, view))).join(
        '\n'
      );
      return `<tr ${rowDataAttrs(r)}${hide ? ' hidden' : ''}>\n${cells}\n</tr>`;
    })
    .join('\n');
  const groupedRows = grouped
    .map((r, i) => {
      const cells = columns
        .map((col) => dataCell(col, groupedColumnDisplay(col, r, i, group, jump), groupedColumnSortValue(col, r)))
        .join('\n');
      const attrs = [
        `data-grouped="1"`,
        `data-country="${esc(r.country)}"`,
        `data-city="${esc(r.city)}"`,
        `data-networks="${esc(r.networks)}"`,
        `data-langs="${esc((r.languageCodes || []).join(' '))}"`,
        `data-languages="${esc(r.languages)}"`,
        `data-games="${esc(r.games)}"`,
        `data-homehits="${esc(r.homeHits)}"`,
        `data-addrs="${esc(r.addrs)}"`,
        ...STATS_GAMES.map((g) => `data-game-${esc(g.id)}="${esc(r.byGame?.[g.id] ?? 0)}"`),
      ].join(' ');
      return `<tr ${attrs}>\n${cells}\n</tr>`;
    })
    .join('\n');
  const displayCount = group === 'network' ? filtered.length : grouped.length;
  const emptyHidden = displayCount ? ' hidden' : '';
  const emptyRow = `<tr data-empty="1"${emptyHidden}><td colspan="${columns.length}">No rows in this range.</td></tr>`;
  const bodyRows = [networkRows, groupedRows].filter(Boolean).join('\n');

  const totalRow = allRows.length
    ? `<tr class="total">
${columns
  .map((col) =>
    dataCell(
      col,
      totalDisplay(col, totals, filtered.length, group, grouped.length),
      ''
    )
  )
  .join('\n')}
</tr>`
    : '';

  const headerRow = columns.map((col, i) => {
    const cls = col.type === 'num' ? ' class="n"' : '';
    const aria = i === 0 ? ' aria-sort="ascending"' : '';
    return `        <th${cls} data-type="${col.type}" data-col="${esc(col.key)}"${aria}><button type="button" class="sort">${columnHeaderMarkup(col)}</button></th>`;
  }).join('\n');

  const groupSelect = `<label>Group<select name="group">
${GROUP_OPTIONS.map(
  (opt) =>
    `        <option value="${esc(opt.id)}"${opt.id === group ? ' selected' : ''}>${esc(opt.label)}</option>`
).join('\n')}
      </select></label>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Wordaholic stats — Totals</title>
  <link rel="icon" href="/brand/wordaholic-stats.svg" type="image/svg+xml"/>
  <style>${styles}</style>
</head>
<body>
  <div class="stats-chrome">
    <form id="stats-filters" method="get" action="/stats">
      <div class="stats-head">
        <h1>${tipCell('Stats', STATS_HELP, 'stats-help')}</h1>
        <div class="stats-actions">
          <button type="button" data-export-csv>Export CSV</button>
        </div>
      </div>
      ${tabs}
      <div id="stats-filter-body" class="stats-filter-body stats-filter-body-split">
        <div class="stats-filter-range">
          ${sharedDates}
          <button type="button" data-clear-calendar>Clear Calendar</button>
          ${groupSelect}
        </div>
        ${filterEntries}
      </div>
    </form>
    ${notice}
  </div>
  <div class="stats-table-wrap">
  <table id="stats-table"${group === 'language' ? ' class="group-language"' : ''}>
    <thead>
      <tr>
${headerRow}
      </tr>
      ${totalRow || ''}
    </thead>
    <tbody>
${bodyRows}
${emptyRow}
    </tbody>
  </table>
  </div>
  <script>${SORT_SCRIPT}</script>
  <script>${COLLAPSE_SCRIPT}</script>
  <script>${TIP_SCRIPT}</script>
  <script>${FILTER_SCRIPT}</script>
  <script>${CSV_SCRIPT}</script>
</body>
</html>
`;
}
