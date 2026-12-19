import { Image, Pressable, Text, View } from '@bake-native/octane';
import { CATEGORIES, POPULAR, PRODUCTS, groupN, money } from './data.js';
import { refresh$, updated$, refreshNow } from './store.tsrx';
import { Art } from './Art.tsrx';
import { Photo } from './Photo.tsrx';
import { HERO } from './photos.js';
import { GridSkeleton, Sk } from './Skeleton.tsrx';
import { IconAlert, IconSearch, IconTruck } from './Icons.tsrx';

// Shop: the storefront. This is the first screen: it is baked at build time and drawn before
// JavaScript starts, so it renders from constants and the signals' initial values only.

export function ProductCard(props) @{
  const p = props.product;
  <Pressable class="pcard" accessibilityRole="button" accessibilityLabel={p.name + ', ' + money(p.price)} onPress={() => props.onOpen(p)}>
    <View class="tile"><Photo art={p.art} /></View>
    <View>
      <Text class="pcard-name">{p.name}</Text>
      <Text class="pcard-maker">{p.maker}</Text>
    </View>
    <Text class="price">
      <Text>{money(p.price)}</Text>
      @if (p.was) {
        <Text class="was">{'was ' + money(p.was)}</Text>
      }
    </Text>
  </Pressable>
}

export function Shop(props) @{
  const refresh = refresh$.get();
  const loading = props.loading;

  <>

    <Pressable class="search" accessibilityRole="button" accessibilityLabel="Search products" onPress={() => props.onBrowse('all')}>
      <IconSearch size={18} />
      <Text class="search-text">{'Search ' + groupN(PRODUCTS.length) + ' products'}</Text>
    </Pressable>

    @if (refresh === 'error') {
      <View class="notice" accessibilityRole="alert">
        <IconAlert class="icon notice-icon" />
        <Text class="notice-text">Couldn't refresh the shop. You're seeing the prices from your last visit.</Text>
        <Pressable accessibilityRole="button" class="btn btn-sm" onPress={refreshNow}><Text>Try again</Text></Pressable>
      </View>
    }

    @if (loading) {
      <>
        <Sk h={176} r="16px" />
        <View class="cats">
          <View class="sk-col"><Sk h={72} r="12px" /><Sk h={14} /></View>
          <View class="sk-col"><Sk h={72} r="12px" /><Sk h={14} /></View>
          <View class="sk-col"><Sk h={72} r="12px" /><Sk h={14} /></View>
          <View class="sk-col"><Sk h={72} r="12px" /><Sk h={14} /></View>
        </View>
        <View class="section">
          <View class="section-head">
            <View class="sk-col">
              <Sk w="160px" h={18} />
              <Sk w="104px" h={13} />
            </View>
            <Sk w="48px" h={14} />
          </View>
          <GridSkeleton count={4} />
        </View>
      </>
    } @else {
      <>
        <View class="banner" accessibilityLabel="Winter edit">
          <View class="banner-body">
            <Text class="banner-eyebrow">The winter edit</Text>
            <Text class="banner-title">Warm layers, made to last.</Text>
            <Pressable accessibilityRole="button" class="btn btn-sm banner-btn" onPress={() => props.onBrowse('wear')}><Text>Shop the edit</Text></Pressable>
          </View>
          <Image class="banner-photo" source={HERO} alt="" />
        </View>

        <View class="cats">
          @for (const c of CATEGORIES; key c.id) {
            <Pressable class="cat" accessibilityRole="button" accessibilityLabel={'Browse ' + c.label} onPress={() => props.onBrowse(c.id)}>
              // bake-allow aot-template-program -- four fixed tiles, each a different line drawing (Art's @switch): no one row shape holds them
              <View class="tile"><Art art={c.art} size={40} /></View>
              <Text class="cat-label">{c.label as string}</Text>
            </Pressable>
          }
        </View>

        <View class="section" accessibilityLabel="Popular this week">
          <View class="section-head">
            <View>
              <Text accessibilityRole="heading" class="section-title">Popular this week</Text>
              <Text class="muted">{updated$}</Text>
            </View>
            <Pressable class="link" accessibilityRole="button" onPress={() => props.onBrowse('all')}>See all</Pressable>
          </View>
          <View class="grid">
            @for (const p of POPULAR; key p.id) {
              <ProductCard product={p} onOpen={props.onOpen} />
            }
          </View>
        </View>

        <View class="perk">
          <IconTruck />
          <View class="perk-text">
            <Text class="perk-title">Free delivery over $50</Text>
            <Text class="muted">Returns are free within 30 days</Text>
          </View>
        </View>
      </>
    }
  </>
}
