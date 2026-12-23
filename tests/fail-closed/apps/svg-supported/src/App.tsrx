// expect: (none)
// What inline SVG draws: defs / use / symbol, gradients, clip paths, masks, text, class
// CSS from the component's <style>, CSS variables and currentColor.
import { View } from '@bake-native/octane';
export function App() @{
  <>
  <View class="chart">
    <svg viewBox="0 0 120 80" width="120" height="80">
      <defs>
        <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="#93c5fd" stopOpacity="0.8" />
        </linearGradient>
        <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5" fx="0.3" fy="0.3" spreadMethod="pad">
          <stop offset="0" stopColor="white" />
          <stop offset="1" stopColor="currentColor" />
        </radialGradient>
        <clipPath id="plot" clipPathUnits="userSpaceOnUse"><rect x="10" y="5" width="100" height="60" /></clipPath>
        <mask id="fade" maskType="luminance"><rect width="120" height="80" fill="white" /></mask>
        <symbol id="dot" viewBox="-5 -5 10 10"><circle r="4" /></symbol>
      </defs>
      <g clipPath="url(#plot)" mask="url(#fade)">
        <rect class="bar" x="20" y="20" width="20" height="60" rx="3" />
        <rect class="bar" x="60" y="35" width="20" height="45" rx="3" />
      </g>
      <use href="#dot" x="95" y="15" width="10" height="10" fill="url(#glow)" />
      <svg-text x="60" y="76" textAnchor="middle" dominantBaseline="alphabetic" fontSize="8">Weekly <tspan dx="2" fontWeight="bold">+12%</tspan></svg-text>
      <title>Visits</title>
    </svg>
  </View>
  <style>
    .chart { --accent: #2563eb; color: #7c3aed; }
    .bar { fill: url(#bar); stroke: currentColor; stroke-width: 0.5; }
  </style>
  </>
}
