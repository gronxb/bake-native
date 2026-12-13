export const projects = [
  {
    name: 'Bloom identity',
    format: 'Brand',
    owner: 'Mira',
    note: 'The new symbol works at small sizes. Ready for the brand kit.',
    art: 'flower',
    shipped: false,
  },
  {
    name: 'Orbit player',
    format: 'Product',
    owner: 'Theo',
    note: 'The mini player now keeps the album colors.',
    art: 'orbit',
    shipped: false,
  },
  {
    name: 'Tide series',
    format: 'Print',
    owner: 'Lena',
    note: 'All three posters are on their way to the printer.',
    art: 'waves',
    shipped: true,
  },
  {
    name: 'Citrus pack',
    format: 'Packaging',
    owner: 'Jae',
    note: 'The sample boxes arrived at the studio.',
    art: 'fruit',
    shipped: true,
  },
] as const;

export type Project = (typeof projects)[number];
export type Filter = 'All' | 'In review' | 'Shipped';

export function visibleProjects(filter: Filter, shipped: readonly string[]) {
  return projects.filter(({ name }) => filter === 'All' || shipped.includes(name) === (filter === 'Shipped'));
}

export function changeStatus(shipped: readonly string[], name: string) {
  return shipped.includes(name) ? shipped.filter((item) => item !== name) : [...shipped, name];
}
