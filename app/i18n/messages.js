/**
 * Resolve language.json messages for a game.
 * Game-specific keys overlay `global.messages`.
 */
import { languageGame, languageGlobal } from './language-config.js';

/**
 * @param {unknown} config
 * @param {string} gameId
 * @returns {Record<string, unknown>}
 */
export function languageMessages(config, gameId) {
  const global = languageGlobal(config).messages;
  const game = languageGame(config, gameId).messages;
  const globalMessages = global && typeof global === 'object' ? global : {};
  const gameMessages = game && typeof game === 'object' ? game : {};
  return { ...globalMessages, ...gameMessages };
}

/**
 * @param {Record<string, unknown> | null | undefined} messages
 * @param {string} key
 * @param {string} [fallback]
 * @returns {string}
 */
export function localizedMessage(messages, key, fallback = '') {
  const value = messages?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
