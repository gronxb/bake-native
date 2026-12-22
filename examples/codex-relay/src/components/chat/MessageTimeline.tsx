import type { ChatMessage } from "codex-relay/api-schema";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewHandle,
} from "@bake-native/react";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Colors, Spacing } from "@/constants/theme";
import { hapticSelection } from "@/lib/haptics";

import { MessageBubble } from "./MessageBubble";
import { messageKeyExtractor } from "./timeline-message-items";
import type { WorkspaceMarkdownPreviewTarget } from "./workspace-preview/markdown-target";
import { RunningFooter } from "./RunningFooter";

export { implementablePlanId } from "./plan-progress";

const INITIAL_VISIBLE_MESSAGES = 30;
const LOAD_MORE_STEP = 30;

export function MessageTimeline({
  bottomAccessoryHeight = 0,
  isLoading,
  isRunning,
  messages,
  onMessageCopied,
  onMessageRewind,
  onOpenMarkdownAttachment,
  threadId,
}: {
  bottomAccessoryHeight?: number;
  isLoading?: boolean;
  isRunning: boolean;
  keyboardLayoutFrozen?: boolean;
  messages: ChatMessage[];
  onKeyboardDismissRequest?: () => void;
  onMessageCopied?: () => void;
  onMessageRewind?: (message: ChatMessage) => void;
  onOpenMarkdownAttachment?: (target: WorkspaceMarkdownPreviewTarget) => void;
  threadId?: string;
}) {
  const scrollRef = useRef<ScrollViewHandle | null>(null);
  const rows = messages;
  const timelineKey = threadId ?? "no-thread";
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MESSAGES);
  const hiddenCount = Math.max(0, rows.length - visibleCount);
  const visibleRows = hiddenCount > 0 ? rows.slice(hiddenCount) : rows;
  const hasRows = rows.length > 0;
  const prevCountRef = useRef(rows.length);
  const lastContentLen = rows.length > 0 ? (rows[rows.length - 1]?.content?.length ?? 0) : 0;

  useEffect(() => {
    setIsAtEnd(true);
    setVisibleCount(INITIAL_VISIBLE_MESSAGES);
    prevCountRef.current = rows.length;
    if (hasRows) {
      const id = setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: false });
      }, 40);
      return () => clearTimeout(id);
    }
  }, [timelineKey, hasRows]);

  useEffect(() => {
    if (isAtEnd && hasRows) {
      scrollRef.current?.scrollToEnd({ animated: rows.length > prevCountRef.current });
    }
    prevCountRef.current = rows.length;
  }, [hasRows, isAtEnd, lastContentLen, rows.length, isRunning]);

  const handleLoadEarlier = useCallback(() => {
    hapticSelection();
    setVisibleCount((prev) => prev + LOAD_MORE_STEP);
  }, []);

  const handleScrollToEnd = useCallback(() => {
    hapticSelection();
    setIsAtEnd(true);
    scrollRef.current?.scrollToEnd({ animated: true });
  }, []);

  const handleScroll = useCallback((event: unknown) => {
    const e = event as {
      currentTarget?: { scrollTop?: number; scrollHeight?: number; clientHeight?: number };
      nativeEvent?: {
        contentOffset?: { y?: number };
        contentSize?: { height?: number };
        layoutMeasurement?: { height?: number };
      };
    };
    const top = e?.currentTarget?.scrollTop ?? e?.nativeEvent?.contentOffset?.y;
    const total = e?.currentTarget?.scrollHeight ?? e?.nativeEvent?.contentSize?.height;
    const viewport = e?.currentTarget?.clientHeight ?? e?.nativeEvent?.layoutMeasurement?.height;
    if (typeof top === "number" && typeof total === "number" && typeof viewport === "number" && total > 0) {
      setIsAtEnd(total - (top + viewport) < 80);
    }
  }, []);

  return (
    <View style={styles.transitionHost}>
      {isLoading ? (
        <View className="codex-fade-in-120" style={styles.transitionScene}>
          <LoadingConversation />
        </View>
      ) : rows.length === 0 && !isRunning ? (
        <View className="codex-timeline-reveal" style={styles.transitionScene}>
          <View style={styles.empty}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.emptyText}>
              Send a message to start the conversation.
            </ThemedText>
          </View>
        </View>
      ) : (
        <View className="codex-timeline-reveal" style={styles.transitionScene}>
          <ScrollView
            key={timelineKey}
            ref={scrollRef}
            contentContainerStyle={[
              styles.content,
              bottomAccessoryHeight > 0 ? { paddingBottom: Spacing.two + bottomAccessoryHeight } : null,
            ]}
            onScroll={handleScroll}
            showsVerticalScrollIndicator={false}
            style={styles.list}
          >
            {hiddenCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={handleLoadEarlier}
                style={({ pressed }) => [styles.loadEarlierButton, pressed && styles.pressed]}
              >
                <ThemedText type="small" themeColor="textSecondary">
                  Show earlier messages ({hiddenCount} more)
                </ThemedText>
              </Pressable>
            ) : null}
            {visibleRows.map((item) => (
              <MessageBubble
                key={messageKeyExtractor(item)}
                message={item}
                onMessageCopied={onMessageCopied}
                onMessageRewind={onMessageRewind}
                onOpenMarkdownAttachment={onOpenMarkdownAttachment}
              />
            ))}
            {isRunning ? <RunningFooter /> : <View style={styles.listEndPad} />}
          </ScrollView>
        </View>
      )}
      {!isLoading && hasRows && !isAtEnd ? (
        <View
          className="codex-fade-in-120"
          style={[styles.scrollToEndContainer, { pointerEvents: "auto" }]}
        >
          <Pressable
            accessibilityLabel="Scroll to latest message"
            accessibilityRole="button"
            onPress={handleScrollToEnd}
            style={({ pressed }) => [styles.scrollToEndButton, pressed && styles.pressed]}
          >
            <Icon name="expand" size={18} tintColor={Colors.dark.text} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function LoadingConversation() {
  return (
    <View style={styles.empty} accessibilityRole="progressbar">
      <ActivityIndicator color={Colors.dark.textSecondary} />
      <ThemedText type="small" themeColor="textSecondary" style={styles.emptyText}>
        Loading conversation…
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingBottom: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
  },
  empty: {
    alignItems: "center",
    flex: 1,
    minHeight: 0,
    gap: Spacing.two,
    justifyContent: "center",
    padding: Spacing.four,
  },
  emptyText: {
    maxWidth: 260,
    textAlign: "center",
  },
  list: {
    flex: 1,
    height: "100%",
    width: "100%",
  },
  listEndPad: {
    height: Spacing.two,
  },
  loadEarlierButton: {
    alignItems: "center",
    alignSelf: "center",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  pressed: {
    opacity: 0.7,
  },
  scrollToEndButton: {
    alignItems: "center",
    backgroundColor: "rgba(42, 42, 42, 0.94)",
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 18,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  scrollToEndContainer: {
    alignItems: "center",
    bottom: Spacing.three,
    left: 0,
    position: "absolute",
    right: 0,
    zIndex: 2,
  },
  transitionHost: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
    position: "relative",
  },
  transitionScene: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
});
