export function formatNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return 'нет данных';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
}

export function formatPercent(value, digits = 2) {
  return Number.isFinite(value) ? `${formatNumber(value, digits)}%` : 'нет данных';
}

export function formatSigned(value, digits = 0) {
  if (!Number.isFinite(value)) return 'нет данных';
  return `${value < 0 ? '−' : value > 0 ? '+' : ''}${formatNumber(Math.abs(value), digits)}`;
}

export function formatHoursFromMinutes(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return 'нет данных';
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  if (!hours) return `${remainder} мин`;
  return remainder ? `${hours} ч ${remainder} мин` : `${hours} ч`;
}

export function formatWeeklyExplanation(planned, insufficient, comparison) {
  const { additionalStaff, additionalPercent } = comparison;
  return `Штат ${formatNumber(planned.staffCount)} сотрудников обеспечивает ${formatNumber(planned.availableShifts)} смен в неделю и включает ${formatNumber(additionalStaff)} сотрудника (${formatPercent(additionalPercent, 1)}) сверх базы ${formatNumber(planned.minimumStaff)} при графике 5/2. Недельный запас составляет ${formatNumber(planned.reserveShifts)} смен, или ${formatNumber(planned.reserveHours)} полезных часов, сверх потребности ${formatNumber(planned.requiredShifts)} смен. При 6 сменах на человека ${formatNumber(insufficient.staffCount)} сотрудников обеспечивают ${formatNumber(insufficient.availableShifts)} из ${formatNumber(insufficient.requiredShifts)} необходимых смен. Минимум при таком графике составляет ${formatNumber(insufficient.minimumStaff)} сотрудников.`;
}

const russianPlural = new Intl.PluralRules('ru-RU');

export function formatManagersInShift(count) {
  if (!Number.isInteger(count) || count < 0) return 'нет данных';
  const forms = { one: 'менеджер', few: 'менеджера', many: 'менеджеров', other: 'менеджера' };
  return `${formatNumber(count)} ${forms[russianPlural.select(count)]} в смене`;
}
