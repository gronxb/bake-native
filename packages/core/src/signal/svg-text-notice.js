// Development only: name an SVG image the build cannot see that contains text, once per source:
// a `data:` URI made at run time, or a file from the network. The host still draws the rest of it.
import { svgDataSource, svgHasText, svgImageTextMessage } from '../markup-support.js';

const NAME_LENGTH = 80;
const RASTER = /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico)([?#]|$)/i;
const warned = new Set();
const fetched = new Set();

function warnIfText(src, xml) {
  if (warned.has(src) || !svgHasText(xml)) return;
  warned.add(src);
  const name = src.length > NAME_LENGTH ? src.slice(0, NAME_LENGTH) + '…' : src;
  console.warn('BakeNative: ' + svgImageTextMessage(name));
}

async function checkFile(url) {
  try {
    const response = await fetch(url);
    if (response.ok && /svg/i.test(response.headers.get('content-type') ?? '')) warnIfText(url, await response.text());
  } catch {
    // The image itself reports a failed load.
  }
}

export function noticeSvgText(src) {
  const xml = svgDataSource(src);
  if (xml !== undefined) return warnIfText(src, xml);
  // Only a `bake dev` bundle downloads the file a second time, not a test or a tool that runs this module.
  if (typeof __BAKE_DEV__ === 'undefined' || !__BAKE_DEV__) return;
  if (!/^https?:/i.test(src) || RASTER.test(src) || fetched.has(src)) return;
  fetched.add(src);
  void checkFile(src);
}
