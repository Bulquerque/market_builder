const { getEconomyOverview, getWorldEconomy, compareGood, estimateBuilding } = require('./economyPanel');
const { estimateNewBuilding, estimateSwitch } = require('./economy/estimates');
const { quote } = require('./pricing');
const { createTestGame, setMarketStock } = require('./testFixtures');

describe('economyPanel (M1.10, D-146)', () => {
  // The player starts in system 1 and has explored it and system 3, their company's; system 2 is unexplored.
  const HOME = 3;
  const UNEXPLORED = 2;

  test('lists only worlds in explored systems, nearest first, and grows as the player explores', () => {
    const game = createTestGame();
    const { worlds, goods } = getEconomyOverview(game);
    expect(worlds.map(({ id, distanceTicks, isOwn }) => ({ id, distanceTicks, isOwn }))).toEqual([
      { id: 1, distanceTicks: 0, isOwn: false },
      { id: HOME, distanceTicks: 8, isOwn: true }
    ]);
    expect(goods.map(({ label }) => label)).toEqual(goods.map(({ label }) => label).sort((a, b) => a.localeCompare(b)));

    game.addExploredSystem(2);
    expect(getEconomyOverview(game).worlds.map(({ id }) => id)).toContain(UNEXPLORED);
  });

  test('refuses an unexplored or unknown world in every request', () => {
    const game = createTestGame();
    for (const worldId of [UNEXPLORED, 99, undefined]) {
      expect(getWorldEconomy(game, worldId)).toBeNull();
      expect(estimateBuilding(game, { worldId, buildingType: 'Farm', product: 'wheat' })).toBeNull();
    }
    expect(compareGood(game, 'wheat').worlds.map(({ id }) => id)).not.toContain(UNEXPLORED);
    expect(compareGood(game, 'gossip')).toBeNull();
    expect(compareGood(game, 'constructor')).toBeNull();
  });

  test('shows the prices a trade there is quoted, daily use, and a full market', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME);
    const good = name => getWorldEconomy(game, HOME).goods.find(({ goodName }) => goodName === name);
    const quoted = side => quote(world, 'bread', 1, side, game.getMarket().getGoodsData(), game.getInternals()).unitPrice;
    expect(good('bread')).toEqual(expect.objectContaining({ buyPrice: quoted('buy'), sellPrice: quoted('sell'),
      stock: world.getMarketStock('bread'), full: false }));
    expect(good('bread').peopleUse).toBeGreaterThan(0);

    setMarketStock(world, 'wheat', 1000000);
    expect(good('wheat').full).toBe(true);
  });

  test('offers only buildings that make or sell something', () => {
    const { buildings } = getWorldEconomy(createTestGame(), HOME);
    const types = buildings.map(({ type }) => type);
    expect(types).toEqual(expect.arrayContaining(['Farm', 'Factory', 'Retail Center']));
    expect(types).not.toContain('Warehouse');
    expect(buildings.find(({ type }) => type === 'Retail Center').products).toEqual([]);
    expect(buildings.find(({ type }) => type === 'Factory').products).toContainEqual({ goodName: 'flour', label: 'Mill wheat into flour' });
  });

  test('compares a good across worlds, best price for a seller first', () => {
    const { worlds } = compareGood(createTestGame(), 'bread');
    expect(worlds).toHaveLength(2);
    expect(worlds[0].good.sellPrice).toBeGreaterThanOrEqual(worlds[1].good.sellPrice);
  });

  test('estimates a new building or a switch, and refuses what could not be built', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME);
    const company = game.getPlayer().corporation;
    expect(estimateBuilding(game, { worldId: HOME, buildingType: 'Factory', product: 'flour' }))
      .toEqual({ perDay: estimateNewBuilding(game, world, company, 'Factory', 'flour') });
    expect(estimateBuilding(game, { worldId: HOME, buildingId: 1, product: 'cotton' }))
      .toEqual({ perDay: estimateSwitch(game, world, company, 1, 'cotton') });
    expect(estimateBuilding(game, { worldId: HOME, buildingType: 'Retail Center' })).toEqual({ perDay: expect.any(Number) });
    expect(estimateBuilding(game, { worldId: 1, buildingType: 'Farm', product: 'wheat' })).toEqual({ perDay: expect.any(Number) });
    for (const request of [
      { buildingType: 'Farm', product: 'flour' }, { buildingType: 'Farm' }, { buildingType: 'Warehouse' },
      { buildingType: 'Retail Center', product: 'wheat' }, { buildingId: 99, product: 'cotton' }, {}
    ]) {
      expect(estimateBuilding(game, { worldId: HOME, ...request })).toBeNull();
    }
  });
});
