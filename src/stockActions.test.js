const {
  getCompanyStockState,
  setStockHold,
  loadCompanyStock,
  unloadToCompanyStock,
  sellCompanyCargo
} = require('./stockActions');
const { REASONS } = require('./economy/money');
const { createTestGame, landPlayerAt, createDayContext } = require('./testFixtures');
const { runWorldDay } = require('./economy/worldDay');
const { grantBuilding } = require('./construction');

/** The test universe's Farm World, owned by the player's company with one Farm (id 1, storage 300). */
const HOME_WORLD_ID = 3;
/** Terra, an Earth-like world in System 1 that no company owns. */
const OTHER_WORLD_ID = 1;

/**
 * A started game with the player landed at the company's home world.
 * @returns {{game: Object, world: Object, company: Object, player: Object}} Setup.
 */
function atHome() {
  const game = createTestGame();
  const world = landPlayerAt(game, HOME_WORLD_ID);
  return { game, world, company: game.findCorporation(world.owner), player: game.getPlayer() };
}

describe('company stock actions (M2.2)', () => {
  describe('refusals common to every action at the world', () => {
    test('not docked or landed', () => {
      const game = createTestGame();
      for (const result of [
        getCompanyStockState(game),
        setStockHold(game, 'wheat', true),
        loadCompanyStock(game, 'wheat', 1),
        unloadToCompanyStock(game, 'wheat', 1)
      ]) {
        expect(result).toEqual({ success: false, reason: 'You must be docked or landed at a company world' });
      }
    });

    test('at a world the company doesn\'t own', () => {
      const game = createTestGame();
      landPlayerAt(game, OTHER_WORLD_ID);
      expect(loadCompanyStock(game, 'wheat', 1)).toEqual({ success: false, reason: 'Your company doesn\'t own this world' });
    });

    test('unknown goods and quantities that are not positive whole numbers', () => {
      const { game } = atHome();
      expect(setStockHold(game, 'unobtainium', true).reason).toBe('Unknown good: unobtainium');
      for (const quantity of [0, -1, 1.5, '3', undefined, null]) {
        expect(loadCompanyStock(game, 'wheat', quantity ?? NaN).success).toBe(false);
      }
      expect(unloadToCompanyStock(game, 'wheat', 0).reason).toBe('Enter a whole number of units greater than 0');
    });
  });

  describe('getCompanyStockState', () => {
    test('lists storage, the buildings\' products and every good stored, held or carried', () => {
      const { game, world, company, player } = atHome();
      company.addStock(world.id, 'cotton', 40);
      company.setHeld(world.id, 'wheat', true);
      player.addCompanyCargo('wood', 5);
      player.addCargo('chemicals', 2);

      const state = getCompanyStockState(game);

      expect(state).toEqual(expect.objectContaining({
        success: true, objectId: HOME_WORLD_ID, objectName: world.name, companyName: company.name,
        capacity: 300, used: 40
      }));
      expect(state.cargoSpaceLeft).toBe(1000 - 5 - 2);
      expect(state.goods.map(good => good.goodName).sort()).toEqual(['chemicals', 'cotton', 'wheat', 'wood']);
      expect(state.goods.find(good => good.goodName === 'wheat')).toEqual(expect.objectContaining({ held: true, stock: 0 }));
      expect(state.goods.find(good => good.goodName === 'wood')).toEqual(expect.objectContaining({ companyCargo: 5 }));
      expect(state.goods.find(good => good.goodName === 'chemicals')).toEqual(expect.objectContaining({ playerCargo: 2 }));
      expect(state.buildings).toEqual([expect.objectContaining({ id: 1, type: 'Farm', product: 'wheat', marketFull: false })]);
    });

    test('lists a Factory with its recipe, and the goods it makes and uses (M2.3)', () => {
      const { game, world } = atHome();
      expect(grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes())).toBe(true);
      const factoryId = world.buildings.list().at(-1).id;
      world.buildings.setProduct(factoryId, 'bread');

      const state = getCompanyStockState(game);

      expect(state.buildings.find(building => building.id === factoryId)).toEqual(expect.objectContaining({
        type: 'Factory', product: 'bread', productLabel: 'Bake bread', makes: ['bread'],
        uses: ['flour', 'water', 'yeast'], marketFull: false
      }));
      expect(state.goods.map(good => good.goodName)).toEqual(expect.arrayContaining(['bread', 'flour', 'water', 'yeast']));
    });

    test('a Factory with no recipe is listed as having none, and adds no goods', () => {
      const { game, world } = atHome();
      expect(grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes())).toBe(true);
      const factoryId = world.buildings.list().at(-1).id;
      world.buildings.setProduct(factoryId, null);

      const state = getCompanyStockState(game);

      expect(state.buildings.find(building => building.id === factoryId)).toEqual(expect.objectContaining({
        product: null, productLabel: 'no recipe yet', makes: [], uses: []
      }));
      expect(state.goods.map(good => good.goodName)).toEqual(['wheat']);
    });

    test('the retail tab lists the basket by tier, and the last day\'s retail once a day has run (M2.4, D-119)', () => {
      const { game, world, company } = atHome();
      expect(grantBuilding(world, 'Retail Center', game.getBuildingsData(), game.getRecipes())).toBe(true);
      const before = getCompanyStockState(game).retail;
      expect(before).toEqual(expect.objectContaining({ centerCount: 1, sharePercent: 40, hasLastDay: false, centers: [] }));
      expect(before.goods.map(good => good.tier)).toEqual(expect.arrayContaining(['basic', 'comfort', 'premium']));
      expect(before.goods.find(good => good.goodName === 'bread')).toEqual(expect.objectContaining({
        label: 'Bread', tier: 'basic', centers: 0, builtIn: 0
      }));

      company.addStock(world.id, 'bread', 200);
      runWorldDay(world, createDayContext(game, world));

      const after = getCompanyStockState(game).retail;
      const bread = after.goods.find(good => good.goodName === 'bread');
      expect(after.hasLastDay).toBe(true);
      expect(bread.centers).toBeGreaterThan(0);
      expect(bread.centers + bread.builtIn + bread.short).toBe(bread.wanted);
      expect(after.centers).toEqual([expect.objectContaining({ id: world.buildings.list().at(-1).id,
        label: 'Retail Center', units: expect.any(Number), revenue: expect.any(Number) })]);
    });

    test('flags a building whose market is full (D-79)', () => {
      const { game, world } = atHome();
      world.adjustMarketStock('wheat', 100000);
      expect(getCompanyStockState(game).buildings[0].marketFull).toBe(true);
    });
  });

  describe('setStockHold', () => {
    test('turns a hold on and off (D-95)', () => {
      const { game, world, company } = atHome();
      expect(setStockHold(game, 'wheat', true)).toEqual(expect.objectContaining({ success: true, held: true }));
      expect(company.isHeld(world.id, 'wheat')).toBe(true);
      expect(setStockHold(game, 'wheat', false).held).toBe(false);
      expect(company.isHeld(world.id, 'wheat')).toBe(false);
    });
  });

  describe('loading and unloading (D-67, D-96)', () => {
    test('load moves stock into the company\'s cargo; no money moves', () => {
      const { game, world, company, player } = atHome();
      company.addStock(world.id, 'wheat', 100);
      const cash = [company.getBalance(), player.getBalance()];

      const result = loadCompanyStock(game, 'wheat', 60);

      expect(result.success).toBe(true);
      expect(result.message).toContain('60');
      expect(company.getStock(world.id, 'wheat')).toBe(40);
      expect(player.getCompanyCargoQuantity('wheat')).toBe(60);
      expect(player.getCargoQuantity('wheat')).toBe(0);
      expect([company.getBalance(), player.getBalance()]).toEqual(cash);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('load refuses more than is stored, or more than the hold takes', () => {
      const { game, world, company, player } = atHome();
      company.addStock(world.id, 'wheat', 10);
      expect(loadCompanyStock(game, 'wheat', 11).reason).toBe('The company has only 10 units stored here');
      player.addCargo('metalOre', 995);
      expect(loadCompanyStock(game, 'wheat', 10).reason).toBe('Not enough hold space: need 10.00 tons, 5.00 free');
      expect(company.getStock(world.id, 'wheat')).toBe(10);
    });

    test('unload puts the company\'s cargo back into stock', () => {
      const { game, world, company, player } = atHome();
      player.addCompanyCargo('wheat', 30);
      expect(unloadToCompanyStock(game, 'wheat', 30).success).toBe(true);
      expect(company.getStock(world.id, 'wheat')).toBe(30);
      expect(player.getCompanyCargoQuantity('wheat')).toBe(0);
    });

    test('the player\'s own goods go into stock as an investment in kind', () => {
      const { game, world, company, player } = atHome();
      player.addCargo('chemicals', 8);
      const result = unloadToCompanyStock(game, 'chemicals', 8, 'player');
      expect(result.success).toBe(true);
      expect(result.message).toContain('your own');
      expect(company.getStock(world.id, 'chemicals')).toBe(8);
      expect(player.getCargoQuantity('chemicals')).toBe(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('unload refuses more than the hold has, or more than storage takes', () => {
      const { game, world, company, player } = atHome();
      player.addCompanyCargo('wheat', 5);
      expect(unloadToCompanyStock(game, 'wheat', 6).reason).toBe('You have only 5 units in the hold');
      expect(unloadToCompanyStock(game, 'wheat', 1, 'player').reason).toBe('You have only 0 units in the hold');
      company.addStock(world.id, 'cotton', 298);
      expect(unloadToCompanyStock(game, 'wheat', 5).reason).toBe('Storage has room for only 2.00 more tons');
      expect(player.getCompanyCargoQuantity('wheat')).toBe(5);
    });

    test('storage counts tons: light goods fit where heavy ones don\'t (D-101)', () => {
      const { game, world, company, player } = atHome();
      company.addStock(world.id, 'wheat', 299);
      player.addCompanyCargo('jewelry', 100); // 1 t
      player.addCompanyCargo('wheat', 2);
      expect(unloadToCompanyStock(game, 'wheat', 2).success).toBe(false);
      expect(unloadToCompanyStock(game, 'jewelry', 100).success).toBe(true);
      expect(getCompanyStockState(game).used).toBe(300);
    });

    test('company cargo counts against the hold for the player\'s own purchases', () => {
      const { game, player } = atHome();
      player.addCompanyCargo('wheat', 1000);
      expect(game.getMarket().cargoSpaceLeft(player)).toBe(0);
      expect(game.buyGood(HOME_WORLD_ID, 'wheat', 1).success).toBe(false);
    });
  });

  describe('sellCompanyCargo (D-96)', () => {
    test('sells at any market, the world paying the company', () => {
      const game = createTestGame();
      landPlayerAt(game, OTHER_WORLD_ID);
      const player = game.getPlayer();
      const company = player.corporation;
      player.addCompanyCargo('wheat', 10);
      const cash = [company.getBalance(), player.getBalance()];
      const transfers = [];
      const money = game.getMoney();
      const transfer = money.transfer.bind(money);
      money.transfer = (from, to, amount, reason, options) => {
        transfers.push(reason);
        return transfer(from, to, amount, reason, options);
      };

      const result = sellCompanyCargo(game, OTHER_WORLD_ID, 'wheat', 10);

      expect(result.success).toBe(true);
      expect(result.message).toContain(company.name);
      expect(company.getBalance()).toBe(cash[0] + result.total);
      expect(player.getBalance()).toBe(cash[1]);
      expect(player.getCompanyCargoQuantity('wheat')).toBe(0);
      expect(transfers).toEqual([REASONS.COMPANY_CARGO_SALE]);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('refuses more than the company has in the hold, and the player\'s own cargo isn\'t sold for it', () => {
      const game = createTestGame();
      landPlayerAt(game, OTHER_WORLD_ID);
      game.getPlayer().addCargo('wheat', 10);
      const result = sellCompanyCargo(game, OTHER_WORLD_ID, 'wheat', 1);
      expect(result.success).toBe(false);
      expect(game.getPlayer().getCargoQuantity('wheat')).toBe(10);
    });

    test('refuses without a company', () => {
      const game = createTestGame();
      landPlayerAt(game, OTHER_WORLD_ID);
      game.getPlayer().corporation = null;
      expect(sellCompanyCargo(game, OTHER_WORLD_ID, 'wheat', 1)).toEqual(expect.objectContaining({
        success: false, reason: 'You have no company to act for'
      }));
    });
  });
});
