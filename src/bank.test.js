const {
  DEFAULT_CREDIT_TUNING,
  getCreditTuning,
  creditTier,
  describeCredit,
  borrow,
  repay,
  runInterest
} = require('./bank');
const { buildingBookValue, createBuildingPricer, companyCollateral } = require('./companyValue');
const { loadInternals } = require('./internals');
const { REASONS } = require('./economy/money');
const { createTestGame, giveCredits } = require('./testFixtures');

/**
 * A started game and its player company, with one tier unless told otherwise, so rates are easy to work out.
 * @param {Object} [credit] - `credit` tuning block.
 * @returns {{game: Object, company: Object, bankStart: number}} The game, company and the bank's opening balance.
 * @example
 * const { game, company } = setup();
 */
function setup(credit) {
  const game = createTestGame(credit ? { credit } : {});
  return { game, company: game.getPlayer().corporation, bankStart: game.getBank().getBalance() };
}

const FLAT_RATE = Object.freeze({ limitShare: 0.5, tiers: [{ rating: 'A', maxLeverage: null, weeklyRate: 0.02 }] });

describe('credit tuning', () => {
  test('the shipped values match the defaults, and anything unusable falls back', () => {
    expect(getCreditTuning(loadInternals())).toEqual(DEFAULT_CREDIT_TUNING);
    expect(getCreditTuning()).toEqual(DEFAULT_CREDIT_TUNING);
    expect(getCreditTuning({ credit: { limitShare: -1, tiers: [] } })).toEqual(DEFAULT_CREDIT_TUNING);
  });

  test.each([
    ['out of order', [{ rating: 'A', maxLeverage: 0.5, weeklyRate: 0.01 }, { rating: 'B', maxLeverage: 0.2, weeklyRate: 0.02 },
      { rating: 'C', maxLeverage: null, weeklyRate: 0.03 }]],
    ['with no open last tier', [{ rating: 'A', maxLeverage: 0.5, weeklyRate: 0.01 }]],
    ['with a negative rate', [{ rating: 'A', maxLeverage: null, weeklyRate: -0.01 }]]
  ])('tiers %s are refused', (_, tiers) => {
    expect(getCreditTuning({ credit: { tiers } }).tiers).toEqual(DEFAULT_CREDIT_TUNING.tiers);
  });
});

// Salvaged from closed PR #46 (bda5296): size is not risk, leverage is.
describe('creditTier', () => {
  test('a big debt well covered rates better than a small one that is not', () => {
    expect(creditTier(50000, 1000000).weeklyRate).toBeLessThan(creditTier(900, 1000).weeklyRate);
  });

  test.each([[0, 'AAA'], [100, 'AAA'], [101, 'AA'], [200, 'AA'], [350, 'A'], [500, 'BBB'], [501, 'CCC'], [2000, 'CCC']])(
    'owing %i against 1000 rates %s', (debt, rating) => {
      expect(creditTier(debt, 1000).rating).toBe(rating);
    });

  test('no debt is the best tier even with nothing behind it; debt with nothing behind it is the worst', () => {
    expect(creditTier(0, 0).rating).toBe('AAA');
    expect(creditTier(1, 0).rating).toBe('CCC');
  });
});

describe('collateral (D-141)', () => {
  test('a building counts at its build credits plus its goods at base value', () => {
    expect(buildingBookValue({ buildCost: { credits: 500, goods: { lumber: 5, unknown: 9 } } }, { lumber: { value: 20 } })).toBe(600);
    expect(buildingBookValue(undefined, {})).toBe(0);
  });

  test('finished buildings and stock raise it; cash and buildings under construction do not', () => {
    const { game, company } = setup();
    const home = game.findStellarObject(company.getHomeWorldId());
    const farm = createBuildingPricer(game)(home);
    expect(farm).toBeGreaterThan(0);
    expect(companyCollateral(game, company)).toBe(home.value + farm);

    giveCredits(company, 9000, game.getMoney());
    home.buildings.enqueue('Farm', { label: 'Farm', ticks: 4, product: 'cotton' });
    expect(companyCollateral(game, company)).toBe(home.value + farm);

    home.buildings.add('Farm', { product: 'cotton' });
    company.addStock(home.id, 'wheat', 100);
    const wheat = game.getStockPricer()(home.id, 'wheat');
    expect(companyCollateral(game, company)).toBe(home.value + 2 * farm + 100 * wheat);
  });
});

