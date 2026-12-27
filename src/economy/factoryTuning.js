/**
 * The factories tuning block (cash reserve M2.3, D-110; experience M2.6, D-123) and a company's cash reserve, apart from `factories.js` so code that
 * only needs the reserve (the company window's IPC) loads no content. Pure, no dependencies.
 */

/** Used when `game_internals.json` has no `factories` block. Keep in step with that file. */
const DEFAULT_FACTORY_TUNING = Object.freeze({
  cashReserve: 1000,
  experience: Object.freeze({ stageDays: Object.freeze([20, 50, 120, 300, 730]), stageBonus: 0.05 })
});

/**
 * Whether experience stages are usable: whole days, 1 or more, each later than the one before.
 * @param {*} stageDays - `factories.experience.stageDays`.
 * @returns {boolean} True when well formed. An empty list is valid: no stages, no experience.
 * @example
 * areStageDays([20, 50, 120]); // true
 */
function areStageDays(stageDays) {
  return Array.isArray(stageDays) &&
    stageDays.every((days, index) => Number.isInteger(days) && days > (index > 0 ? stageDays[index - 1] : 0));
}

/**
 * Read the factories tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{cashReserve: number, experience: {stageDays: number[], stageBonus: number}}} Factory tuning: the default
 *   company cash reserve (D-110), and the days run each experience stage takes with the share of runs it adds (D-123).
 * @example
 * getFactoryTuning(game.getInternals()).cashReserve; // 1000
 */
function getFactoryTuning(internals = {}) {
  const value = internals?.factories?.cashReserve;
  const { stageDays, stageBonus } = internals?.factories?.experience || {};
  const defaults = DEFAULT_FACTORY_TUNING.experience;
  return {
    cashReserve: Number.isInteger(value) && value >= 0 ? value : DEFAULT_FACTORY_TUNING.cashReserve,
    experience: {
      stageDays: areStageDays(stageDays) ? stageDays : defaults.stageDays,
      stageBonus: Number.isFinite(stageBonus) && stageBonus >= 0 ? stageBonus : defaults.stageBonus
    }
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
