import { basename } from 'node:path';
import tailwind from '@tailwindcss/postcss';
import postcss, { type Plugin } from 'postcss';

// Only the native entry builds index.css directly. The browser entry imports
// it into collection/styles.css and keeps the full Tailwind cascade.
const nativeUtilities: Plugin = {
  postcssPlugin: 'studio-native-utilities',
  OnceExit(root, { result }) {
    if (basename(result.opts.from ?? '') !== 'index.css') return;
    // Tailwind's transition-colors includes the browser focus outline.
    root.walkDecls('transition-property', (decl) => {
      const properties = postcss.list.comma(decl.value).filter((name) => name !== 'outline-color');
      decl.value = properties.join(', ') || 'none';
    });
    const defaults = postcss.rule({ selector: '*' });
    root.walkAtRules('property', (rule) => {
      rule.walkDecls('initial-value', ({ value }) => {
        defaults.append({ prop: rule.params, value });
      });
      rule.remove();
    });
    // Emit the app's layers in their declared order, before unlayered overrides.
    // The defaults above replace Tailwind's browser feature-detection fallback.
    for (const name of ['utilities', 'components', 'base', 'theme']) {
      const layers = root.nodes.filter((n) => n.type === 'atrule' && n.name === 'layer' && n.params === name);
      for (const layer of layers.reverse()) {
        if (layer.type === 'atrule' && layer.nodes) root.prepend([...layer.nodes]);
        layer.remove();
      }
    }
    root.walkAtRules('layer', (rule) => {
      if (!rule.nodes || rule.params === 'properties') rule.remove();
    });
    if (defaults.nodes.length) root.prepend(defaults);
  },
};

export default { plugins: [tailwind(), nativeUtilities] };
