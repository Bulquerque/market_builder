const {
  storageCapacity, stockMass, stockRoom, unitsThatFit, stockUnitValue, createStockPricer
} = require('./companyStock');
const { pricingContext, unitPrice } = require('../pricing');
const { createTestGame } = require('../testFixtures');
const { grantBuilding } = require('../construction');

/** The test universe's Farm World, owned by the player's company with one Farm (`createTestGame`). */
const HOME_WORLD_ID = 3;

/**
 * A started game with its home world, company, goods and buildings data.
 * @returns {{game: Object, world: Object, company: Object, goodsData: Object, buildingsData: Object}} Setup.
 */
function setup() {
  const game = createTestGame();
  const world = game.findStellarObject(HOME_WORLD_ID);
  return {
    game,
    world,
    company: game.findCorporation(world.owner),
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData()
  };
}

describe('company stock (M2.2)', () => {
  describe('storageCapacity', () => {
    test('sums the storage of the world\'s finished buildings (D-97)', () => {
      const { world, buildingsData } = setup();
      expect(storageCapacity(world, buildingsData)).toBe(300);
      grantBuilding(world, 'Warehouse', buildingsData);
      expect(storageCapacity(world, buildingsData)).toBe(2300);
    });

    test('is 0 for a world without buildings or unknown types', () => {
      expect(storageCapacity({}, {})).toBe(0);
      const { world } = setup();
      expect(storageCapacity(world, {})).toBe(0);
    });
  });

  describe('stockMass and stockRoom (tons, D-101)', () => {
    test('stock weighs what its goods weigh, as in a ship\'s hold', () => {
      const { world, company, goodsData } = setup();
      company.addStock(world.id, 'wheat', 100); // 1 t each
      company.addStock(world.id, 'jewelry', 100); // 10 kg each
      expect(stockMass(company, world.id, goodsData)).toBeCloseTo(101);
    });

    test('room is capacity less the stock\'s tons, never below 0', () => {
      const { world, company, buildingsData, goodsData } = setup();
      expect(stockRoom(company, world, buildingsData, goodsData)).toBe(300);
      company.addStock(world.id, 'wheat', 100);
      company.addStock(world.id, 'yeast', 500); // 5 t
      expect(stockRoom(company, world, buildingsData, goodsData)).toBeCloseTo(195);
      company.addStock(world.id, 'metalOre', 400);
      expect(stockRoom(company, world, buildingsData, goodsData)).toBe(0);
    });

    test('unitsThatFit counts whole units by mass; a good with no mass always fits', () => {
      const { goodsData } = setup();
      expect(unitsThatFit(goodsData.jewelry, 1)).toBe(100);
      expect(unitsThatFit(goodsData.wheat, 2.5)).toBe(2);
      expect(unitsThatFit(goodsData.wheat, 0)).toBe(0);
      expect(unitsThatFit({}, 0)).toBe(Infinity);
    });
  });

  describe('stockUnitValue', () => {
    test('is what the world\'s market would pay for one unit now, rounded down', () => {
      const { game, world, goodsData } = setup();
      const ctx = pricingContext(world, 'wheat', goodsData, game.getInternals());
      const expected = Math.max(1, Math.floor(unitPrice(world.getMarketStock('wheat'), ctx, 'sell')));
      expect(stockUnitValue(world, 'wheat', goodsData, game.getInternals())).toBe(expected);
    });

    test('is the good\'s value on a world without a market, and 0 for an unknown good', () => {
      const { game, world, goodsData } = setup();
      const marketState = world.marketState;
      world.marketState = null;
      expect(stockUnitValue(world, 'wheat', goodsData, game.getInternals())).toBe(goodsData.wheat.value);
      world.marketState = marketState;
      expect(stockUnitValue(world, 'unobtainium', goodsData, game.getInternals())).toBe(0);
    });
  });

  describe('createStockPricer and company value', () => {
    test('stock adds to the company\'s value at its world\'s price', () => {
      const { game, world, company, goodsData } = setup();
      const universe = game.getUniverse();
      const priceStock = createStockPricer(universe, goodsData, game.getInternals());
      const before = company.calculateTotalValue(universe, {}, priceStock);
      company.addStock(world.id, 'wheat', 100);
      const unit = stockUnitValue(world, 'wheat', goodsData, game.getInternals());
      expect(company.calculateTotalValue(universe, {}, priceStock)).toBe(before + 100 * unit);
      expect(priceStock(999, 'wheat')).toBe(0);
    });
  });
});
