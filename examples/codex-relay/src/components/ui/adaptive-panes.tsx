import { useCallback, useState, type ReactNode } from "react";
import { SafeAreaView, StyleSheet, View, type LayoutChangeEvent } from "@bake-native/react";

import { ArrangementView, Primary, Secondary, type ArrangementLayout } from "../../../native/arrangement-view";
import type { PaneArrangementLayout } from "./pane-arrangement-layout";

export function AdaptivePanes({
  primary,
  secondary,
  secondaryPlaceholder,
  onArrangementChange,
  divider,
  secondaryWidth,
  dividerWidth,
  sideBySide,
  previewShown,
  selectedPane,
  onLayout,
}: {
  primary: ReactNode;
  secondary: ReactNode;
  secondaryPlaceholder?: ReactNode;
  divider: ReactNode;
  secondaryWidth: number;
  dividerWidth: number;
  sideBySide: boolean;
  previewShown: boolean;
  selectedPane: number;
  onSelectPane: (pane: number) => void;
  onLayout: (event: LayoutChangeEvent) => void;
  onArrangementChange?: (layout: PaneArrangementLayout) => void;
}) {
  const [folded, setFolded] = useState(false);
  const report = useCallback(({ hingeSplit, axis }: ArrangementLayout) => {
    setFolded(hingeSplit);
    onArrangementChange?.({ hingeSplit, axis: hingeSplit ? axis : null });
  }, [onArrangementChange]);
  const wide = !folded && sideBySide && previewShown;
  const paging = !folded && !sideBySide && previewShown;
  const showPlaceholder = folded && !previewShown;
  return (
    <ArrangementView arrangement="overlay" axes="both" primaryEdge="leading"
      style={styles.fill} testID="adaptive-panes" onLayout={onLayout} onArrangementLayoutChange={report}>
      <Primary hidden={paging && selectedPane === 1}
        overlayStyle={wide ? {width: "auto", right: secondaryWidth} : undefined}>
        <View style={styles.row}>
          <SafeAreaView edges={["left", "right"]} style={styles.content}>{primary}</SafeAreaView>
          {wide && <View style={{ width: dividerWidth }}>{divider}</View>}
        </View>
      </Primary>
      <Secondary hidden={!folded && (!previewShown || (paging && selectedPane === 0))}
        overlayStyle={wide ? {left: "100%", marginLeft: -secondaryWidth, width: secondaryWidth} : undefined}>
        <SafeAreaView edges={["left", "right"]} style={styles.fill}>
          <View style={[styles.content, !previewShown ? styles.hidden : null]}
            aria-hidden={!previewShown} importantForAccessibility={previewShown ? "auto" : "no-hide-descendants"}>
            {secondary}
          </View>
          {showPlaceholder ? secondaryPlaceholder : null}
        </SafeAreaView>
      </Secondary>
    </ArrangementView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, height: "100%", minWidth: 0, width: "100%" },
  row: { flex: 1, flexDirection: "row", height: "100%", minWidth: 0, width: "100%" },
  content: { flex: 1, minWidth: 0, minHeight: 0 },
  hidden: { display: "none" },
});
