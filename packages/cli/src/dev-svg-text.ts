// The web dev page names SVG text the build cannot see: elements made by plain JS or a library, and
// SVG images from a run-time string or the network. One console warning per source; the page keeps drawing.
import { SUPPORT } from '@bake-native/compiler';
import { svgImageTextMessage, svgTextIssue } from '@bake-native/core/host';

const SOURCE = '%SOURCE%';

/**
 * Watch the document. The dev page embeds this function's source, so it must not use anything from
 * outside its body.
 *
 * A server that does not allow this origin (CORS) hides its file from scripts, so such an image is
 * drawn without a warning.
 *
 * A file is read again only after its image has loaded, so an address that works only once is used up by
 * the image, not by this check.
 */
export function watchSvgText(tags: string[], inlineMessage: string, imageMessage: string, placeholder: string) {
  const SVG = 'http://www.w3.org/2000/svg';
  const selector = tags.join(',');
  const seenSvgs = new WeakSet<Element>();
  const named = new Set<string>();
  const images = new Set<string>();

  const isText = (el: Element) => el.namespaceURI === SVG && tags.includes(el.localName);
  const warn = (message: string, source: string) => {
    if (named.has(source)) return;
    named.add(source);
    const short = source.length > 80 ? source.slice(0, 80) + '…' : source;
    console.warn('BakeNative: ' + message.replace(placeholder, () => short));
  };

  function checkText(el: Element) {
    if (!isText(el)) return;
    let svg: Element | null = null;
    for (let at = el.parentElement; at; at = at.parentElement) if (at.localName === 'svg') svg = at;
    if (!svg || seenSvgs.has(svg)) return;
    seenSvgs.add(svg);
    const tag = (svg.cloneNode(false) as Element).outerHTML;
    warn(inlineMessage, tag.slice(0, tag.indexOf('>') + 1));
  }

  async function checkImage(img: HTMLImageElement) {
    if (!img.complete) return; // Its load event comes here again.
    const url = img.currentSrc || img.src;
    if (!url || images.has(url)) return;
    images.add(url);
    if (/^data:(?!image\/svg)/i.test(url) || /\.(png|jpe?g|gif|webp|avif|bmp|ico)([?#]|$)/i.test(url)) return;
    try {
      const response = await fetch(url, { cache: 'force-cache' });
      if (!/svg/i.test(response.headers.get('content-type') ?? '')) return;
      const file = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
      if ([...file.getElementsByTagName('*')].some(isText)) warn(imageMessage, url);
    } catch {
      // Not readable from this page (CORS, offline): the image element reports a failed load itself.
    }
  }

  function check(node: Node) {
    if (!(node instanceof Element)) return;
    if (node instanceof HTMLImageElement) void checkImage(node);
    checkText(node);
    node.querySelectorAll('img').forEach((img) => void checkImage(img));
    node.querySelectorAll(selector).forEach(checkText);
  }

  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') check(record.target);
      else record.addedNodes.forEach(check);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
  // Load events do not bubble, so listen on the way down.
  document.addEventListener('load', (event) => event.target instanceof Element && check(event.target), true);
  check(document.documentElement);
}

/** The part of the dev client that starts the watch, with the words of the build error. */
export function svgTextWatchSource(): string {
  const tags = Object.keys(SUPPORT.elements.unsupported).filter((tag) => svgTextIssue(tag));
  const inline = `${SOURCE}: ${svgTextIssue('text')!.message}`;
  const args = [tags, inline, svgImageTextMessage(SOURCE), SOURCE].map((arg) => JSON.stringify(arg));
  return `\n// ---- SVG text (see dev-svg-text.ts) ----\n(${watchSvgText.toString()})(${args.join(', ')});\n`;
}
