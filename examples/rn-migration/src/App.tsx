// First-class React Native migration example:
// Imports philosophy-aligned primitives directly from `@bake-native/react` (no hidden `'react-native'`
// auto-aliasing, BakeNative `<List>` for fixed-height rows), coexisting with Web `<div>` elements.

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  List,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from '@bake-native/react';

const DATA = Array.from({ length: 5000 }, (_, i) => ({
  id: String(i),
  name: `Asset #${i + 1}`,
  ticker: `TKR${i + 1}`,
  price: (10 + ((i * 37) % 990) + 0.42).toFixed(2),
  up: i % 2 === 0,
}));

// The baked first screen cannot know the device's window, so the width is read after the first
// commit (first-screen-read). Until then the header uses its narrow layout.
function useWindowWidth() {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    setWidth(Dimensions.get('window').width);
    const sub = Dimensions.addEventListener('change', ({ window }) => setWidth(window.width));
    return () => sub.remove();
  }, []);
  return width;
}

export default function App() {
  const width = useWindowWidth();
  const [query, setQuery] = useState('');
  const [onlyUp, setOnlyUp] = useState(false);
  const [selected, setSelected] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DATA.filter((item) => {
      if (onlyUp && !item.up) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.ticker.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [query, onlyUp]);

  return (
    <SafeAreaView className="screen">
      {/* RN Header */}
      <View style={[styles.header, width > 600 && styles.headerWide]}>
        <View>
          <Text style={styles.title}>RN Drop-in Markets ({Platform.OS})</Text>
          <Text style={styles.subtitle}>
            {filtered.length} assets • {Math.round(width)}dp
          </Text>
        </View>
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Gainers</Text>
          <Switch value={onlyUp} onValueChange={setOnlyUp} />
        </View>
      </View>

      {/* Search bar + BakeNative primitive badge */}
      <View style={styles.toolbar}>
        <TextInput style={styles.input} placeholder="Search ticker..." value={query} onChangeText={setQuery} />
        <View style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, backgroundColor: '#eef2ff' }}>
          <Text style={{ color: '#4338ca', fontSize: 12, fontWeight: '600' }}>Web+RN</Text>
        </View>
      </View>

      {/* 5,000-row BakeNative List backed by native RecyclerView / UICollectionView / GPUI */}
      {filtered.length === 0 ? (
        <View style={styles.empty}>
          <ActivityIndicator size="small" />
          <Text style={styles.emptyText}>No matching assets</Text>
        </View>
      ) : (
        <List
          data={filtered}
          itemHeight={64}
          overscan={0.25}
          keyExtractor={(item) => item.id}
          style={{ flex: 1 }}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.row} activeOpacity={0.65} onPress={() => setSelected(item)}>
              <View style={[styles.avatar, { backgroundColor: item.up ? '#16a34a' : '#dc2626' }]}>
                <Text style={styles.avatarText}>{item.ticker[0]}</Text>
              </View>
              <View style={styles.rowMeta}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.rowTicker} numberOfLines={1}>
                  {item.ticker}
                </Text>
              </View>
              <Text style={[styles.price, item.up ? styles.priceUp : styles.priceDown]}>${item.price}</Text>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Modal detail */}
      <Modal visible={selected !== null} transparent onRequestClose={() => setSelected(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{selected?.name}</Text>
            <Text style={styles.modalPrice}>${selected?.price}</Text>
            <Pressable style={styles.closeBtn} onPress={() => setSelected(null)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderStyle: 'solid',
    borderBottomColor: '#e5e7eb',
  },
  headerWide: {
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
  },
  subtitle: {
    fontSize: 12,
    color: '#6b7280',
    marginTop: 2,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  switchLabel: {
    fontSize: 13,
    color: '#374151',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  input: {
    flex: 1,
    height: 36,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: 8,
    fontSize: 14,
  },
  row: {
    width: '100%',
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderStyle: 'solid',
    borderBottomColor: '#f3f4f6',
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  rowMeta: {
    flex: 1,
  },
  rowName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
  },
  rowTicker: {
    fontSize: 12,
    color: '#6b7280',
  },
  price: {
    width: 96,
    height: 22,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'right',
  },
  priceUp: {
    color: '#16a34a',
  },
  priceDown: {
    color: '#dc2626',
  },
  empty: {
    padding: 32,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    color: '#6b7280',
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: 280,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 20,
    gap: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    shadowOpacity: 0.18,
    elevation: 6,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  modalPrice: {
    fontSize: 22,
    fontWeight: '700',
    color: '#16a34a',
  },
  closeBtn: {
    height: 40,
    borderRadius: 8,
    backgroundColor: '#111827',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 14,
  },
});
