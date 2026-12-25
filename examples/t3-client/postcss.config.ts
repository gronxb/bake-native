import tailwindcss from '@tailwindcss/postcss';

export default {
  plugins: [
    tailwindcss(),
    {
      postcssPlugin: 'bake-strip-shadow-host',
      Rule(rule: { selector: string; remove: () => void }) {
        if (!rule.selector.includes(':host')) return;
        const kept = rule.selector
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && s !== ':host');
        if (kept.length === 0) {
          rule.remove();
        } else {
          rule.selector = kept.join(', ');
        }
      },
    },
  ],
};
