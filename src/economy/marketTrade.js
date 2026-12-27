/**
 * Trading with a world's own market during the daily cycle: the one chunked trading loop production, factories,
 * stock sales and drift all use, and the whole-unit split their fractions carry on. Moved out of `worldDay.js` in
 * M2.3 so `factories.js` can use it too. Money moves only through `money.transfer()`, market stock only through
 * `world.adjustMarketStock()`.
 */

const { pricingContext, quote, tradeLimit, marketRoom } = require('../pricing');

/** Absorbs floating-point noise when splitting a carried fraction into whole units. */
const ROUNDING_EPSILON = 1e-9;

/**
 * Split an amount into whole units and the fraction left over.
 * @param {number} amount - Unrounded units.
 * @returns {{whole: number, carry: number}} Whole units and the remainder (0 to under 1).
 * @example
 * splitWhole(60.4); // { whole: 60, carry: 0.4 }
 */
function splitWhole(amount) {
  const whole = Math.floor(amount + ROUNDING_EPSILON);
  return { whole, carry: Math.max(0, amount - whole) };
}

/**
 * Trade a good with the world's own market, in as many transactions as the per-trade limit needs, each at the
 * price the last one left (`quote()`), as a trader docked there would. On the `sell` side the counterparty
 * sells to the market and the world's wallet pays; on the `buy` side the counterparty buys from the market
 * and pays the world. Stops when the payer can't cover another unit (or, buying, the budget is spent), when
 * (selling) the market is full (`marketRoom()`, D-79), or (buying) when stock runs out.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units wanted.
 * @param {'buy'|'sell'} side - The counterparty's side, as in `quote()`.
 * @param {Object} counterparty - Money holder trading with the market (a company or the galaxy).
 * @param {string} reason - One of REASONS.
 * @param {Object} ctx - Day context (`money`, `goodsData`, `internals`).
 * @param {Object} [options={}] - Options.
 * @param {number} [options.budget=Infinity] - Most credits the payer may spend (factories keep a cash reserve,
 *   D-110).
 * @param {number} [options.maxUnitPrice=Infinity] - Stop before a transaction priced above this (a Retail Center
 *   buys to resell only below its retail price, M2.4).
 * @returns {{units: number, credits: number}} Units traded and credits paid.
 * @example
 * tradeWithMarket(world, 'wheat', 60, 'sell', company, REASONS.PRODUCTION_SALE, ctx); // { units: 60, credits: 216 }
 * tradeWithMarket(world, 'wheat', 40, 'buy', company, REASONS.FACTORY_INPUT, ctx, { budget: 200 });
 */
function tradeWithMarket(world, goodName, units, side, counterparty, reason, ctx, options = {}) {
  const payer = side === 'sell' ? world : counterparty;
  const payee = side === 'sell' ? counterparty : world;
  const stockChange = side === 'sell' ? 1 : -1;
  const budget = Number.isFinite(options.budget) ? Math.max(0, options.budget) : Infinity;
  const maxUnitPrice = Number.isFinite(options.maxUnitPrice) ? options.maxUnitPrice : Infinity;
  let traded = 0;
  let credits = 0;
  while (traded < units) {
    const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
    let size = Math.min(units - traded, tradeLimit(priceCtx, ctx.internals));
    size = side === 'buy'
      ? Math.min(size, world.getMarketStock(goodName))
      : Math.min(size, marketRoom(priceCtx, world.getMarketStock(goodName), ctx.internals));
    if (size <= 0) break;
    const offer = quote(world, goodName, size, side, ctx.goodsData, ctx.internals);
    if (!offer.success || offer.unitPrice > maxUnitPrice) break;
    const spendable = Math.min(payer.getBalance(), budget - credits);
    const affordable = Math.min(size, Math.floor(spendable / offer.unitPrice));
    if (affordable <= 0) break;
    const total = affordable * offer.unitPrice;
    if (!ctx.money.transfer(payer, payee, total, reason).success) break;
    world.adjustMarketStock(goodName, stockChange * affordable);
    traded += affordable;
    credits += total;
  }
  return { units: traded, credits };
}

module.exports = {
  splitWhole,
  tradeWithMarket
};
