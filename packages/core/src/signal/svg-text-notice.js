// Development only: name an SVG image the build cannot see that contains text, once per source:
// a `data:` URI made at run time, or a file from the network. The host still draws the rest of it.
//
// A network file is downloaded a second time to read it. That waits for the load event of the image, so
// an address that works only once is used up by the image, not by this check. The event does not say which
// source loaded: when a source is replaced before its event arrives, the check of that image is left out.
import { svgDataSource, svgHasText, svgImageTextMessage } from '../markup-support.js';
import { HANDLER_LOAD, TAG_ID } from './style-keys.js';

const NAME_LENGTH = 80;
const RASTER = /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico)([?#]|$)/i;
const warned = new Set();
const fetched = new Set();
/** How many sources of an image wait for their load or error event. */
const waiting = new WeakMap();

function warnIfText(src, xml) {
  if (warned.has(src) || !svgHasText(xml)) return;
  warned.add(src);
  const name = src.length > NAME_LENGTH ? src.slice(0, NAME_LENGTH) + '…' : src;
  console.warn('BakeNative: ' + svgImageTextMessage(name));
}

async function checkFile(url) {
  if (!/^https?:/i.test(url) || RASTER.test(url) || fetched.has(url)) return;
  fetched.add(url);
  try {
    const response = await fetch(url);
    if (response.ok && /svg/i.test(response.headers.get('content-type') ?? '')) warnIfText(url, await response.text());
  } catch {
    // The image itself reports a failed load.
  }
}

/** The image `rec` gets a new source. */
export function noticeSvgText(rec, src) {
  waiting.set(rec, (waiting.get(rec) ?? 0) + 1);
  const xml = svgDataSource(src);
  if (xml !== undefined) warnIfText(src, xml);
}

/** The handlers an image needs so that the host reports its load. */
export const svgLoadHandlers = (rec) => (rec.kind === TAG_ID.Image ? HANDLER_LOAD : 0);

/** `dispatch` of host events, which also starts the check of a network file once its image has loaded. */
export function watchSvgLoads(dispatch, recOf) {
  return (...args) => {
    const [, , , key, type] = args;
    if (type === 'load' || type === 'error') {
      const rec = recOf(key);
      const sources = waiting.get(rec);
      if (sources) waiting.delete(rec);
      if (type === 'load' && sources === 1) void checkFile(rec.lastImageSrc);
    }
    return dispatch(...args);
  };
}
