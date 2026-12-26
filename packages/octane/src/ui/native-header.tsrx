// @bake-native/octane/ui's Header on iOS and Android, where the host draws it (ui/header.tsrx picks it). A
// module of its own, free of side effects at build (build-plugins.ts pureModules): web, macOS and Windows
// bundles do not contain it.

/** The screen's header. Same props as CssHeader. */
export function NativeHeader(props) @{
  <bake-header
    title={props.title} subtitle={props.subtitle} largeTitle={props.largeTitle ?? false}
    transparent={props.transparent ?? false} blurEffect={props.blurEffect}
    backgroundColor={props.backgroundColor} tintColor={props.tintColor} titleColor={props.titleColor}
    shadowVisible={props.shadowVisible ?? true} backTitle={props.backTitle} hidden={props.hidden ?? false}
    leftItems={props.leftItems ?? []} rightItems={props.rightItems ?? []}
    onItemPress={(e) => props.onItemPress?.(e.id)}
  ></bake-header>
}
