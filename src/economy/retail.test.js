const {
  DEFAULT_RETAIL_TUNING,
  getRetailTuning,
  retailShare,
  isRetailCenter,
  retailUnitPrice,
  planRetail,
  runRetail
} = require('./retail');
const { runWorldDay } = require('./worldDay');
const { dailyBasket } = require('./demand');
const { REASONS } = require('./money');
const { pricingContext, unitPrice } = require('../pricing');
const {
  createTestGame,
  createDayContext,
  setMarketStock,
  productionEntry,
  giveCredits
} = require('../testFixtures');
const { loadInternals } = require('../internals');
const { grantBuilding } = require('../construction');

/** The test universe's Farm World (food 10), owned by the player's company with one wheat Farm (id 1). */
const HOME_WORLD_ID = 3;

/**
 * A started game with buildings added to the home world (Retail Centers, or Factories set to a recipe), the
 * company given extra cash, and the day context.
 * @param {Array<string|{type: string, product: string}>} buildings - 'Retail Center', or a Factory and its recipe,
 *   in order (ids 2, 3, ...).
 * @param {Object} [internalsOverrides={}] - Tuning overrides for the game.
 * @returns {{game: Object, world: Object, company: Object, ctx: Object}} Setup.
 */
function homeWith(buildings, internalsOverrides = {}) {
  const game = createTestGame(internalsOverrides);
  const world = game.findStellarObject(HOME_WORLD_ID);
  const company = game.findCorporation(world.owner);
  for (const building of buildings) {
    const type = typeof building === 'string' ? building : building.type;
    expect(grantBuilding(world, type, game.getBuildingsData(), game.getRecipes())).toBe(true);
    if (typeof building !== 'string') world.buildings.setProduct(world.buildings.list().at(-1).id, building.product);
  }
  giveCredits(company, 20000, game.getMoney());
  return { game, world, company, ctx: createDayContext(game, world) };
}

