import { dataset, assumptions } from './data.mjs';
import { getMonth, getWarmToHotRatio, getFunnel, capacity, weeklyStaff, compareStaffing } from './calculations.mjs';
import { formatNumber, formatPercent, formatSigned, formatHoursFromMinutes, formatWeeklyExplanation, formatManagersInShift } from './format.mjs';
import { initialState, updateState, getBoundaryFocusTarget, getVisibleSection } from './state.mjs';

let state = initialState;
const byId = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const minimumShift = Math.ceil(assumptions.dailyHours / assumptions.usefulHoursPerShift);
const baseStaff = weeklyStaff(5);
const warmFirst = dataset.months[0].warmPerDay;
const warmLast = dataset.months.at(-1).warmPerDay;
const warmGrowth = (warmLast / warmFirst - 1) * 100;
const eveningWindow = `с ${dataset.service.eveningStart} до ${dataset.service.eveningEnd}`;

const values = {
  period: dataset.period,
  sources: dataset.sources.join(', '),
  minShift: formatNumber(minimumShift),
  baseStaff: formatNumber(baseStaff.minimumStaff),
  recommendedStaff: formatNumber(assumptions.recommendedStaff),
  warmGrowth: formatSigned(warmGrowth, 1) + '%',
  augustFlowRatio: formatNumber(getWarmToHotRatio(dataset, 'august'), 1),
  median: formatHoursFromMinutes(dataset.response.medianMinutes),
  eveningShare: formatPercent(dataset.service.eveningSharePercent),
  eveningWindow,
  days: formatNumber(assumptions.daysPerWeek),
  launchAverage: formatNumber(dataset.launch.averageContacts),
  launchMax: formatNumber(dataset.launch.maxContacts),
  launchHot: formatNumber(dataset.launch.hotPeak),
  peakDays: formatNumber(dataset.launch.peakDays),
  within15: formatPercent(dataset.response.within15Percent),
  within3: formatPercent(dataset.response.within3HoursPercent),
  currentStaff: formatNumber(dataset.activity.staff),
  averageOnShift: formatNumber(dataset.activity.averageOnShift, 1),
  calls: formatNumber(dataset.activity.calls),
  messages: formatNumber(dataset.activity.messages),
  phone: `${formatNumber(dataset.activity.phoneMinutes)} мин`,
  activity: `${formatNumber(dataset.activity.recordedHours, 1)} ч`,
  automation: formatPercent(dataset.response.automationPercent),
  dailyHours: formatNumber(assumptions.dailyHours),
  shiftHours: formatNumber(assumptions.usefulHoursPerShift),
  requiredShifts: formatNumber(baseStaff.requiredShifts)
};

for (const element of all('[data-value]')) {
  const key = element.dataset.value;
  if (!(key in values)) throw new Error(`Неизвестное поле отчёта: ${key}`);
  element.textContent = values[key];
}

byId('evening-bar').style.width = `${dataset.service.eveningSharePercent}%`;

