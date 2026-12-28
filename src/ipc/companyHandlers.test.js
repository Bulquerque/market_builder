const { registerCompanyHandlers } = require('./companyHandlers');
const { Game } = require('../game');
const { describeCredit } = require('../bank');
const { createBuildingPricer } = require('../companyValue');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('../testFixtures');

/**
 * Register the handlers against a real new game, with the real message file.
 * @returns {{game: Game, company: Object, handlers: Object<string, Function>}} The game, its player company
 *   and the registered handlers.
 * @example
 * const { handlers } = setup();
 */
function setup() {
  const game = new Game(createTestUniverse(), createTestSettings());
  game.initializeGame(createTestPlayerData());
  const handlers = {};
  registerCompanyHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    findPlayerControlledCorporation: name => game.getCorporations().find(corporation => corporation.name === name) || null,
    getCompanyManagementState: corporation => corporation.getCompanyManagementState(game.getUniverse()),
    getMessageText: (key, vars, fallback) =>
      getLocalizedGameMessage('data/default/en-us', key, vars, fallback)
  });
  return { game, company: game.getPlayer().corporation, handlers };
}

describe('get-company-worlds (D-138)', () => {
  test('lists the company\'s worlds with their distance from the ship', () => {
    const { game, company, handlers } = setup();
    const home = game.findStellarObject(company.getHomeWorldId());
    const list = () => handlers['get-company-worlds']({}, { companyName: company.name }).worlds;
    const { cost } = game.getUniverse().findShortestPath(game.getPlayer().location, home.location);
    expect(cost).toBeGreaterThan(0);
    expect(createBuildingPricer(game)(home)).toBeGreaterThan(0);
    expect(list()).toEqual([{
      id: home.id, name: home.name, className: home.className,
      value: home.value + createBuildingPricer(game)(home),
      systemName: game.getUniverse().systems.find(system => system.id === home.location).name,
      slots: home.getBuildingSlots(), distanceTicks: cost
    }]);

    game.getPlayer().moveTo(home.location);
    expect(list()[0].distanceTicks).toBe(0);
    jest.spyOn(game.getUniverse(), 'findShortestPath').mockReturnValue(null);
    expect(list()[0].distanceTicks).toBeNull();
  });

  test('gives nothing for a company the player doesn\'t run', () => {
    expect(setup().handlers['get-company-worlds']({}, { companyName: 'Nobody' })).toEqual({ worlds: [] });
  });
});

describe('company money handlers', () => {
  test('transfer-to-company moves the player\'s credits into the company and says so', () => {
    const { game, company, handlers } = setup();
    const cash = company.getBalance();

    const result = handlers['transfer-to-company']({}, { companyName: company.name, amount: '400' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `You put 400 cr into ${company.name}.`,
      company: expect.objectContaining({ totalCashReserves: cash + 400 })
    }));
    expect(game.getPlayer().getBalance()).toBe(game.getSettings().starting_credits - 400);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([
    ['abc', 'invalid_amount', 'Enter a whole number of credits greater than 0.'],
    ['2.5', 'invalid_amount', 'Enter a whole number of credits greater than 0.'],
    ['999999', 'insufficient_credits', 'You only have 1000 cr.']
  ])('transfer-to-company refuses %p (%s)', (amount, reason, message) => {
    const { game, company, handlers } = setup();
    const result = handlers['transfer-to-company']({}, { companyName: company.name, amount });
    expect(result).toEqual(expect.objectContaining({ success: false, reason, message }));
    expect(game.getPlayer().getBalance()).toBe(1000);
  });

  test('take-company-loan lends out of the bank on the credit line', () => {
    const { game, company, handlers } = setup();
    const bank = game.getBank().getBalance();

    const result = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `${company.name} borrowed 5000 cr from the bank.`,
      company: expect.objectContaining({ outstandingDebt: 5000 })
    }));
    expect(game.getBank().getBalance()).toBe(bank - 5000);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('take-company-loan is refused past the limit, saying how much is left', () => {
    const { game, company, handlers } = setup();
    const { available } = describeCredit(game, company);
    const result = handlers['take-company-loan']({}, { companyName: company.name, amount: String(available + 1) });
    expect(result).toEqual(expect.objectContaining({
      success: false,
      reason: 'credit_limit',
      message: `The bank will lend ${company.name} at most ${available} cr more.`
    }));
    expect(company.getOutstandingDebt()).toBe(0);
  });

  test('make-company-loan-payment repays the bank, and says what was really paid', () => {
    const { game, company, handlers } = setup();
    const pay = (fields) => handlers['make-company-loan-payment']({}, { companyName: company.name, ...fields });
    handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });

    expect(pay({ amount: '1000' }))
      .toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 1000 cr to the bank.` }));
    expect(company.getOutstandingDebt()).toBe(4000);
    expect(pay({ amount: '9000' }))
      .toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 4000 cr to the bank.` }));
    expect(pay({ amount: '10' }))
      .toEqual(expect.objectContaining({ success: false, reason: 'no_debt', message: `${company.name} owes the bank nothing.` }));
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('make-company-loan-payment with payOff pays exactly what is owed', () => {
    const { game, company, handlers } = setup();
    handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });
    handlers['make-company-loan-payment']({}, { companyName: company.name, amount: '1200' });
    const cash = company.getBalance();

    const result = handlers['make-company-loan-payment']({}, { companyName: company.name, payOff: true, amount: '1' });

    expect(result).toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 3800 cr to the bank.` }));
    expect(company.getBalance()).toBe(cash - 3800);
    expect(company.getOutstandingDebt()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('set-company-cash-reserve stores what factories keep back, moves no money, and says so (D-110)', () => {
    const { game, company, handlers } = setup();
    const cash = company.getBalance();

    const result = handlers['set-company-cash-reserve']({}, { companyName: company.name, amount: '2500' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `${company.name}'s factories will keep 2500 cr back when buying inputs.`
    }));
    expect(company.getFactoryCashReserve(1000)).toBe(2500);
    expect(company.getBalance()).toBe(cash);
    expect(handlers['set-company-cash-reserve']({}, { companyName: company.name, amount: '0' }).success).toBe(true);
    expect(company.getFactoryCashReserve(1000)).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([['abc'], ['-5'], ['2.5'], ['']])('set-company-cash-reserve refuses %p', (amount) => {
    const { company, handlers } = setup();
    const result = handlers['set-company-cash-reserve']({}, { companyName: company.name, amount });
    expect(result).toEqual(expect.objectContaining({ success: false, reason: 'invalid_reserve',
      message: 'Enter a whole number of credits, 0 or more.' }));
    expect(company.getFactoryCashReserve(1000)).toBe(1000);
  });

  test('every handler refuses an unknown company or no game', () => {
    const { handlers } = setup();
    expect(handlers['transfer-to-company']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['take-company-loan']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['make-company-loan-payment']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });

    const noGame = {};
    registerCompanyHandlers({
      ipcMain: { handle: (channel, handler) => { noGame[channel] = handler; } },
      getCurrentGame: () => null,
      findPlayerControlledCorporation: () => ({ name: 'Ghost' }),
      getCompanyManagementState: () => null,
      getMessageText: () => ''
    });
    expect(noGame['transfer-to-company']({}, { companyName: 'Ghost', amount: '1' })).toEqual({ success: false });
  });
});
