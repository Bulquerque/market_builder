const {
  DEFAULT_FACTORY_TUNING,
  getFactoryTuning,
  companyCashReserve,
  buildingRecipes,
  buildingChoices,
  instanceRecipe,
  factoryRunsPerDay,
  factoryInputGoods,
  marketTakes,
  planFactories,
  affordableRuns,
  projectedMargin
} = require('./factories');
const { runWorldDay } = require('./worldDay');
const { REASONS } = require('./money');
const { pricingContext, marketRoom } = require('../pricing');
const { Corporation } = require('../corporation');
const { createTestGame, giveCredits, createTestRecipeContent, setMarketStock: setStock,
  productionEntry: entryFor } = require('../testFixtures');
const { loadInternals } = require('../internals');
const { grantBuilding } = require('../construction');

/** The test universe's Farm World (food 10), owned by the player's company with one wheat Farm (id 1). */
const HOME_WORLD_ID = 3;

/**
 * A started game with Factories added to the home world, each set to a recipe, and the day context for it.
 * @param {string[]} recipeIds - One Factory per recipe id, in order (ids 2, 3, ...).
 * @param {number} [extraCash=20000] - Credits given to the company, so input purchases aren't cash-bound.
 * @returns {{game: Object, world: Object, company: Object, ctx: Object}} The game, home world, company and
 *   day context.
 * @example
 * const { world, ctx } = withFactories(['flour']);
 */
function withFactories(recipeIds, extraCash = 20000) {
  const game = createTestGame();
  const world = game.findStellarObject(HOME_WORLD_ID);
  const company = game.findCorporation(world.owner);
  for (const recipeId of recipeIds) {
    expect(grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes())).toBe(true);
    const id = world.buildings.list().at(-1).id;
    world.buildings.setProduct(id, recipeId);
  }
  if (extraCash > 0) giveCredits(company, extraCash, game.getMoney());
  const ctx = {
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    company,
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    recipes: game.getRecipes(),
    internals: game.getInternals()
  };
  return { game, world, company, ctx };
}

/**
 * Fill a market to its stock cap, so it buys no more of the good (D-79).
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {Object} ctx - Day context.
 * @returns {void}
 */
function fillToCap(world, goodName, ctx) {
  const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
  world.adjustMarketStock(goodName, marketRoom(priceCtx, world.getMarketStock(goodName), ctx.internals));
}

