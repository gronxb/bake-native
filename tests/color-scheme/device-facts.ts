// What the device says of motion and pointers, in plain JavaScript.
const is = (query: string) => matchMedia(query).matches;
const pointer = (name: string) => (is(`(${name}: fine)`) ? 'fine' : is(`(${name}: coarse)`) ? 'coarse' : 'none');

export const deviceFacts = () =>
  [
    `motion=${is('(prefers-reduced-motion: reduce)') ? 'reduce' : 'full'}`,
    `hover=${is('(hover: hover)') ? 'yes' : 'no'}`,
    `pointer=${pointer('pointer')}`,
    `any-hover=${is('(any-hover: hover)') ? 'yes' : 'no'}`,
    `any-pointer=${pointer('any-pointer')}`,
  ].join(' ');
