import { describe, expect, it } from 'vitest';
import { buildCatalog, CATALOG_SIZE, computeHashBatch, formatCount, searchCatalog } from './catalog-engine';

describe('web-worker catalog engine', () => {
  const catalog = buildCatalog();

  it('builds a deterministic catalog of 2,400 items across 3 categories', () => {
    expect(catalog).toHaveLength(CATALOG_SIZE);
    expect(catalog[0]).toMatchObject({ id: 1, sku: 'BN-0001', category: 'Audio' });
    expect(catalog[1].category).toBe('Optics');
    expect(catalog[2].category).toBe('Compute');
  });

  it('searches English and Korean tokens deterministically with category buckets', () => {
    const weights = new Uint32Array([10, 6, 2]);
    const titanium = searchCatalog(catalog, 'titanium', weights);
    expect(titanium.totalMatches).toBe(300);
    expect(titanium.buckets[0] + titanium.buckets[1] + titanium.buckets[2]).toBe(titanium.totalMatches);
    expect(titanium.topHits).toHaveLength(3);
    expect(titanium.topHits[0].title).toContain('Titanium');

    const korean = searchCatalog(catalog, '무선 titanium', weights);
    expect(korean.totalMatches).toBeGreaterThan(0);
    expect(korean.totalMatches).toBeLessThan(titanium.totalMatches);
    expect(korean.checksum).toMatch(/^[0-9a-f]{8}$/);
  });

  it('computes deterministic hash batches and formats counts independently of locale', () => {
    const digestA = computeHashBatch('titanium', 40_000);
    const digestB = computeHashBatch('titanium', 40_000);
    expect(digestA).toBe(digestB);
    expect(digestA).toMatch(/^[0-9a-f]{8}$/);
    expect(formatCount(40_000)).toBe('40,000');
    expect(formatCount(2400)).toBe('2,400');
  });
});
