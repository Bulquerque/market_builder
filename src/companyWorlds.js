/**
 * The worlds a player's company runs, as the company window's Worlds tab lists them (M1.8, D-138). View only:
 * building and switching need the player at the world (D-136, src/construction.js).
 */
const { findControllingCorporation } = require('./construction');

/**
 * Describe each world a company runs and how far it is from the player's ship.
 * @param {Object} game - The game.
 * @param {Object} company - One of the player's companies.
 * @returns {Object[]} `{ id, name, className, systemName, value, slots: { used, limit }, distanceTicks }` for each.
 *   `distanceTicks` is the shortest route's travel time, 0 in the ship's own system and null when no route reaches it.
 * @example
 * const worlds = getCompanyWorlds(game, game.getPlayer().corporation);
 */
function getCompanyWorlds(game, company) {
  const player = game.getPlayer();
  const universe = game.getUniverse();
  return universe.stellarObjects
    .filter(world => findControllingCorporation(world, player, game.getCorporations()) === company)
    .map(world => ({
      id: world.id,
      name: world.name,
      className: world.className,
      systemName: universe.systems.find(system => system.id === world.location)?.name || String(world.location),
      value: world.value || 0,
      slots: world.getBuildingSlots(),
      distanceTicks: universe.findShortestPath(player.location, world.location)?.cost ?? null
    }));
}

module.exports = { getCompanyWorlds };
