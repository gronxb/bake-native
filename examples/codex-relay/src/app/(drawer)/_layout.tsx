import type { ReactNode } from "react";
import { Modal, Pressable, SafeAreaView, StyleSheet, useWindowDimensions, View } from "@bake-native/react";
import { useRouter, useSafeAreaInsets } from "@/lib/app-router";

import { ThreadDrawerContent } from "@/components/chat/ThreadDrawerContent";
import {
  EXPANDED_DRAWER_BREAKPOINT,
  IpadSplitLayoutProvider,
  useIpadSplitLayout,
} from "@/components/chat/ipad-split-layout";
import { Icon, type AppIconName } from "@/components/ui/icon";
import { Colors } from "@/constants/theme";
import { hapticMediumImpact } from "@/lib/haptics";

const COMPACT_DRAWER_WIDTH = 320;
const COLLAPSED_DRAWER_WIDTH = 52;

export default function DrawerLayout({ children }: { children?: ReactNode }) {
  return (
    <IpadSplitLayoutProvider>
      <DrawerLayoutContent>{children}</DrawerLayoutContent>
    </IpadSplitLayoutProvider>
  );
}

function DrawerLayoutContent({ children }: { children?: ReactNode }) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { drawerOpen, closeDrawer } = useRouter();
  const { beginSidebarResize, isSidebarVisible, resizeSidebar, setSidebarVisible, sidebarWidth } =
    useIpadSplitLayout();
  const usesExpandedDrawer = width >= EXPANDED_DRAWER_BREAKPOINT;

  function expandSidebar() {
    setSidebarVisible(true);
    hapticMediumImpact();
  }

  const compactDrawerWidth = Math.min(COMPACT_DRAWER_WIDTH + insets.left, width);

  return (
    <View style={styles.root}>
      {usesExpandedDrawer ? (
        <View
          className="codex-permanent-sidebar"
          style={[
            styles.permanentSidebar,
            {
              width: isSidebarVisible ? sidebarWidth : COLLAPSED_DRAWER_WIDTH + insets.left,
            },
          ]}
        >
          {isSidebarVisible ? (
            <ThreadDrawerContent
              isPermanent
              showResizeHandle
              onSidebarResize={resizeSidebar}
              onSidebarResizeStart={beginSidebarResize}
              navigation={{ closeDrawer }}
            />
          ) : (
            <CollapsedThreadSidebarRail onExpand={expandSidebar} />
          )}
        </View>
      ) : null}

      <View style={styles.scene}>{children}</View>

      <Modal transparent visible={!usesExpandedDrawer && drawerOpen} onRequestClose={closeDrawer}>
        <View style={styles.compactOverlay}>
          <SafeAreaView
            edges={["top", "left", "bottom"]}
            style={[styles.compactDrawer, { width: compactDrawerWidth }]}
          >
            <ThreadDrawerContent
              navigation={{ closeDrawer }}
              state={{
                history: drawerOpen ? [{ type: "drawer", status: "open" }] : [],
              }}
            />
          </SafeAreaView>
          <Pressable
            accessibilityLabel="Close threads drawer"
            accessibilityRole="button"
            onPress={closeDrawer}
            style={styles.compactBackdrop}
          />
        </View>
      </Modal>
    </View>
  );
}

function CollapsedThreadSidebarRail({ onExpand }: { onExpand: () => void }) {
  return (
    <SafeAreaView edges={["top", "left", "bottom"]} style={styles.collapsedRail}>
      <View style={styles.collapsedRailTop}>
        <CollapsedRailButton icon="sidebarShow" label="Show threads" onPress={onExpand} />
        <CollapsedRailButton icon="search" label="Open thread search" onPress={onExpand} />
        <CollapsedRailButton icon="newChat" label="Open new chat" onPress={onExpand} />
      </View>
      <CollapsedRailButton icon="settings" label="Open settings" onPress={onExpand} />
    </SafeAreaView>
  );
}

function CollapsedRailButton({
  icon,
  label,
  onPress,
}: {
  icon: AppIconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.collapsedRailButton, pressed && styles.pressed]}
    >
      <Icon name={icon} size={17} tintColor={Colors.dark.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: "#191919",
    flex: 1,
    flexDirection: "row",
    height: "100%",
    width: "100%",
  },
  permanentSidebar: {
    backgroundColor: "#202222",
    borderRightColor: "rgba(255, 255, 255, 0.08)",
    borderRightWidth: 1,
    height: "100%",
  },
  scene: {
    backgroundColor: "#191919",
    flex: 1,
    height: "100%",
    minWidth: 0,
  },
  compactOverlay: {
    flex: 1,
    flexDirection: "row",
  },
  compactDrawer: {
    backgroundColor: "#202222",
    height: "100%",
  },
  compactBackdrop: {
    backgroundColor: "rgba(0, 0, 0, 0.28)",
    flex: 1,
  },
  collapsedRail: {
    alignItems: "center",
    backgroundColor: "#202222",
    flex: 1,
    justifyContent: "space-between",
    paddingBottom: 10,
    paddingTop: 10,
  },
  collapsedRailButton: {
    alignItems: "center",
    borderRadius: 9,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  collapsedRailTop: {
    gap: 8,
  },
  pressed: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    opacity: 0.72,
  },
});
