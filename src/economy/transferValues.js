/**
 * What the goods a company's buildings pass each other on one world are worth in each building's figures (M1.10, D-147).
 *
 * Such goods move with no money (D-61), so on cash alone a Farm feeding a mill looks like a loss and the building that
 * sells looks better than it is. Here the building that made the goods is credited, and the one that used them is
 * charged, the lower of:
 * - what the goods cost to make that day: the maker's upkeep, inputs bought and goods it was passed ÷ units made
 * - what the world's market would pay for them now (`stockUnitValue()`)
 *
 * These are figures only: no money moves, and credits always equal charges, so the buildings' nets add up to what the
 * world's buildings really earned. Only goods made and used the same day count: goods taken from older or unloaded
 * stock are free to the building that uses them, as nothing that day made them. Goods used as upkeep are charged, but
 * are left out of the maker's cost, since a chain can loop through them (a Mine uses parts made from its own ore).
 */
const { recipeStage } = require('../recipes');
const { stockUnitValue } = require('./companyStock');

/**
 * Add units to a tally.
 * @param {Object<string, number>} tally - Units by good id; changed.
 * @param {Object<string, number>} units - Units to add, by good id.
 * @returns {Object<string, number>} The tally.
 * @example
 * addUnits({ wheat: 10 }, { wheat: 5, flour: 1 }); // { wheat: 15, flour: 1 }
 */
function addUnits(tally, units) {
  for (const [goodName, count] of Object.entries(units || {})) {
    tally[goodName] = (tally[goodName] || 0) + count;
  }
  return tally;
}

/**
 * Where a building comes in the day's order: extraction, then factories by recipe stage, then the rest.
 * @param {Object} entry - A production entry.
 * @param {Object} ctx - Day context.
 * @returns {number} Lower runs earlier.
 * @example
 * runOrder({ product: 'flour' }, ctx); // 1
 */
function runOrder(entry, ctx) {
  const recipe = ctx.recipes?.[entry.product];
  if (recipe && recipe.building === entry.buildingType) return recipeStage(recipe, ctx.goodsData);
  return entry.product ? -1 : Infinity;
}

/**
 * The value per unit of each good a building made today: its day's cost, shared between its products by what they
 * would sell for, and never more than the market would pay.
 * @param {Object<string, number>} outputs - Units made by good id.
 * @param {number} cost - What the building spent on its day.
 * @param {Object} world - Stellar object.
 * @param {Object} ctx - Day context.
 * @returns {Object<string, number>} Credits per unit by good id, unrounded.
 * @example
 * unitValues({ wheat: 60 }, 60, world, ctx); // { wheat: 1 } where the market pays 3
 */
function unitValues(outputs, cost, world, ctx) {
  const goods = Object.entries(outputs).filter(([, units]) => units > 0)
    .map(([goodName, units]) => ({ goodName, units, rate: stockUnitValue(world, goodName, ctx.goodsData, ctx.internals) }));
  const worth = goods.reduce((sum, { units, rate }) => sum + units * rate, 0);
  return Object.fromEntries(goods.map(({ goodName, rate }) =>
    [goodName, worth > 0 ? Math.min(rate, (cost * rate) / worth) : 0]));
}

/**
 * Work out each building's `passedOut` (credited), `passedIn` (charged) and `net` for the day, and set them on its entry.
 * @param {Object} world - Stellar object.
 * @param {Object[]} production - The day's entries, one per building, each with `revenue`, `inputs`, `upkeep`,
 *   `outputs` (units made), `ownOut` (units put into the company's stock), `ownIn` (units taken from it to make or sell
 *   something) and `ownUpkeep` (units taken from it as upkeep), all by good id. Changed.
 * @param {Object} ctx - Day context (`goodsData`, `recipes`, `internals`).
 * @returns {void}
 * @example
 * valueTransfers(world, production, ctx); // production[0].passedOut: 60, production[1].passedIn: 60
 */
function valueTransfers(world, production, ctx) {
  const used = {};
  const stocked = {};
  for (const entry of production) {
    addUnits(addUnits(used, entry.ownIn), entry.ownUpkeep);
    addUnits(stocked, entry.ownOut);
    entry.passedIn = 0;
    entry.passedOut = 0;
  }
  // Goods both stocked and used today, and the share of each side they are
  const passed = {};
  for (const goodName of Object.keys(used)) {
    const units = Math.min(used[goodName], stocked[goodName] || 0);
    if (units > 0) passed[goodName] = { units, ofUsed: units / used[goodName], ofStocked: units / stocked[goodName], worth: 0 };
  }

  // Makers first, so a factory's cost can include what it was passed
  const makers = [];
  for (const entry of [...production].sort((a, b) => runOrder(a, ctx) - runOrder(b, ctx))) {
    let cost = entry.upkeep + entry.inputs;
    for (const [goodName, units] of Object.entries(entry.ownIn || {})) {
      const good = passed[goodName];
      if (good) cost += (units * good.ofUsed * good.worth) / good.units;
    }
    const values = unitValues(entry.outputs || {}, cost, world, ctx);
    for (const [goodName, units] of Object.entries(entry.ownOut || {})) {
      const good = passed[goodName];
      if (!good) continue;
      const worth = units * good.ofStocked * (values[goodName] || 0);
      good.worth += worth;
      makers.push({ entry, goodName, worth });
    }
  }

  // Whole credits: round each maker's running total, so several products never credit more than it spent, then share
  // exactly what was credited between the users
  const totals = {};
  const worthSoFar = new Map();
  for (const { entry, goodName, worth } of makers) {
    const before = worthSoFar.get(entry) || 0;
    worthSoFar.set(entry, before + worth);
    const credits = Math.round(before + worth) - Math.round(before);
    entry.passedOut += credits;
    totals[goodName] = (totals[goodName] || 0) + credits;
  }
  for (const [goodName, total] of Object.entries(totals)) {
    let unitsSoFar = 0;
    let chargedSoFar = 0;
    for (const entry of production) {
      const units = (entry.ownIn?.[goodName] || 0) + (entry.ownUpkeep?.[goodName] || 0);
      if (units <= 0) continue;
      unitsSoFar += units;
      const upTo = Math.round((total * unitsSoFar) / used[goodName]);
      entry.passedIn += upTo - chargedSoFar;
      chargedSoFar = upTo;
    }
  }
  for (const entry of production) {
    entry.net = entry.revenue - entry.inputs - entry.upkeep + entry.passedOut - entry.passedIn;
  }
}

module.exports = { valueTransfers };
