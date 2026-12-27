const {
  DEFAULT_DEMAND_TUNING,
  getDemandTuning,
  dailyDemand,
  dailyBasket,
  factoryDailyUse,
  ownDailyCapacity,
  factoryDailyDemand
} = require('./demand');
const { pricingContext } = require('../pricing');
const { createTestGame } = require('../testFixtures');
const { grantBuilding } = require('../construction');
const { loadInternals } = require('../internals');

/**
 * A world with a population, enough for demand.
 * @param {number} current - Population.
 * @returns {Object} World stand-in.
 */
function worldOf(current) {
  return { population: { current } };
}

describe('demand (M1.4; finished goods since M1.7, D-59, D-77)', () => {
  describe('getDemandTuning', () => {
    test('the shipped file matches the defaults', () => {
      expect(getDemandTuning(loadInternals())).toEqual(DEFAULT_DEMAND_TUNING);
    });

    test('falls back key by key and drops basket entries that are not positive numbers', () => {
      expect(getDemandTuning()).toEqual(DEFAULT_DEMAND_TUNING);
      expect(getDemandTuning({ demand: { basket: { wheat: 4, water: 0, yeast: -1, cotton: 'lots' }, idealStockDays: 0 } }))
        .toEqual({ basket: { wheat: 4 }, idealStockDays: DEFAULT_DEMAND_TUNING.idealStockDays });
    });
  });

  describe('dailyDemand', () => {
    test('is the basket amount times the log-scale demand of the population', () => {
      // 10^10.5 people: scale 6.5, so 13 bread and 3.25 clothing.
      const world = worldOf(10 ** 10.5);
      expect(dailyDemand(world, 'bread', loadInternals())).toBeCloseTo(13);
      expect(dailyDemand(world, 'clothing', loadInternals())).toBeCloseTo(3.25);
    });

    test('populations consume finished goods only: raw goods have no demand (D-59)', () => {
      const world = worldOf(10 ** 10.5);
      for (const raw of ['wheat', 'water', 'cotton', 'metalOre']) {
        expect(dailyDemand(world, raw, loadInternals())).toBe(0);
      }
    });

    test('is 0 for goods outside the basket and for small or missing populations', () => {
      expect(dailyDemand(worldOf(1e10), 'furniture', loadInternals())).toBe(0);
      expect(dailyDemand(worldOf(10000), 'bread', loadInternals())).toBe(0);
      expect(dailyDemand({}, 'bread', loadInternals())).toBe(0);
    });
  });

  describe('dailyBasket', () => {
    test('rounds to whole units and leaves out goods wanted not at all', () => {
      expect(dailyBasket(worldOf(10 ** 10.5), loadInternals())).toEqual({ bread: 13, clothing: 3 });
      // Scale 0.04: 0.08 bread rounds to nothing, and so does 0.02 clothing.
      expect(dailyBasket(worldOf(11000), loadInternals())).toEqual({});
    });
  });

  describe('the factory term (M2.3, D-112)', () => {
    /**
     * The test home world (Farm World, food 10, one wheat Farm) with Factories added, each set to a recipe.
     * @param {string[]} recipeIds - Recipes for the new Factories.
     * @returns {{game: Object, world: Object, goods: Object}} The game, the world and the goods catalog.
     */
    function homeWith(recipeIds) {
      const game = createTestGame();
      const world = game.findStellarObject(3);
      for (const recipeId of recipeIds) {
        grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes());
        world.buildings.setProduct(world.buildings.list().at(-1).id, recipeId);
      }
      return { game, world, goods: game.getMarket().getGoodsData() };
    }

    test('a bakery uses 300 flour a day at food 10; with no mill all of it is demand', () => {
      const { game, world, goods } = homeWith(['bread']);
      expect(factoryDailyUse(world, goods.flour, game.getInternals())).toBe(300);
      expect(ownDailyCapacity(world, goods.flour, game.getInternals())).toBe(0);
      expect(factoryDailyDemand(world, goods.flour, game.getInternals())).toBe(300);
      const idealStock = pricingContext(world, 'flour', goods, game.getInternals()).idealStock;
      expect(idealStock).toBe(getDemandTuning(game.getInternals()).idealStockDays * 300);
    });

    test('a bakery beside its own mill adds only what the mill can\'t make', () => {
      const { game, world, goods } = homeWith(['bread', 'flour']);
      // The mill makes 120 flour a day; the bakery uses 300.
      expect(ownDailyCapacity(world, goods.flour, game.getInternals())).toBe(120);
      expect(factoryDailyDemand(world, goods.flour, game.getInternals())).toBe(180);
    });

    test('a mill beside the Farm wants the wheat the Farm can\'t grow; nothing else adds demand', () => {
      const { game, world, goods } = homeWith(['flour']);
      expect(ownDailyCapacity(world, goods.wheat, game.getInternals())).toBe(60);
      expect(factoryDailyDemand(world, goods.wheat, game.getInternals())).toBe(60);
      expect(factoryDailyDemand(world, goods.yeast, game.getInternals())).toBe(0);
      expect(factoryDailyDemand({}, goods.wheat, game.getInternals())).toBe(0);
    });
  });
});
