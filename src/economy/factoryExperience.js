/**
 * Factory experience (M2.6, D-62, D-123, D-124): a Factory makes more runs a day the longer it has run its recipe.
 *
 * Each building instance keeps `experienceDays`, the days it made at least one run, always counted for the recipe
 * it is set to now. Experience pays in stages, not day by day: each entry of the tuning's `stageDays` reached adds
 * `stageBonus` to the Factory's runs a day. The shipped thresholds each take about 2.5 times as long as the one
 * before, so the bonus follows a log curve.
 *
 * Switching to another recipe that makes the same goods drops one stage (to the days that stage took to reach);
 * any other switch loses everything. The cost applies at once, but until the Factory next runs the instance
 * remembers what it switched from (`switchedFrom`), so switching back the same day costs nothing.
 * Pure functions, no content loading: `WorldBuildings` (src/buildings.js) stores the results.
 */

const { getFactoryTuning } = require('./factoryTuning');

/**
 * Days run counted toward a building's experience; 0 for a building saved before M2.6.
 * @param {{experienceDays: (number|undefined)}|null} instance - Building instance.
 * @returns {number} Days, 0 or more.
 * @example
 * experienceDays({ experienceDays: 63 }); // 63
 */
function experienceDays(instance) {
  return Math.max(0, Number(instance?.experienceDays) || 0);
}

/**
 * The stage a number of days run has reached.
 * @param {number} days - Days run.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Stage, 0 to the number of `stageDays`.
 * @example
 * experienceStage(63, internals); // 2 (stages at 20 and 50)
 */
function experienceStage(days, internals = {}) {
  return getFactoryTuning(internals).experience.stageDays.filter(threshold => days >= threshold).length;
}

/**
 * What a building's experience multiplies its runs a day by.
 * @param {Object|null} instance - Building instance.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Factor, 1 or more.
 * @example
 * experienceFactor({ experienceDays: 63 }, internals); // 1.1
 */
function experienceFactor(instance, internals = {}) {
  return 1 + (experienceStage(experienceDays(instance), internals) * getFactoryTuning(internals).experience.stageBonus);
}

/**
 * Whether two recipes make the same goods, whatever they use.
 * @param {Object|undefined} a - Recipe.
 * @param {Object|undefined} b - Recipe.
 * @returns {boolean} True when their outputs name the same goods.
 * @example
 * makesSameGoods(recipes.chemicals, recipes.chemicalsFromGas); // true
 */
function makesSameGoods(a, b) {
  if (!a || !b) return false;
  const outputs = recipe => Object.keys(recipe.outputs || {}).sort().join('|');
  return outputs(a) === outputs(b);
}

/**
 * A building's experience after switching it to a recipe (D-124). Costs are worked out from the recipe it last
 * ran, so trying several recipes on one day costs no more than the last choice, and switching back costs nothing.
 * @param {Object} instance - Building instance (`product`, `experienceDays`, `switchedFrom`).
 * @param {string} recipeId - Recipe to switch to.
 * @param {Object} recipes - recipes.json.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{experienceDays: number, switchedFrom: ({product: string, experienceDays: number}|null)}} What to
 *   store with the new recipe.
 * @example
 * switchedExperience({ product: 'chemicals', experienceDays: 130 }, 'chemicalsFromGas', recipes, internals);
 * // { experienceDays: 50, switchedFrom: { product: 'chemicals', experienceDays: 130 } } (stage 3 to stage 2)
 */
function switchedExperience(instance, recipeId, recipes, internals = {}) {
  const from = instance.switchedFrom || { product: instance.product, experienceDays: experienceDays(instance) };
  if (from.product === recipeId) {
    return { experienceDays: from.experienceDays, switchedFrom: null };
  }
  const switchedFrom = from.experienceDays > 0 ? { ...from } : null;
  if (!makesSameGoods(recipes?.[from.product], recipes?.[recipeId])) {
    return { experienceDays: 0, switchedFrom };
  }
  const stage = experienceStage(from.experienceDays, internals);
  const { stageDays } = getFactoryTuning(internals).experience;
  return { experienceDays: stage > 1 ? stageDays[stage - 2] : 0, switchedFrom };
}

/**
 * A number of days run, described for the interface.
 * @param {number} days - Days run.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{days: number, stage: number, stages: number, bonusPercent: number, nextStageAt: (number|null)}} The
 *   stage of how many, the runs it adds, and the days run the next stage needs (null at the last).
 * @example
 * describeExperience(63, internals); // { days: 63, stage: 2, stages: 5, bonusPercent: 10, nextStageAt: 120 }
 */
function describeExperience(days, internals = {}) {
  const { stageDays, stageBonus } = getFactoryTuning(internals).experience;
  const stage = experienceStage(days, internals);
  return {
    days,
    stage,
    stages: stageDays.length,
    bonusPercent: Math.round(stage * stageBonus * 1000) / 10,
    nextStageAt: stageDays[stage] ?? null
  };
}

module.exports = {
  experienceDays,
  experienceStage,
  experienceFactor,
  makesSameGoods,
  switchedExperience,
  describeExperience
};
