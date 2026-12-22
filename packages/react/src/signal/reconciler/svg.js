import { Children, Fragment } from 'react';
import { Platform } from '@bake-native/core';
import { checkElement, flattenStyle } from '@bake-native/core/host';

// Descendants of the direct renderer's Svg are XML, never individual host nodes.
const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const presentation = /^(?:stroke|fill|clip|stop|font|text)[A-Z]/;

export function svgRootAttrName(key) {
  return presentation.test(key) ? kebab(key) : key;
}

function childrenXml(children, target) {
  let xml = '';
  Children.forEach(children, (child) => {
    if (child == null) return;
    if (typeof child !== 'object') xml += escape(child);
    else if (child.type === Fragment) xml += childrenXml(child.props.children, target);
    else {
      const { type, props } = child;
      if (typeof type !== 'string' || type.includes('-')) {
        throw new Error('Unsupported SVG child: ' + String(type));
      }
      xml += elementXml(type, props, false, target);
    }
  });
  return xml;
}

function elementXml(type, props, root, target) {
  const attributes = [];
  const handlers = [];
  for (const pair of Object.entries(props)) {
    const [key, value] = pair;
    if (value == null || key === 'children' || key === 'ref' || key === 'key') continue;
    if (/^on[A-Z]/.test(key)) handlers.push(key);
    else attributes.push(pair);
  }
  const issues = checkElement(type, attributes, handlers, target);
  if (issues.length) {
    const prefix = root ? 'Unsupported SVG: ' : 'Unsupported SVG child: ';
    throw new Error(prefix + issues.map((issue) => issue.message).join(' '));
  }
  let xml = '<' + type;
  const style = flattenStyle(props.style);
  for (const [key, value] of attributes) {
    if (key === 'style' || (value === false && !key.startsWith('data-') && !key.startsWith('aria-'))) continue;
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
  const content = childrenXml(props.children, target);
  return content ? xml + '>' + content + '</' + type + '>' : xml + '/>';
}

export function svgPayload(props, platform = Platform.OS) {
  return elementXml('svg', props, true, platform === 'macos' ? 'mac' : platform);
}