describe('factories (M2.3)', () => {
  describe('tuning and the cash reserve (D-110)', () => {
    test('the shipped file matches the default, and bad values fall back', () => {
      expect(getFactoryTuning(loadInternals())).toEqual(DEFAULT_FACTORY_TUNING);
      expect(getFactoryTuning({ factories: { cashReserve: -5 } })).toEqual(DEFAULT_FACTORY_TUNING);
      expect(getFactoryTuning({ factories: { cashReserve: 2.5 } })).toEqual(DEFAULT_FACTORY_TUNING);
      expect(getFactoryTuning({ factories: { cashReserve: 0 } })).toEqual({ ...DEFAULT_FACTORY_TUNING, cashReserve: 0 });
    });

    test('a company uses the default until the player sets its own reserve', () => {
      const company = new Corporation('Test Co', '');
      expect(companyCashReserve(company, { factories: { cashReserve: 750 } })).toBe(750);
      company.setFactoryCashReserve(2500);
      expect(companyCashReserve(company, { factories: { cashReserve: 750 } })).toBe(2500);
      company.setFactoryCashReserve(null);
      expect(companyCashReserve(company)).toBe(DEFAULT_FACTORY_TUNING.cashReserve);
      expect(() => company.setFactoryCashReserve(-1)).toThrow(TypeError);
      expect(() => company.setFactoryCashReserve(1.5)).toThrow(TypeError);
    });
  });

  describe('recipe choices', () => {
    const { buildingsData, recipes } = createTestRecipeContent();

    test('a Factory chooses among its recipes, an extraction building among its products', () => {
      expect(buildingRecipes('Factory', recipes)).toEqual(['flour', 'bread']);
      expect(buildingChoices('Factory', buildingsData.Factory, recipes)).toEqual(['flour', 'bread']);
      expect(buildingChoices('Farm', buildingsData.Farm, recipes)).toEqual(['wheat', 'yeast']);
      expect(buildingChoices('Warehouse', { storage: 2000 }, recipes)).toEqual([]);
      expect(buildingChoices('Factory', buildingsData.Factory, undefined)).toEqual([]);
    });

    test('an instance runs its recipe only if the recipe is for its building', () => {
      expect(instanceRecipe({ type: 'Factory', product: 'flour' }, recipes)).toBe(recipes.flour);
      expect(instanceRecipe({ type: 'Factory', product: null }, recipes)).toBeNull();
      expect(instanceRecipe({ type: 'Farm', product: 'flour' }, recipes)).toBeNull();
      expect(instanceRecipe({ type: 'Factory', product: 'missing' }, recipes)).toBeNull();
    });

    test('runs a day follow the world\'s rating in the recipe\'s category (D-91)', () => {
      const world = { productivityModifiers: { metal: 3, food: 10, chemicals: 2, energy: 7 } };
      // The fixture's Factory has manufactorUnits 5
      expect(factoryRunsPerDay(world, buildingsData.Factory, recipes.flour, {})).toBe(30);
      expect(factoryRunsPerDay({ productivityModifiers: { food: 5 } }, buildingsData.Factory, recipes.flour, {}))
        .toBe(15);
    });
  });

  describe('a world\'s day with factories', () => {
    test('a Farm feeds its company\'s flour mills directly; the last mill buys the rest and they sell flour; money balances (D-61)', () => {
      const { game, world, company, ctx } = withFactories(['flour', 'flour', 'flour']);
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, ctx);

      const farm = entryFor(summary, 1);
      const mills = [2, 3, 4].map(id => entryFor(summary, id));
      // Each mill runs 6 times (food 10, D-113): 72 wheat in all, 60 from the Farm with no money and 12 bought.
      expect(farm).toEqual(expect.objectContaining({ product: 'wheat', capacity: 60, made: 60, supplied: 60,
        revenue: 0 }));
      for (const mill of mills) {
        expect(mill).toEqual(expect.objectContaining({ product: 'flour', capacity: 6, made: 6,
          used: { wheat: 24 }, outputs: { flour: 24 } }));
      }
      const inputs = mills.reduce((total, mill) => total + mill.inputs, 0);
      expect(mills[2].inputs).toBeGreaterThan(0);
      expect(mills.reduce((total, mill) => total + mill.revenue, 0)).toBeGreaterThan(0);
      expect(game.getMoney().transferredByReason[REASONS.FACTORY_INPUT]).toBe(inputs);
      expect(summary.inputs).toBe(inputs);
      expect(company.getStock(world.id, 'wheat')).toBe(0);
      expect(company.getBalance() - cashBefore).toBe(summary.revenue - summary.upkeep - summary.inputs);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a mill whose flour nobody takes doesn\'t run, and the Farm sells its wheat as before (D-55)', () => {
      const { game, world, ctx } = withFactories(['flour']);
      fillToCap(world, 'flour', ctx);

      const summary = runWorldDay(world, ctx);

      expect(entryFor(summary, 2)).toEqual(expect.objectContaining({ capacity: 6, made: 0, inputs: 0, revenue: 0 }));
      expect(entryFor(summary, 1)).toEqual(expect.objectContaining({ supplied: 0, made: 60 }));
      expect(game.getMoney().transferredByReason[REASONS.FACTORY_INPUT] || 0).toBe(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('runs are partial when only some flour has takers', () => {
      const { world, ctx } = withFactories(['flour']);
      fillToCap(world, 'flour', ctx);
      world.adjustMarketStock('flour', -12);

      const summary = runWorldDay(world, ctx);

      const mill = entryFor(summary, 2);
      expect(mill.made).toBeGreaterThan(0);
      expect(mill.made).toBeLessThanOrEqual(3);
      expect(mill.outputs.flour).toBe(mill.made * 4);
    });

    test('held flour goes into the company\'s stock before the market', () => {
      const { world, company, ctx } = withFactories(['flour']);
      company.setHeld(world.id, 'flour', true);

      const summary = runWorldDay(world, ctx);

      const mill = entryFor(summary, 2);
      expect(mill.made).toBe(6);
      expect(mill.stocked).toBe(24);
      expect(mill.revenue).toBe(0);
      expect(company.getStock(world.id, 'flour')).toBe(24);
    });

    test('with cash at its reserve mills buy nothing and run on their own wheat alone (D-110)', () => {
      const { game, world, company, ctx } = withFactories(['flour', 'flour', 'flour'], 0);
      // Flour is held, so the first mills' sales don't lift cash above the reserve before the last one buys.
      company.setHeld(world.id, 'flour', true);
      company.setFactoryCashReserve(company.getBalance());

      const summary = runWorldDay(world, ctx);

      const mills = [2, 3, 4].map(id => entryFor(summary, id));
      expect(mills.map(mill => mill.inputs)).toEqual([0, 0, 0]);
      // 60 wheat from the Farm is 15 runs: 6, 6 and 3.
      expect(mills.map(mill => mill.made)).toEqual([6, 6, 3]);
      expect(game.getMoney().transferredByReason[REASONS.FACTORY_INPUT] || 0).toBe(0);
    });

    test('input purchases never take company cash below its reserve', () => {
      const { world, company, ctx } = withFactories(['flour', 'flour', 'flour'], 0);
      company.setHeld(world.id, 'flour', true);
      const reserve = company.getBalance() - 40;
      company.setFactoryCashReserve(reserve);

      const summary = runWorldDay(world, ctx);

      const mill = entryFor(summary, 4);
      expect(mill.inputs).toBeGreaterThan(0);
      expect(mill.inputs).toBeLessThanOrEqual(40);
      expect(mill.made).toBeGreaterThan(3);
      expect(mill.made).toBeLessThan(6);
    });

    test('a two-stage chain runs both stages the same day: the bakery uses the mill\'s flour', () => {
      const { game, world, company, ctx } = withFactories(['bread', 'flour']);
      company.addStock(world.id, 'yeast', 20);
      company.addStock(world.id, 'water', 100);
      setStock(world, 'flour', 0);

      const summary = runWorldDay(world, ctx);

      const bakery = entryFor(summary, 2);
      const mill = entryFor(summary, 3);
      expect(bakery.made).toBeGreaterThan(0);
      expect(bakery.used.flour).toBe(bakery.made * 10);
      // The market had no flour, so the bakery's flour came from the mill earlier the same day.
      expect(mill.outputs.flour).toBeGreaterThanOrEqual(bakery.used.flour);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('factory inputs in stock aren\'t sold overnight, held or not (D-108)', () => {
      const { world, company, ctx } = withFactories(['flour']);
      fillToCap(world, 'flour', ctx);
      company.addStock(world.id, 'wheat', 100);
      company.addStock(world.id, 'cotton', 10);

      runWorldDay(world, ctx);

      expect(company.getStock(world.id, 'wheat')).toBe(100);
      expect(company.getStock(world.id, 'cotton')).toBe(0);
      expect(factoryInputGoods(world, ctx.recipes)).toEqual(new Set(['wheat']));
    });

    test('a Factory with no recipe (built before M2.3) stays idle but pays its upkeep', () => {
      const { world, ctx } = withFactories(['flour']);
      world.buildings.setProduct(2, null);

      const summary = runWorldDay(world, ctx);

      expect(entryFor(summary, 2)).toEqual(expect.objectContaining({ made: 0, capacity: 0, upkeep: 20 }));
    });
  });

  describe('planning', () => {
    test('the plan hands the Farm\'s wheat to the mill first and nets out stock on hand', () => {
      const { world, company, ctx } = withFactories(['flour']);
      company.addStock(world.id, 'wheat', 20);

      const { factories, need } = planFactories(world, ctx);

      expect(factories).toHaveLength(1);
      expect(factories[0]).toEqual(expect.objectContaining({ capacity: 6, planned: 6, stage: 1 }));
      expect(need.wheat).toBe(4);
    });

    test('marketTakes is 0 without a market and at the cap', () => {
      const { world, ctx } = withFactories(['flour']);
      expect(marketTakes(world, 'flour', ctx)).toBeGreaterThan(0);
      fillToCap(world, 'flour', ctx);
      expect(marketTakes(world, 'flour', ctx)).toBe(0);
      expect(marketTakes({ marketState: null }, 'flour', ctx)).toBe(0);
    });

    test('affordableRuns stops where the budget or the market\'s stock runs out', () => {
      const { world, ctx } = withFactories(['flour']);
      const flour = ctx.recipes.flour;
      expect(affordableRuns(world, flour, 30, 0, ctx)).toBe(0);
      expect(affordableRuns(world, flour, 30, 1e9, ctx)).toBe(30);
      setStock(world, 'wheat', 41);
      expect(affordableRuns(world, flour, 30, 1e9, ctx)).toBe(10);
    });
  });

  test('projectedMargin prices a recipe at today\'s quotes, less the Factory\'s wages and energy', () => {
    const { world, ctx } = withFactories(['flour']);
    const margin = projectedMargin(world, ctx.recipes.flour, ctx.buildingsData.Factory, ctx.goodsData, ctx.internals);
    expect(margin.runsPerDay).toBe(6);
    expect(Number.isInteger(margin.perDay)).toBe(true);
    const noMarket = { productivityModifiers: world.productivityModifiers, marketState: null };
    const atValues = projectedMargin(noMarket, ctx.recipes.flour, ctx.buildingsData.Factory, ctx.goodsData, ctx.internals);
    // 6 runs × (4 flour × 19 − 4 wheat × 8) − 20 upkeep
    expect(atValues.perDay).toBe(6 * ((4 * ctx.goodsData.flour.value) - (4 * ctx.goodsData.wheat.value)) - 20);
  });
});
