/**
 * The chain matrix (M2.7, D-127): what each manufacturing chain earns when it is built on day 1, against the
 * same game with nothing built. `npm run simulate -- --chains` prints it.
 *
 * Each entry of `CHAINS` is a set of buildings on the home Farm World or on one extra world of a class. Its gain
 * is the company's daily net over the run less the baseline's (the start as it is, with the same extra world), so
 * the start Farm's own losses don't count against a chain, and its payback is its cost ÷ that gain. Building nets
 * misread chains, because goods handed from one building to the next move no money (D-61); this reads the whole
 * company instead. `kind` says what an entry is for: `whole` (raw good to finished good), `retail` (a whole chain
 * with a Retail Center), `split` (one stage that buys its inputs), `raw` (an extraction building alone).
 */

// Called through the module object so tests can stand in for runs with jest.spyOn.
const harness = require('./harness');

/**
 * Company cash for chain runs, unless the run overrides `start.companyCash`: enough to build any chain at once, so
 * the matrix compares chains, not how long a company saves up for them.
 */
const CHAIN_CASH = 100000;

/**
 * List a chain's buildings from short text, on a world class or the home world.
 * @param {string[]} parts - `Type` or `Type:good` (a recipe id for a Factory).
 * @param {string|null} world - Class of the extra world they go on, or null for the home world.
 * @returns {{type: string, product?: string, world?: string}[]} Builds for `runSimulation()`.
 * @example
 * chainBuilds(['Farm:cotton', 'Retail Center'], null); // [{ type: 'Farm', product: 'cotton' }, { type: 'Retail Center' }]
 */
function chainBuilds(parts, world) {
  return parts.map((part) => {
    const [type, product] = part.split(':');
    return { type, ...(product && { product }), ...(world && { world }) };
  });
}

/**
 * The matrix. On the home world the start's wheat Farm is part of the bread and prepared meals chains, so they
 * don't build one there. Premium chains are left out until trade routes (D-128).
 */
const CHAINS = Object.freeze([
  { name: 'wheat', kind: 'raw', world: null, parts: ['Farm:wheat'] },
  { name: 'bakery', kind: 'split', world: null, parts: ['Factory:bread'] },
  { name: 'bread', kind: 'whole', world: null, parts: ['Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread'] },
  { name: 'bread-retail', kind: 'retail', world: null,
    parts: ['Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread', 'Retail Center'] },
  { name: 'tailor', kind: 'split', world: null, parts: ['Factory:clothing'] },
  { name: 'clothing', kind: 'whole', world: null, parts: ['Farm:cotton', 'Factory:fabric', 'Factory:clothing'] },
  { name: 'glassware', kind: 'whole', world: null, parts: ['Mine:silica', 'Factory:glass', 'Factory:glassware'] },
  { name: 'furniture', kind: 'whole', world: null, parts: ['Farm:wood', 'Factory:lumber', 'Factory:furniture'] },
  { name: 'meals', kind: 'whole', world: null,
    parts: ['Ranch:livestock', 'Factory:butchery', 'Factory:flour', 'Factory:preparedMeals'] },
  { name: 'jackets', kind: 'whole', world: null,
    parts: ['Ranch:livestock', 'Farm:cotton', 'Factory:butchery', 'Factory:fabric', 'Factory:jackets'] },
  { name: 'retail', kind: 'split', world: null, parts: ['Retail Center'] },
  { name: 'earth-bread', kind: 'whole', world: 'Earth-like',
    parts: ['Farm:wheat', 'Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread'] },
  { name: 'earth-glassware', kind: 'whole', world: 'Earth-like',
    parts: ['Mine:silica', 'Factory:glass', 'Factory:glassware'] },
  { name: 'metal-ore', kind: 'raw', world: 'Metal World', parts: ['Mine:metalOre'] },
  { name: 'metal-glassware', kind: 'whole', world: 'Metal World',
    parts: ['Mine:silica', 'Factory:glass', 'Factory:glassware'] }
]);

/**
 * Pick chains by name.
 * @param {string[]} [names=[]] - Names from `CHAINS`; empty for all of them.
 * @returns {Object[]} The chains, in matrix order.
 * @throws {Error} For a name that isn't in the matrix.
 * @example
 * selectChains(['bread', 'clothing']).length; // 2
 */
