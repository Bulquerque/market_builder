const { splitWhole, tradeWithMarket } = require('./marketTrade');
const { REASONS } = require('./money');
const { createTestGame, giveCredits } = require('../testFixtures');

/** The test universe's Farm World, owned by the player's company. */
const HOME_WORLD_ID = 3;

/**
 * A started game, its home world, the company, and a trade context.
 * @returns {{game: Object, world: Object, company: Object, ctx: Object}} Fixtures.
 */
function setUp() {
  const game = createTestGame();
  const world = game.findStellarObject(HOME_WORLD_ID);
  const company = game.findCorporation(world.owner);
  const ctx = { money: game.getMoney(), goodsData: game.getMarket().getGoodsData(), internals: game.getInternals() };
  return { game, world, company, ctx };
}

describe('trading with a world\'s market (moved from worldDay.js in M2.3)', () => {
  test('splitWhole separates whole units from the fraction carried', () => {
    expect(splitWhole(30.25)).toEqual({ whole: 30, carry: expect.closeTo(0.25) });
  });

  test('buying moves goods out of the market and credits from the buyer to the world', () => {
    const { game, world, company, ctx } = setUp();
    const stockBefore = world.getMarketStock('wheat');

    const bought = tradeWithMarket(world, 'wheat', 30, 'buy', company, REASONS.FACTORY_INPUT, ctx);

    expect(bought.units).toBe(30);
    expect(world.getMarketStock('wheat')).toBe(stockBefore - 30);
    expect(game.getMoney().transferredByReason[REASONS.FACTORY_INPUT]).toBe(bought.credits);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a price cap stops buying before a transaction priced above it (M2.4)', () => {
    const { world, company, ctx } = setUp();
    giveCredits(company, 50000, ctx.money);
    const first = tradeWithMarket(world, 'wheat', 1, 'buy', company, REASONS.RETAIL_STOCK, ctx);

    expect(tradeWithMarket(world, 'wheat', 30, 'buy', company, REASONS.RETAIL_STOCK, ctx,
      { maxUnitPrice: first.credits - 1 })).toEqual({ units: 0, credits: 0 });
    expect(tradeWithMarket(world, 'wheat', 5, 'buy', company, REASONS.RETAIL_STOCK, ctx,
      { maxUnitPrice: first.credits * 10 }).units).toBe(5);
  });

  test('a budget caps what a buyer spends, however much it holds (D-110)', () => {
    const { world, company, ctx } = setUp();
    giveCredits(company, 50000, ctx.money);

    const bought = tradeWithMarket(world, 'wheat', 300, 'buy', company, REASONS.FACTORY_INPUT, ctx, { budget: 50 });

    expect(bought.credits).toBeLessThanOrEqual(50);
    expect(bought.units).toBeGreaterThan(0);
    expect(bought.units).toBeLessThan(300);
    expect(tradeWithMarket(world, 'wheat', 10, 'buy', company, REASONS.FACTORY_INPUT, ctx, { budget: 0 }))
      .toEqual({ units: 0, credits: 0 });
  });

  test('buying stops when the market runs out', () => {
    const { world, company, ctx } = setUp();
    giveCredits(company, 50000, ctx.money);
    world.adjustMarketStock('yeast', 12 - world.getMarketStock('yeast'));

    expect(tradeWithMarket(world, 'yeast', 40, 'buy', company, REASONS.FACTORY_INPUT, ctx).units).toBe(12);
  });
});
