import { createContext, useContext, useEffect, useRef, useState } from 'octane';
import { webStyle, find } from '@bake-native/core/host';

export {
  padding, frame, background, foregroundStyle, font, bold,
  italic, tint, buttonBorderShape, buttonStyle, controlSize, glassEffect, cornerRadius,
  clipShape, contentShape, opacity, shadow, disabled, pickerStyle, toggleStyle,
  labelsHidden, labelStyle, accessibilityLabel, monospacedDigit, multilineTextAlignment, lineLimit, tag, presentationDetents, presentationDragIndicator,
  presentationBackgroundInteraction, interactiveDismissDisabled, navigationTitle, navigationBarTitleDisplayMode, toolbarBackground, toolbarColorScheme,
  toolbarVisibility, environment, ignoresSafeArea, listRowBackground, listStyle, scrollContentBackground,
} from '@bake-native/core/host';

// SwiftUI components for BakeNative apps, after @expo/ui (`@expo/ui/swift-ui`): the same names,
// props and modifiers as SwiftUI. Everything inside a <Host> is one SwiftUI view tree, drawn by
// SwiftUI on iOS (UIHostingController), so it is the system's own UI
// (Liquid Glass, sheets, tab bars, menus) and follows the OS when its design changes.
//
//   import { Host, VStack, Text, Button, BottomSheet, glassEffect, padding } from '@bake-native/octane/ui/swift-ui';
//
//   <Host matchContents>
//     <VStack spacing={12} modifiers={[padding({ all: 16 })]}>
//       <Text modifiers={[font({ textStyle: 'headline' })]}>Hello</Text>
//       <Button label="Open" systemImage="sparkles" onPress={() => setOpen(true)} modifiers={[buttonStyle('glassProminent')]} />
//     </VStack>
//     <BottomSheet isPresented={open} onIsPresentedChange={setOpen}>…</BottomSheet>
//   </Host>
//
// Outside a Host these components draw nothing on native. State is controlled from JS
// (`isOn` + `onIsOnChange`, `selection` + `onSelectionChange`), as in @expo/ui.
//
// On the web there is no SwiftUI: each component renders a plain HTML approximation (flex
// stacks, <button>, <input>, a fixed bottom sheet, a tab bar) so the same screen works there.

const WEB = import.meta.env.BAKE_TARGET === 'web';

