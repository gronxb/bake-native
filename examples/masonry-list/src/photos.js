// Pure deterministic photo-card dataset for the BakeNative MasonryList showcase.
// Distinct heights/aspect ratios exercise shortest-column packing, gap spacing,
// live numColumns reflow, prepend/append anchoring, and in-column dynamic expansion.

const PALETTES = [
  { bg: '#1e3a5f', accent: '#60a5fa', tag: 'Architecture' },
  { bg: '#3b244a', accent: '#c084fc', tag: 'Studio' },
  { bg: '#16423c', accent: '#34d399', tag: 'Botanical' },
  { bg: '#4a2511', accent: '#fb923c', tag: 'Ceramics' },
  { bg: '#3f1d2e', accent: '#f472b6', tag: 'Editorial' },
  { bg: '#1e293b', accent: '#38bdf8', tag: 'Coastline' },
  { bg: '#36301b', accent: '#facc15', tag: 'Lighting' },
  { bg: '#27272a', accent: '#a1a1aa', tag: 'Monochrome' },
];

// Explicit heights/ratios chosen so card 0 (tall) and card 1 (short) immediately demonstrate
// shortest-column packing: card 2 lands underneath card 1 rather than starting a uniform row.
const MEDIA_HEIGHTS = [210, 108, 152, 184, 120, 228, 136, 174, 114, 196, 144, 218];

const TITLES = [
  'Brutalist Atrium',
  'Amber Glass Vase',
  'Moss Courtyard',
  'Kiln Stoneware',
  'Evening Study',
  'North Sea Mist',
  'Paper Lanterns',
  'Concrete Stair',
  'Sunlit Conservatory',
  'Linen & Cedar',
  'Terracotta Steps',
  'Quiet Pavilion',
];

const CAPTIONS = [
  'Tall frame placed in column 0 so shorter cards pack beside it.',
  'Compact study.',
  'Natural light across plaster and warm cedar planks.',
  'Wheel-thrown stoneware glazed in matte ash.',
  'Soft twilight shadow study from the south terrace.',
  'Long exposure along basalt sea stacks at low tide.',
];

export function createCard(index, prefix = 'card') {
  const palette = PALETTES[index % PALETTES.length];
  const mediaHeight = MEDIA_HEIGHTS[index % MEDIA_HEIGHTS.length];
  const title = TITLES[index % TITLES.length];
  const caption = CAPTIONS[index % CAPTIONS.length];
  return {
    id: `${prefix}-${index}`,
    index,
    title: `#${index + 1} ${title}`,
    caption,
    tag: palette.tag,
    bg: palette.bg,
    accent: palette.accent,
    mediaHeight,
    extra: 'Expanded notes stay inside this column and push only cards below it downward without reshuffling across columns.',
  };
}

export function initialCards(count = 40) {
  return Array.from({ length: count }, (_, i) => createCard(i));
}

export function columnsForWidth(width) {
  if (width >= 920) return 4;
  if (width >= 640) return 3;
  return 2;
}

export const highlights = ['Highlights', 'Atrium', 'Vase', 'More to explore', 'Courtyard', 'End of highlights'].map(
  (title, index) => ({
    ...createCard(index, 'highlight'),
    title,
    mediaHeight: [90, 100, 150, 70, 60, 40][index],
  }),
);
