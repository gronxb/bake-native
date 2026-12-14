export const CATALOG_SIZE = 2400;

export interface CatalogItem {
  id: number;
  sku: string;
  title: string;
  category: 'Audio' | 'Optics' | 'Compute';
  priceUsd: number;
  rating: number;
  tags: string[];
}

export interface CatalogHit {
  id: number;
  sku: string;
  title: string;
  category: CatalogItem['category'];
  score: number;
  priceUsd: number;
}

export interface CatalogSearchOutput {
  totalMatches: number;
  checksum: string;
  topHits: CatalogHit[];
  buckets: Uint32Array;
}

const CATEGORIES: readonly CatalogItem['category'][] = ['Audio', 'Optics', 'Compute'];
const ADJECTIVES = ['Titanium', 'Studio', 'Field', 'Carbon', 'Compact', 'Reference', 'Solar', 'Quantum'] as const;
const NOUNS = ['Monitor', 'Recorder', 'Lens', 'Dock', 'Synthesizer', 'Sensor', 'Deck', 'Core'] as const;
const TAG_GROUPS: readonly (readonly string[])[] = [
  ['wireless', '무선', 'low-latency', 'pro'],
  ['cinema', '4k', 'optics', 'prime'],
  ['usb-c', 'nvme', 'portable', 'metal'],
  ['studio', 'balanced', 'hi-res', 'dac'],
  ['weatherproof', 'field', 'compact', '무선'],
];

function fnv1aStep(hash: number, value: number): number {
  let next = (hash ^ (value & 0xff)) >>> 0;
  next = Math.imul(next, 0x01000193) >>> 0;
  return next;
}

function fnv1aString(hash: number, text: string): number {
  let next = hash >>> 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    next = fnv1aStep(next, code & 0xff);
    next = fnv1aStep(next, (code >>> 8) & 0xff);
  }
  return next;
}

export function buildCatalog(count: number = CATALOG_SIZE): CatalogItem[] {
  const items: CatalogItem[] = [];
  for (let i = 0; i < count; i++) {
    const category = CATEGORIES[i % CATEGORIES.length];
    const adj = ADJECTIVES[Math.floor(i / 3) % ADJECTIVES.length];
    const noun = NOUNS[Math.floor(i / 7) % NOUNS.length];
    const series = (i % 19) + 1;
    const tagGroup = TAG_GROUPS[i % TAG_GROUPS.length];
    items.push({
      id: i + 1,
      sku: `BN-${String(i + 1).padStart(4, '0')}`,
      title: `${adj} ${noun} M${series}`,
      category,
      priceUsd: 79 + ((i * 37) % 820),
      rating: 35 + (i % 16), // 3.5 .. 5.0 scaled by 10
      tags: [category.toLowerCase(), adj.toLowerCase(), ...tagGroup],
    });
  }
  return items;
}

export function searchCatalog(
  items: readonly CatalogItem[],
  rawQuery: string,
  weights: Uint32Array,
): CatalogSearchOutput {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  const titleWeight = weights[0] ?? 10;
  const tagWeight = weights[1] ?? 6;
  const ratingWeight = weights[2] ?? 2;

  const buckets = new Uint32Array(3);
  const topHits: CatalogHit[] = [];
  let totalMatches = 0;
  let checksum = 0x811c9dc5;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const lowerTitle = item.title.toLowerCase();
    let score = 0;
    let matchedAll = true;

    if (tokens.length === 0) {
      score = item.rating * ratingWeight;
    } else {
      for (let t = 0; t < tokens.length; t++) {
        const token = tokens[t];
        let tokenScore = 0;
        if (lowerTitle.includes(token)) {
          tokenScore += titleWeight;
        }
        for (let k = 0; k < item.tags.length; k++) {
          if (item.tags[k].includes(token)) {
            tokenScore += tagWeight;
            break;
          }
        }
        if (tokenScore === 0) {
          matchedAll = false;
          break;
        }
        score += tokenScore;
      }
      if (matchedAll) {
        score += Math.floor((item.rating * ratingWeight) / 5);
      }
    }

    if (!matchedAll) continue;

    totalMatches += 1;
    const bucketIndex = item.category === 'Audio' ? 0 : item.category === 'Optics' ? 1 : 2;
    buckets[bucketIndex] += 1;
    checksum = fnv1aStep(checksum, item.id & 0xff);
    checksum = fnv1aStep(checksum, (item.id >>> 8) & 0xff);
    checksum = fnv1aStep(checksum, score & 0xff);

    const hit: CatalogHit = {
      id: item.id,
      sku: item.sku,
      title: item.title,
      category: item.category,
      score,
      priceUsd: item.priceUsd,
    };

    // Keep top 3 sorted by score desc, then id asc.
    let inserted = false;
    for (let pos = 0; pos < topHits.length; pos++) {
      const current = topHits[pos];
      if (hit.score > current.score || (hit.score === current.score && hit.id < current.id)) {
        topHits.splice(pos, 0, hit);
        inserted = true;
        break;
      }
    }
    if (!inserted && topHits.length < 3) {
      topHits.push(hit);
    } else if (topHits.length > 3) {
      topHits.length = 3;
    }
  }

  return {
    totalMatches,
    checksum: checksum.toString(16).padStart(8, '0'),
    topHits,
    buckets,
  };
}

export function computeHashBatch(seed: string, rounds: number): string {
  let acc = fnv1aString(0x811c9dc5, seed);
  for (let i = 0; i < rounds; i++) {
    acc = Math.imul(acc ^ ((i + 1) >>> 0), 0x01000193) >>> 0;
    acc = ((acc << 13) | (acc >>> 19)) >>> 0;
  }
  return acc.toString(16).padStart(8, '0');
}

export function formatCount(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