if (WEB && typeof document !== 'undefined' && !document.getElementById('bake-swift-ui')) {
  const el = document.createElement('style');
  el.id = 'bake-swift-ui';
  el.textContent = `
.sui-host{display:block;font-family:system-ui,-apple-system,sans-serif}
.sui-vstack{display:flex;flex-direction:column}
.sui-hstack{display:flex;flex-direction:row}
.sui-zstack{display:grid}.sui-zstack>*{grid-area:1/1}
.sui-spacer{flex:1 1 0}
.sui-divider{border:0;border-top:1px solid rgba(127,127,127,.3);margin:0;align-self:stretch}
.sui-button{font:inherit;padding:7px 14px;border-radius:999px;border:0;background:rgba(127,127,127,.16);color:#007aff;cursor:pointer}
.sui-button.prominent{background:#007aff;color:#fff}
.sui-button.plain,.sui-button.borderless{background:none;padding:0}
.sui-button.destructive{color:#ff3b30}
.sui-label{display:inline-flex;gap:6px;align-items:center}
.sui-form{display:flex;flex-direction:column;gap:20px;padding:16px;background:rgba(127,127,127,.08)}
.sui-section{display:flex;flex-direction:column;background:Canvas;border-radius:12px;overflow:hidden}
.sui-section>.sui-section-title{font-size:13px;text-transform:uppercase;opacity:.6;padding:0 16px 6px;background:transparent}
.sui-section>*:not(.sui-section-title){padding:11px 16px;border-bottom:1px solid rgba(127,127,127,.15)}
.sui-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.sui-segmented{display:inline-flex;background:rgba(127,127,127,.16);border-radius:9px;padding:2px}
.sui-segmented>button{font:inherit;border:0;background:none;padding:5px 12px;border-radius:7px;cursor:pointer}
.sui-segmented>button.on{background:Canvas;box-shadow:0 1px 3px rgba(0,0,0,.15)}
.sui-sheet-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.25);z-index:1000}
.sui-sheet{position:fixed;left:0;right:0;bottom:0;max-height:90vh;overflow:auto;background:Canvas;border-radius:16px 16px 0 0;padding:8px 0 24px;z-index:1001;box-shadow:0 -8px 30px rgba(0,0,0,.2)}
.sui-sheet-grabber{width:36px;height:5px;border-radius:3px;background:rgba(127,127,127,.4);margin:0 auto 8px}
.sui-tabview{display:flex;flex-direction:column;height:100%}
.sui-tabview>.sui-tab-content{flex:1;overflow:auto}
.sui-tabbar{display:flex;justify-content:space-around;padding:6px 8px;border-top:1px solid rgba(127,127,127,.2);background:Canvas}
.sui-tabbar>button{font:inherit;font-size:11px;border:0;background:none;display:flex;flex-direction:column;align-items:center;gap:2px;opacity:.55;cursor:pointer}
.sui-tabbar>button.on{opacity:1;color:#007aff}
.sui-navbar{font-size:34px;font-weight:700;padding:8px 16px}
.sui-menu>:not(summary){display:flex;box-sizing:border-box;width:calc(100% - 12px);margin:4px 6px 0}
.sui-menu>summary~summary{display:none}
.sui-menulabel{list-style:none;cursor:pointer;width:fit-content}
.sui-menulabel *{pointer-events:none}
.sui-contextmenu-overlay{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1001;display:flex;flex-direction:column;gap:10px;max-width:min(360px,90vw)}
.sui-contextmenu-overlay>:not(.sui-contextmenu-preview):not(.sui-contextmenu-items){display:none}
.sui-contextmenu-preview{order:0;background:Canvas;border-radius:16px;overflow:hidden;box-shadow:0 12px 36px rgba(0,0,0,.22)}
.sui-contextmenu-items{order:1;display:flex;flex-direction:column;gap:4px;padding:6px;background:Canvas;border-radius:14px;box-shadow:0 12px 36px rgba(0,0,0,.22);min-width:200px}
`;
  document.head.appendChild(el);
}

/** Web: the selection of the enclosing Picker / TabView. */
const Selection = createContext(null);
/** Web: the `label` of the enclosing Menu. */
const MenuWeb = createContext(undefined);
/** Web: open state of the enclosing ContextMenu. */
const ContextMenuWeb = createContext(null);

// ---------------------------------------------------------------- host

/**
 * Hosts SwiftUI content in the page. Sized by its CSS box (`class` / `style`); with
 * `matchContents` it takes the SwiftUI content's own size instead (both axes, or
 * `{ vertical: true }` to keep the CSS width).
 */
export function Host(props) @{
  @if (WEB) {
    <div class={'sui-host ' + (props.class ?? '')} style={props.style}>{props.children}</div>
  } @else {
    <swiftui-host
      class={props.class}
      style={props.style}
      matchContents={props.matchContents ?? false}
      colorScheme={props.colorScheme}
    >
      {props.children}
    </swiftui-host>
  }
}

// ---------------------------------------------------------------- layout

