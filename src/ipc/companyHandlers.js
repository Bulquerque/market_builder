/**
 * IPC handlers for company money: the player investing in a company, its credit line with the bank (borrowing,
 * repaying and paying off, M1.9), and the cash its factories keep back from buying inputs (M2.3, D-110). Also the list of worlds a company runs (M1.8).
 * Every movement goes through `src/economy/companyFinance.js` or `src/bank.js`, and the game's `Money`.
 *
 * The rest of the company handlers (profile, dividends, shares) still live in `src/windowManager.js`; M1.10
 * moves them here (#50).
 */
const { getCompanyWorlds } = require('../companyWorlds');
const { transferToCompany } = require('../economy/companyFinance');
const { borrow, repay } = require('../bank');

/**
 * English fallbacks for each finance result, used only when a message key is missing.
 * @type {Readonly<Object<string, string>>}
 */
const FALLBACKS = Object.freeze({
  invalid_amount: 'Enter a whole number of credits greater than 0.',
  insufficient_credits: 'You only have {available} cr.',
  insufficient_cash: '{companyName} only has {available} cr.',
  bank_reserves_short: 'The bank can lend at most {available} cr right now.',
  credit_limit: 'The bank will lend {companyName} at most {available} cr more.',
  no_debt: '{companyName} owes the bank nothing.',
  invested: 'You put {amount} cr into {companyName}.',
  loan_taken: '{companyName} borrowed {amount} cr from the bank.',
  loan_repaid: '{companyName} repaid {amount} cr to the bank.',
  invalid_reserve: 'Enter a whole number of credits, 0 or more.',
  reserve_set: '{companyName}\'s factories will keep {amount} cr back when buying inputs.'
});

/**
 * Register the company money handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.findPlayerControlledCorporation - `(name) => Corporation|null`.
 * @param {Function} dependencies.getCompanyManagementState - `(corporation) => Object|null`.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerCompanyHandlers({ ipcMain, getCurrentGame, findPlayerControlledCorporation, getCompanyManagementState, getMessageText });
 */
function registerCompanyHandlers({
  ipcMain,
  getCurrentGame,
  findPlayerControlledCorporation,
  getCompanyManagementState,
  getMessageText
}) {
  /**
   * Turn a finance result into the reply the company window shows.
   * @param {Object} corporation - Company acted on.
   * @param {{success: boolean, reason?: string, vars?: Object}} result - From companyFinance.
   * @param {string} successKey - Result key used on success.
   * @param {Object} [extra={}] - `vars`: more values for the message.
   * @returns {Object} `{ success, reason?, message, company, ... }`.
   * @example
   * reply(company, result, 'invested', {});
   */
  function reply(corporation, result, successKey, extra = {}) {
    const key = result.success ? successKey : result.reason;
    const vars = { companyName: corporation.name, ...(result.vars || {}), ...(extra.vars || {}) };
    return {
      success: result.success,
      ...(result.success ? {} : { reason: result.reason }),
      message: getMessageText(`company_management.results.${key}`, vars, FALLBACKS[key] || ''),
      company: getCompanyManagementState(corporation)
    };
  }

  // IPC: The worlds a player's company runs, for the company window's Worlds tab (D-138). View only.
  ipcMain.handle('get-company-worlds', (event, payload = {}) => {
    const corporation = findPlayerControlledCorporation(payload.companyName);
    return { worlds: corporation ? getCompanyWorlds(getCurrentGame(), corporation) : [] };
  });

  // IPC: Move some of the player's own credits into a company they control.
  ipcMain.handle('transfer-to-company', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    const result = transferToCompany(game.getMoney(), game.getPlayer(), corporation, amount);
    return reply(corporation, result, 'invested', { vars: { amount } });
  });

  // IPC: Borrow on the company's credit line, out of the bank's reserves (M1.9). From anywhere (D-143).
  ipcMain.handle('take-company-loan', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    return reply(corporation, borrow(game, corporation, Number(payload.amount)), 'loan_taken');
  });

  // IPC: Pay back part of what the company owes, never more than all of it. With `payOff: true` it pays whatever is
  // owed, read here rather than from the renderer so a stale figure can't underpay.
  ipcMain.handle('make-company-loan-payment', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = payload.payOff === true ? corporation.getOutstandingDebt() : Number(payload.amount);
    return reply(corporation, repay(game, corporation, amount), 'loan_repaid');
  });

  // IPC: Set the cash the company's factories keep back from buying inputs (D-110). No money moves.
  ipcMain.handle('set-company-cash-reserve', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    let result;
    if (payload.amount === '' || payload.amount === null || !Number.isInteger(amount) || amount < 0) {
      result = { success: false, reason: 'invalid_reserve' };
    } else {
      corporation.setFactoryCashReserve(amount);
      result = { success: true };
    }
    return reply(corporation, result, 'reserve_set', { vars: { amount } });
  });
}

module.exports = { registerCompanyHandlers };
