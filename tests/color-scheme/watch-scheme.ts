// Plain JavaScript, with no renderer: matchMedia from the first answer to the last event.
const dark = matchMedia('(prefers-color-scheme: dark)');

export const scheme = () => (dark.matches ? 'dark' : 'light');

/** Calls `show` with each new scheme, until the returned function is called. */
export function watchScheme(show: (scheme: string) => void): () => void {
  const onChange = (event: { matches: boolean }) => show(event.matches ? 'dark' : 'light');
  dark.addEventListener('change', onChange);
  return () => dark.removeEventListener('change', onChange);
}