function renderMonth() {
  const current = getMonth(dataset, state.month);
  const selectedIndex = dataset.months.findIndex((row) => row.month === state.month);
  const selected = dataset.months[selectedIndex];
  byId('selected-month').textContent = selected.label;
  byId('selected-warm').textContent = formatNumber(current.warmPerDay);
  byId('selected-hot').textContent = formatNumber(current.hotPerDay);
  for (const button of all('[data-month]')) {
    button.setAttribute('aria-pressed', String(button.dataset.month === state.month));
  }
  const xs = [10, 300, 590];
  const warm = dataset.months.map((row, index) => [xs[index], 180 - row.warmPerDay / 200 * 180]);
  const hot = dataset.months.map((row, index) => [xs[index], 180 - row.hotPerDay / 20 * 180]);
  const points = (series) => series.map(([x, y]) => `${x},${y.toFixed(3)}`).join(' ');
  const warmArea = `M ${warm[0][0]} 180 L ${points(warm).replaceAll(' ', ' L ')} L ${warm[2][0]} 180 Z`;
  const dots = (series, color) => series.map(([x, y], index) =>
    `<circle cx="${x}" cy="${y}" r="${index === selectedIndex ? 5 : 3}" fill="${color}" stroke="#101d30" stroke-width="2" vector-effect="non-scaling-stroke"/>`
  ).join('');
  byId('flow-plot').innerHTML = `
    <svg viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="warm-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#00edfd" stop-opacity=".16"/>
        <stop offset="100%" stop-color="#00edfd" stop-opacity=".01"/>
      </linearGradient></defs>
      <path d="${warmArea}" fill="url(#warm-fill)"/>
      <line x1="${xs[selectedIndex]}" y1="0" x2="${xs[selectedIndex]}" y2="180" stroke="#6582a6" stroke-width="1" stroke-dasharray="4 5" vector-effect="non-scaling-stroke"/>
      <polyline points="${points(warm)}" fill="none" stroke="#00edfd" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <polyline points="${points(hot)}" fill="none" stroke="#83a8ce" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      ${dots(warm, '#00edfd')}${dots(hot, '#83a8ce')}
    </svg>`;
}

function renderMonthlyTable() {
  byId('monthly-data').querySelector('tbody').innerHTML = dataset.months.map((row) =>
    `<tr><th scope="row">${row.label}</th><td>${row.warmPerDay}</td><td>${row.hotPerDay}</td></tr>`
  ).join('');
}

function renderFunnel() {
  const warm = getFunnel(dataset, 'warm');
  const hot = getFunnel(dataset, 'hot');
  const chosen = state.segment === 'warm' ? warm : hot;
  const series = (label, value, segment) => `
    <div class="funnel-series ${segment} ${state.segment === segment ? 'is-selected' : ''}">
      <span>${label}</span><div class="funnel-track"><i style="width:${value}%"></i></div>
      <b>${formatPercent(value)}</b>
    </div>`;
  byId('funnel-rows').innerHTML = chosen.map((stage, index) => `
    <div class="funnel-row">
      <div class="funnel-row-heading">
        <span class="stage-number">0${index + 1}</span>
        <strong>${stage.label}</strong>
      </div>
      ${series('Тёплые', warm[index].fromEntry, 'warm')}
      ${series('Горячие', hot[index].fromEntry, 'hot')}
      <p class="stage-conversion">${index === 0 ? 'Все входящие контакты сегмента' : `Переход с предыдущего этапа: ${formatPercent(stage.fromPrevious)}`}</p>
    </div>`).join('');
  byId('funnel-segment-name').textContent = state.segment === 'warm' ? 'Тёплые контакты' : 'Горячие заявки';
  byId('funnel-paid').textContent = formatPercent(chosen.at(-1).fromEntry);
  byId('funnel-conversion').textContent = formatPercent(chosen.at(-1).fromPrevious);
  for (const button of all('[data-segment]')) {
    button.setAttribute('aria-pressed', String(button.dataset.segment === state.segment));
  }
}

const statusNames = {
  deficit: ['Дефицит', 'не хватает полезных часов'],
  balance: ['Баланс', 'минимальная численность'],
  reserve: ['Резерв', 'выше минимальной численности']
};

