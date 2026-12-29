const mockError = jest.fn();
jest.mock('../logger', () => ({ createLogger: () => ({ error: mockError, warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) }));

const { registerEconomyHandlers } = require('./economyHandlers');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestGame } = require('../testFixtures');

/**
 * Register the handlers for a game.
 * @param {Object|null} game - The active game.
 * @returns {Object<string, Function>} Handlers by channel.
 * @example
 * const handlers = register(createTestGame());
 */
function register(game) {
  const handlers = {};
  registerEconomyHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    getMessageText: (key, vars, fallback) => getLocalizedGameMessage('data/default/en-us', key, vars, fallback)
  });
  return handlers;
}

describe('economyHandlers (M1.10)', () => {
  const unavailable = { success: false, reason: 'Those figures are not available.' };

  test('every channel answers from the game', () => {
    const handlers = register(createTestGame());
    expect(handlers['get-economy-overview']()).toEqual({ success: true, worlds: expect.any(Array), goods: expect.any(Array) });
    expect(handlers['get-world-economy']({}, { worldId: 3 })).toEqual(expect.objectContaining({ success: true, world: expect.objectContaining({ id: 3 }) }));
    expect(handlers['get-good-economy']({}, { goodName: 'bread' })).toEqual(expect.objectContaining({ success: true, goodName: 'bread' }));
    expect(handlers['get-building-estimate']({}, { worldId: 3, buildingType: 'Farm', product: 'cotton' }))
      .toEqual({ success: true, perDay: expect.any(Number) });
  });

  test('refuses a world the player hasn\'t explored, and requests with nothing in them', () => {
    const handlers = register(createTestGame());
    expect(handlers['get-world-economy']({}, { worldId: 2 })).toEqual(unavailable);
    for (const channel of ['get-world-economy', 'get-good-economy', 'get-building-estimate']) {
      expect(handlers[channel]({})).toEqual(unavailable);
    }
  });

  test('says there is no game, and logs a failure instead of throwing', () => {
    expect(register(null)['get-economy-overview']()).toEqual({ success: false, reason: expect.stringMatching(/\w/) });
    const handlers = register({ getUniverse: () => { throw new Error('broken'); } });
    expect(handlers['get-economy-overview']()).toEqual(unavailable);
    expect(mockError).toHaveBeenCalledWith('get-economy-overview failed:', expect.any(Error));
  });
});
