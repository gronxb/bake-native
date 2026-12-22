// Use browser elements for the same imperative screen on the web.
const tags = { View: 'div', Text: 'span', TextInput: 'input', Modal: 'dialog' };
export function mount(App) {
  const root = document.getElementById('root');
  root.style.fontFamily = 'system-ui, sans-serif';
  function add(parent, type, props, handlers = {}) {
    if (type === '#text') return parent.appendChild(document.createTextNode(props.value));
    const el = document.createElement(props.role === 'button' ? 'button' : tags[type]);
    if (type === 'View' || type === 'Modal')
      Object.assign(el.style, { display: 'flex', flexDirection: 'column', boxSizing: 'border-box' });
    if (type === 'Modal') Object.assign(el.style, { margin: 0, maxHeight: 'none', maxWidth: 'none' });
    if (el.tagName === 'BUTTON' || type === 'Modal') el.style.border = 'none';
    if (el.tagName === 'BUTTON') el.style.fontFamily = 'inherit';
    for (const [key, value] of Object.entries(props.style)) {
      el.style[key] = typeof value === 'number' && key !== 'flexGrow' && key !== 'zIndex' ? value + 'px' : value;
    }
    for (const key of ['aria-label', 'aria-modal', 'placeholder']) if (props[key]) el.setAttribute(key, props[key]);
    for (const [event, fn] of Object.entries(handlers))
      el.addEventListener(event === 'requestclose' ? 'cancel' : event, fn);
    (parent ?? root).appendChild(el);
    if (type === 'Modal') el.showModal();
    return el;
  }
  App({
    add,
    update: (node, props) => {
      node.data = props.value;
    },
    remove: (node) => node.remove(),
  });
  return { unmount: () => root.replaceChildren() };
}
