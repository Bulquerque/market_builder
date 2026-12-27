/**
 * The goods catalog: goods.json with every made good's value derived from its recipe (D-64, D-90).
 *
 * goods.json gives raw goods (and goods no recipe makes yet, such as smallFighters) a value. A made good's
 * value is markup × (its recipe's input values + the processing cost of one run), split evenly across the
 * recipe's outputs and rounded up to a whole credit, so a factory buying inputs and selling output at ideal
 * prices clears the viability test (`src/content.test.js`). Each good also gets a `stage`: 0 for goods
 * without a recipe, otherwise its recipe's stage; and, for factories' demand (M2.3, D-112), `usedBy` (recipes that
 * use it) and `madeBy` (buildings and recipes that make it).
 * Every reader of goods data uses this catalog (`Market.getGoodsData()`), never goods.json directly.
 */

const { loadContent, deepFreeze, DEFAULT_DATA_DIRECTORY } = require('./contentCache');
const { loadInternals } = require('./internals');
const { getRecipeTuning, loadRecipes, processingCostPerRun, validateRecipes } = require('./recipes');

/** Catalogs by goods.json object, then by internals object: a cleared content cache gives a fresh catalog. */
const catalogCache = new WeakMap();

/**
 * The value each output of a recipe gets: markup × (inputs + one run's processing), split evenly across the
 * outputs, per unit, rounded up.
 * @param {Object} recipe - Recipe with `building`, `inputs` and `outputs`.
 * @param {Object<string, number>} values - Values of goods known so far.
 * @param {Object} buildingsData - buildings.json.
 * @param {Object} internals - Parsed `game_internals.json`.
 * @returns {Object<string, number>} Value per unit by output good id.
 * @example
 * outputValues(recipes.flour, { wheat: 8 }, buildingsData, internals); // { flour: 19 }
 */
function outputValues(recipe, values, buildingsData, internals) {
  const inputCost = Object.entries(recipe.inputs)
    .reduce((sum, [goodName, quantity]) => sum + (values[goodName] * quantity), 0);
  const runValue = getRecipeTuning(internals).markup
    * (inputCost + processingCostPerRun(buildingsData[recipe.building], internals));
  const outputs = Object.entries(recipe.outputs);
  const result = {};
  for (const [goodName, quantity] of outputs) {
    result[goodName] = Math.ceil(runValue / outputs.length / quantity);
  }
  return result;
}

/**
 * Build the catalog: validate recipes, then derive values stage by stage. A recipe is priced once every
 * input has a value; when several recipes make one good, the cheapest priced in the earliest round wins.
 * @param {Object} goodsData - goods.json.
 * @param {Object} recipes - recipes.json.
 * @param {Object} buildingsData - buildings.json.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object<string, Object>} Goods by id, each a copy with `value`, `stage`, `usedBy` (`recipeUses()`) and
 *   `madeBy` (`goodMakers()`); not frozen.
 * @throws {Error} When the recipes are invalid or loop, listing every problem.
 * @example
 * deriveGoods(goodsData, recipes, buildingsData, internals).bread.value; // 46
 */
function deriveGoods(goodsData, recipes, buildingsData, internals = {}) {
  const problems = validateRecipes(recipes, goodsData, buildingsData);
  if (problems.length > 0) {
    throw new Error(`Invalid recipes:\n- ${problems.join('\n- ')}`);
  }

  const values = {};
  const stages = {};
  for (const [goodName, good] of Object.entries(goodsData)) {
    if (Number.isFinite(good.value)) {
      values[goodName] = good.value;
      stages[goodName] = 0;
    }
  }

  let pending = Object.values(recipes);
  let stage = 1;
  while (pending.length > 0) {
    const ready = pending.filter(recipe => Object.keys(recipe.inputs).every(goodName => goodName in values));
    if (ready.length === 0) break;
    const priced = {};
    for (const recipe of ready) {
      for (const [goodName, value] of Object.entries(outputValues(recipe, values, buildingsData, internals))) {
        if (!(goodName in values)) priced[goodName] = Math.min(priced[goodName] ?? Infinity, value);
      }
    }
    for (const [goodName, value] of Object.entries(priced)) {
      values[goodName] = value;
      stages[goodName] = stage;
    }
    pending = pending.filter(recipe => !ready.includes(recipe));
    stage++;
  }

  const unpriced = Object.keys(goodsData).filter(goodName => !(goodName in values));
  if (unpriced.length > 0) {
    throw new Error(`Invalid recipes:\n- no value can be derived for ${unpriced.join(', ')} (a recipe loop?)`);
  }

  const usedBy = recipeUses(recipes, buildingsData);
  const madeBy = goodMakers(recipes, buildingsData);
  const catalog = {};
  for (const [goodName, good] of Object.entries(goodsData)) {
    catalog[goodName] = { ...structuredClone(good), value: values[goodName], stage: stages[goodName],
      usedBy: usedBy[goodName] || [], madeBy: madeBy[goodName] || [] };
  }
  return catalog;
}