function selectChains(names = []) {
  const unknown = names.filter((name) => !CHAINS.some((chain) => chain.name === name));
  if (unknown.length > 0) {
    throw new Error(`Unknown chain ${unknown.join(', ')}; choose from ${CHAINS.map((chain) => chain.name).join(', ')}`);
  }
  return names.length === 0 ? [...CHAINS] : CHAINS.filter((chain) => names.includes(chain.name));
}

/**
 * The company's daily net over a run, all its worlds together.
 * @param {Object} summary - A run's summary.
 * @returns {number} Credits a day.
 * @example
 * companyDailyNet({ worlds: [{ dailyNet: 100 }, { dailyNet: -28.3 }] }); // 71.7
 */
function companyDailyNet(summary) {
  return summary.worlds.reduce((total, world) => total + world.dailyNet, 0);
}

/**
 * The company's daily net over the last days of a run, from its buildings' late nets.
 * @param {Object} summary - A run's summary.
 * @returns {number} Credits a day.
 * @example
 * companyLateNet({ buildings: [{ lateDailyNet: 50 }, { lateDailyNet: -35 }] }); // 15
 */
function companyLateNet(summary) {
  return summary.buildings.reduce((total, building) => total + (building.lateDailyNet || 0), 0);
}

/**
 * Compare a chain's run with its baseline.
 * @param {Object} chain - Entry of `CHAINS`.
 * @param {{ok: boolean, summary: Object}} result - The chain's run.
 * @param {{ok: boolean, summary: Object}} baseline - The same game with nothing built.
 * @returns {{name: string, kind: string, world: string|null, ok: boolean, cost: number, dailyGain: number,
 *   lateDailyGain: number, paybackDays: number|null, worldsChange: number}} A matrix row; `paybackDays` is null
 *   when the chain gains nothing, `worldsChange` is how far all world wallets moved over the run (0.05 is +5%).
 * @example
 * compareChain(CHAINS[2], runSimulation(chainRun), runSimulation(baselineRun)).paybackDays; // about 32
 */
function compareChain(chain, result, baseline) {
  const cost = result.summary.buildings
    .filter((building) => !building.granted)
    .reduce((total, building) => total + (building.cost || 0), 0);
  const round = (value) => Math.round(value * 10) / 10;
  const dailyGain = round(companyDailyNet(result.summary) - companyDailyNet(baseline.summary));
  const { start, end } = result.summary.money.worlds;
  return {
    name: chain.name,
    kind: chain.kind,
    world: chain.world,
    ok: result.ok && baseline.ok,
    cost,
    dailyGain,
    lateDailyGain: round(companyLateNet(result.summary) - companyLateNet(baseline.summary)),
    paybackDays: dailyGain > 0 ? Math.round(cost / dailyGain) : null,
    worldsChange: start > 0 ? (end - start) / start : 0
  };
}

/**
 * Run the matrix, or part of it. Every chain is a run of its own, plus one baseline per world class used, so the
 * whole matrix takes most of a minute; name chains to run a part, and run parts side by side.
 * @param {Object} [options={}] - `runSimulation()` options (days, seed, galaxy, overrides); its builds and worlds
 *   come from the chains.
 * @param {string[]} [names=[]] - Chains to run; empty for all.
 * @returns {{options: Object, ok: boolean, rows: Object[]}} The shared options, whether every run passed its
 *   checks, and one `compareChain()` row per chain.
 * @throws {Error} For an unknown chain, or a scenario that can't be built.
 * @example
 * runChains({ days: 180 }, ['bread', 'clothing']).rows.map((row) => row.paybackDays);
 */
function runChains(options = {}, names = []) {
  const chains = selectChains(names);
  const shared = {
    days: options.days ?? harness.DEFAULT_RUN.days,
    seed: options.seed ?? harness.DEFAULT_RUN.seed,
    galaxy: options.galaxy ?? 'default',
    overrides: { 'start.companyCash': CHAIN_CASH, ...options.overrides }
  };
  const baselines = new Map();
  const rows = chains.map((chain) => {
    const worlds = chain.world ? [chain.world] : [];
    if (!baselines.has(chain.world)) {
      baselines.set(chain.world, harness.runSimulation({ ...shared, worlds }));
    }
    const result = harness.runSimulation({ ...shared, worlds, builds: chainBuilds(chain.parts, chain.world) });
    return compareChain(chain, result, baselines.get(chain.world));
  });
  return { options: shared, ok: rows.every((row) => row.ok), rows };
}

module.exports = {
  CHAIN_CASH,
  CHAINS,
  chainBuilds,
  selectChains,
  companyDailyNet,
  companyLateNet,
  compareChain,
  runChains
};
