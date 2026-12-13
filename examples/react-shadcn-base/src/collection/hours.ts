export type Hours = { day: string; hours: number }[];
export const weeks: Hours[] = [
  [3, 6, 4, 8, 5],
  [6, 4, 7, 3, 9],
].map((values) => values.map((hours, i) => ({ day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'][i], hours })));