describe('borrow', () => {
  test('moves credits from the bank to the company and leaves the limit where it was', () => {
    const { game, company, bankStart } = setup();
    const cash = company.getBalance();
    const before = describeCredit(game, company);

    expect(borrow(game, company, 5000)).toEqual({ success: true, vars: { amount: 5000 } });

    const after = describeCredit(game, company);
    expect(company.getBalance()).toBe(cash + 5000);
    expect(game.getBank().getBalance()).toBe(bankStart - 5000);
    expect(after.limit).toBe(before.limit);
    expect(after.available).toBe(before.available - 5000);
    expect(after.debt).toBe(5000);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('lends exactly up to the limit and not a credit more', () => {
    const { game, company } = setup();
    const { limit, collateral } = describeCredit(game, company);
    expect(limit).toBe(Math.floor(collateral / 2));
    expect(borrow(game, company, limit + 1)).toEqual({ success: false, reason: 'credit_limit', vars: { available: limit } });
    expect(borrow(game, company, limit).success).toBe(true);
    expect(borrow(game, company, 1)).toEqual({ success: false, reason: 'credit_limit', vars: { available: 0 } });
    expect(describeCredit(game, company).rating).toBe('BBB');
  });

  test('can lend no more than the bank holds', () => {
    const { game, company } = setup();
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), game.getBank().getBalance() - 100, REASONS.RECIRCULATION);
    expect(describeCredit(game, company).available).toBe(100);
    expect(borrow(game, company, 101)).toEqual({ success: false, reason: 'bank_reserves_short', vars: { available: 100 } });
    expect(company.getOutstandingDebt()).toBe(0);
  });

  test.each([[0], [-5], [2.5], [Number.NaN]])('refuses %p', (amount) => {
    const { game, company } = setup();
    expect(borrow(game, company, amount).reason).toBe('invalid_amount');
  });

  test('a debt left above the limit when collateral falls shows nothing available, at the top rate', () => {
    const { game, company } = setup();
    borrow(game, company, describeCredit(game, company).limit);
    game.findStellarObject(company.getHomeWorldId()).value = 1000;
    expect(describeCredit(game, company)).toEqual(expect.objectContaining({ available: 0, rating: 'CCC' }));
    expect(borrow(game, company, 1).reason).toBe('credit_limit');
  });
});

describe('repay', () => {
  // Salvaged from closed PR #46 (336dfdf): an overpayment used to destroy the difference.
  test('never takes more than is owed', () => {
    const { game, company, bankStart } = setup();
    borrow(game, company, 5000);
    const cash = company.getBalance();
    expect(repay(game, company, 9000)).toEqual({ success: true, vars: { amount: 5000 } });
    expect(company.getBalance()).toBe(cash - 5000);
    expect(company.getOutstandingDebt()).toBe(0);
    expect(game.getBank().getBalance()).toBe(bankStart);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('is refused with nothing owed, for a bad amount, and beyond the company\'s cash', () => {
    const { game, company } = setup();
    expect(repay(game, company, 10).reason).toBe('no_debt');
    borrow(game, company, 5000);
    expect(repay(game, company, 0).reason).toBe('invalid_amount');
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() + 50, REASONS.UPKEEP, { allowOverdraft: true });
    expect(repay(game, company, 100)).toEqual({ success: false, reason: 'insufficient_cash', vars: { available: 0 } });
    expect(company.getOutstandingDebt()).toBe(5000);
  });
});

describe('runInterest', () => {
  /**
   * Run a number of days' interest work, the last one ending the week.
   * @param {Object} game - The game.
   * @param {number} days - Days, at least 1.
   * @returns {Object[]} What the last day took.
   */
  const runDays = (game, days) => {
    for (let day = 1; day < days; day++) {
      expect(runInterest(game, false)).toEqual([]);
    }
    return runInterest(game, true);
  };

  test('takes a week\'s interest at the week\'s end, into the bank', () => {
    const { game, company, bankStart } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    const cash = company.getBalance();
    expect(runDays(game, 7)).toEqual([{ companyName: company.name, amount: 200, weeklyRate: 0.02, averageDebt: 10000 }]);
    expect(company.getBalance()).toBe(cash - 200);
    expect(company.getOutstandingDebt()).toBe(10000);
    expect(game.getBank().getBalance()).toBe(bankStart - 10000 + 200);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('is charged on the days owed, so paying off before the week ends isn\'t free', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 7000);
    for (let day = 1; day <= 4; day++) runInterest(game, false);
    repay(game, company, 7000);
    expect(runDays(game, 3)).toEqual([expect.objectContaining({ amount: 80, averageDebt: 4000 })]);
    expect(runDays(game, 7)).toEqual([]);
  });

  test('can overdraw a company that is out of cash', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() - 50, REASONS.UPKEEP);
    runDays(game, 7);
    expect(company.getBalance()).toBe(-150);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a company that owes nothing pays nothing', () => {
    const { game } = setup();
    expect(runDays(game, 7)).toEqual([]);
  });

  test('the daily cycle takes it on day 7 and marks the player\'s company', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    const { days } = game.advanceTicks(70, 'wait');
    expect(days.map(day => day.interest.length)).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(days[6].interest[0]).toEqual(expect.objectContaining({ companyName: company.name, amount: 200, isPlayer: true }));
  });
});
