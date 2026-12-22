import { hostAttributes, textAttributes } from './host-attributes.js';
import { useRef } from 'octane';
import { imageFit, imageSource, safeAreaStyle, viewRefCallback, writtenStyle } from '@bake-native/core/host';
import { isSignal, SIGNALS, mapStyle, mapStyleValues } from './style-binding.js';
import { inOrder, keepMark, looseStyle, mapRole, octaneStyle } from './style.js';
import { useDomStyle, useWebLayout } from './hooks.tsrx';

function webImageStyle(props) {
  const base = octaneStyle(props.style);
  if (props.resizeMode == null) return base;
  return mapStyle(base, (value) => ({
    objectFit: imageFit(props.resizeMode),
    ...(typeof value === 'object' ? value : {}),
  }), 'fit:' + props.resizeMode);
}

function webTextStyle(props) {
  const base = octaneStyle(props.style);
  if (typeof props.numberOfLines === 'number' && props.numberOfLines > 0) {
    return mapStyle(base, (value) => ({
      ...(typeof value === 'object' ? value : {}),
      overflow: 'hidden',
      display: '-webkit-box',
      WebkitLineClamp: props.numberOfLines,
      WebkitBoxOrient: 'vertical',
    }), 'lines:' + props.numberOfLines);
  }
  return base;
}

export function BakeNativeContainerWeb(props) @{
  const elRef = useRef(null);
  useWebLayout(elRef, props.onLayout);
  const viewCb = props.ref == null ? undefined : viewRefCallback(props.ref);
  const combinedRef =
    props.onLayout == null
      ? viewCb
      : (node) => {
          elRef.current = node;
          return viewCb?.(node);
        };
  const normalized = octaneStyle(props.style);
  const style = viewCb === undefined ? normalized : mapStyle(normalized, (value) => keepMark(writtenStyle(value), props.style), 'written');
  const cls = props.class ?? props.className;
  const dom = SIGNALS && isSignal(style) ? useDomStyle(style, combinedRef) : null;
  <div
    data-bn-view=""
    ref={dom === null ? combinedRef : dom.ref}
    class={cls}
    style={dom === null ? style : dom.style}
    {...hostAttributes(props)}
  >{props.children}</div>
}

export function ForwardedViewWeb(p) @{
  <BakeNativeContainerWeb {...p.input} style={p.style}>{p.children}</BakeNativeContainerWeb>
}

export function BakeNativeSafeAreaViewWeb(props) @{
  const style = mapStyleValues(
    looseStyle(props.style),
    (value) => inOrder(safeAreaStyle(value, props.edges)),
    'edges:' + props.edges,
  );
  <BakeNativeContainerWeb {...props} style={style}>{props.children}</BakeNativeContainerWeb>
}

export function BakeNativeTextWeb(props) @{
  const cls = props.class ?? props.className;
  const ref = props.ref == null ? undefined : viewRefCallback(props.ref);
  const style = webTextStyle(props);
  const dom = SIGNALS && isSignal(style) ? useDomStyle(style, ref) : null;
  const host = textAttributes(props);
  if (host.role == null && /^[1-6]$/.test(host['aria-level'])) host.role = 'heading';
  <span
    ref={dom === null ? ref : dom.ref}
    class={cls}
    style={dom === null ? style : dom.style}
    {...host}
  >{props.children}</span>
}

export function BakeNativeImageWeb(props) @{
  const cls = props.class ?? props.className;
  const host = hostAttributes(props);
  const style = webImageStyle(props);
  const dom = SIGNALS && isSignal(style) ? useDomStyle(style) : null;
  <img
    ref={dom?.ref}
    data-bn-image=""
    class={cls}
    style={dom === null ? style : dom.style /* bake-allow aot-static-style -- checked at the call site */}
    {...host}
    src={imageSource(props.source)}
    alt={props.alt ?? props.accessibilityLabel ?? ''}
    onLoad={props.onLoad}
    onError={props.onError}
  />
}
