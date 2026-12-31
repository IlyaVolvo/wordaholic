/**
 * Build shell /data/languages.json from each word-data language.json and game word trees.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameGroup } from '../app/games-contract.js';
import { LOCALE_PATHS, languageDirForCode } from '../app/shell/locales.js';
import { languageGames, languageGlobal, polyhydraLengths, polywordlotLengths } from '../app/i18n/language-config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/** games/<group>/data/languages for the group that owns this game's word sets. */
function languagesDir(gameId) {
  return path.join(ROOT, 'games', gameGroup(gameId), 'data/languages');
}

function polyLengths(dictRoot, language) {
  const dir = path.join(dictRoot, language);
  if (!fs.existsSync(dir)) return [];
  const lengths = [];
  for (let len = 3; len <= 10; len++) {
    if (fs.existsSync(path.join(dir, `answers-${len}.txt`))) lengths.push(len);
  }
  return lengths;
}

/** Declared game lengths that also have answer files. */
function playableLengths(dictRoot, language, declared) {
  if (!Array.isArray(declared) || !declared.length) return [];
  const available = new Set(polyLengths(dictRoot, language));
  return declared.filter((len) => available.has(len));
}

function hasCorpus(gameId, language) {
  const corpusPath = path.join(languagesDir(gameId), language, 'corpus.txt');
  return fs.existsSync(corpusPath) && fs.statSync(corpusPath).size > 0;
}

function readLanguageMeta(language) {
  const langJsonPath = path.join(ROOT, 'word-data', language, 'language.json');
  if (!fs.existsSync(langJsonPath)) return null;
  return JSON.parse(fs.readFileSync(langJsonPath, 'utf8'));
}

export function buildLanguagesCatalog() {
  const pwDict = languagesDir('polywordlot');
  /** @type {any[]} */
  const catalog = [];

  for (const { language } of Object.values(LOCALE_PATHS)) {
    const file = readLanguageMeta(language);
    const meta = languageGlobal(file);
    if (!meta?.code) continue;
    const declared = languageGames(file);
    const wordlotLengths = playableLengths(pwDict, language, polywordlotLengths(file));
    const hydraLengths = playableLengths(pwDict, language, polyhydraLengths(file));
    const games = [];
    if (wordlotLengths.length && declared.includes('polywordlot')) games.push('polywordlot');
    if (hydraLengths.length && declared.includes('polyhydra')) games.push('polyhydra');
    const letterixDir = hasCorpus('letterix', language) ? language : '';
    if (letterixDir && declared.includes('letterix')) games.push('letterix');
    const transwordDir = hasCorpus('transword', language) ? language : '';
    if (transwordDir && declared.includes('transword')) games.push('transword');
    if (!games.length) continue;
    const wordDir = languageDirForCode(meta.code) || language;
    catalog.push({
      code: meta.code,
      menu: meta.menu || language,
      flag: meta.flag || '',
      lat: Number(meta.lat) || 0,
      lon: Number(meta.lon) || 0,
      games,
      polywordlotLengths: wordlotLengths,
      polyhydraLengths: hydraLengths,
      polyDir: language,
      ...(letterixDir && games.includes('letterix') ? { letterixDir } : {}),
      ...(transwordDir && games.includes('transword') ? { transwordDir } : {}),
      wordDir,
    });
  }

  return catalog;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const catalog = buildLanguagesCatalog();
  console.log(JSON.stringify(catalog, null, 2));
}
