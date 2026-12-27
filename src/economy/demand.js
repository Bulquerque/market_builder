/**
 * What populations consume each day: a basket of finished goods scaled by the world's demand scale (D-59,
 * D-77). Raw goods are never in it: planets feed themselves, and raw goods only feed manufacturing chains.
 * Until factories (M2) the basket goods reach a market only through drift. The amounts are provisional until
 * M2's tuning (D-77).
 *
 * A world's daily demand for a good is its basket amount × `demandScale(population)`, the same log scale that
 * sizes its healthy wallet. Factories add their own demand for their inputs (M2.3, `factoryDailyDemand()`), which
 * pricing counts in ideal stock so drift brings inputs in. Pure functions: callers pass the internals.
 */

const { demandScale } = require('./wallets');
const { recipeRating, runsPerDay } = require('../recipes');
const { getProductionTuning } = require('./production');

/** Used when `game_internals.json` has no `demand` block. Keep in step with that file. */
const DEFAULT_DEMAND_TUNING = Object.freeze({
  basket: Object.freeze({ bread: 2, clothing: 0.5 }),
  idealStockDays: 10
});

/**
 * Read the demand tuning block, falling back to the defaults key by key. Basket entries that aren't positive
 * numbers are dropped.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{basket: Object<string, number>, idealStockDays: number}} Demand tuning.
 * @example
 * const { basket } = getDemandTuning(game.getInternals()); // { bread: 2, clothing: 0.5 }
 */
function getDemandTuning(internals = {}) {
  const block = internals?.demand || {};
  let basket = DEFAULT_DEMAND_TUNING.basket;
  if (block.basket && typeof block.basket === 'object') {
    basket = {};
    for (const [goodName, amount] of Object.entries(block.basket)) {
      if (Number.isFinite(amount) && amount > 0) {
        basket[goodName] = amount;
      }
    }
  }
  return {
    basket,
    idealStockDays: Number.isFinite(block.idealStockDays) && block.idealStockDays > 0
      ? block.idealStockDays
      : DEFAULT_DEMAND_TUNING.idealStockDays
  };
}

/**
 * Units of a good a world's population wants each day, unrounded. 0 for goods outside the basket.
 * @param {Object} world - Stellar object with `population.current`.
 * @param {string} goodName - Good id.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily demand.
 * @example
 * dailyDemand(farmWorld, 'bread', internals); // about 13 on a Farm World of 35 billion
 */
function dailyDemand(world, goodName, internals = {}) {
  const amount = getDemandTuning(internals).basket[goodName] || 0;
  if (amount === 0) return 0;
  return amount * demandScale(world?.population?.current);
}

/**
 * Whole units of each basket good a world's population consumes today (rounded), leaving out goods it wants
 * none of.
 * @param {Object} world - Stellar object with `population.current`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object<string, number>} Units wanted, by good id.
 * @example
 * dailyBasket(farmWorld, internals); // { bread: 13, clothing: 3 }
 */
function dailyBasket(world, internals = {}) {
  const wanted = {};
  for (const goodName of Object.keys(getDemandTuning(internals).basket)) {
    const units = Math.round(dailyDemand(world, goodName, internals));
    if (units > 0) {
      wanted[goodName] = units;
    }
  }
  return wanted;
}

/**
 * Units of a good the Factories on a world use each day at full capacity, unrounded: for each Factory instance
 * whose recipe uses the good (the catalog's `usedBy`, src/goods.js), the good per run × its runs a day (D-91).
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `usedBy`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily use, 0 when no Factory there uses it.
 * @example
 * factoryDailyUse(farmWorld, goodsData.wheat, internals); // 120 with a flour mill on a Farm World
 */
function factoryDailyUse(world, good, internals = {}) {
  const uses = Array.isArray(good?.usedBy) ? good.usedBy : [];
  if (uses.length === 0 || typeof world?.buildings?.list !== 'function') return 0;
  let total = 0;
  for (const instance of world.buildings.list()) {
    for (const use of uses) {
      if (use.recipe === instance.product && use.building === instance.type) {
        total += use.perRun * runsPerDay({ manufactorUnits: use.manufactorUnits }, recipeRating(world, use), internals);
      }
    }
  }
  return total;
}

/**
 * Units of a good the buildings on a world can make each day at full capacity, unrounded (D-112): extraction
 * buildings set to it (rate × the world's rating in its category ÷ 10 × `unitsPerRatePoint`) and Factories whose
 * recipe outputs it (per run × runs a day), from the catalog's `madeBy` (src/goods.js).
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `madeBy` and `category`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily capacity, 0 when nothing there makes it.
 * @example
 * ownDailyCapacity(farmWorld, goodsData.wheat, internals); // 60 with one wheat Farm on a Farm World
 */
function ownDailyCapacity(world, good, internals = {}) {
  const makers = Array.isArray(good?.madeBy) ? good.madeBy : [];
  if (makers.length === 0 || typeof world?.buildings?.list !== 'function') return 0;
  const { unitsPerRatePoint } = getProductionTuning(internals);
  const extractionRating = Math.max(0, Number(world?.productivityModifiers?.[good.category]) || 0);
  let total = 0;
  for (const instance of world.buildings.list()) {
    for (const maker of makers) {
      if (maker.building !== instance.type) continue;
      if (maker.recipe === null && instance.product === maker.good) {
        total += maker.rate * (extractionRating / 10) * unitsPerRatePoint;
      } else if (maker.recipe !== null && maker.recipe === instance.product) {
        total += maker.perRun * runsPerDay({ manufactorUnits: maker.manufactorUnits }, recipeRating(world, maker),
          internals);
      }
    }
  }
  return total;
}

/**
 * The factory term of a world's daily demand for a good (M2.3, D-112): what its Factories use beyond what its own
 * buildings can make. A world with a bakery wants flour, unless its own mill can make it all; pricing counts this
 * in ideal stock, so drift brings in what own supply can't cover.
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `usedBy` and `madeBy`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily demand, unrounded, 0 or more.
 * @example
 * factoryDailyDemand(farmWorld, goodsData.flour, internals); // 300 with a bakery and no mill; 0 beside a mill
 */
function factoryDailyDemand(world, good, internals = {}) {
  const use = factoryDailyUse(world, good, internals);
  return use > 0 ? Math.max(0, use - ownDailyCapacity(world, good, internals)) : 0;
}

module.exports = {
  DEFAULT_DEMAND_TUNING,
  getDemandTuning,
  dailyDemand,
  dailyBasket,
  factoryDailyUse,
  ownDailyCapacity,
  factoryDailyDemand
};
