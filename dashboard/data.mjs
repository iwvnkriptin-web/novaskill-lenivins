// The brief is the sole business-data source. Assumptions are kept separate.
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const dataset = deepFreeze({
  isFictional: true,
  period: 'Июнь, июль и август 2026',
  sources: ['CRM', 'Телефония', 'Платформа курса'],
  months: [
    { month: 'june', label: 'Июнь', warmPerDay: 92, hotPerDay: 9 },
    { month: 'july', label: 'Июль', warmPerDay: 127, hotPerDay: 14 },
    { month: 'august', label: 'Август', warmPerDay: 176, hotPerDay: 18 }
  ],
  launch: { averageContacts: 420, maxContacts: 690, hotPeak: 86, peakDays: 2 },
  service: { eveningSharePercent: 64, eveningStart: '18:30', eveningEnd: '22:30', daysPerWeek: 7 },
  activity: { staff: 12, averageOnShift: 9.2, calls: 96, messages: 118, phoneMinutes: 128, recordedHours: 6.2 },
  response: { medianMinutes: 520, within15Percent: 6, within3HoursPercent: 34, automationPercent: 65 },
  stages: ['Входящие контакты', 'Начали диалог', 'Оформили заказ или внесли деньги', 'Полностью оплатили за 14 дней'],
  funnel: { warm: [100, 64, 18, 7], hot: [100, 82, 61, 43] }
});

export const assumptions = deepFreeze({
  dailyHours: 48,
  usefulHoursPerShift: 7,
  daysPerWeek: 7,
  shiftsPerWorker: [6, 5],
  recommendedStaff: 12,
  managersMin: 1,
  managersMax: 14
});
