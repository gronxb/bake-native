import { Picker } from '@bake-native/octane/ui';
import { useState, useEffect } from 'octane';
import { VARIANTS, money } from './data.js';
import { bag$, bagTotal, addToBag, removeFromBag, checkout$, checkOut } from './store.tsrx';
import { Photo } from './Photo.tsrx';
import { PHOTOS } from './photos.js';
import { CARD_LIMIT } from './store.tsrx';
import { IconBag, IconGift, IconAlert, IconMinus, IconPlus } from './Icons.tsrx';
import { ActivityIndicator, KeyboardAwareScrollView, Image, Modal, Pressable, Switch, Text, TextInput, View, NativeModuleRegistry } from '@bake-native/octane';

// Share: Norrow's own native module (native/ios/NorrowShareModule.swift, shipped in Norrow.xcframework
// by `bake package`). Hosts without it (web, the other native hosts) hide the action.
function share(p) {
  const norrowShare = NativeModuleRegistry.get('NorrowShare');
  if (!norrowShare) return;
  norrowShare.share(p.name + ' · ' + money(p.price), 'https://norrow.example/p/' + p.id).catch(() => {});
}

// Product and bag sheets share the same modal presentation.

export function ProductSheet(props) @{
  const p = props.product;
  const [variant, setVariant] = useState(VARIANTS[0]);
  const [qty, setQty] = useState(1);
  const [gift, setGift] = useState(false);
  const [date, setDate] = useState('2026-11-28');

  // A newly opened product starts from the defaults.
  useEffect(() => {
    if (!props.open) return;
    setVariant(VARIANTS[0]);
    setQty(1);
    setGift(false);
  }, [props.open, p?.id]);

  const total = p ? p.price * qty + (gift ? 4 : 0) : 0;
  // Whether the host shares: false on the first screen (the bake cannot know what the host
  // installed), looked up after the first render.
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(NativeModuleRegistry.get('NorrowShare') !== null), []);

  <Modal transparent visible={props.open && !!p} accessibilityLabel="Product" onRequestClose={props.onClose} onKeyDown={(e) => { if (e.key === 'Escape') props.onClose(); }}>
    <Pressable class="sheet-backdrop" accessibilityLabel="Dismiss" onPress={props.onClose} />
    @if (p) {
      <KeyboardAwareScrollView class="sheet" style={{ flexGrow: 0 }} bottomOffset={96}>
        <View class="tile hero-tile"><Photo art={p.art} /></View>
        <View class="p-head">
          <View>
            <Text class="p-name">{p.name}</Text>
            <Text class="muted">{p.maker + ' · ' + p.rating + ' rating'}</Text>
          </View>
          <View class="p-price-col">
            <Text class="p-price">{money(p.price)}</Text>
            @if (p.was) {
              <Text class="was">{'was ' + money(p.was)}</Text>
            }
            @if (canShare) {
              <Pressable accessibilityRole="button" class="share-link" accessibilityLabel="Share" onPress={() => share(p)}><Text>Share</Text></Pressable>
            }
          </View>
        </View>
        <View class="opts">
          <View class="opt">
            <View class="opt-label">Color</View>
            <Picker selectedValue={variant} accessibilityLabel="Color" onValueChange={setVariant}>
              @for (const v of VARIANTS; key v) {
                <Picker.Item value={v} label={v as string} />
              }
            </Picker>
          </View>
          <View class="opt">
            <View class="opt-label">Quantity</View>
            <View class="stepper">
              <Pressable accessibilityRole="button" class={qty > 1 ? 'step-btn' : 'step-btn off'} accessibilityLabel="One fewer" onPress={() => setQty(Math.max(1, qty - 1))}>
                <IconMinus size={18} />
              </Pressable>
              <Text class="qty-value">{qty}</Text>
              <Pressable accessibilityRole="button" class={qty < 9 ? 'step-btn' : 'step-btn off'} accessibilityLabel="One more" onPress={() => setQty(Math.min(9, qty + 1))}>
                <IconPlus size={18} />
              </Pressable>
            </View>
          </View>
          <View class="opt">
            <View class="opt-label"><IconGift size={18} /><Text>Gift wrap · $4</Text></View>
            <Switch value={gift} accessibilityLabel="Gift wrap" onValueChange={setGift} />
          </View>
          <View class="opt">
            <View class="opt-label">Deliver on</View>
            <TextInput class="opt-date" value={date} accessibilityLabel="Delivery date" onChangeText={setDate} />
          </View>
        </View>
        <View class="actions">
          <Pressable accessibilityRole="button" class="btn" onPress={props.onClose}><Text>Cancel</Text></Pressable>
          <Pressable accessibilityRole="button" class="btn btn-primary" onPress={() => { addToBag(p, variant, qty, gift); props.onClose(); }}>
            <Text>{'Add to bag · ' + money(total)}</Text>
          </Pressable>
        </View>
      </KeyboardAwareScrollView>
    }
  </Modal>
}

