/**
 * IPC handlers for the world economy panel and building estimates (M1.10, D-146, D-148). `src/economyPanel.js` checks
 * every request against the systems the player has explored. Read only.
 */
const { createLogger } = require('../logger');
const { getEconomyOverview, getWorldEconomy, compareGood, estimateBuilding } = require('../economyPanel');

/**
 * Register the economy handlers. Each answers `{ success: true, ... }`, or `{ success: false, reason }` with a message
 * for the player.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerEconomyHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerEconomyHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('EconomyHandlers');

  /**
   * Answer a request from the active game.
   * @param {string} channel - Channel name, for the log.
   * @param {Function} work - `(game) => Object|null`; null means the request can't be answered.
   * @returns {Object} The reply.
   * @example
   * answer('get-good-economy', game => compareGood(game, 'bread'));
   */
  function answer(channel, work) {
    const game = getCurrentGame();
    if (!game) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      const result = work(game);
      if (result) return { success: true, ...result };
    } catch (error) {
      logger.error(`${channel} failed:`, error);
    }
    return { success: false, reason: getMessageText('economy.unavailable', {}, 'Those figures are not available.') };
  }

  // IPC: The worlds in explored systems and the goods, for the panel's pickers.
  ipcMain.handle('get-economy-overview', () => answer('get-economy-overview', getEconomyOverview));

  // IPC: One explored world's market, and what could earn there.
  ipcMain.handle('get-world-economy', (event, { worldId } = {}) =>
    answer('get-world-economy', game => getWorldEconomy(game, worldId)));

  // IPC: One good across the explored worlds.
  ipcMain.handle('get-good-economy', (event, { goodName } = {}) =>
    answer('get-good-economy', game => compareGood(game, goodName)));

  // IPC: What a new building, or a switch, would change in a world's net a day.
  ipcMain.handle('get-building-estimate', (event, request) =>
    answer('get-building-estimate', game => estimateBuilding(game, request || {})));
}

module.exports = { registerEconomyHandlers };
