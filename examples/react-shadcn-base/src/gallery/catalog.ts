export const groups = {
  Actions: [
    'button',
    'button-group',
    'toggle',
    'toggle-group',
    'checkbox',
    'switch',
    'radio-group',
    'slider',
    'progress',
  ],
  Fields: ['input', 'input-group', 'field', 'label', 'input-otp', 'textarea', 'native-select', 'select', 'combobox'],
  Navigation: ['tabs', 'breadcrumb', 'pagination', 'navigation-menu', 'sidebar', 'direction', 'scroll-area'],
  Overlays: [
    'dialog',
    'alert-dialog',
    'popover',
    'drawer',
    'sheet',
    'dropdown-menu',
    'context-menu',
    'menubar',
    'hover-card',
    'tooltip',
    'toast',
  ],
  Content: [
    'accordion',
    'collapsible',
    'alert',
    'avatar',
    'badge',
    'card',
    'aspect-ratio',
    'empty',
    'item',
    'separator',
    'kbd',
    'skeleton',
    'spinner',
  ],
  Media: ['table', 'chart', 'calendar', 'carousel', 'resizable', 'command'],
  Messages: ['questionnaire', 'attachment', 'bubble', 'code-block', 'marker', 'message', 'message-scroller', 'trace'],
} as const;
export type Group = keyof typeof groups;
export type Demo = (typeof groups)[Group][number];
export const categories = Object.keys(groups) as Group[];
export const components = Object.values(groups).flat();
export function title(id: Demo) {
  return id
    .split('-')
    .map((word) => (word === 'otp' ? 'OTP' : word[0].toUpperCase() + word.slice(1)))
    .join(' ');
}
