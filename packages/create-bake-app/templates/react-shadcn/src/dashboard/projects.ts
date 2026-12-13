export const projects = [
  { name: 'Bloom identity', team: 'Brand', initials: 'BI', swatch: 'bg-[#ffb599]', hours: [2, 3, 1, 4, 2] },
  { name: 'Orbit player', team: 'Product', initials: 'OP', swatch: 'bg-[#c6b7ff]', hours: [3, 1, 2, 2, 1] },
  { name: 'Field notes', team: 'Editorial', initials: 'FN', swatch: 'bg-[#b5e8b7]', hours: [0, 2, 1, 1, 1] },
  { name: 'Lumen site', team: 'Web', initials: 'LS', swatch: 'bg-[#ffdc86]', hours: [2, 0, 3, 1, 2] },
];
export const filters = ['All', 'In review', 'Shipped'] as const;
export type Filter = (typeof filters)[number];
export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
export function dashboard(shipped: string[], filter: Filter) {
  const visible = projects.filter((p) => filter === 'All' || shipped.includes(p.name) === (filter === 'Shipped'));
  const hours = days.map((_, i) => visible.reduce((n, p) => n + p.hours[i], 0));
  return { visible, hours };
}
export function toggle(shipped: string[], name: string) {
  return shipped.includes(name) ? shipped.filter((id) => id !== name) : [...shipped, name];
}
