import { registerGame } from '../../../app/games-contract.js';

registerGame({
  id: 'polyhydra',
  name: 'Hydra',
  storageSchema: 1,
  async initialize() {},
  start() {},
  saveState() { return null; },
  restoreState() {},
  getStatistics() { return null; },
});
