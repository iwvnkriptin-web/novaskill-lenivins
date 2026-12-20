import { assumptions } from './data.mjs';

export function getMonth(dataset, month) {
  const row = dataset.months.find((item) => item.month === month);
  if (!row) throw new RangeError('Неизвестный месяц');
  return { warmPerDay: row.warmPerDay, hotPerDay: row.hotPerDay };
}

export function getWarmToHotRatio(dataset, month) {
  const { warmPerDay, hotPerDay } = getMonth(dataset, month);
  return hotPerDay > 0 ? warmPerDay / hotPerDay : null;
}

export function getFunnel(dataset, segment) {
  if (!Object.hasOwn(dataset.funnel, segment)) throw new RangeError('Неизвестный сегмент');
  const values = dataset.funnel[segment];
  const entry = values[0];
  return values.map((value, index) => ({
    label: dataset.stages[index],
    fromEntry: entry > 0 ? value * 100 / entry : null,
    fromPrevious: index > 0 && values[index - 1] > 0 ? value / values[index - 1] * 100 : null
  }));
}

export function capacity(n, dailyHours = assumptions.dailyHours, usefulHoursPerShift = assumptions.usefulHoursPerShift) {
  if (!Number.isInteger(n) || n < assumptions.managersMin || n > assumptions.managersMax) {
    throw new RangeError('Число менеджеров должно быть целым числом от 1 до 14');
  }
  if (!Number.isFinite(dailyHours) || dailyHours <= 0 ||
      !Number.isFinite(usefulHoursPerShift) || usefulHoursPerShift <= 0) {
    throw new RangeError('Часы должны быть положительными конечными числами');
  }
  const capacityHours = usefulHoursPerShift * n;
  const minimumShift = Math.ceil(dailyHours / usefulHoursPerShift);
  return {
    perPersonHours: dailyHours / n,
    capacityHours,
    balanceHours: capacityHours - dailyHours,
    status: n < minimumShift ? 'deficit' : n === minimumShift ? 'balance' : 'reserve'
  };
}

export function weeklyStaff(shiftsPerWeek, staffCount) {
  if (!Number.isInteger(shiftsPerWeek) || shiftsPerWeek < 1 || shiftsPerWeek > assumptions.daysPerWeek) {
    throw new RangeError('Число смен в неделю должно быть целым числом от 1 до 7');
  }
  const requiredShifts = Math.ceil(assumptions.dailyHours / assumptions.usefulHoursPerShift) * assumptions.daysPerWeek;
  const minimumStaff = Math.ceil(requiredShifts / shiftsPerWeek);
  const count = staffCount === undefined ? minimumStaff : staffCount;
  if (!Number.isInteger(count) || count < 1) throw new RangeError('Число сотрудников должно быть положительным целым');
  const availableShifts = count * shiftsPerWeek;
  const reserveShifts = availableShifts - requiredShifts;
  return {
    requiredShifts, minimumStaff, staffCount: count, availableShifts, reserveShifts,
    reserveHours: reserveShifts * assumptions.usefulHoursPerShift
  };
}

export function compareStaffing(planned) {
  const additionalStaff = planned.staffCount - planned.minimumStaff;
  return { additionalStaff, additionalPercent: additionalStaff / planned.minimumStaff * 100 };
}
