(function () {
  // Tags each request for an element, so a slow answer never overwrites a newer one.
  let latestRequest = 0;

  /**
   * Ask the main process what a new building, or a switch, would change in a world's net a day once its market settles
   * (M1.10, D-148), and show it in an element. Used by the build menu and the economy window. The element says it is
   * working until the answer comes; an answer to an older question is dropped.
   * @param {HTMLElement|null} element - Where the text goes; unhidden here.
   * @param {Object} request - `{ worldId, buildingType, product }`, or `{ worldId, buildingId, product }` for a switch.
   * @param {Object} context - `{ api, resolveMessageText }`.
   * @returns {Promise<void>}
   * @example
   * await window.buildingEstimate.showEstimate(item.querySelector('.building-estimate'),
   *   { worldId: 3, buildingType: 'Farm', product: 'cotton' }, _ctx);
   */
  async function showEstimate(element, request, { api, resolveMessageText }) {
    if (!element) return;
    latestRequest += 1;
    const tag = String(latestRequest);
    element.dataset.request = tag;
    const show = (text) => {
      if (element.dataset.request !== tag) return;
      element.textContent = text;
      element.classList.remove('hidden');
    };

    show(await resolveMessageText('economy.estimate.working'));
    let result;
    try {
      result = await api.invoke('get-building-estimate', request);
    } catch (error) {
      window.gameHelpers.logClientError('Error loading a building estimate:', error);
    }
    if (!result?.success) {
      show(result?.reason || await resolveMessageText('economy.unavailable'));
      return;
    }
    const kind = request.buildingId === undefined ? 'build' : 'switch';
    const outcome = { 1: 'gain', '-1': 'loss', 0: 'none' }[Math.sign(result.perDay)];
    show(await resolveMessageText(`economy.estimate.${kind}_${outcome}`,
      { perDay: Math.abs(result.perDay).toLocaleString() }));
  }

  /**
   * Hide an estimate, dropping any answer still on its way.
   * @param {HTMLElement|null} element - The estimate's element.
   * @returns {void}
   * @example
   * window.buildingEstimate.clearEstimate(row.querySelector('.building-instance-estimate'));
   */
  function clearEstimate(element) {
    if (!element) return;
    delete element.dataset.request;
    element.textContent = '';
    element.classList.add('hidden');
  }

  const api = { showEstimate, clearEstimate };

  if (typeof window !== 'undefined') {
    window.buildingEstimate = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
