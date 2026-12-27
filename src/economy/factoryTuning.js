/**
 * The factories tuning block and a company's cash reserve (M2.3, D-110), apart from `factories.js` so code that
 * only needs the reserve (the company window's IPC) loads no content. Pure, no dependencies.
 */

/** Used when `game_internals.json` has no `factories` block. Keep in step with that file. */
const DEFAULT_FACTORY_TUNING = Object.freeze({ cashReserve: 1000 });

/**
 * Read the factories tuning block, falling back to the default.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{cashReserve: number}} Factory tuning: the default company cash reserve (D-110).
 * @example
 * getFactoryTuning(game.getInternals()).cashReserve; // 1000
 */
function getFactoryTuning(internals = {}) {
  const value = internals?.factories?.cashReserve;
  return {
    cashReserve: Number.isInteger(value) && value >= 0 ? value : DEFAULT_FACTORY_TUNING.cashReserve
  };
}

/**
 * The cash a company keeps back from factory input purchases (D-110): its own setting, or the tuning default.
 * @param {Object} company - Corporation.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Credits factories won't spend.
 * @example
 * companyCashReserve(company, internals); // 1000
 */
function companyCashReserve(company, internals = {}) {
  const { cashReserve } = getFactoryTuning(internals);
  return typeof company?.getFactoryCashReserve === 'function'
    ? company.getFactoryCashReserve(cashReserve)
    : cashReserve;
}

module.exports = {
  DEFAULT_FACTORY_TUNING,
  getFactoryTuning,
  companyCashReserve
};
