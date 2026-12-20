import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyStaff, compareStaffing } from '../../dashboard/calculations.mjs';
import { dataset, assumptions } from '../../dashboard/data.mjs';
import { formatHoursFromMinutes, formatPercent, formatSigned } from '../../dashboard/format.mjs';
import { initialState, updateState, getVisibleSection } from '../../dashboard/state.mjs';

test('weekly staffing distinguishes minimum staffing and managed reserve', () => {
  assert.deepEqual(weeklyStaff(6), {
    requiredShifts: 49, minimumStaff: 9, staffCount: 9,
    availableShifts: 54, reserveShifts: 5, reserveHours: 35
  });
  assert.deepEqual(weeklyStaff(5), {
    requiredShifts: 49, minimumStaff: 10, staffCount: 10,
    availableShifts: 50, reserveShifts: 1, reserveHours: 7
  });
  assert.deepEqual(weeklyStaff(5, 12), {
    requiredShifts: 49, minimumStaff: 10, staffCount: 12,
    availableShifts: 60, reserveShifts: 11, reserveHours: 77
  });
  for (const value of [0, -1, 8, 1.5, NaN, Infinity, '5']) {
    assert.throws(() => weeklyStaff(value), RangeError);
  }
  assert.throws(() => weeklyStaff(5, 0), RangeError);
});

test('published data retains the brief’s periods, units and definitions', () => {
  assert.deepEqual(dataset.months.map(({ month, warmPerDay, hotPerDay }) =>
    [month, warmPerDay, hotPerDay]), [
    ['june', 92, 9], ['july', 127, 14], ['august', 176, 18]
  ]);
  assert.deepEqual(dataset.funnel, { warm: [100, 64, 18, 7], hot: [100, 82, 61, 43] });
  assert.equal(dataset.launch.averageContacts, 420);
  assert.equal(dataset.launch.maxContacts, 690);
  assert.equal(dataset.launch.hotPeak, 86);
  assert.equal(dataset.response.medianMinutes, 520);
  assert.equal(dataset.activity.recordedHours, 6.2);
  assert.equal(dataset.isFictional, true);
  assert.equal(assumptions.dailyHours, 48);
  assert.equal(assumptions.usefulHoursPerShift, 7);
  assert.throws(() => { dataset.months[0].warmPerDay = 999; }, TypeError);
});

test('Russian display formatting preserves durations and signed balances', () => {
  assert.equal(formatHoursFromMinutes(520), '8 ч 40 мин');
  assert.equal(formatPercent(48 / 7), '6,86%');
  assert.equal(formatPercent(91.3043478, 1), '91,3%');
  assert.equal(formatSigned(-6), '−6');
  assert.equal(formatSigned(1), '+1');
  assert.equal(formatSigned(0), '0');
});

test('state changes remain independent, reversible, and invalid input is ignored', () => {
  let state = initialState;
  const original = { ...state };
  state = updateState(state, { type: 'month', value: 'june' });
  state = updateState(state, { type: 'segment', value: 'warm' });
  state = updateState(state, { type: 'managersPerShift', value: 6 });
  assert.deepEqual(state, { ...original, month: 'june', segment: 'warm', managersPerShift: 6 });
  state = updateState(state, { type: 'month', value: 'august' });
  state = updateState(state, { type: 'segment', value: 'hot' });
  state = updateState(state, { type: 'managersPerShift', value: 8 });
  assert.deepEqual(state, { ...original, month: 'august', segment: 'hot', managersPerShift: 8 });
  for (const value of [0, -1, 15, 2.5, NaN, Infinity, '7']) {
    assert.deepEqual(updateState(state, { type: 'managersPerShift', value }), state);
  }
  assert.deepEqual(updateState(state, { type: 'month', value: 'may' }), state);
  assert.deepEqual(updateState(state, { type: 'segment', value: 'cold' }), state);
});

test('weekly explanation distinguishes staff reserve from shifts and exposes insufficient coverage', async () => {
  const { formatWeeklyExplanation } = await import('../../dashboard/format.mjs');
  const planned = weeklyStaff(5, 12);
  const insufficient = weeklyStaff(6, 8);
  assert.deepEqual(compareStaffing(planned), { additionalStaff: 2, additionalPercent: 20 });
  const explanation = formatWeeklyExplanation(planned, insufficient, compareStaffing(planned));
  assert.match(explanation, /2 сотрудника \(20%\) сверх базы 10/);
  assert.match(explanation, /12 сотрудников.*60 смен/);
  assert.match(explanation, /11 смен.*77 полезных часов.*49 смен/);
  assert.match(explanation, /6 смен.*8 сотрудников.*48 из 49/);
});

test('boundary focus remains on the range when a stepper button becomes disabled', async () => {
  const { getBoundaryFocusTarget } = await import('../../dashboard/state.mjs');
  assert.equal(getBoundaryFocusTarget(1, 'decrease'), 'range');
  assert.equal(getBoundaryFocusTarget(14, 'increase'), 'range');
  assert.equal(getBoundaryFocusTarget(2, 'decrease'), null);
  assert.equal(getBoundaryFocusTarget(13, 'increase'), null);
  assert.equal(getBoundaryFocusTarget(1, 'range'), null);
  assert.equal(getBoundaryFocusTarget(14, 'range'), null);
});

test('navigation follows the section at the reading line in either scroll direction', () => {
  const sections = [
    { id: 'overview', top: -900 }, { id: 'flow', top: -100 },
    { id: 'service', top: 100 }, { id: 'funnel', top: 500 },
    { id: 'model', top: 900 }, { id: 'recommendation', top: 1400 }
  ];
  assert.equal(getVisibleSection(sections, 99), 'flow');
  assert.equal(getVisibleSection(sections, 100), 'service');
  assert.equal(getVisibleSection(sections, 500), 'funnel');
  assert.equal(getVisibleSection(sections, 99), 'flow');
  assert.equal(getVisibleSection(sections, 99, true), 'recommendation');
  assert.equal(getVisibleSection([], 100), null);
});

test('accessible manager count uses Russian plural forms', async () => {
  const { formatManagersInShift } = await import('../../dashboard/format.mjs');
  for (const [count, label] of [
    [1, '1 менеджер в смене'], [2, '2 менеджера в смене'], [4, '4 менеджера в смене'],
    [5, '5 менеджеров в смене'], [11, '11 менеджеров в смене'],
    [14, '14 менеджеров в смене'], [21, '21 менеджер в смене']
  ]) assert.equal(formatManagersInShift(count), label);
});
