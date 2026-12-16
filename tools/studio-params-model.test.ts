import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  applyQueryStringToParams,
  classifyBakedParam,
  formatQueryStringFromParams,
  groupDetectedParams,
  parsePrefixedUrlParams,
  resolveUrlQueryParamsForDetected,
} from '../docs/src/components/studio/params-model.ts';

const DETECTED = [
  { key: 'params.id', fallback: '42' },
  { key: 'search.tab', fallback: 'shop' },
  { key: 'search.q', fallback: '' },
  { key: 'title', fallback: 'Home' },
];

test('classifies and groups route, query, and plain baked params', () => {
  assert.equal(classifyBakedParam({ key: 'search.tab', fallback: 'shop' }).label, '?tab');
  assert.equal(classifyBakedParam({ key: 'params.id', fallback: '42' }).label, ':id');
  assert.equal(classifyBakedParam({ key: 'title', fallback: 'Home' }).label, 'title');

  const grouped = groupDetectedParams(DETECTED);
  assert.deepEqual(
    grouped.query.map((p) => p.name),
    ['tab', 'q'],
  );
  assert.deepEqual(
    grouped.route.map((p) => p.name),
    ['id'],
  );
  assert.deepEqual(
    grouped.param.map((p) => p.name),
    ['title'],
  );
});

test('formats and parses query strings while preserving route params', () => {
  const next = applyQueryStringToParams('?tab=wear&q=jacket&extra=1', DETECTED, { 'params.id': '99' });
  assert.deepEqual(next, {
    'params.id': '99',
    'search.tab': 'wear',
    'search.q': 'jacket',
    'search.extra': '1',
  });

  const qs = formatQueryStringFromParams(DETECTED, next);
  assert.equal(qs, '?tab=wear&q=jacket&extra=1');

  const withPlain = applyQueryStringToParams('title=Deals&tab=sale', DETECTED, {});
  assert.deepEqual(withPlain, { title: 'Deals', 'search.tab': 'sale' });
});

test('parses prefixed and plain URL query parameters for detected params', () => {
  const prefixed = parsePrefixedUrlParams(new URLSearchParams('q.tab=recent&p.id=7&param.title=Hi&dark=1'));
  assert.deepEqual(prefixed, {
    'search.tab': 'recent',
    'params.id': '7',
    title: 'Hi',
  });

  const resolved = resolveUrlQueryParamsForDetected('?tab=wear&id=12&title=Shop&preset=iphone-16&unknown=x', DETECTED, {
    'search.tab': 'explicit',
  });
  assert.deepEqual(resolved, {
    'search.tab': 'explicit',
    'params.id': '12',
    title: 'Shop',
  });
});
