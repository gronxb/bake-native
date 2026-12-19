import { Children, Fragment } from 'react';
import { checkElement, flattenStyle } from '@bake-native/core/host';

// Descendants of the direct renderer's Svg are XML, never individual host nodes.
const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const presentation = /^(?:stroke|fill|clip|stop|font|text)[A-Z]/;

function childrenXml(children) {
  let xml = '';
  Children.forEach(children, (child) => {
    if (child == null) return;
    if (typeof child !== 'object') xml += escape(child);
    else if (child.type === Fragment) xml += childrenXml(child.props.children);
    else {
      const { type, props } = child;
      if (typeof type !== 'string' || type.includes('-') || checkElement(type, [], []).length) {
        throw new Error('Unsupported SVG child: ' + String(type));
      }
      xml += elementXml(type, props, false);
    }
  });
  return xml;
}

function elementXml(type, props, root) {
  let xml = '<' + type;
  const style = flattenStyle(props.style);
  for (const [key, value] of Object.entries(props)) {
    if (
      value == null ||
      value === false ||
      key === 'children' ||
      key === 'style' ||
      key === 'ref' ||
      key.startsWith('on')
    )
      continue;
    if (root && key === 'opacity' && style?.opacity != null) continue;
    const name = key === 'className' ? 'class' : presentation.test(key) ? kebab(key) : key;
    if (!/^[a-zA-Z_][\w.:-]*$/.test(name)) throw new Error('Invalid SVG attribute: ' + name);
    xml += ' ' + name + '="' + escape(value) + '"';
  }
  if (style) {
    const css = Object.entries(style)
      .filter(([key, value]) => value != null && !(root && key === 'opacity'))
      .map(([key, value]) => (key.startsWith('--') ? key : kebab(key)) + ':' + value)
      .join(';');
    if (css) xml += ' style="' + escape(css) + '"';
  }
  const content = childrenXml(props.children);
  return content ? xml + '>' + content + '</' + type + '>' : xml + '/>';
}

export function svgPayload(props) {
  return elementXml('svg', props, true);
}
