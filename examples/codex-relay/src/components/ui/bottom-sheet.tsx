import { Keyboard, KeyboardAvoidingView, Modal, Pressable, SafeAreaView, ScrollView, StyleSheet, TextInput, View } from '@bake-native/react';
import { useCallback, useEffect, type ReactNode } from 'react';

import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { hapticSelection } from '@/lib/haptics';
import { Icon } from './icon';
import { Text } from './text';
import { useWindowSize } from '../../hooks/use-window-size';

export { SheetActionRow, SheetSelectedDot } from './bottom-sheet-action-row';

export function AppBottomSheet({
  backAccessibilityLabel = 'Back',
  children,
  expandedSnapPercent: expandedSnapPercentOverride,
  onBack,
  onClose,
  scrollable = true,
  subtitle,
  testID,
  title,
  visible,
}: {
  androidKeyboardInputMode?: 'adjustPan' | 'adjustResize';
  backAccessibilityLabel?: string;
  children: ReactNode;
  enableDynamicSizing?: boolean;
  enableBlurKeyboardOnGesture?: boolean;
  expandedSnapPercent?: number;
  initialSnapIndex?: number;
  keyboardBehavior?: 'interactive' | 'extend' | 'fillParent';
  keyboardBlurBehavior?: 'none' | 'restore';
  onBack?: () => void;
  onClose: () => void;
  scrollable?: boolean;
  subtitle?: string;
  testID?: string;
  title: string;
  visible: boolean;
}) {
  const theme = useTheme();
  const { height: windowHeight } = useWindowSize();
  const maxSheetHeight = expandedSnapPercentOverride
    ? Math.max(280, Math.round(windowHeight * (expandedSnapPercentOverride / 100)))
    : Math.max(280, Math.round(windowHeight * 0.9));

  useEffect(() => {
    if (visible) {
      Keyboard.dismiss();
    }
  }, [visible]);

  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    onClose();
  }, [onClose]);

  if (!visible) {
    return null;
  }

  const content = (
    <>
      <View style={styles.header}>
        {onBack ? (
          <Pressable
            accessibilityLabel={backAccessibilityLabel}
            accessibilityRole="button"
            onPress={() => {
              hapticSelection();
              onBack();
            }}
            style={({ pressed }) => [styles.backButton, pressed ? styles.backPressed : null]}
          >
            <Icon name="back" size={18} tintColor={theme.text} />
          </Pressable>
        ) : null}
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
          {subtitle ? <Text style={[styles.subtitle, { color: theme.textSecondaryStrong }]}>{subtitle}</Text> : null}
        </View>
      </View>
      {children}
    </>
  );

  return (
    <Modal visible={visible} transparent onRequestClose={handleClose}>
      <KeyboardAvoidingView className="codex-root-shell" style={styles.overlayRoot} testID={testID}>
        <Pressable
          accessibilityLabel={`Close ${title}`}
          accessibilityRole="button"
          className="codex-sheet-backdrop"
          onPress={handleClose}
          style={styles.backdrop}
        />
        <SafeAreaView
          className="codex-sheet-panel"
          edges={['bottom', 'left', 'right']}
          style={[
            styles.sheetPanel,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.backgroundSelected,
              maxHeight: maxSheetHeight,
            },
          ]}
        >
          <View style={styles.handle}>
            <View style={styles.handleIndicator} />
          </View>
          {scrollable ? (
            <ScrollView
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
              style={[styles.scrollBody, { maxHeight: Math.max(200, maxSheetHeight - 28) }]}
            >
              {content}
            </ScrollView>
          ) : (
            <View style={styles.content}>{content}</View>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export { TextInput as AppBottomSheetTextInput };

const styles = StyleSheet.create({
  overlayRoot: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    width: '100%',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.34)',
  },
  sheetPanel: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    overflow: 'hidden',
    width: '100%',
  },
  scrollBody: {
    flexBasis: 'auto',
    flexGrow: 0,
    flexShrink: 1,
  },
  handle: {
    alignItems: 'center',
    paddingBottom: 4,
    paddingTop: 8,
  },
  handleIndicator: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 2,
    height: 4,
    width: 38,
  },
  header: {
    alignItems: 'flex-start',
    flexDirection: 'row',
  },
  headerCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  backButton: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    marginLeft: -8,
    marginRight: -2,
    width: 44,
  },
  backPressed: {
    opacity: 0.62,
  },
  title: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    lineHeight: 20,
    paddingBottom: 4,
    paddingHorizontal: 6,
  },
  subtitle: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    paddingBottom: 8,
    paddingHorizontal: 6,
  },
  content: {
    alignSelf: 'stretch',
    gap: 2,
    paddingBottom: 14,
    paddingHorizontal: 14,
  },
});
