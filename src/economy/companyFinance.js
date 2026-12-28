/**
 * Company money movements built on `money.js`: paying for construction and the player investing in a company
 * (borrowing is in src/bank.js). Each function moves money only through `money.transfer()`
 * and checks everything before the first transfer, so a refusal never leaves a payment half made.
 *
 * Results carry a reason code and values, not text; `Game` turns them into localized messages.
 */
const { REASONS } = require('./money');

/**
 * Check an amount of credits a player typed: a positive whole number.
 * @param {*} amount - Candidate amount.
 * @returns {boolean} True when usable.
 * @example
 * isWholeCredits(500); // true
 */
function isWholeCredits(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

/**
 * Build the payment construction uses: the company pays, and when its cash is short the player's own
 * credits make up the gap through an explicit transfer to the company first (an owner investment), so the
 * company's books show the whole cost. Build credits and local goods go to the world being built on;
 * imports go to the galaxy.
 * @param {Object} options - Who is involved.
 * @param {Object} options.money - The game's `Money`.
 * @param {Object|null} options.company - Company paying, or null when the player pays alone.
 * @param {Object} options.player - The player, whose credits top up the company.
 * @param {Object} options.galaxy - The galaxy reserve, paid for imports.
 * @param {Function} [options.getMessage] - `(key, vars, fallback) => string`, for construction messages.
 * @returns {{availableCredits: number, split: Function, pay: Function, getMessage: Function}} The payment
 *   `constructBuilding()` takes. `pay({ world, toWorld, toGalaxy })` returns true when everything was paid;
 *   `split(total)` says who would pay what, `{ companyPays, playerPays }`, and moves nothing.
 * @example
 * const payment = createConstructionPayment({ money, company, player, galaxy, getMessage });
 * constructBuilding(world, 'Farm', buildingsData, payment, pricing); // src/construction.js
 */
function createConstructionPayment({ money, company, player, galaxy, getMessage }) {
  const companyCash = () => (company ? Math.max(0, company.getBalance()) : 0);
  const playerCredits = () => Math.max(0, player?.getBalance?.() || 0);

  return {
    getMessage: (messageKey, vars = {}, fallback = '') =>
      (typeof getMessage === 'function' ? getMessage(messageKey, vars, fallback) : fallback),

    get availableCredits() {
      return companyCash() + playerCredits();
    },

    split(total) {
      const companyPays = Math.min(companyCash(), total);
      return { companyPays, playerPays: total - companyPays };
    },

    pay({ world, toWorld = 0, toGalaxy = 0 }) {
      const total = toWorld + toGalaxy;
      if (total <= 0) return true;
      if (companyCash() + playerCredits() < total) return false;

      const payer = company || player;
      if (company) {
        const gap = total - companyCash();
        if (gap > 0 && !money.transfer(player, company, gap, REASONS.OWNER_INVESTMENT).success) return false;
      }
      if (toWorld > 0 && !money.transfer(payer, world, toWorld, REASONS.CONSTRUCTION).success) return false;
      if (toGalaxy > 0 && !money.transfer(payer, galaxy, toGalaxy, REASONS.CONSTRUCTION_IMPORT).success) return false;
      return true;
    }
  };
}

/**
 * The player puts some of their own credits into a company they control (owner investment).
 * @param {Object} money - The game's `Money`.
 * @param {Object} player - The player.
 * @param {Object} company - The company.
 * @param {*} amount - Credits, a positive whole number.
 * @returns {{success: boolean, reason?: string, vars?: Object}} `invalid_amount` or `insufficient_credits`
 *   (vars: `{ available }`) when refused.
 * @example
 * transferToCompany(money, player, company, 500);
 */
function transferToCompany(money, player, company, amount) {
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  const result = money.transfer(player, company, amount, REASONS.OWNER_INVESTMENT);
  if (!result.success) {
    return { success: false, reason: 'insufficient_credits', vars: { available: result.available } };
  }
  return { success: true, vars: { amount } };
}

module.exports = {
  createConstructionPayment,
  isWholeCredits,
  transferToCompany
};
