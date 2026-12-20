import { searchField } from '../../src/search-field.ts';
import {
  busy,
  checklist,
  choice,
  disclosureGroup,
  gauge,
  menu,
  onOff,
  overlay,
  pager,
  range as rangePrimitive,
  toaster,
} from '../../src/primitives.ts';

export const range = choice({ id: 'range', defaultValue: '7d' });
export const views = choice({ id: 'views', defaultValue: 'services' });
export const errorsOverlay = onOff({ id: 'errors' });
const alertPage = onOff({ id: 'alert-page', defaultOn: true });
const alertDigest = onOff({ id: 'alert-digest', defaultOn: true });
const alertRollback = onOff({ id: 'alert-rollback' });
export const release = checklist({ id: 'release', defaultDone: ['tests', 'canary'] });
export const CHECKS = [
  { key: 'tests', label: 'Integration tests pass', note: '412 of 412' },
  { key: 'canary', label: 'Canary healthy for 30 min', note: 'eu-west-1 at 5%' },
  { key: 'notes', label: 'Release notes reviewed', note: 'Waiting on Jae' },
];
export const budget = gauge({ id: 'budget', value: 6840, max: 10000 });
export const filter = searchField({ id: 'filter' });

export const VIEWS = [
  { value: 'services', label: 'Services' },
  { value: 'deploys', label: 'Deploys' },
  { value: 'oncall', label: 'On call' },
];

export const ALERTS = [
  { key: 'page', label: 'Page on-call', note: 'Error rate over 1% for 5 min', instance: alertPage },
  { key: 'digest', label: 'Daily digest', note: 'Summary in #releases at 09:00', instance: alertDigest },
  { key: 'rollback', label: 'Auto-rollback', note: 'Revert when the canary fails', instance: alertRollback },
];

export const modal = overlay({ id: 'modal' });
export const rowMenu = menu({ id: 'row-menu' });
export const toasts = toaster({ id: 'toasts' });
export const incidents = disclosureGroup({ id: 'incidents', defaultOpen: 'inc-42' });
export const canary = rangePrimitive({ id: 'canary', value: 5, min: 1, max: 50 });
export const strategy = choice({ id: 'strategy', defaultValue: 'canary' });
export const logPager = pager({ id: 'logs', pages: 3 });
export const logBusy = busy({ id: 'log-busy' });
export const level = choice({ id: 'level', defaultValue: 'all' });
export const palette = searchField({ id: 'palette' });
export const LOG_PAGE = 4;

export const INSTANCES = [
  range,
  views,
  errorsOverlay,
  alertPage,
  alertDigest,
  alertRollback,
  release,
  budget,
  filter,
  modal,
  rowMenu,
  toasts,
  incidents,
  canary,
  strategy,
  logPager,
  logBusy,
  level,
  palette,
];
