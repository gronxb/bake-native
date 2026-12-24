import { viewportRect } from './compare.ts';

// Pin the full catalog independently of the build so removing a fixture cannot shrink both sides.
const REFERENCE_COUNT = 68;

export function checkReferenceCoverage(configured: string[], covered: string[]) {
  if (configured.length !== REFERENCE_COUNT)
    throw new Error(`parity5 configured ${configured.length} references, expected ${REFERENCE_COUNT}`);
  const present = new Set(covered);
  const missing = configured.filter((name) => !present.has(name));
  if (missing.length)
    throw new Error(
      `parity5 references ${configured.length - missing.length}/${configured.length}, missing ${missing.join(', ')}`,
    );
}

// A collapsed list can produce identical screenshots and still mount its rows.
export function hasVisibleText(web, text: string) {
  const [width, height] = web.viewport;
  return web.nodes.some((node) => {
    if (node.text !== text) return false;
    const [x, y, w, h] = viewportRect(node, web);
    return w > 0 && h > 0 && x < width && y < height && x + w > 0 && y + h > 0;
  });
}
