import React, { useState } from 'react';
import {
  List,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from '@bake-native/react';

const LIST_ITEMS = [
  { id: '1', label: 'Row Alpha', value: '100' },
  { id: '2', label: 'Row Beta', value: '200' },
  { id: '3', label: 'Row Gamma', value: '300' },
];

export default function App() {
  const [innerTaps, setInnerTaps] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <SafeAreaView style={styles.screen} testID="rn-safe-area">
      <View style={styles.container} testID="rn-container">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text
            style={{ width: 148, fontSize: 16, lineHeight: 26 }}
            testID="rn-wrapped-text"
          >
            Hello{' '}
            <Text
              style={{ color: '#2563eb', fontWeight: '700' }}
              testID="rn-wrapped-accent"
              onPress={() => setInnerTaps((count) => count + 1)}
            >
              a long bold phrase
            </Text>{' '}
            world
          </Text>
          <Text testID="rn-wrapped-hit">Inner taps {innerTaps}</Text>
        </View>

        {/* 1. View/Text defaults + flex: 1 + spacing shorthands + hairlineWidth */}
        <View style={styles.card} testID="rn-card-flex">
          <Text style={styles.heading} testID="rn-heading">
            RN Parity Suite
          </Text>
          <View style={styles.flexRow} testID="rn-flex-row">
            <View style={styles.flexGrow} testID="rn-flex-grow">
              <Text style={styles.body}>Flex 1 item</Text>
            </View>
            <View style={styles.fixedBadge} testID="rn-fixed-badge">
              <Text style={styles.badgeText}>Fixed</Text>
            </View>
          </View>
          <View style={styles.hairlineDivider} testID="rn-hairline" />
        </View>

        {/* 2. Nested <Text> inheritance + numberOfLines */}
        <View style={styles.card} testID="rn-card-text">
          <Text style={styles.nestedOuter} testID="rn-nested-text">
            Outer bold{' '}
            <Text style={styles.nestedAccent} testID="rn-nested-accent">
              accent
            </Text>{' '}
            tail
          </Text>
          <Text style={styles.clampedText} numberOfLines={1} testID="rn-clamped-text">
            Single line clamped text that is deliberately long enough to exceed a narrow container width
          </Text>
        </View>

        {/* 3. aspectRatio + borderRadius + overflow: hidden + shadow/elevation */}
        <View style={styles.visualRow} testID="rn-visual-row">
          <View style={styles.aspectBox} testID="rn-aspect-box">
            <Text style={styles.aspectLabel}>2:1</Text>
          </View>
          <View style={styles.clippedCard} testID="rn-clipped-card">
            <View style={styles.clippedFill} testID="rn-clipped-fill" />
            <Text style={styles.clippedLabel}>Clip</Text>
          </View>
          <View style={styles.shadowCard} testID="rn-shadow-card">
            <Text style={styles.shadowLabel}>Shadow</Text>
          </View>
        </View>

        {/* 4. ScrollView (horizontal + contentContainerStyle) */}
        <View style={styles.scrollWrap} testID="rn-scroll-wrap">
          <ScrollView
            horizontal
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            testID="rn-scroll-h"
          >
            <View style={styles.chip} testID="rn-chip-1">
              <Text style={styles.chipText}>Chip 1</Text>
            </View>
            <View style={styles.chip} testID="rn-chip-2">
              <Text style={styles.chipText}>Chip 2</Text>
            </View>
            <View style={styles.chip} testID="rn-chip-3">
              <Text style={styles.chipText}>Chip 3</Text>
            </View>
          </ScrollView>
        </View>

        {/* 5. BakeNative List with a fixed viewport */}
        <View style={styles.listBox} testID="rn-list-box">
          <List
            data={LIST_ITEMS}
            itemHeight={36}
            keyExtractor={(item) => item.id}
            style={{ height: 108 }}
            renderItem={({ item }) => (
              <View style={styles.listRow} testID={`rn-list-row-${item.id}`}>
                <Text style={styles.listLabel}>{item.label}</Text>
                <Text style={styles.listValue}>{item.value}</Text>
              </View>
            )}
          />
        </View>

        {/* 6. Unstyled nested Views — 1:1 no-flattening structural regression */}
        <View testID="rn-no-flatten-outer">
          <View testID="rn-no-flatten-mid">
            <View testID="rn-no-flatten-inner">
              <Text style={styles.body} testID="rn-no-flatten-leaf">
                No view flattening
              </Text>
            </View>
          </View>
        </View>

        {/* 7. Pressable trigger + Modal */}
        <Pressable
          style={styles.modalTrigger}
          onPress={() => setModalOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Open RN Modal"
          testID="rn-modal-trigger"
        >
          <Text style={styles.modalTriggerText}>Open Modal</Text>
        </Pressable>

        <Modal visible={modalOpen} transparent onRequestClose={() => setModalOpen(false)}>
          <View style={styles.modalBackdrop} testID="rn-modal-backdrop">
            <View style={styles.modalSheet} testID="rn-modal-sheet">
              <Text style={styles.modalTitle} testID="rn-modal-title">
                RN Modal Dialog
              </Text>
              <Pressable
                style={styles.modalClose}
                onPress={() => setModalOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close RN Modal"
                testID="rn-modal-close"
              >
                <Text style={styles.modalCloseText}>Dismiss</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  container: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  heading: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
  },
  body: {
    fontSize: 13,
    color: '#334155',
  },
  flexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flexGrow: {
    flex: 1,
    backgroundColor: '#eff6ff',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  fixedBadge: {
    width: 64,
    paddingVertical: 6,
    backgroundColor: '#1d4ed8',
    borderRadius: 6,
    alignItems: 'center',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#ffffff',
  },
  hairlineDivider: {
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderStyle: 'solid',
    borderBottomColor: '#cbd5e1',
  },
  nestedOuter: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  nestedAccent: {
    color: '#2563eb',
  },
  clampedText: {
    width: 220,
    fontSize: 13,
    lineHeight: 18,
    color: '#475569',
  },
  visualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  aspectBox: {
    width: 84,
    aspectRatio: 2,
    backgroundColor: '#dbeafe',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aspectLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1e40af',
  },
  clippedCard: {
    width: 72,
    height: 42,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#fef3c7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clippedFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 16,
    backgroundColor: '#f59e0b',
  },
  clippedLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#78350f',
  },
  shadowCard: {
    width: 84,
    height: 42,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 6,
    shadowOpacity: 0.16,
    elevation: 4,
  },
  shadowLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  scrollWrap: {
    height: 40,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1e293b',
  },
  listBox: {
    height: 108,
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  listRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderStyle: 'solid',
    borderBottomColor: '#f1f5f9',
  },
  listLabel: {
    fontSize: 13,
    color: '#0f172a',
  },
  listValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563eb',
  },
  modalTrigger: {
    height: 36,
    borderRadius: 8,
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTriggerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ffffff',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalSheet: {
    width: 260,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  modalClose: {
    height: 34,
    borderRadius: 8,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ffffff',
  },
});
