// The ARIA role of a View, a Text or a Pressable, for every renderer.

const NAMES = { header: 'heading', image: 'img', adjustable: 'slider' };

/** The ARIA name of a role the app wrote. */
export function mapRole(role) {
  return typeof role === 'string' ? (NAMES[role] ?? role) : undefined;
}

/** The role of a box. `accessible={false}` is the role `none`: no element of its own, and its children stay. */
export function boxRole(props) {
  return mapRole(props.accessibilityRole ?? props.role) ?? (props.accessible === false ? 'none' : undefined);
}

/**
 * Whether a Pressable with this role is no button. It hears a press as a View does: it is no keyboard stop and
 * takes no focus. On the web it cannot be a `<button>`, on which a browser ignores the role `none`.
 */
export const hasNoRole = (role) => role === 'none' || role === 'presentation';
