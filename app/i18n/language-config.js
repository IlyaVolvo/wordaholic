/**
 * Read the nested language.json shape: `global` plus one section per game.
 * A language supports a game when that game section is present.
 */
import { GAME_GROUPS } from '../games-layout.js';

const GAME_IDS = Object.values(GAME_GROUPS).flat();

/**
 * @param {unknown} config
 * @returns {Record<string, any>}
 */
export function languageGlobal(config) {
  const root = config && typeof config === 'object' ? config : {};
  return root.global && typeof root.global === 'object' ? root.global : {};
}

/**
 * @param {unknown} config
 * @returns {string[]}
 */
export function languageGames(config) {
  const root = config && typeof config === 'object' ? config : {};
  return GAME_IDS.filter((id) => root[id] && typeof root[id] === 'object');
}

/**
 * @param {unknown} config
 * @param {string} gameId
 * @returns {Record<string, any>}
 */
export function languageGame(config, gameId) {
  const root = config && typeof config === 'object' ? config : {};
  const section = gameId && root[gameId];
  return section && typeof section === 'object' ? section : {};
}

/**
 * @param {unknown} config
 * @param {string} gameId
 * @returns {number[] | null}
 */
export function gameLengths(config, gameId) {
  const lengths = languageGame(config, gameId).lengths;
  return Array.isArray(lengths) ? lengths : null;
}

/**
 * @param {unknown} config
 * @returns {number[] | null}
 */
export function polywordlotLengths(config) {
  return gameLengths(config, 'polywordlot');
}

/**
 * @param {unknown} config
 * @returns {number[] | null}
 */
export function polyhydraLengths(config) {
  return gameLengths(config, 'polyhydra');
}