/**
 * Which recipes use each good as an input, for the factory term of ideal stock (M2.3): a world whose Factory runs
 * one of them wants the good. Static content, so pricing needs no recipe file.
 * @param {Object} recipes - recipes.json.
 * @param {Object} buildingsData - buildings.json.
 * @returns {Object<string, {recipe: string, building: string, category: string, perRun: number,
 *   manufactorUnits: number}[]>} Uses by input good id.
 * @example
 * recipeUses(recipes, buildingsData).wheat;
 * // [{ recipe: 'flour', building: 'Factory', category: 'food', perRun: 4, manufactorUnits: 5 }]
 */
function recipeUses(recipes, buildingsData) {
  const uses = {};
  for (const [recipeId, recipe] of Object.entries(recipes)) {
    const manufactorUnits = Math.max(0, Number(buildingsData[recipe.building]?.manufactorUnits) || 0);
    for (const [goodName, perRun] of Object.entries(recipe.inputs)) {
      (uses[goodName] ||= []).push({ recipe: recipeId, building: recipe.building, category: recipe.category,
        perRun, manufactorUnits });
    }
  }
  return uses;
}

/**
 * Which buildings make each good, for a world's own capacity of it (D-112): extraction buildings that list it in
 * `products` (by their `farming` + `mining` rate), and recipes that output it (per run, on their building's
 * `manufactorUnits`). Static content, so pricing needs no recipe or building file.
 * @param {Object} recipes - recipes.json.
 * @param {Object} buildingsData - buildings.json.
 * @returns {Object<string, Object[]>} Makers by good id: `{ building, recipe: null, good, rate }` for extraction,
 *   `{ building, recipe, category, perRun, manufactorUnits }` for a recipe.
 * @example
 * goodMakers(recipes, buildingsData).wheat; // [{ building: 'Farm', recipe: null, good: 'wheat', rate: 10 }]
 */
function goodMakers(recipes, buildingsData) {
  const makers = {};
  for (const [buildingType, buildingData] of Object.entries(buildingsData)) {
    const rate = (Number(buildingData?.farming) || 0) + (Number(buildingData?.mining) || 0);
    if (!(rate > 0) || !Array.isArray(buildingData.products)) continue;
    for (const goodName of buildingData.products) {
      (makers[goodName] ||= []).push({ building: buildingType, recipe: null, good: goodName, rate });
    }
  }
  for (const [recipeId, recipe] of Object.entries(recipes)) {
    const manufactorUnits = Math.max(0, Number(buildingsData[recipe.building]?.manufactorUnits) || 0);
    for (const [goodName, perRun] of Object.entries(recipe.outputs)) {
      (makers[goodName] ||= []).push({ building: recipe.building, recipe: recipeId, category: recipe.category,
        perRun, manufactorUnits });
    }
  }
  return makers;
}

/**
 * The goods catalog for a data directory and a game's internals: cached, deep-frozen.
 * @param {string} [dataDirectory] - Data directory holding goods.json, recipes.json and buildings.json.
 * @param {Object} [internals=loadInternals()] - Parsed `game_internals.json`; a game passes its own.
 * @returns {Object<string, Object>} Goods by id, each with `value` and `stage`.
 * @throws {Error} When the recipes are invalid.
 * @example
 * const goods = loadGoods(game.getDataDirectory(), game.getInternals());
 * goods.flour.value; // 19
 */
function loadGoods(dataDirectory = DEFAULT_DATA_DIRECTORY, internals = loadInternals()) {
  const goodsData = loadContent('goods', dataDirectory);
  let byInternals = catalogCache.get(goodsData);
  if (!byInternals) {
    byInternals = new WeakMap();
    catalogCache.set(goodsData, byInternals);
  }
  let catalog = byInternals.get(internals);
  if (!catalog) {
    catalog = deepFreeze(deriveGoods(goodsData, loadRecipes(dataDirectory),
      loadContent('buildings', dataDirectory), internals));
    byInternals.set(internals, catalog);
  }
  return catalog;
}

/**
 * Mass of some units of a good, in tons, from its `finishedMass`: what it takes in a ship's hold and in company
 * storage (D-101). A good without a known mass weighs nothing.
 * @param {Object} good - Good definition with `finishedMass` (`{ mass, units: 'metric tons'|'kilograms' }`).
 * @param {number} quantity - Units.
 * @returns {number} Tons.
 * @example
 * goodMass(goodsData.jewelry, 100); // 1 (10 kg each)
 */
function goodMass(good, quantity) {
  const { mass, units } = good?.finishedMass || {};
  if (units === 'metric tons') return mass * quantity;
  if (units === 'kilograms') return (mass * quantity) / 1000;
  return 0;
}

module.exports = {
  recipeUses,
  goodMakers,
  deriveGoods,
  goodMass,
  loadGoods
};
