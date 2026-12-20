import { assumptions, dataset } from './data.mjs';

export const initialState = Object.freeze({
  month: 'august',
  segment: 'hot',
  managersPerShift: 7,
  location: 'overview'
});

export function updateState(state, action) {
  if (!action || typeof action !== 'object') return state;
  const { type, value } = action;
  const valid =
    (type === 'month' && dataset.months.some((item) => item.month === value)) ||
    (type === 'segment' && Object.hasOwn(dataset.funnel, value)) ||
    (type === 'managersPerShift' && Number.isInteger(value) &&
      value >= assumptions.managersMin && value <= assumptions.managersMax) ||
    (type === 'location' && ['overview', 'flow', 'service', 'funnel', 'model', 'recommendation'].includes(value));
  return valid && state[type] !== value ? { ...state, [type]: value } : state;
}

export function getBoundaryFocusTarget(value, focusedControl) {
  if ((value === assumptions.managersMin && focusedControl === 'decrease') ||
      (value === assumptions.managersMax && focusedControl === 'increase')) return 'range';
  return null;
}

// Sections are in document order, with their top edges in viewport coordinates.
export function getVisibleSection(sections, activationLine, atEnd = false) {
  if (!sections.length) return null;
  if (atEnd) return sections.at(-1).id;
  let current = sections[0].id;
  for (const section of sections) {
    if (section.top > activationLine) break;
    current = section.id;
  }
  return current;
}
