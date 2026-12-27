/** `require("A")`, or `__toESM(require("A"))`, with the bundler's note in front of it. */
const REQUIRE = String.raw`require\(["'][^"'\n]+["']\)`;
const CHUNK = String.raw`((?:/\*[^*]*\*/\s*)?(?:__toESM\(${REQUIRE}\)|${REQUIRE}))`;
const ARROW = String.raw`\(\)\s*=>\s*${CHUNK}`;
const FUNCTION = String.raw`function\s*\(\)\s*\{\s*return\s+${CHUNK}\s*;?\s*\}`;

// Every closing bracket belongs to an opening one of the same form. The option must end after the
// loader: `.then(...).then((m) => m.Screen)` needs the promise.
const ROUTE_LOADER = new RegExp(
  String.raw`(\b(?:__bnLoad|lazy)\s*:\s*\(\)\s*=>\s*)` +
    String.raw`Promise\.resolve\(\)\.then\(\s*(?:${ARROW}|${FUNCTION})\s*\)(?=\s*[,}])`,
  'g',
);

/**
 * Turns the loader of a lazy route (`lazy`, or `__bnLoad` of lazyRouteScreensPlugin) from
 * `() => Promise.resolve().then(() => require("A"))` into `() => require("A")`: `__bn.evalChunk`
 * evaluates a local chunk at once, so the screen needs no Suspense fallback. Any other text stays as
 * it is. The newlines are kept, so later lines keep their place in the source map.
 */
export function lowerRouteLoaders(code: string): string {
  return code.replace(ROUTE_LOADER, (match: string, key: string, arrow?: string, body?: string) => {
    const lowered = key + (arrow ?? body);
    return lowered + '\n'.repeat(match.split('\n').length - lowered.split('\n').length);
  });
}
