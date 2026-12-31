import { getGame } from '../games-contract.js';

/**
 * Help label for a registered game, e.g. "How to play Hydra".
 * @param {string} gameId
 * @returns {string}
 */
export function howToPlayLabel(gameId) {
  const name = getGame(gameId)?.name;
  return name ? `How to play ${name}` : '';
}
