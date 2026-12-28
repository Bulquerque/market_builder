/**
 * What a company is worth on its books (M1.9, D-141): its worlds, their finished buildings at what they cost to
 * build, its stock and its cash, less what it owes the bank.
 *
 * `Corporation` adds the figures up; this module supplies its pricers from a game, so nothing else has to know
 * how stock or buildings are priced.
 */

/**
 * What building one of a type costs at base prices: its build credits plus its goods at their base values. The
 * price a company really paid depends on the market that day and isn't kept.
 * @param {Object} buildingData - Entry from buildings.json.
 * @param {Object} goodsData - The goods catalog.
 * @returns {number} Whole credits, 0 for an unknown building.
 * @example
 * buildingBookValue(buildingsData.Farm, goodsData);
 */
function buildingBookValue(buildingData, goodsData) {
  const { credits = 0, goods = {} } = buildingData?.buildCost || {};
  const materials = Object.entries(goods)
    .reduce((sum, [goodName, units]) => sum + (goodsData?.[goodName]?.value || 0) * units, 0);
  return Math.round(credits + materials);
}

/**
 * A pricer for a world's finished buildings, for `Corporation`'s valuation methods. Buildings under
 * construction count for nothing until they are finished.
 * @param {Object} game - The game.
 * @returns {Function} `(world) => credits`.
 * @example
 * const priceBuildings = createBuildingPricer(game);
 * priceBuildings(homeWorld);
 */
function createBuildingPricer(game) {
  const buildingsData = game.getBuildingsData();
  const goodsData = game.getMarket().getGoodsData();
  return world => (world?.buildings?.list?.() || [])
    .reduce((sum, instance) => sum + buildingBookValue(buildingsData[instance.type], goodsData), 0);
}

/**
 * What the bank lends against: a company's worlds, buildings and stock. Cash is left out, or borrowed cash
 * would raise the limit it was borrowed under (D-141).
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {number} Credits.
 * @example
 * const collateral = companyCollateral(game, company);
 */
function companyCollateral(game, company) {
  return company.calculateCollateral(game.getUniverse(), {}, game.getStockPricer(), createBuildingPricer(game));
}

module.exports = {
  buildingBookValue,
  createBuildingPricer,
  companyCollateral
};
