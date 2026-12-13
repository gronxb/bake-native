export const THEMES = ['teal', 'violet', 'blue', 'orange', 'neutral'] as const;
export type BakeTheme = (typeof THEMES)[number];

const colors: Record<BakeTheme, readonly [string, string]> = {
  teal: ['#0f766e', '#5eead4'],
  violet: ['#6d28d9', '#c4b5fd'],
  blue: ['#1d4ed8', '#93c5fd'],
  orange: ['#c2410c', '#fdba74'],
  neutral: ['#292524', '#e7e5e4'],
};
export function themeValues(starter: string, theme?: BakeTheme) {
  if (theme !== undefined && (starter !== 'react-shadcn' || !THEMES.includes(theme)))
    throw new Error('Use --theme with the React shadcn template. Available themes are ' + THEMES.join(', ') + '.');
  const [primary, dark] = colors[theme ?? 'teal'];
  return { PRIMARY: primary, PRIMARY_DARK: dark };
}
