(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay,
  // updateShipStatus, plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel, which shows the player's credits.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.buildConfirmModal.init({ api, addMessage, resolveMessageText, updateLocationDisplay, updateShipStatus, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Format credits for display.
   * @param {number} amount - Whole credits.
   * @returns {string} With thousands separators.
   * @example
   * formatCredits(6408); // '6,408'
   */
  function formatCredits(amount) {
    return Number(amount || 0).toLocaleString();
  }

  /**
   * Show a line of text, or hide it when there is none.
   * @param {string} id - Element id.
   * @param {string|null} text - Text to show.
   * @returns {void}
   * @example
   * showLine('build-confirm-message', result.reason);
   */
  function showLine(id, text) {
    const line = document.getElementById(id);
    line.textContent = text || '';
    line.classList.toggle('hidden', !text);
  }

  /**
   * Ask the player to confirm a build before anything is bought (#70, D-139): each good's local and imported cost,
   * the total and who pays. Confirming sends the total shown, which the main process never exceeds; if the price
   * has risen, the window shows the new one.
   * @param {{buildingType: string, product: (string|undefined)}} request - The build, at the player's current world.
   * @param {Function} onCancel - Called when the player cancels, to go back to the build menu.
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openBuildConfirmModal({ buildingType: 'Farm', product: 'cotton' }, reopenMenu);
   */
  async function openBuildConfirmModal(request, onCancel) {
    let quote;
    try {
      quote = await _ctx.api.invoke('get-build-quote', request);
    } catch (error) {
      window.gameHelpers.logClientError('Error loading the build quote:', error);
      quote = { success: false, reason: await _ctx.resolveMessageText('construction.build_error') };
    }
    if (!quote?.success) {
      _ctx.closeModal();
      _ctx.addMessage('message:navigation.build_failed', { reason: quote?.reason });
      return;
    }
    await showQuote(request, quote, null, onCancel);
  }

  /**
   * Fill the table with what the build buys.
   * @param {Object} quote - From `get-build-quote`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await renderCosts(quote, resolveMessageText);
   */
  async function renderCosts(quote, resolveMessageText) {
    const rowTemplate = await window.gameHelpers.loadTemplate('./templates/build-confirm-row.html');
    const none = await resolveMessageText('construction.confirm.none');
    const amount = (credits) => resolveMessageText('construction.confirm.amount', { amount: formatCredits(credits) });
    const part = (units, cost) => (units > 0
      ? resolveMessageText('construction.confirm.part', { units, cost: formatCredits(cost) })
      : none);

    const goodsBody = document.getElementById('build-confirm-goods');
    for (const good of quote.goods) {
      const holder = document.createElement('tbody');
      holder.innerHTML = rowTemplate;
      const row = holder.firstElementChild;
      row.querySelector('.build-confirm-good').textContent =
        await resolveMessageText('construction.confirm.good_name', { quantity: good.quantity, goodName: good.label });
      row.querySelector('.build-confirm-local').textContent = await part(good.localQuantity, good.localTotal);
      row.querySelector('.build-confirm-import').textContent = await part(good.importedQuantity, good.importTotal);
      row.querySelector('.build-confirm-cost').textContent = await amount(good.total);
      goodsBody.appendChild(row);
    }
    document.getElementById('build-confirm-credits').textContent = await amount(quote.buildCredits);
    document.getElementById('build-confirm-total').textContent = await amount(quote.total);
  }

  /**
   * Say who pays: the company, topped up from the player's own credits when it is short.
   * @param {Object} quote - From `get-build-quote`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await renderPayers(quote, resolveMessageText);
   */
  async function renderPayers({ companyName, companyPays, playerPays }, resolveMessageText) {
    showLine('build-confirm-company-pays', companyPays > 0
      ? await resolveMessageText('construction.confirm.company_pays', { companyName, amount: formatCredits(companyPays) })
      : null);
    const playerKey = companyName ? 'construction.confirm.player_pays' : 'construction.confirm.player_pays_all';
    showLine('build-confirm-player-pays', playerPays > 0
      ? await resolveMessageText(playerKey, { companyName, amount: formatCredits(playerPays) })
      : null);
  }

  /**
   * Load the window with a quote.
   * @param {Object} request - The build.
   * @param {Object} quote - From `get-build-quote`.
   * @param {string|null} notice - Why it is being shown again, such as a price rise.
   * @param {Function} onCancel - Called when the player cancels.
   * @returns {Promise<void>}
   * @example
   * await showQuote(request, result.quote, result.reason, onCancel);
   */
  async function showQuote(request, quote, notice, onCancel) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('construction.confirm.modal_title');

    await _ctx.loadModal(title, './modals/build-confirm.html', async () => {
      document.getElementById('build-confirm-heading').textContent = await resolveMessageText(
        quote.productLabel ? 'construction.confirm.heading_making' : 'construction.confirm.heading',
        { buildingType: quote.buildingLabel, productLabel: quote.productLabel, objectName: quote.worldName });
      showLine('build-confirm-message', notice || quote.reason);
      await renderCosts(quote, resolveMessageText);
      if (quote.affordable) {
        await renderPayers(quote, resolveMessageText);
      }
      // Below the reserve, Factories and Retail Centers stop buying (D-110)
      showLine('build-confirm-reserve', quote.reserveWarning
        ? await resolveMessageText('construction.confirm.reserve_warning', {
          companyName: quote.companyName,
          cashAfter: formatCredits(quote.reserveWarning.cashAfter),
          reserve: formatCredits(quote.reserveWarning.reserve)
        })
        : null);
      document.getElementById('build-confirm-timing').textContent = await resolveMessageText(
        'construction.confirm.timing', { ticks: quote.buildTicks });

      const confirmButton = document.getElementById('build-confirm-btn');
      confirmButton.disabled = !quote.affordable;
      confirmButton.addEventListener('click', () => confirmBuild(request, quote, onCancel));
      document.getElementById('build-cancel-btn').addEventListener('click', () => onCancel());
    });
  }

  /**
   * Build at the total on screen. A refusal stays in the window; a price rise shows the new price.
   * @param {Object} request - The build.
   * @param {Object} quote - The quote the player agreed to.
   * @param {Function} onCancel - Kept for the window that shows a new price.
   * @returns {Promise<void>}
   * @example
   * await confirmBuild(request, quote, onCancel);
   */
  async function confirmBuild(request, quote, onCancel) {
    const confirmButton = document.getElementById('build-confirm-btn');
    confirmButton.disabled = true; // a second click would buy a second building

    let result;
    try {
      result = await _ctx.api.invoke('construct-building', { ...request, agreedTotal: quote.total });
    } catch (error) {
      window.gameHelpers.logClientError('Error building:', error);
      result = { success: false, reason: await _ctx.resolveMessageText('construction.build_error') };
    }

    if (result?.priceRisen && result.quote?.success) {
      await showQuote(request, result.quote, result.reason, onCancel);
      return;
    }
    if (!result?.success) {
      showLine('build-confirm-message', result?.reason);
      _ctx.addMessage('message:navigation.build_failed', { reason: result?.reason });
      confirmButton.disabled = false;
      return;
    }

    _ctx.closeModal();
    _ctx.addMessage('message:navigation.build_success', {
      buildingType: result.buildingLabel,
      ticks: result.ticksRemaining,
      totalCost: formatCredits(result.totalCost)
    });
    try {
      await _ctx.updateLocationDisplay();
      // Construction may be paid from the player's own credits.
      await _ctx.updateShipStatus();
    } catch (error) {
      window.gameHelpers.logClientError('Error redrawing after a build:', error);
    }
  }

  const api = { init, openBuildConfirmModal };

  if (typeof window !== 'undefined') {
    window.buildConfirmModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
