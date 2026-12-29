const { valueTransfers } = require('./transferValues');
const { runWorldDay } = require('./worldDay');
const { stockUnitValue } = require('./companyStock');
const { grantBuilding } = require('../construction');
const { createTestGame, createDayContext, giveCredits, setMarketStock, productionEntry } = require('../testFixtures');

/**
 * A home world whose company runs more buildings, with its day context.
 * @param {string[][]} buildings - `[type, product]` of each building to add to the Farm.
 * @returns {{game: Object, world: Object, ctx: Object}} The game, world and context.
 * @example
 * const { world, ctx } = worldWith([['Factory', 'flour']]);
 */
function worldWith(buildings) {
  const game = createTestGame();
  const world = game.findStellarObject(3);
  giveCredits(world.owner && game.findCorporation(world.owner), 50000, game.getMoney());
  for (const [type, product] of buildings) {
    grantBuilding(world, type, game.getBuildingsData(), game.getRecipes());
    if (product) world.buildings.setProduct(world.buildings.list().at(-1).id, product);
  }
  return { game, world, ctx: createDayContext(game, world) };
}

/**
 * Build a production entry with nothing in it but what is given.
 * @param {Object} fields - Fields to set.
 * @returns {Object} The entry.
 * @example
 * entry({ product: 'wheat', upkeep: 60 });
 */
function entry(fields) {
  return { buildingType: 'Farm', product: null, revenue: 0, inputs: 0, upkeep: 0, outputs: {}, ownOut: {}, ownIn: {}, ownUpkeep: {}, ...fields };
}

const total = (production, field) => production.reduce((sum, building) => sum + building[field], 0);

describe('valueTransfers (M1.10, D-147)', () => {
  const { world, ctx } = worldWith([]);
  const wheatRate = stockUnitValue(world, 'wheat', ctx.goodsData, ctx.internals);

  test('goods pass at what they cost to make when that is below the market\'s price', () => {
    const farm = entry({ product: 'wheat', upkeep: 60, outputs: { wheat: 60 }, ownOut: { wheat: 60 } });
    const mill = entry({ buildingType: 'Factory', product: 'flour', upkeep: 20, outputs: { flour: 60 }, revenue: 500, ownIn: { wheat: 60 } });
    expect(wheatRate).toBeGreaterThan(1);
    valueTransfers(world, [farm, mill], ctx);
    expect([farm.passedOut, farm.net]).toEqual([60, 0]);
    expect([mill.passedIn, mill.net]).toEqual([60, 420]);
  });

  test('and at the market\'s price when they cost more, so a costly maker still shows its loss', () => {
    const farm = entry({ product: 'wheat', upkeep: 6000, outputs: { wheat: 60 }, ownOut: { wheat: 60 } });
    const mill = entry({ buildingType: 'Factory', product: 'flour', ownIn: { wheat: 60 } });
    valueTransfers(world, [farm, mill], ctx);
    expect(farm.passedOut).toBe(Math.round(wheatRate * 60));
    expect(farm.net).toBe(farm.passedOut - 6000);
    expect(mill.passedIn).toBe(farm.passedOut);
  });

  test('only the part passed on is credited: the rest was sold, or stays in stock', () => {
    const farm = entry({ product: 'wheat', upkeep: 60, revenue: 90, outputs: { wheat: 60 }, ownOut: { wheat: 30 } });
    const mill = entry({ buildingType: 'Factory', product: 'flour', ownIn: { wheat: 20 } });
    valueTransfers(world, [farm, mill], ctx);
    expect([farm.passedOut, mill.passedIn]).toEqual([20, 20]);
  });

  test('goods from older stock are free to the building that uses them', () => {
    const mill = entry({ buildingType: 'Factory', product: 'flour', upkeep: 20, ownIn: { wheat: 60 } });
    valueTransfers(world, [mill], ctx);
    expect([mill.passedIn, mill.net]).toEqual([0, -20]);
  });

  test('a cost shared by two products splits by what they sell for, and never more than is spent', () => {
    const butcher = entry({ buildingType: 'Factory', product: 'meat', upkeep: 10, outputs: { flour: 10, wheat: 10 }, ownOut: { flour: 10, wheat: 10 } });
    const shop = entry({ buildingType: 'Retail Center', ownIn: { flour: 10, wheat: 10 } });
    valueTransfers(world, [butcher, shop], ctx);
    expect(butcher.passedOut).toBe(10);
    expect(shop.passedIn).toBe(10);
  });

  test('odd amounts shared between users still add up to the credit', () => {
    const farm = entry({ product: 'wheat', upkeep: 100, outputs: { wheat: 70 }, ownOut: { wheat: 70 } });
    const users = [23, 24, 23].map(units => entry({ buildingType: 'Factory', product: 'flour', ownIn: { wheat: units } }));
    valueTransfers(world, [farm, ...users], ctx);
    expect(farm.passedOut).toBe(100);
    expect(total(users, 'passedIn')).toBe(100);
  });

  test('on a real chain, credits equal charges and the nets add up to the world\'s, with money balanced', () => {
    const { game, world: chainWorld, ctx: chainCtx } = worldWith([['Factory', 'flour'], ['Factory', 'bread'], ['Retail Center', null]]);
    setMarketStock(chainWorld, 'wheat', 0);
    let passed = 0;
    for (let day = 0; day < 20; day++) {
      const summary = runWorldDay(chainWorld, chainCtx);
      passed += total(summary.production, 'passedOut');
      expect(total(summary.production, 'passedOut')).toBe(total(summary.production, 'passedIn'));
      expect(total(summary.production, 'net'))
        .toBe(summary.revenue - summary.stockRevenue - summary.upkeep - summary.inputs);
      const farm = productionEntry(summary, 1);
      expect(farm.passedOut).toBeLessThanOrEqual(farm.upkeep + 1);
    }
    expect(passed).toBeGreaterThan(0);
    expect(game.auditMoney().balanced).toBe(true);
  });
});
