/**
 * Resolve language.json `messages` for a game.
 * Game-specific keys overlay `messages.global`.
 *
 * @param {unknown} config
 * @param {string} gameId
 * @returns {Record<string, unknown>}
 */
export function languageMessages(config, gameId) {
  const root = config && typeof config === 'object' ? config : {};
  const messages = root.messages && typeof root.messages === 'object' ? root.messages : {};
  const global = messages.global && typeof messages.global === 'object' ? messages.global : {};
  const game =
    gameId && messages[gameId] && typeof messages[gameId] === 'object' ? messages[gameId] : {};
  return { ...global, ...game };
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