export function BagSheet(props) @{
  const bag = bag$.get();
  const paying = checkout$.get() === 'paying';
  const declined = checkout$.get() === 'declined';
  const subtotal = bagTotal(bag);
  const delivery = subtotal >= 50 || subtotal === 0 ? 0 : 6;

  <Modal transparent visible={props.open} accessibilityLabel="Bag" onRequestClose={props.onClose} onKeyDown={(e) => { if (e.key === 'Escape') props.onClose(); }}>
    <Pressable class="sheet-backdrop" accessibilityLabel="Dismiss" onPress={props.onClose} />
    <View class="sheet">
      <View class="section-head">
        <Text class="bag-title">Bag</Text>
        <Pressable class="link" onPress={props.onClose}>Close</Pressable>
      </View>
      @if (bag.length === 0) {
        <View class="empty">
          <View class="empty-icon"><IconBag /></View>
          <Text class="empty-title">Your bag is empty</Text>
          <Text class="empty-body">Things you add show up here, ready to check out.</Text>
          <Pressable accessibilityRole="button" class="btn btn-sm" onPress={() => props.onBrowse()}><Text>Browse products</Text></Pressable>
        </View>
      } @else {
        <>
          <View>
            @for (const i of bag; key i.key) {
              <BagLine item={i} paying={paying} />
            }
          </View>
          <View class="sums">
            <View class="sum"><Text>Subtotal</Text><Text>{money(subtotal)}</Text></View>
            <View class="sum"><Text>Delivery</Text><Text>{delivery === 0 ? 'Free' : money(delivery)}</Text></View>
            <View class="sum sum-total"><Text>Total</Text><Text>{money(subtotal + delivery)}</Text></View>
          </View>
          @if (declined) {
            <View class="notice" accessibilityRole="alert">
              <IconAlert class="icon notice-icon" />
              <Text class="notice-text">{'Your card was declined for ' + money(subtotal + delivery) + '. It covers up to ' + money(CARD_LIMIT) + '; remove an item and try again. Your bag is saved.'}</Text>
            </View>
          }
          <Pressable accessibilityRole="button" class="btn btn-primary btn-block" accessibilityState={{ disabled: paying }} onPress={() => { if (!paying) checkOut(subtotal + delivery, props.onPlaced); }}>
            @if (paying) {
              <>
                <ActivityIndicator class="pay-spinner" accessibilityLabel="Paying"></ActivityIndicator>
                <Text>Paying…</Text>
              </>
            } @else {
              <Text>{'Check out · ' + money(subtotal + delivery)}</Text>
            }
          </Pressable>
        </>
      }
    </View>
  </Modal>
}

function BagLine(props) @{
  const { item: i, paying } = props;
  <View class="line">
    <View class="tile" style={{ width: '56px', height: '56px' }}><Image class="photo" source={PHOTOS[i.product.art]} alt="" /></View>
    <View class="line-body">
      <Text class="line-name">{i.product.name}</Text>
      <Text class="muted">{i.variant + ' · ' + i.qty + ' × ' + money(i.product.price) + (i.gift ? ' · gift wrap' : '')}</Text>
    </View>
    <Pressable accessibilityRole="button" class="remove" accessibilityLabel={'Remove ' + i.product.name} accessibilityState={{ disabled: paying }} onPress={() => { if (!paying) removeFromBag(i.key); }}>
      <svg class="icon" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6.5 6.5l11 11" />
        <path d="M17.5 6.5l-11 11" />
      </svg>
    </Pressable>
  </View>
}
