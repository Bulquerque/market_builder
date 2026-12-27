const fs = require('fs');
const path = require('path');
const { loadContent } = require('./contentCache');
const { loadInternals } = require('./internals');
const { deriveGoods, loadGoods } = require('./goods');
const { loadRecipes, validateRecipes, getRecipeTuning, processingCostPerRun } = require('./recipes');
const { makesSameGoods } = require('./economy/factoryExperience');
const { unitPrice, productionFactorFor } = require('./pricing');

const DATA_DIRECTORY = 'data/default/en-us';
const goodsData = loadContent('goods', DATA_DIRECTORY);
const buildingsData = loadContent('buildings', DATA_DIRECTORY);
const shipsData = loadContent('ships', DATA_DIRECTORY);
const recipes = loadRecipes(DATA_DIRECTORY);
const internals = loadInternals();
const catalog = loadGoods(DATA_DIRECTORY, internals);

/**
 * Viability (D-64): at ideal prices on a reference-rating world, a factory buying its inputs and selling its
 * outputs through markets earns at least this multiple of its costs (inputs + one run's wages and energy).
 */
const VIABILITY_MARGIN = 1.2;

/** The same for a recipe that isn't the best one for its goods: thinner, but never a loss (D-125). */
const ALTERNATE_VIABILITY_MARGIN = 1.05;

/** Any stock level works: viability is checked at a stock equal to ideal stock. */
const IDEAL_STOCK = 100;

/**
 * What a recipe earns per credit of cost at ideal prices on a reference-rating world, buying and selling through
 * markets.
 * @param {Object} recipe - Recipe.
 * @returns {number} Sales ÷ (inputs + one run's wages and energy).
 * @example
 * returnOnCosts(recipes.flour); // about 1.24
 */
function returnOnCosts(recipe) {
  const { referenceRating } = getRecipeTuning(internals);
  const price = (goodName, side) => unitPrice(IDEAL_STOCK, {
    base: catalog[goodName].value,
    idealStock: IDEAL_STOCK,
    productionFactor: productionFactorFor(catalog[goodName], referenceRating),
    walletFactor: 1
  }, side);
  const total = (quantities, side) => Object.entries(quantities)
    .reduce((sum, [goodName, quantity]) => sum + (price(goodName, side) * quantity), 0);
  return total(recipe.outputs, 'sell') /
    (total(recipe.inputs, 'buy') + processingCostPerRun(buildingsData[recipe.building], internals));
}

/** Most units of one good a building may name in its build cost. */
const MAX_BUILD_GOOD_UNITS = 20;

/** The buildings that do something today. Everything else is hidden until it has an effect. */
const VISIBLE_BUILDINGS = ['Farm', 'Ranch', 'Mine', 'Well', 'Factory', 'Retail Center', 'Warehouse'];

/**
 * Whether an image path from content data exists in the language pack.
 * @param {string} imagePath - Path relative to the data directory.
 * @returns {boolean} True when the file exists.
 * @example
 * imageExists('images/ships/titan.jpg'); // true
 */
function imageExists(imagePath) {
  return fs.existsSync(path.join(__dirname, '..', DATA_DIRECTORY, imagePath));
}

