// With the end inset at 100%, a view timeline's range starts when the subject's
// leading border meets the scrollport's leading edge and ends at its trailing
// border. These are layout coordinates, including when the subject is transformed.
// https://drafts.csswg.org/scroll-animations-1/#view-timelines
function scrollFrame(node, ViewTimeline) {
  // Create a fresh timeline for the current layout. An existing timeline can
  // still hold the previous animation frame's offsets during requestAnimationFrame.
  const inset = '0px 100%';
  const horizontal = new ViewTimeline({ subject: node, axis: 'x', inset });
  const vertical = new ViewTimeline({ subject: node, axis: 'y', inset });
  const source = horizontal.source;
  const x = horizontal.startOffset?.value;
  const y = vertical.startOffset?.value;
  if (!source || x == null || y == null) return null;
  return { source, x, y, width: horizontal.endOffset.value - x, height: vertical.endOffset.value - y };
}

// CSSOM offset positions ignore transforms and scrolling but round to integer CSS pixels.
function offsetOrigin(node) {
  let x = 0,
    y = 0;
  while (node) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent;
    if (node) {
      x += node.clientLeft;
      y += node.clientTop;
    }
  }
  return { x, y };
}

export function browserFrame(box, parent) {
  const win = box.ownerDocument.defaultView;
  const { ViewTimeline } = win;
  if (typeof ViewTimeline === 'function') {
    const child = scrollFrame(box, ViewTimeline);
    if (child?.source === parent) {
      // clientLeft includes a left-hand scrollbar but rounds a fractional border.
      const style = win.getComputedStyle(parent);
      const left = parseFloat(style.borderLeftWidth);
      const top = parseFloat(style.borderTopWidth);
      return {
        x: child.x + parent.clientLeft + left - Math.round(left),
        y: child.y + parent.clientTop + top - Math.round(top),
        width: child.width,
        height: child.height,
      };
    }
    if (child) {
      const p = scrollFrame(parent, ViewTimeline);
      if (p?.source === child.source)
        return {
          x: child.x - p.x,
          y: child.y - p.y,
          width: child.width,
          height: child.height,
        };
    }
  }
  const b = offsetOrigin(box);
  const p = offsetOrigin(parent);
  const style = win.getComputedStyle(box);
  let width = parseFloat(style.width),
    height = parseFloat(style.height);
  if (style.boxSizing !== 'border-box') {
    width +=
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight) +
      parseFloat(style.borderLeftWidth) +
      parseFloat(style.borderRightWidth);
    height +=
      parseFloat(style.paddingTop) +
      parseFloat(style.paddingBottom) +
      parseFloat(style.borderTopWidth) +
      parseFloat(style.borderBottomWidth);
  }
  if (!box.getClientRects().length) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: b.x - p.x, y: b.y - p.y, width, height };
}
