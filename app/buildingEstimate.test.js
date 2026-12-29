const buildingEstimate = require('./buildingEstimate');
const gameHelpers = require('./gameHelpers');
const { createMessageResolver } = require('./testFixtures');

describe('buildingEstimate (M1.10, D-148)', () => {
  const request = { worldId: 3, buildingType: 'Farm', product: 'cotton' };
  let element;
  let context;
  let messages;

  beforeEach(() => {
    window.gameHelpers = gameHelpers;
    messages = createMessageResolver();
    element = document.createElement('p');
    element.classList.add('hidden');
    context = { api: { invoke: jest.fn() }, resolveMessageText: messages.resolve };
  });

  afterEach(() => {
    delete window.gameHelpers;
  });

  test.each([
    [{ worldId: 3, buildingType: 'Farm' }, 1430, 'One more would add about 1,430 cr a day here once the market settles.'],
    [{ worldId: 3, buildingType: 'Farm' }, -7, 'One more would lose about 7 cr a day here once the market settles.'],
    [{ worldId: 3, buildingType: 'Farm' }, 0, 'One more would change nothing here once the market settles.'],
    [{ worldId: 3, buildingId: 1 }, 25, 'Switching would add about 25 cr a day here once the market settles.'],
    [{ worldId: 3, buildingId: 1 }, -25, 'Switching would lose about 25 cr a day here once the market settles.'],
    [{ worldId: 3, buildingId: 1 }, 0, 'Switching would change nothing here once the market settles.']
  ])('%j at %d a day reads "%s"', async (asked, perDay, text) => {
    context.api.invoke.mockResolvedValue({ success: true, perDay });
    await buildingEstimate.showEstimate(element, asked, context);
    expect(context.api.invoke).toHaveBeenCalledWith('get-building-estimate', asked);
    expect(element.textContent).toBe(text);
    expect(element.classList.contains('hidden')).toBe(false);
    expect(messages.missingKeys).toEqual([]);
  });

  test('a slow answer to an older question never replaces a newer one', async () => {
    let answerFirst;
    context.api.invoke
      .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce({ success: true, perDay: 20 });
    const first = buildingEstimate.showEstimate(element, request, context);
    await buildingEstimate.showEstimate(element, { ...request, product: 'wheat' }, context);
    answerFirst({ success: true, perDay: 999 });
    await first;
    expect(element.textContent).toContain('20 cr');
  });

  test('clearing hides the text and drops an answer still on its way', async () => {
    context.api.invoke.mockResolvedValue({ success: true, perDay: 20 });
    const pending = buildingEstimate.showEstimate(element, request, context);
    buildingEstimate.clearEstimate(element);
    await pending;
    expect(element.classList.contains('hidden')).toBe(true);
    expect(element.textContent).toBe('');
  });

  test('a refusal shows its reason, a failure the general message; no element is fine', async () => {
    context.api.invoke.mockResolvedValueOnce({ success: false, reason: 'No active game' });
    await buildingEstimate.showEstimate(element, request, context);
    expect(element.textContent).toBe('No active game');

    context.api.invoke.mockRejectedValueOnce(new Error('ipc down'));
    await buildingEstimate.showEstimate(element, request, context);
    expect(element.textContent).toBe('Those figures are not available.');
    expect(window.logger.error).toHaveBeenCalled();

    await expect(buildingEstimate.showEstimate(null, request, context)).resolves.toBeUndefined();
    expect(() => buildingEstimate.clearEstimate(null)).not.toThrow();
  });
});