describe('retail (M2.4, D-63, D-68, D-115)', () => {
  describe('tuning and buildings', () => {
    test('the shipped file matches the default, and bad markups fall back', () => {
      expect(getRetailTuning(loadInternals())).toEqual(DEFAULT_RETAIL_TUNING);
      expect(getRetailTuning({ retail: { priceMarkup: 0.9 } })).toEqual(DEFAULT_RETAIL_TUNING);
      expect(getRetailTuning({ retail: { priceMarkup: 1.5 } })).toEqual({ priceMarkup: 1.5 });
    });

    test('a Retail Center serves its percent of demand; other buildings serve none', () => {
      const game = createTestGame();
      const buildings = game.getBuildingsData();
      expect(retailShare(buildings['Retail Center'])).toBe(0.4);
      expect(isRetailCenter(buildings['Retail Center'])).toBe(true);
      expect(isRetailCenter(buildings.Factory)).toBe(false);
      expect(retailShare({ retail: 250 })).toBe(1);
      expect(retailShare(undefined)).toBe(0);
    });

    test('the retail price is the market\'s buy price times the markup, rounded up', () => {
      const { world, ctx } = homeWith([]);
      setMarketStock(world, 'bread', 100);
      const buy = unitPrice(100, pricingContext(world, 'bread', ctx.goodsData, ctx.internals), 'buy');
      expect(retailUnitPrice(world, 'bread', ctx)).toBe(Math.ceil(buy * ctx.internals.retail.priceMarkup));
      expect(retailUnitPrice({ marketState: null }, 'bread', ctx)).toBe(0);
    });
  });

  describe('planRetail', () => {
    test('each center takes its share of each good in building order, never more than the demand', () => {
      const { world, ctx } = homeWith(['Retail Center', 'Retail Center', 'Retail Center']);
      const plan = planRetail(world, { bread: 58, clothing: 2 }, ctx);
      expect(plan.centers.map(center => center.capacity)).toEqual([
        { bread: 23 }, { bread: 23 }, { bread: 12 }
      ]);
      expect(plan.total).toEqual({ bread: 58 });
    });

    test('a world with no Retail Center plans none', () => {
      const { world, ctx } = homeWith([]);
      expect(planRetail(world, { bread: 58 }, ctx)).toEqual({ centers: [], total: {} });
    });
  });

  describe('a world\'s day with a Retail Center', () => {
    test('sells the company\'s own goods first at the retail price; built-in retail covers the rest', () => {
      const { game, world, company, ctx } = homeWith(['Retail Center']);
      company.addStock(world.id, 'bread', 200);
      setMarketStock(world, 'bread', 300);
      const wanted = dailyBasket(world, ctx.internals).bread;
      const share = Math.floor(wanted * 0.4);
      const price = retailUnitPrice(world, 'bread', ctx);
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, ctx);

      const center = productionEntry(summary, 2);
      const record = world.getRetailDay().centers[0];
      expect(summary.retail.sold.bread).toBe(share);
      expect(center).toEqual(expect.objectContaining({ buildingType: 'Retail Center' }));
      expect(center.sold.bread).toBe(share);
      expect(record.fromStock).toEqual({ bread: share });
      expect(record.fromMarket.bread).toBeUndefined();
      expect(summary.consumed.bread).toBe(wanted - share);
      // Its other goods (clothing, glassware, ...) came from the market; the wallet paid retail for all of them.
      expect(game.getMoney().transferredByReason[REASONS.RETAIL_SALE]).toBe(center.revenue);
      expect(center.revenue).toBeGreaterThanOrEqual(share * price);
      // Stored bread wasn't made today, so it earns the world no new money (D-99, D-117).
      expect(summary.productionSales).toBe(productionEntry(summary, 1).revenue);
      expect(company.getBalance() - cashBefore).toBe(summary.revenue - summary.upkeep - summary.inputs);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('buys what the company lacks from the market and resells it, below the retail price (D-68)', () => {
      const { game, world, company, ctx } = homeWith(['Retail Center']);
      setMarketStock(world, 'bread', 300);
      const share = Math.floor(dailyBasket(world, ctx.internals).bread * 0.4);

      const summary = runWorldDay(world, ctx);

      const center = productionEntry(summary, 2);
      expect(center.sold.bread).toBe(share);
      expect(center.inputs).toBeGreaterThan(0);
      expect(center.inputs).toBeLessThan(center.revenue);
      expect(game.getMoney().transferredByReason[REASONS.RETAIL_STOCK]).toBe(center.inputs);
      expect(summary.inputs).toBe(center.inputs);
      expect(company.getStock(world.id, 'bread')).toBe(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('buys nothing from the market with company cash at its reserve', () => {
      const { world, company, ctx } = homeWith(['Retail Center']);
      setMarketStock(world, 'bread', 300);
      company.setFactoryCashReserve(company.getBalance() + 100000);

      const summary = runWorldDay(world, ctx);

      expect(productionEntry(summary, 2)).toEqual(expect.objectContaining({ made: 0, inputs: 0, revenue: 0 }));
    });

    test('a bakery\'s bread goes to its Retail Center the same day and counts as output sold (D-117)', () => {
      // Bread is the only basket good, so everything the center sells is the bakery's.
      const breadOnly = { demand: { tiers: { basic: { bread: 9 }, comfort: {}, premium: {} } } };
      const { world, company, ctx } = homeWith(['Retail Center', { type: 'Factory', product: 'bread' }], breadOnly);
      company.addStock(world.id, 'flour', 200);
      company.addStock(world.id, 'water', 100);
      company.addStock(world.id, 'yeast', 20);
      const share = Math.floor(dailyBasket(world, ctx.internals).bread * 0.4);

      const summary = runWorldDay(world, ctx);

      const center = productionEntry(summary, 2);
      const bakery = productionEntry(summary, 3);
      expect(bakery.outputs.bread).toBeGreaterThanOrEqual(share);
      expect(center.sold.bread).toBe(share);
      expect(world.getRetailDay().centers[0].fromStock).toEqual({ bread: share });
      expect(center.inputs).toBe(0);
      expect(summary.productionSales).toBe(productionEntry(summary, 1).revenue + bakery.revenue + center.revenue);
    });

    test('sells only what the wallet can pay for; goods bought and not sold stay in stock', () => {
      const { game, world, company, ctx } = homeWith(['Retail Center']);
      company.addStock(world.id, 'bread', 200);
      const price = retailUnitPrice(world, 'bread', ctx);
      game.getMoney().transfer(world, company, world.getBalance() - (3 * price), REASONS.PRODUCTION_SALE);
      const plan = planRetail(world, { bread: 20 }, ctx);

      const result = runRetail(world, plan, ctx);

      expect(result.sold).toEqual({ bread: 3 });
      expect(company.getStock(world.id, 'bread')).toBe(197);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('records the day for the retail panel (D-119); an Independent world records nothing', () => {
      const { world, company, ctx } = homeWith(['Retail Center']);
      company.addStock(world.id, 'bread', 200);
      const basket = dailyBasket(world, ctx.internals);

      runWorldDay(world, ctx);

      const record = world.getRetailDay();
      expect(record.demand).toEqual(basket);
      expect(record.centers).toEqual([expect.objectContaining({ buildingId: 2, fromStock: expect.any(Object) })]);
      expect(record.builtIn.bread).toBeGreaterThan(0);

      const game = createTestGame();
      const other = game.findStellarObject(1);
      runWorldDay(other, createDayContext(game, other));
      expect(other.getRetailDay()).toBeNull();
    });
  });
});
