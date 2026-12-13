export type BakeRenderer = 'react' | 'octane';
export const RENDERERS: readonly BakeRenderer[] = ['react', 'octane'];
export const TEMPLATES = ['blank', 'router', 'shadcn'] as const;
export type BakeTemplate = (typeof TEMPLATES)[number];

// The wizard, flags and programmatic API resolve to the same single directory.
// Platform choices only control which hosts are copied from the common base.
export function templateName(renderer: BakeRenderer, template: BakeTemplate) {
  if (!RENDERERS.includes(renderer)) throw new Error(`Unknown renderer "${renderer}". Use: ${RENDERERS.join(', ')}.`);
  if (!TEMPLATES.includes(template)) throw new Error(`Unknown template "${template}". Use: ${TEMPLATES.join(', ')}.`);
  return `${renderer}-${template}` as const;
}
