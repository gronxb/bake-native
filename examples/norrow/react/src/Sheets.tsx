import { Picker } from '@bake-native/react/ui';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAwareScrollView,
  Image,
  Modal,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
  NativeModuleRegistry,
} from '@bake-native/react';
import { VARIANTS, money } from '../../src/data.js';
import {
  bagTotal,
  addToBag,
  removeFromBag,
  checkOut,
  bag$,
  checkout$,
  useSig,
  CARD_LIMIT,
  type Product,
} from './store';
import { Photo } from './Photo';
import { PHOTOS } from './photos.js';
import { IconBag, IconGift, IconAlert, IconMinus, IconPlus } from './Icons';

// Product and bag sheets share the same modal presentation.

// Share: Norrow's own native module, the Octane app's spec (native/norrow-share, a copy). The
// Octane app ships its implementation in Norrow.xcframework (`bake package`); this app has none,
// so it shares where a host registers one, and every other host (the Brownfield app, the web)
// hides the action.
function share(p: Product) {
  const norrowShare = NativeModuleRegistry.get<{ share(text: string, url: string): Promise<void> }>('NorrowShare');
  if (!norrowShare) return;
  norrowShare.share(p.name + ' · ' + money(p.price), 'https://norrow.example/p/' + p.id).catch(() => {});
}

export function ProductSheet({
  open,
  product: p,
  onClose,
}: {
  open: boolean;
  product: Product | null;
  onClose: () => void;
}) {
  const [variant, setVariant] = useState<string>(VARIANTS[0]);
  const [qty, setQty] = useState(1);
  const [gift, setGift] = useState(false);
  const [date, setDate] = useState('2026-11-28');

  // A newly opened product starts from the defaults.
  useEffect(() => {
    if (!open) return;
    setVariant(VARIANTS[0]);
    setQty(1);
    setGift(false);
  }, [open, p?.id]);

  const total = p ? p.price * qty + (gift ? 4 : 0) : 0;
  // Whether the host shares: false on the first screen (the bake cannot know what the host
  // installed), looked up after the first render.
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(NativeModuleRegistry.get('NorrowShare') !== null), []);

  return (
    <Modal
      transparent
      visible={open && !!p}
      accessibilityLabel="Product"
      onRequestClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <Pressable className="sheet-backdrop" accessibilityLabel="Dismiss" onPress={onClose} />
      {p && (
        <KeyboardAwareScrollView className="sheet" style={{ flexGrow: 0 }} bottomOffset={96}>
          <View className="tile hero-tile">
            <Photo art={p.art} />
          </View>
          <View className="p-head">
            <View>
              <Text className="p-name">{p.name}</Text>
              <Text className="muted">{p.maker + ' · ' + p.rating + ' rating'}</Text>
            </View>
            <View className="p-price-col">
              <Text className="p-price">{money(p.price)}</Text>
              {p.was ? <Text className="was">{'was ' + money(p.was)}</Text> : null}
              {canShare && (
                <Pressable
                  accessibilityRole="button"
                  className="share-link"
                  accessibilityLabel="Share"
                  onPress={() => share(p)}
                >
                  <Text style={{ fontSize: 14 }}>Share</Text>
                </Pressable>
              )}
            </View>
          </View>
          <View className="opts">
            <View className="opt">
              <View className="opt-label">Color</View>
              <Picker selectedValue={variant} accessibilityLabel="Color" onValueChange={setVariant}>
                {VARIANTS.map((v: string) => (
                  <Picker.Item key={v} value={v} label={v} />
                ))}
              </Picker>
            </View>
            <View className="opt">
              <View className="opt-label">Quantity</View>
              <View className="stepper">
                <Pressable
                  accessibilityRole="button"
                  className={qty > 1 ? 'step-btn' : 'step-btn off'}
                  accessibilityLabel="One fewer"
                  onPress={() => setQty(Math.max(1, qty - 1))}
                >
                  <IconMinus size={18} />
                </Pressable>
                <Text className="qty-value">{qty}</Text>
                <Pressable
                  accessibilityRole="button"
                  className={qty < 9 ? 'step-btn' : 'step-btn off'}
                  accessibilityLabel="One more"
                  onPress={() => setQty(Math.min(9, qty + 1))}
                >
                  <IconPlus size={18} />
                </Pressable>
              </View>
            </View>
            <View className="opt">
              <View className="opt-label">
                <IconGift size={18} />
                <Text style={{ fontSize: 14 }}>Gift wrap · $4</Text>
              </View>
              <Switch value={gift} accessibilityLabel="Gift wrap" onValueChange={setGift} />
            </View>
            <View className="opt">
              <View className="opt-label">Deliver on</View>
              <TextInput className="opt-date" value={date} accessibilityLabel="Delivery date" onChangeText={setDate} />
            </View>
          </View>
          <View className="actions">
            <Pressable accessibilityRole="button" className="btn" onPress={onClose}>
              <Text style={{ fontSize: 14 }}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              className="btn btn-primary"
              onPress={() => {
                addToBag(p, variant, qty, gift);
                onClose();
              }}
            >
              <Text style={{ fontSize: 14 }}>{'Add to bag · ' + money(total)}</Text>
            </Pressable>
          </View>
        </KeyboardAwareScrollView>
      )}
    </Modal>
  );
}

