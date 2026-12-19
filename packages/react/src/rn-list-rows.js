export const itemKey = (item, index) => String(item?.key ?? item?.id ?? index);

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