function renderModel() {
  const n = state.managersPerShift;
  const result = capacity(n);
  const range = byId('manager-range');
  const focusedControl = document.activeElement?.id;
  // A disabled button cannot retain focus. Move it before disabling that button.
  if (getBoundaryFocusTarget(n, focusedControl) === 'range') range.focus({ preventScroll: true });
  range.value = n;
  range.setAttribute('aria-valuetext', formatManagersInShift(n));
  byId('manager-count').textContent = formatNumber(n);
  byId('decrease').disabled = n <= assumptions.managersMin;
  byId('increase').disabled = n >= assumptions.managersMax;
  byId('model-load').textContent = formatNumber(result.perPersonHours, 2);
  byId('model-capacity').textContent = formatNumber(result.capacityHours, 2);
  byId('model-balance').textContent = formatSigned(result.balanceHours, 2);
  byId('model-status').textContent = statusNames[result.status][0];
  byId('status-caption').textContent = statusNames[result.status][1];
  byId('status-result').dataset.status = result.status;
  byId('model-balance').dataset.status = result.status;
  byId('manager-range').style.setProperty('--range-progress',
    `${(n - assumptions.managersMin) / (assumptions.managersMax - assumptions.managersMin) * 100}%`);
}

function renderWeek() {
  const planned = weeklyStaff(5, assumptions.recommendedStaff);
  const insufficient = weeklyStaff(6, 8);
  byId('week-explanation').textContent = formatWeeklyExplanation(planned, insufficient, compareStaffing(planned));
  const rows = [
    ['6 смен на сотрудника', weeklyStaff(6)],
    ['График 5/2', baseStaff],
    ['График 5/2 с резервом', planned]
  ];
  byId('week-rows').innerHTML = rows.map(([label, row]) => `
    <tr><th scope="row">${label}</th><td>${formatNumber(row.staffCount)}</td>
      <td>${formatNumber(row.availableShifts)}</td><td>${formatSigned(row.reserveShifts)}</td></tr>`
  ).join('');
}

function dispatch(type, value) {
  const next = updateState(state, { type, value });
  const changed = next !== state;
  state = next;
  if (type === 'month' && changed) renderMonth();
  if (type === 'segment' && changed) renderFunnel();
  if (type === 'managersPerShift') renderModel();
}

for (const button of all('[data-month]')) {
  button.addEventListener('click', () => dispatch('month', button.dataset.month));
}
for (const button of all('[data-segment]')) {
  button.addEventListener('click', () => dispatch('segment', button.dataset.segment));
}
byId('manager-range').addEventListener('input', (event) => dispatch('managersPerShift', Number(event.target.value)));
byId('decrease').addEventListener('click', () => dispatch('managersPerShift', state.managersPerShift - 1));
byId('increase').addEventListener('click', () => dispatch('managersPerShift', state.managersPerShift + 1));

const navLinks = all('[data-nav]');
const navSections = navLinks.map((link) => ({ id: link.dataset.nav, element: byId(link.dataset.nav) }));
const header = document.querySelector('.site-header');
let navigationFrame = null;

function syncNavigation() {
  navigationFrame = null;
  const scrollRoot = document.scrollingElement || document.documentElement;
  const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const activationLine = Math.max(header.getBoundingClientRect().bottom + 1, padding + 8);
  const atEnd = scrollRoot.scrollHeight > scrollRoot.clientHeight + 1 &&
    scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 2;
  const id = getVisibleSection(navSections.map(({ id, element }) => ({ id, top: element.getBoundingClientRect().top })), activationLine, atEnd);
  state = updateState(state, { type: 'location', value: id });
  for (const link of navLinks) {
    if (link.dataset.nav === state.location) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

function scheduleNavigationSync() {
  if (navigationFrame === null) navigationFrame = requestAnimationFrame(syncNavigation);
}

byId('show-recommendation').addEventListener('click', () => {
  const target = byId('recommendation');
  if (location.hash !== '#recommendation') history.pushState(null, '', '#recommendation');
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  scheduleNavigationSync();
});
window.addEventListener('scroll', scheduleNavigationSync, { passive: true });
window.addEventListener('resize', scheduleNavigationSync);
window.addEventListener('hashchange', scheduleNavigationSync);
window.addEventListener('popstate', scheduleNavigationSync);
window.addEventListener('load', scheduleNavigationSync);

renderMonthlyTable();
renderMonth();
renderFunnel();
renderModel();
renderWeek();
syncNavigation();
