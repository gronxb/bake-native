export const itemKey = (item, index) => String(item?.key ?? item?.id ?? index);

export function chunkRows(data, columns) {
  if (!Number.isInteger(columns) || columns < 1) throw new RangeError('numColumns must be a positive integer');
  if (columns === 1) return data;
  const rows = [];
  for (let i = 0; i < data.length; i += columns) rows.push(data.slice(i, i + columns));
  return rows;
}

// Each indexed width includes one gap. The container itself supplies the gap
// between a spacer and its neighbor. Return indices in logical item order.
export function horizontalWindow(widths, offset, viewport, inverted, gap) {
  const total = widths.totalHeight();
  // Some hosts report a scroll position before the first viewport measurement.
  const span = viewport || widths.defaultHeight * 8;
  const maxOffset = Math.max(0, total - gap - span);
  const x = Math.max(0, Math.min(maxOffset, inverted ? maxOffset - offset : offset));
  const initial = !viewport && !offset;
  const start = initial ? 0 : widths.rowAtOffset(x - span);
  const end = Math.min(widths.count, initial ? 24 : widths.rowAtOffset(x + 2 * span) + 1);
  return {
    start,
    end,
    before: Math.max(0, widths.prefixSum(start) - gap),
    after: Math.max(0, total - widths.prefixSum(end) - gap),
  };
}

// Row rendering stays lazy. Prefix keys with the section and row kind so that
// user keys (including "header" or "footer") never collide with decorations.
export function flattenSections(
  sections,
  { renderSectionHeader, renderSectionFooter, renderItem, keyExtractor = itemKey },
) {
  const rows = [];
  sections.forEach((section, sectionIndex) => {
    const prefix = JSON.stringify(String(section.key ?? sectionIndex)) + ':';
    const common = { section, sectionIndex };
    if (renderSectionHeader)
      rows.push({ ...common, type: 'header', key: prefix + 'header', render: renderSectionHeader });
    const extract = section.keyExtractor ?? keyExtractor;
    section.data.forEach((item, index) => {
      rows.push({
        ...common,
        type: 'item',
        key: prefix + 'item:' + extract(item, index),
        item,
        index,
        render: section.renderItem ?? renderItem,
      });
    });
    if (renderSectionFooter)
      rows.push({ ...common, type: 'footer', key: prefix + 'footer', render: renderSectionFooter });
  });
  return rows;
}

export function distanceFromEnd({ contentHeight, viewportHeight, scrollOffset }, inverted) {
  return Math.max(0, inverted ? scrollOffset : contentHeight - viewportHeight - scrollOffset);
}

// Vertical slots are measured independently. Give each edge inset to just
// one slot, and put each gap below the visually preceding row.
export function rowInsets(style) {
  if (!style || Object.keys(style).length === 0) return undefined;
  const {
    padding = 0,
    paddingVertical = padding,
    paddingHorizontal = padding,
    paddingTop = paddingVertical,
    paddingBottom = paddingVertical,
    paddingLeft = paddingHorizontal,
    paddingRight = paddingHorizontal,
    gap = 0,
    rowGap = gap,
    ...other
  } = style;
  if (
    Object.keys(other).length ||
    ![paddingTop, paddingBottom, paddingLeft, paddingRight, rowGap].every(Number.isFinite)
  )
    return null;
  return (position, count, inverted) => {
    const visualIndex = inverted ? count - position - 1 : position;
    return {
      paddingLeft,
      paddingRight,
      paddingTop: visualIndex === 0 ? paddingTop : 0,
      paddingBottom: visualIndex === count - 1 ? paddingBottom : rowGap,
    };
  };
}
