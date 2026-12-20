import test from 'node:test';
import assert from 'node:assert/strict';
import { getMonth, getWarmToHotRatio, getFunnel, capacity, weeklyStaff } from '../../dashboard/calculations.mjs';
import { formatNumber } from '../../dashboard/format.mjs';

const fixture = {
  months: [
    { month: 'june', warmPerDay: 92, hotPerDay: 9 },
    { month: 'july', warmPerDay: 127, hotPerDay: 14 },
    { month: 'august', warmPerDay: 176, hotPerDay: 18 }
  ],
  funnel: {
    warm: [100, 64, 18, 7],
    hot: [100, 82, 61, 43]
  },
  stages: ['Вход', 'Начали диалог', 'Оформили заказ или внесли деньги', 'Полностью оплатили за 14 дней']
};

test('all monthly daily averages are returned without a fallback', () => {
  assert.deepEqual(getMonth(fixture, 'june'), { warmPerDay: 92, hotPerDay: 9 });
  assert.deepEqual(getMonth(fixture, 'july'), { warmPerDay: 127, hotPerDay: 14 });
  assert.deepEqual(getMonth(fixture, 'august'), { warmPerDay: 176, hotPerDay: 18 });
  assert.throws(() => getMonth(fixture, 'september'), RangeError);
});

test('August warm contacts per hot application use the two daily averages', () => {
  const ratio = getWarmToHotRatio(fixture, 'august');
  assert.equal(ratio, 176 / 18);
  assert.equal(formatNumber(ratio, 1), '9,8');
  assert.equal(getWarmToHotRatio(fixture, 'june'), 92 / 9);
  assert.equal(getWarmToHotRatio({ months: [{ month: 'x', warmPerDay: 12, hotPerDay: 0 }] }, 'x'), null);
  assert.throws(() => getWarmToHotRatio(fixture, 'september'), RangeError);
});

test('funnel stages retain entry shares and exact previous-stage ratios', () => {
  const warm = getFunnel(fixture, 'warm');
  const hot = getFunnel(fixture, 'hot');
  assert.deepEqual(warm.map((stage) => stage.fromEntry), [100, 64, 18, 7]);
  assert.deepEqual(hot.map((stage) => stage.fromEntry), [100, 82, 61, 43]);
  assert.deepEqual(warm.map((stage) => stage.label), fixture.stages);
  assert.equal(warm[0].fromPrevious, null);
  assert.equal(hot[0].fromPrevious, null);
  assert.equal(warm[1].fromPrevious, 64);
  assert.equal(warm[2].fromPrevious, 18 / 64 * 100);
  assert.equal(warm[3].fromPrevious, 7 / 18 * 100);
  assert.equal(hot[2].fromPrevious, 61 / 82 * 100);
  assert.equal(hot[3].fromPrevious, 43 / 61 * 100);
  assert.throws(() => getFunnel(fixture, 'cold'), RangeError);
  const zero = { ...fixture, funnel: { warm: [100, 0, 0, 0] } };
  assert.equal(getFunnel(zero, 'warm')[2].fromPrevious, null);
});

test('capacity computes the three staffing states and rejects invalid inputs', () => {
  assert.deepEqual(capacity(6), { perPersonHours: 8, capacityHours: 42, balanceHours: -6, status: 'deficit' });
  assert.deepEqual(capacity(7), { perPersonHours: 48 / 7, capacityHours: 49, balanceHours: 1, status: 'balance' });
  assert.deepEqual(capacity(8), { perPersonHours: 6, capacityHours: 56, balanceHours: 8, status: 'reserve' });
  assert.equal(capacity(1).status, 'deficit');
  assert.equal(capacity(14).status, 'reserve');
  for (const value of [0, -1, 15, 1.5, NaN, Infinity, '7', null]) {
    assert.throws(() => capacity(value), RangeError);
  }
  assert.throws(() => capacity(7, 0, 7), RangeError);
  assert.throws(() => capacity(7, 48, 0), RangeError);
});