export function BagSheet({
  open,
  onClose,
  onBrowse,
  onPlaced,
}: {
  open: boolean;
  onClose: () => void;
  onBrowse: () => void;
  onPlaced: () => void;
}) {
  const bag = useSig(bag$);
  const checkout = useSig(checkout$);
  const paying = checkout === 'paying';
  const declined = checkout === 'declined';
  const subtotal = bagTotal(bag);
  const delivery = subtotal >= 50 || subtotal === 0 ? 0 : 6;

  return (
    <Modal
      transparent
      visible={open}
      accessibilityLabel="Bag"
      onRequestClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <Pressable className="sheet-backdrop" accessibilityLabel="Dismiss" onPress={onClose} />
      <View className="sheet">
        <View className="section-head">
          <Text className="bag-title">Bag</Text>
          <Pressable className="link" onPress={onClose}>
            Close
          </Pressable>
        </View>
        {bag.length === 0 ? (
          <View className="empty">
            <View className="empty-icon">
              <IconBag />
            </View>
            <Text className="empty-title">Your bag is empty</Text>
            <Text className="empty-body">Things you add show up here, ready to check out.</Text>
            <Pressable accessibilityRole="button" className="btn btn-sm" onPress={onBrowse}>
              <Text style={{ fontSize: 14 }}>Browse products</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View>
              {bag.map((i) => (
                <View className="line" key={i.key}>
                  <View className="tile" style={{ width: 56, height: 56 }}>
                    <Image className="photo" source={PHOTOS[i.product.art as keyof typeof PHOTOS]} alt="" />
                  </View>
                  <View className="line-body">
                    <Text className="line-name">{i.product.name}</Text>
                    <Text className="muted">
                      {i.variant + ' · ' + i.qty + ' × ' + money(i.product.price) + (i.gift ? ' · gift wrap' : '')}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    className="remove"
                    accessibilityLabel={'Remove ' + i.product.name}
                    accessibilityState={{ disabled: paying }}
                    onPress={() => {
                      if (!paying) removeFromBag(i.key);
                    }}
                  >
                    <svg
                      className="icon"
                      width={18}
                      height={18}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M6.5 6.5l11 11" />
                      <path d="M17.5 6.5l-11 11" />
                    </svg>
                  </Pressable>
                </View>
              ))}
            </View>
            <View className="sums">
              <View className="sum">
                <Text style={{ fontSize: 14 }}>Subtotal</Text>
                <Text style={{ fontSize: 14 }}>{money(subtotal)}</Text>
              </View>
              <View className="sum">
                <Text style={{ fontSize: 14 }}>Delivery</Text>
                <Text style={{ fontSize: 14 }}>{delivery === 0 ? 'Free' : money(delivery)}</Text>
              </View>
              <View className="sum sum-total">
                <Text style={{ fontSize: 14 }}>Total</Text>
                <Text style={{ fontSize: 14 }}>{money(subtotal + delivery)}</Text>
              </View>
            </View>
            {declined && (
              <View className="notice" accessibilityRole="alert">
                <IconAlert className="icon notice-icon" />
                <Text className="notice-text">
                  {'Your card was declined for ' +
                    money(subtotal + delivery) +
                    '. It covers up to ' +
                    money(CARD_LIMIT) +
                    '; remove an item and try again. Your bag is saved.'}
                </Text>
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              className="btn btn-primary btn-block"
              accessibilityState={{ disabled: paying }}
              onPress={() => {
                if (!paying) checkOut(subtotal + delivery, onPlaced);
              }}
            >
              {paying ? (
                <>
                  <ActivityIndicator className="pay-spinner" accessibilityLabel="Paying"></ActivityIndicator>
                  <Text style={{ fontSize: 14 }}>Paying…</Text>
                </>
              ) : (
                <Text style={{ fontSize: 14 }}>{'Check out · ' + money(subtotal + delivery)}</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </Modal>
  );
}
