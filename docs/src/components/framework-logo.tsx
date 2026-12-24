/** Octane's official mark (octanejs.dev/favicon.svg). React has none here: the word "React" beside it says it. */
export function FrameworkLogo({ framework }: { framework: 'react' | 'octane' }) {
  if (framework === 'react') return null;
  return <img src="/frameworks/octane.svg" alt="" width={18} height={18} className="shrink-0 object-contain" />;
}
