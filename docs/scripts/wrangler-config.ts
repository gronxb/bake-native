/**
 * Strip `//` and `/* ... *\/` comments plus trailing commas outside string literals,
 * then parse the JSON object.
 */
export function parseJsonc(source: string): Record<string, unknown> {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      if (i < source.length) {
        out += '\n';
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        i += 1;
      }
      i += 1;
      continue;
    }

    out += ch;
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i]!;
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j]!)) {
        j += 1;
      }
      if (out[j] === '}' || out[j] === ']') {
        continue;
      }
    }

    cleaned += ch;
  }

  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected JSONC root value to be an object.');
  }
  return parsed as Record<string, unknown>;
}

/**
 * Forward Cloudflare subdomain/preview flags from `docs/wrangler.jsonc` into the
 * generated `dist/server/wrangler.json` written by Waku's Cloudflare adapter.
 */
export function mergeWranglerDeployConfig(
  rootConfig: Record<string, unknown>,
  generatedConfig: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...generatedConfig };
  if (typeof rootConfig.workers_dev === 'boolean') {
    merged.workers_dev = rootConfig.workers_dev;
  }
  if (typeof rootConfig.preview_urls === 'boolean') {
    merged.preview_urls = rootConfig.preview_urls;
  }
  return merged;
}
