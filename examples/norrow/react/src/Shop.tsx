import { Image, Pressable, Text, View } from '@bake-native/react';
import { CATEGORIES, POPULAR, PRODUCTS, groupN, money } from '../../src/data.js';
import { refresh$, updated$, refreshNow, useSig, type Product } from './store';
import { Art } from './Art';
import { Photo } from './Photo';
import { HERO } from './photos.js';
import { GridSkeleton, Sk } from './Skeleton';
import { IconAlert, IconSearch, IconTruck } from './Icons';

// The React version of ../src/Shop.tsrx, the storefront. This is the first screen: it is baked at
// build time and drawn before JavaScript starts, so it renders from constants and the store's
// initial values only.

export function ProductCard({ product: p, onOpen }: { product: Product; onOpen: (p: Product) => void }) {
  return (
    <Pressable
      className="pcard"
      accessibilityRole="button"
      accessibilityLabel={p.name + ', ' + money(p.price)}
      onPress={() => onOpen(p)}
    >
      <View className="tile">
        <Photo art={p.art} />
      </View>
      <View>
        <Text className="pcard-name">{p.name}</Text>
        <Text className="pcard-maker">{p.maker}</Text>
      </View>
      <Text className="price">
        <Text>{money(p.price)}</Text>
        {p.was ? <Text className="was">{'was ' + money(p.was)}</Text> : null}
      </Text>
    </Pressable>
  );
}

export function Shop({
  loading,
  onOpen,
  onBrowse,
}: {
  loading: boolean;
  onOpen: (p: Product) => void;
  onBrowse: (filter: string) => void;
}) {
  const refresh = useSig(refresh$);
  const updated = useSig(updated$);

  return (
    <>
      <Pressable
        className="search"
        accessibilityRole="button"
        accessibilityLabel="Search products"
        onPress={() => onBrowse('all')}
      >
        <IconSearch size={18} />
        <Text className="search-text">{'Search ' + groupN(PRODUCTS.length) + ' products'}</Text>
      </Pressable>

      {refresh === 'error' && (
        <View className="notice" accessibilityRole="alert">
          <IconAlert className="icon notice-icon" />
          <Text className="notice-text">Couldn't refresh the shop. You're seeing the prices from your last visit.</Text>
          <Pressable accessibilityRole="button" className="btn btn-sm" onPress={refreshNow}>
            <Text style={{ fontSize: 14 }}>Try again</Text>
          </Pressable>
        </View>
      )}

      {loading ? (
        <>
          <Sk h={176} r={16} />
          <View className="cats">
            <View className="sk-col">
              <Sk h={72} r={12} />
              <Sk h={14} />
            </View>
            <View className="sk-col">
              <Sk h={72} r={12} />
              <Sk h={14} />
            </View>
            <View className="sk-col">
              <Sk h={72} r={12} />
              <Sk h={14} />
            </View>
            <View className="sk-col">
              <Sk h={72} r={12} />
              <Sk h={14} />
            </View>
          </View>
          <View className="section">
            <View className="section-head">
              <View className="sk-col">
                <Sk w={160} h={18} />
                <Sk w={104} h={13} />
              </View>
              <Sk w={48} h={14} />
            </View>
            <GridSkeleton count={4} />
          </View>
        </>
      ) : (
        <>
          <View className="banner" accessibilityLabel="Winter edit">
            <View className="banner-body">
              <Text className="banner-eyebrow">The winter edit</Text>
              <Text className="banner-title">Warm layers, made to last.</Text>
              <Pressable accessibilityRole="button" className="btn btn-sm banner-btn" onPress={() => onBrowse('wear')}>
                <Text style={{ fontSize: 14 }}>Shop the edit</Text>
              </Pressable>
            </View>
            <Image className="banner-photo" source={HERO} alt="" />
          </View>

          <View className="cats">
            {CATEGORIES.map((c) => (
              <Pressable
                className="cat"
                key={c.id}
                accessibilityRole="button"
                accessibilityLabel={'Browse ' + c.label}
                onPress={() => onBrowse(c.id)}
              >
                <View className="tile">
                  <Art art={c.art} size={40} />
                </View>
                <Text className="cat-label">{c.label}</Text>
              </Pressable>
            ))}
          </View>

          <View className="section" accessibilityLabel="Popular this week">
            <View className="section-head">
              <View>
                <Text accessibilityRole="heading" className="section-title">
                  Popular this week
                </Text>
                <Text className="muted">{updated}</Text>
              </View>
              <Pressable className="link" accessibilityRole="button" onPress={() => onBrowse('all')}>
                See all
              </Pressable>
            </View>
            <View className="grid">
              {POPULAR.map((p: Product) => (
                <ProductCard key={p.id} product={p} onOpen={onOpen} />
              ))}
            </View>
          </View>

          <View className="perk">
            <IconTruck />
            <View className="perk-text">
              <Text className="perk-title">Free delivery over $50</Text>
              <Text className="muted">Returns are free within 30 days</Text>
            </View>
          </View>
        </>
      )}
    </>
  );
}