/** SwiftUI `VStack(alignment:spacing:)`. alignment: 'leading' | 'center' | 'trailing'. */
export function VStack(props) @{
  @if (WEB) {
    <div class="sui-vstack" style={{ gap: (props.spacing ?? 8) + 'px', alignItems: FLEX[props.alignment ?? 'center'], ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-vstack alignment={props.alignment} spacing={props.spacing} modifiers={props.modifiers}>{props.children}</swiftui-vstack>
  }
}

/** SwiftUI `HStack(alignment:spacing:)`. alignment: 'top' | 'center' | 'bottom' | 'firstTextBaseline'. */
export function HStack(props) @{
  @if (WEB) {
    <div class="sui-hstack" style={{ gap: (props.spacing ?? 8) + 'px', alignItems: FLEX[props.alignment ?? 'center'], ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-hstack alignment={props.alignment} spacing={props.spacing} modifiers={props.modifiers}>{props.children}</swiftui-hstack>
  }
}

/** SwiftUI ArrangementView takes primary and secondary content in that order. */
export function ArrangementView(props) @{
  @if (WEB) {
    <div class={props.arrangement === 'overlay' ? 'sui-zstack' : props.axes === 'vertical' ? 'sui-vstack' : 'sui-hstack'} style={webStyle(props.modifiers)}>{props.children}</div>
  } @else {
    <swiftui-arrangementview arrangement={props.arrangement} axes={props.axes} modifiers={props.modifiers}>{props.children}</swiftui-arrangementview>
  }
}

/** SwiftUI `ZStack(alignment:)`. */
export function ZStack(props) @{
  @if (WEB) {
    <div class="sui-zstack" style={{ placeItems: 'center', ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-zstack alignment={props.alignment} modifiers={props.modifiers}>{props.children}</swiftui-zstack>
  }
}

/** SwiftUI `Spacer(minLength:)`. */
export function Spacer(props) @{
  @if (WEB) {
    <div class="sui-spacer" style={{ minWidth: (props.minLength ?? 0) + 'px', minHeight: (props.minLength ?? 0) + 'px' }}></div>
  } @else {
    <swiftui-spacer minLength={props.minLength} modifiers={props.modifiers}></swiftui-spacer>
  }
}

/** SwiftUI `Divider()`. */
export function Divider(props) @{
  @if (WEB) {
    <hr class="sui-divider" style={webStyle(props.modifiers)} />
  } @else {
    <swiftui-divider modifiers={props.modifiers}></swiftui-divider>
  }
}

/** SwiftUI `Group`: applies its modifiers to each child (presentation modifiers in a BottomSheet). */
export function Group(props) @{
  @if (WEB) {
    <div style={{ display: 'contents' }}>{props.children}</div>
  } @else {
    <swiftui-group modifiers={props.modifiers}>{props.children}</swiftui-group>
  }
}

/** SwiftUI `ScrollView(axes)`. axes: 'vertical' | 'horizontal'. */
export function ScrollView(props) @{
  @if (WEB) {
    <div style={{ overflow: 'auto', display: 'flex', flexDirection: props.axes === 'horizontal' ? 'row' : 'column', ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-scrollview axes={props.axes} showsIndicators={props.showsIndicators} modifiers={props.modifiers}>{props.children}</swiftui-scrollview>
  }
}

/** SwiftUI `GlassEffectContainer(spacing:)` (iOS 26): nearby glass shapes blend. */
export function GlassEffectContainer(props) @{
  @if (WEB) {
    <div class="sui-hstack" style={{ gap: (props.spacing ?? 8) + 'px', ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-glasseffectcontainer spacing={props.spacing} modifiers={props.modifiers}>{props.children}</swiftui-glasseffectcontainer>
  }
}

// ---------------------------------------------------------------- content

/** SwiftUI `Text`. Children are its string. */
export function Text(props) @{
  const sel = WEB ? useContext(Selection) : null;
  const tagged = WEB ? find(props.modifiers, 'tag') : undefined;
  @if (WEB && sel && tagged) {
    <button class={sel.value === tagged.value ? 'on' : ''} onClick={() => sel.set(tagged.value)}>{props.children}</button>
  } @else if (WEB) {
    <span style={webStyle(props.modifiers)}>{props.children}</span>
  } @else {
    <swiftui-text modifiers={props.modifiers}>{props.children}</swiftui-text>
  }
}

/** SwiftUI `Label(title, systemImage:)`. */
export function Label(props) @{
  @if (WEB) {
    <span class="sui-label" style={webStyle(props.modifiers)}>{SYMBOLS[props.systemImage] ?? ''} {props.title}</span>
  } @else {
    <swiftui-label title={props.title} systemImage={props.systemImage} modifiers={props.modifiers}></swiftui-label>
  }
}

/** SwiftUI empty state with a title, optional SF Symbol and optional description. */
export function ContentUnavailableView(props) @{
  @if (WEB) {
    <div style={{ textAlign: 'center', ...webStyle(props.modifiers) }}>
      <strong>{SYMBOLS[props.systemImage] ?? ''} {props.title}</strong>
      {props.description && <p>{props.description}</p>}
    </div>
  } @else {
    <swiftui-contentunavailableview title={props.title} systemImage={props.systemImage} description={props.description} modifiers={props.modifiers}></swiftui-contentunavailableview>
  }
}

/** SwiftUI form row with a label and value content. */
export function LabeledContent(props) @{
  @if (WEB) {
    <div class="sui-hstack" style={{ justifyContent: 'space-between', ...webStyle(props.modifiers) }}>
      <span>{props.label}</span>
      <span>{props.children}</span>
    </div>
  } @else {
    <swiftui-labeledcontent label={props.label} modifiers={props.modifiers}>{props.children}</swiftui-labeledcontent>
  }
}

/** A native Link, with the system's URL opening behavior. */
export function Link(props) @{
  @if (WEB) {
    <a href={props.destination} style={webStyle(props.modifiers)}>{props.label ?? props.children}</a>
  } @else {
    <swiftui-link label={props.label} destination={props.destination} modifiers={props.modifiers}>{props.children}</swiftui-link>
  }
}

/** SwiftUI `Image(systemName:)` (an SF Symbol). `size` sets the symbol's point size, `color` its tint. */
export function Image(props) @{
  @if (WEB) {
    <span style={{ fontSize: (props.size ?? 17) + 'px', color: props.color, ...webStyle(props.modifiers) }}>{SYMBOLS[props.systemName] ?? '◻︎'}</span>
  } @else {
    <swiftui-image systemName={props.systemName} size={props.size} color={props.color} modifiers={props.modifiers}></swiftui-image>
  }
}

/** SwiftUI `ProgressView(value:total:)`; without `value`, the indeterminate spinner. */
export function ProgressView(props) @{
  @if (WEB) {
    <progress value={props.value} max={props.total ?? 1} style={webStyle(props.modifiers)}></progress>
  } @else {
    <swiftui-progressview value={props.value} total={props.total} label={props.label} modifiers={props.modifiers}></swiftui-progressview>
  }
}

// ---------------------------------------------------------------- controls

/**
 * SwiftUI `Button`. `label` (+ optional `systemImage`) or children as its label; `role`:
 * 'destructive' | 'cancel' | 'close'. Style it with `buttonStyle('glass')`, `buttonStyle('borderedProminent')`…
 */
export function Button(props) @{
  const style = find(props.modifiers, 'buttonStyle')?.style ?? 'automatic';
  @if (WEB) {
    const defaultClose = props.role === 'close' && !props.label && !props.children && !props.systemImage;
    <button
      class={'sui-button ' + (style.includes('rominent') ? 'prominent ' : '') + (style === 'plain' || style === 'borderless' ? style + ' ' : '') + (props.role ?? '')}
      disabled={find(props.modifiers, 'disabled')?.value ?? false}
      aria-label={find(props.modifiers, 'accessibilityLabel')?.value ?? (defaultClose ? 'Close' : undefined)}
      style={webStyle(props.modifiers)}
      onClick={() => props.onPress?.()}
    >
      {props.systemImage ? (SYMBOLS[props.systemImage] ?? '') + ' ' : ''}{defaultClose ? '×' : props.label ?? props.children}
    </button>
  } @else {
    <swiftui-button label={props.label} systemImage={props.systemImage} role={props.role} modifiers={props.modifiers} onPress={() => props.onPress?.()}>
      {props.children}
    </swiftui-button>
  }
}

/** SwiftUI `Toggle(label, isOn:)`. Controlled: `isOn` + `onIsOnChange(isOn)`. Without `isOn` it keeps its own value. */
export function Toggle(props) @{
  @if (WEB) {
    <label class="sui-row" style={webStyle(props.modifiers)}>
      <span>{props.label}</span>
      <input class="native" type="checkbox" switch checked={props.isOn} onChange={(e) => props.onIsOnChange?.(e.target.checked)} />
    </label>
  } @else {
    <swiftui-toggle label={props.label} systemImage={props.systemImage} isOn={props.isOn} modifiers={props.modifiers}
      onIsOnChange={(e) => props.onIsOnChange?.(e.isOn)}></swiftui-toggle>
  }
}

/** SwiftUI `Slider(value:in:step:)`. Controlled: `value` + `onValueChange(value)`. */
export function Slider(props) @{
  @if (WEB) {
    <input class="native" type="range" min={props.min ?? 0} max={props.max ?? 1} step={props.step ?? 'any'} value={props.value ?? 0} style={webStyle(props.modifiers)}
      onInput={(e) => props.onValueChange?.(Number(e.target.value))} />
  } @else {
    <swiftui-slider value={props.value ?? 0} min={props.min ?? 0} max={props.max ?? 1} step={props.step} label={props.label} modifiers={props.modifiers}
      onValueChange={(e) => props.onValueChange?.(e.value)}></swiftui-slider>
  }
}

/**
 * SwiftUI `Picker(label, selection:)`. Options are children with a `tag` modifier:
 * `<Text modifiers={[tag('dark')]}>Dark</Text>`. Controlled: `selection` + `onSelectionChange`.
 * Style with `pickerStyle('segmented' | 'menu' | 'wheel' | 'inline')`.
 */
export function Picker(props) @{
  @if (WEB) {
    <Selection value={{ value: props.selection, set: (v) => props.onSelectionChange?.(v) }}>
      <div class="sui-row" style={webStyle(props.modifiers)}>
        @if (props.label && find(props.modifiers, 'labelsHidden') == null) {
          <span>{props.label}</span>
        }
        <div class="sui-segmented">{props.children}</div>
      </div>
    </Selection>
  } @else {
    <swiftui-picker label={props.label} selection={props.selection} modifiers={props.modifiers}
      onSelectionChange={(e) => props.onSelectionChange?.(e.selection)}>{props.children}</swiftui-picker>
  }
}

/** SwiftUI `TextField(placeholder, text:)`. `text` + `onTextChange(text)`; `onSubmit` on return.
 * `autoCapitalize`, `autoCorrect`, `inputMode` and `enterKeyHint` match the Universal TextInput. */
export function TextField(props) @{
  @if (WEB) {
    <input class="native" placeholder={props.placeholder} value={props.text ?? ''} style={webStyle(props.modifiers)}
      autocapitalize={props.autoCapitalize} autocorrect={props.autoCorrect == null ? undefined : props.autoCorrect ? 'on' : 'off'}
      inputmode={props.inputMode} enterkeyhint={props.enterKeyHint}
      onInput={(e) => props.onTextChange?.(e.target.value)} onChange={() => props.onSubmit?.()} />
  } @else {
    <swiftui-textfield placeholder={props.placeholder} text={props.text ?? ''} axis={props.axis} modifiers={props.modifiers}
      autoCapitalize={props.autoCapitalize} autoCorrect={props.autoCorrect}
      inputMode={props.inputMode} enterKeyHint={props.enterKeyHint}
      onTextChange={(e) => props.onTextChange?.(e.text)} onSubmit={() => props.onSubmit?.()}></swiftui-textfield>
  }
}

/** SwiftUI `SecureField(placeholder, text:)`. */
export function SecureField(props) @{
  @if (WEB) {
    <input class="native" type="password" placeholder={props.placeholder} value={props.text ?? ''} style={webStyle(props.modifiers)}
      onInput={(e) => props.onTextChange?.(e.target.value)} />
  } @else {
    <swiftui-securefield placeholder={props.placeholder} text={props.text ?? ''} modifiers={props.modifiers}
      onTextChange={(e) => props.onTextChange?.(e.text)} onSubmit={() => props.onSubmit?.()}></swiftui-securefield>
  }
}

/** SwiftUI `Menu(label, systemImage:)`: children are its items (Buttons, Dividers, Sections), and `Menu.Label`. */
export function Menu(props) @{
  @if (WEB) {
    <MenuWeb value={props.label}>
      <details class="sui-menu" style={webStyle(props.modifiers)}>
        {props.children}
        <summary class="sui-button">{props.systemImage ? (SYMBOLS[props.systemImage] ?? '') + ' ' : ''}{props.label}</summary>
      </details>
    </MenuWeb>
  } @else {
    <swiftui-menu label={props.label} systemImage={props.systemImage} modifiers={props.modifiers}>{props.children}</swiftui-menu>
  }
}

/**
 * A view as the label of the enclosing `Menu`, in place of its `label` and `systemImage`. It opens the menu, so nothing
 * in it takes a touch. The `label` of the `Menu` is then what a screen reader reads, and the build requires it.
 */
export function MenuLabel(props) @{
  @if (WEB) {
    const name = useContext(MenuWeb);
    <summary class="sui-menulabel" aria-label={name} style={webStyle(props.modifiers)}>{props.children}</summary>
  } @else {
    <swiftui-menulabel modifiers={props.modifiers}>{props.children}</swiftui-menulabel>
  }
}

Menu.Label = MenuLabel;

/**
 * SwiftUI `.contextMenu(menuItems:preview:)`: long-press context menu with `ContextMenu.Trigger`,
 * `ContextMenu.Items`, and an optional `ContextMenu.Preview` (native preview + menu on iOS 16+).
 */
export function ContextMenu(props) @{
  @if (WEB) {
    const [open, setOpen] = useState(false);
    const itemGroups = useRef(new Set());
    useEffect(() => {
      if (!open || typeof window === 'undefined') return;
      const onKey = (e) => {
        if (e.key === 'Escape') setOpen(false);
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [open]);
    <div
      style={webStyle(props.modifiers)}
      onContextMenu={(e) => {
        if (itemGroups.current.size === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
      }}
    >
      <ContextMenuWeb value={{ phase: 'trigger', close: () => setOpen(false), itemGroups: itemGroups.current }}>
        {props.children}
      </ContextMenuWeb>
      @if (open) {
        <>
          <div class="sui-sheet-backdrop" onClick={() => setOpen(false)}></div>
          <div class="sui-contextmenu-overlay">
            <ContextMenuWeb value={{ phase: 'overlay', close: () => setOpen(false), itemGroups: itemGroups.current }}>
              {props.children}
            </ContextMenuWeb>
          </div>
        </>
      }
    </div>
  } @else {
    <swiftui-contextmenu modifiers={props.modifiers}>{props.children}</swiftui-contextmenu>
  }
}

/** The target view inside a `ContextMenu` that responds to a long press. */
export function ContextMenuTrigger(props) @{
  @if (WEB) {
    const ctx = useContext(ContextMenuWeb);
    @if (!ctx || ctx.phase === 'trigger') {
      <div style={webStyle(props.modifiers)}>{props.children}</div>
    }
  } @else {
    <swiftui-contextmenutrigger modifiers={props.modifiers}>{props.children}</swiftui-contextmenutrigger>
  }
}

/** Action items (`Button`, `Divider`, nested `Menu`) inside a `ContextMenu`. */
export function ContextMenuItems(props) @{
  @if (WEB) {
    const ctx = useContext(ContextMenuWeb);
    const token = useRef({});
    const hasChildren =
      props.children != null &&
      props.children !== false &&
      (!Array.isArray(props.children) || props.children.some((c) => c != null && c !== false));
    useEffect(() => {
      if (ctx?.phase !== 'trigger' || !ctx.itemGroups) return;
      const groups = ctx.itemGroups;
      const id = token.current;
      if (hasChildren) groups.add(id);
      else groups.delete(id);
      return () => groups.delete(id);
    }, [ctx?.phase, ctx?.itemGroups, hasChildren]);
    @if (ctx?.phase === 'overlay' && hasChildren) {
      <div class="sui-contextmenu-items" onClick={(e) => { if (e.target?.closest?.('button')) ctx.close(); }}>{props.children}</div>
    }
  } @else {
    <swiftui-contextmenuitems>{props.children}</swiftui-contextmenuitems>
  }
}

/** Optional custom preview shown above the menu on iOS 16+ when a `ContextMenu` opens. */
export function ContextMenuPreview(props) @{
  @if (WEB) {
    const ctx = useContext(ContextMenuWeb);
    const hasChildren =
      props.children != null &&
      props.children !== false &&
      (!Array.isArray(props.children) || props.children.some((c) => c != null && c !== false));
    @if (ctx?.phase === 'overlay' && hasChildren) {
      <div class="sui-contextmenu-preview" style={webStyle(props.modifiers)}>{props.children}</div>
    }
  } @else {
    <swiftui-contextmenupreview modifiers={props.modifiers}>{props.children}</swiftui-contextmenupreview>
  }
}

ContextMenu.Trigger = ContextMenuTrigger;
ContextMenu.Items = ContextMenuItems;
ContextMenu.Preview = ContextMenuPreview;

// ---------------------------------------------------------------- containers

/** SwiftUI `Form`: grouped settings rows. */
export function Form(props) @{
  @if (WEB) {
    <div class="sui-form" style={webStyle(props.modifiers)}>{props.children}</div>
  } @else {
    <swiftui-form modifiers={props.modifiers}>{props.children}</swiftui-form>
  }
}

/** SwiftUI `List`. */
export function List(props) @{
  @if (WEB) {
    <div class="sui-form" style={webStyle(props.modifiers)}><div class="sui-section">{props.children}</div></div>
  } @else {
    <swiftui-list modifiers={props.modifiers}>{props.children}</swiftui-list>
  }
}

/** SwiftUI `Section(title)` with an optional `footer`. */
export function Section(props) @{
  @if (WEB) {
    <div>
      @if (props.title) {
        <div class="sui-section-title" style={{ fontSize: '13px', opacity: 0.6, padding: '0 16px 6px', textTransform: 'uppercase' }}>{props.title}</div>
      }
      <div class="sui-section" style={webStyle(props.modifiers)}>{props.children}</div>
      @if (props.footer) {
        <div style={{ fontSize: '13px', opacity: 0.6, padding: '6px 16px 0' }}>{props.footer}</div>
      }
    </div>
  } @else {
    <swiftui-section title={props.title} footer={props.footer} modifiers={props.modifiers}>{props.children}</swiftui-section>
  }
}

/**
 * SwiftUI `NavigationStack`: the system navigation bar (Liquid Glass on iOS 26). Give its
 * content `navigationTitle('…')`; `toolbar` items are `ToolbarItem`s among the children.
 */
export function NavigationStack(props) @{
  @if (WEB) {
    <div class="sui-vstack" style={{ alignItems: 'stretch', ...webStyle(props.modifiers) }}>{props.children}</div>
  } @else {
    <swiftui-navigationstack modifiers={props.modifiers}>{props.children}</swiftui-navigationstack>
  }
}

/** A list row followed by SwipeActionGroups. */
export function SwipeActions(props) @{
  @if (WEB) {
    <div style={webStyle(props.modifiers)}>{props.children}</div>
  } @else {
    <swiftui-swipeactions modifiers={props.modifiers}>{props.children}</swiftui-swipeactions>
  }
}

/** Action buttons for one edge of the enclosing SwipeActions row. */
export function SwipeActionGroup(props) @{
  @if (WEB) {
    <div>{props.children}</div>
  } @else {
    <swiftui-swipeactiongroup edge={props.edge} allowsFullSwipe={props.allowsFullSwipe}>{props.children}</swiftui-swipeactiongroup>
  }
}

/** A toolbar item of the enclosing NavigationStack. placement: 'topBarLeading' | 'topBarTrailing' | 'bottomBar' | 'principal'. */
export function ToolbarItem(props) @{
  @if (WEB) {
    <div style={{ position: 'absolute', top: '10px', [props.placement === 'topBarLeading' ? 'left' : 'right']: '12px' }}>{props.children}</div>
  } @else {
    <swiftui-toolbaritem placement={props.placement}>{props.children}</swiftui-toolbaritem>
  }
}

/**
 * SwiftUI `.sheet(isPresented:)`: a bottom sheet. Controlled: `isPresented` +
 * `onIsPresentedChange(isPresented)` (called when the user swipes it away). Wrap its content in
 * a `Group` with `presentationDetents(['medium', 'large'])`, `presentationDragIndicator('visible')`…
 * `fitToContents` sizes the sheet to its content. `onDismiss()` runs after the sheet closes.
 */
export function BottomSheet(props) @{
  @if (WEB) {
    const open = props.isPresented === true;
    const wasOpen = useRef(open);
    useEffect(() => {
      const dismissed = wasOpen.current && !open;
      wasOpen.current = open;
      if (dismissed) props.onDismiss?.();
    }, [open, props.onDismiss]);
    @if (props.isPresented) {
      <>
        <div class="sui-sheet-backdrop" onClick={() => props.onIsPresentedChange?.(false)}></div>
        <div class="sui-sheet" style={props.fullScreen ? { top: 0, maxHeight: 'none', borderRadius: 0 } : undefined}>
          @if (!props.fullScreen) {
            <div class="sui-sheet-grabber"></div>
          }
          {props.children}
        </div>
      </>
    }
  } @else {
    <swiftui-bottomsheet isPresented={props.isPresented ?? false} fitToContents={props.fitToContents ?? false} fullScreen={props.fullScreen} modifiers={props.modifiers}
      onIsPresentedChange={(e) => props.onIsPresentedChange?.(e.isPresented)}
      onDismiss={props.onDismiss ? () => props.onDismiss() : undefined}>{props.children}</swiftui-bottomsheet>
  }
}

/**
 * SwiftUI `TabView(selection:)`: the system tab bar (floating Liquid Glass on iOS 26). Children
 * are `Tab`s. Controlled: `selection` + `onSelectionChange(value)`. Give the Host a size
 * (it fills it), e.g. `style={{ height: '100vh' }}`.
 */
export function TabView(props) @{
  @if (WEB) {
    <div class="sui-tabview" style={webStyle(props.modifiers)}>
      <Selection value={{ value: props.selection, set: (v) => props.onSelectionChange?.(v), bar: false }}>
        <div class="sui-tab-content">{props.children}</div>
      </Selection>
      <Selection value={{ value: props.selection, set: (v) => props.onSelectionChange?.(v), bar: true }}>
        <div class="sui-tabbar">{props.children}</div>
      </Selection>
    </div>
  } @else {
    <swiftui-tabview selection={props.selection} modifiers={props.modifiers}
      onSelectionChange={(e) => props.onSelectionChange?.(e.selection)}>{props.children}</swiftui-tabview>
  }
}

/** One tab of a TabView: `value` (its selection), `title`, `systemImage`, `badge`; children are its content. */
export function Tab(props) @{
  const sel = WEB ? useContext(Selection) : null;
  @if (WEB && sel?.bar) {
    <button class={sel.value === props.value ? 'on' : ''} onClick={() => sel.set(props.value)}>
      <span style={{ fontSize: '20px' }}>{SYMBOLS[props.systemImage] ?? '◻︎'}</span>
      {props.title}
    </button>
  } @else if (WEB) {
    @if (sel?.value === props.value) {
      <>{props.children}</>
    }
  } @else {
    <swiftui-tab value={props.value} title={props.title} systemImage={props.systemImage} badge={props.badge} role={props.role}>{props.children}</swiftui-tab>
  }
}

/**
 * Page content (your usual elements and CSS) inside SwiftUI, after @expo/ui's RNHostView: it
 * takes the width SwiftUI gives it and is as tall as its content, e.g. CSS inside a
 * BottomSheet or a ScrollView.
 */
export function BakeView(props) @{
  @if (WEB) {
    <div class={props.class} style={props.style}>{props.children}</div>
  } @else {
    <swiftui-bakeview>
      <bake-container class={props.class} style={props.style}>{props.children}</bake-container>
    </swiftui-bakeview>
  }
}

// ---------------------------------------------------------------- web helpers

const FLEX = { leading: 'flex-start', top: 'flex-start', center: 'center', trailing: 'flex-end', bottom: 'flex-end', firstTextBaseline: 'baseline' };

// A few SF Symbols as text glyphs for the web fallback.
const SYMBOLS = {
  'house': '⌂', 'house.fill': '⌂', 'gearshape': '⚙︎', 'gearshape.fill': '⚙︎', 'person': '☺︎', 'person.fill': '☺︎',
  'star': '☆', 'star.fill': '★', 'heart': '♡', 'heart.fill': '♥︎', 'plus': '+', 'minus': '−', 'xmark': '✕',
  'checkmark': '✓', 'magnifyingglass': '⌕', 'sparkles': '✦', 'bell': '🔔︎', 'bell.fill': '🔔︎', 'trash': '🗑︎',
  'square.and.arrow.up': '⇪', 'chart.line.uptrend.xyaxis': '↗', 'bolt.fill': '⚡︎', 'globe': '◍', 'ellipsis': '…',
};
