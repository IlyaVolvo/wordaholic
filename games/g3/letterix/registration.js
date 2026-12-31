import { registerGame } from '../../../app/games-contract.js';

registerGame({
  id: 'letterix',
  name: 'Lettrix',
  storageSchema: 1,
  languages: ['en', 'ru', 'he', 'hy'],
  async initialize() {},
  start() {},
  saveState() { return null; },
  restoreState() {},
  getStatistics() { return null; },
});
