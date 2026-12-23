// Official marks from reactjs/react.dev (images/brand/logo_light.svg) and octanejs.dev/favicon.svg.
export function FrameworkLogo({ framework }: { framework: 'react' | 'octane' }) {
  return <img src={`/frameworks/${framework}.svg`} alt="" width={18} height={18} className="shrink-0 object-contain" />;
}