describe('shipped content', () => {
  describe('goods', () => {
    test('goods.json carries no recipes: they live in recipes.json (D-64)', () => {
      for (const good of Object.values(goodsData)) {
        expect(good.inputs).toBeUndefined();
      }
    });

    test.each(Object.entries(catalog))('%s has a positive whole value in the catalog', (_goodName, good) => {
      expect(Number.isInteger(good.value)).toBe(true);
      expect(good.value).toBeGreaterThan(0);
    });
  });

  describe('recipes (D-64, D-90)', () => {
    test('recipes.json validates against goods.json and buildings.json', () => {
      expect(validateRecipes(recipes, goodsData, buildingsData)).toEqual([]);
    });

    test.each(Object.entries(recipes))('%s pays at ideal prices on a reference-rating world (viability)', (id, recipe) => {
      const best = Object.entries(recipes)
        .filter(([, other]) => makesSameGoods(recipe, other))
        .every(([otherId, other]) => otherId === id || returnOnCosts(recipe) >= returnOnCosts(other));
      expect(returnOnCosts(recipe)).toBeGreaterThanOrEqual(best ? VIABILITY_MARGIN : ALTERNATE_VIABILITY_MARGIN);
    });

    test('chemicals and plastics each have a dearer alternate that leaves their value alone (D-121, D-122)', () => {
      const without = Object.fromEntries(Object.entries(recipes)
        .filter(([id]) => !['chemicalsFromGas', 'plasticsFromOil'].includes(id)));
      const values = deriveGoods(goodsData, without, buildingsData, internals);
      for (const [goodName, alternate] of [['chemicals', 'chemicalsFromGas'], ['plastics', 'plasticsFromOil']]) {
        expect(makesSameGoods(recipes[goodName], recipes[alternate])).toBe(true);
        expect(returnOnCosts(recipes[alternate])).toBeLessThan(returnOnCosts(recipes[goodName]));
        expect(catalog[goodName].value).toBe(values[goodName].value);
      }
    });
  });

  describe('buildings', () => {
    test.each(Object.entries(buildingsData))('%s names only real goods, in small amounts', (_name, building) => {
      for (const [goodName, quantity] of Object.entries(building.buildCost.goods || {})) {
        expect(goodsData[goodName]).toBeDefined();
        expect(Number.isInteger(quantity)).toBe(true);
        expect(quantity).toBeGreaterThan(0);
        expect(quantity).toBeLessThanOrEqual(MAX_BUILD_GOOD_UNITS);
      }
      for (const goodName of Object.keys(building.operationCosts?.goods || {})) {
        expect(goodsData[goodName]).toBeDefined();
      }
    });

    test('only buildings with an effect are buildable', () => {
      const buildable = Object.keys(buildingsData).filter(name => buildingsData[name].buildable !== false);
      expect(buildable.sort()).toEqual([...VISIBLE_BUILDINGS].sort());
    });

    test('a Retail Center serves a share of demand (D-115), and nothing else does', () => {
      const retailers = Object.keys(buildingsData).filter(name => Number(buildingsData[name].retail) > 0);
      expect(retailers).toEqual(['Retail Center']);
      expect(buildingsData['Retail Center'].retail).toBeGreaterThan(0);
      expect(buildingsData['Retail Center'].retail).toBeLessThanOrEqual(100);
      expect(buildingsData['Retail Center'].maxPerWorld).toBe(3);
    });

    test('storage (D-97): extraction buildings hold 300 units, a Warehouse 2000', () => {
      for (const name of ['Farm', 'Ranch', 'Mine', 'Well']) {
        expect(buildingsData[name].storage).toBe(300);
      }
      expect(buildingsData.Warehouse.storage).toBe(2000);
    });

    test.each(Object.entries(buildingsData))('%s lists only real raw goods as products', (_name, building) => {
      for (const product of building.products || []) {
        expect(goodsData[product]).toBeDefined();
        expect(goodsData[product].type).toBe('raw');
      }
    });

    test('every buildable building with a farming or mining rate has a product to make (D-50)', () => {
      const producers = Object.entries(buildingsData).filter(([, building]) =>
        building.buildable && ((building.farming || 0) + (building.mining || 0)) > 0);
      expect(producers.map(([name]) => name).sort()).toEqual(['Farm', 'Mine', 'Ranch', 'Well']);
      for (const [, building] of producers) {
        expect(Array.isArray(building.products)).toBe(true);
        expect(building.products.length).toBeGreaterThan(0);
      }
    });

    test.each(Object.entries(buildingsData))('%s has a whole-number maxPerWorld when it has one (D-71)', (_name, building) => {
      if (building.maxPerWorld !== undefined) {
        expect(Number.isInteger(building.maxPerWorld)).toBe(true);
        expect(building.maxPerWorld).toBeGreaterThanOrEqual(0);
      }
    });

    test('stellar object classes carry no buildingLimit: it comes from population (D-65)', () => {
      const stellarObjectsData = loadContent('stellarObjects', DATA_DIRECTORY);
      for (const typeDetails of Object.values(stellarObjectsData)) {
        for (const classDetails of Object.values(typeDetails.classes)) {
          expect(classDetails.buildingLimit).toBeUndefined();
        }
      }
    });

    test.each(Object.entries(buildingsData))('%s has a label and an image that exists', (_name, building) => {
      expect(typeof building.label).toBe('string');
      expect(building.label.length).toBeGreaterThan(0);
      expect(imageExists(building.image)).toBe(true);
    });
  });

  describe('ships', () => {
    test.each(Object.entries(shipsData))('%s image exists', (_name, ship) => {
      expect(imageExists(ship.image)).toBe(true);
    });
  });
});
