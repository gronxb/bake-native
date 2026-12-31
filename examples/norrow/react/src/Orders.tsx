import { Image, Pressable, Text, View } from '@bake-native/react';
import { PAST_ORDERS, POPULAR, money } from '../../src/data.js';
import {
  track$,
  orderId$,
  eta$,
  away$,
  courierX$,
  courierY$,
  lastSeen$,
  STEPS,
  ROUTE,
  ROUTE_POINTS,
  trackOrder,
  relocate,
  stopTracking,
  useSig,
  type Product,
  type Signal,
} from './store';
import { PHOTOS } from './photos.js';
import { Sk } from './Skeleton';
import { IconSignal, IconTruck } from './Icons';

// The React version of ../src/Orders.tsrx: live delivery tracking. Once tracking starts, a tick
// each second writes the ETA, the distance, the courier's position on the map (the circle's
// cx / cy) and the steps' classes. Each value is read by the smallest component that shows it
// (Step, CourierMap, Eta), so a tick renders those and not the screen.

const STEP_LABELS = ['Ordered', 'Packed', 'On the way', 'Delivered'];
const HOME = ROUTE[ROUTE.length - 1];
const SHOP = ROUTE[0];

function Step({ cls$, label }: { cls$: Signal<string>; label: string }) {
  return (
    <View className={useSig(cls$)}>
      <View className="step-dot"></View>
      <Text className="step-label">{label}</Text>
    </View>
  );
}

function OrderId() {
  return <>{'Order #' + useSig(orderId$)}</>;
}

// The map is 640 wide with the route in the middle 320 and is cropped, never stretched
// (preserveAspectRatio slice): a phone shows the route, a wider column shows more streets around it.
// Two layers, each its own <svg> with its own color: a CSS color set on an element inside an
// <svg> is not applied on iOS (the shapes take the <svg>'s color), so the streets and the route
// are separate drawings stacked in one box.
function CourierMap() {
  const cx = useSig(courierX$);
  const cy = useSig(courierY$);
  return (
    <View className="map" accessibilityLabel="Courier on the map">
      <svg
        className="map-layer streets"
        width="640"
        height="160"
        viewBox="0 0 640 160"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        aria-hidden="true"
      >
        <g stroke="currentColor" strokeWidth="10" strokeLinecap="round">
          <path d="M0 96h640" />
          <path d="M0 56h640" />
          <path d="M0 32h640" />
          <path d="M0 128h640" />
          <path d="M80 0v160" />
          <path d="M200 0v160" />
          <path d="M280 0v160" />
          <path d="M376 0v160" />
          <path d="M440 0v160" />
          <path d="M520 0v160" />
          <path d="M600 0v160" />
        </g>
      </svg>
      <svg
        className="map-layer route"
        width="640"
        height="160"
        viewBox="0 0 640 160"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        aria-hidden="true"
      >
        <g transform="translate(160 0)">
          <polyline
            points={ROUTE_POINTS}
            stroke="currentColor"
            strokeWidth="4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <rect x={SHOP[0] - 7} y={SHOP[1] - 7} width="14" height="14" rx="3" fill="currentColor" />
          <circle cx={HOME[0]} cy={HOME[1]} r="8" stroke="currentColor" strokeWidth="3" fill="none" />
          <circle cx={cx} cy={cy} r="7" fill="currentColor" />
        </g>
      </svg>
    </View>
  );
}

/** The live ETA card and, while the signal is lost, its notice. */
function Eta({ lost }: { lost: boolean }) {
  const eta = useSig(eta$);
  const away = useSig(away$);
  const lastSeen = useSig(lastSeen$);
  return (
    <>
      <View className="eta" accessibilityLabel="Arriving in">
        <Text className="eta-label eta-live">
          <Text className="live-dot pulse"></Text>
          <View>
            <OrderId />
            {' · arriving in'}
          </View>
        </Text>
        <Text className="metric metric-hero">
          <Text className="metric-num">{eta}</Text>
          <Text className="metric-unit">min</Text>
        </Text>
        <Text className="eta-sub">{away}</Text>
      </View>
      {lost && (
        <View className="notice" accessibilityRole="alert">
          <IconSignal className="icon notice-icon" />
          <Text className="notice-text lost-text">
            <Text className="lost-title">Lost the courier's signal</Text>
            <Text>{lastSeen}</Text>
          </Text>
          <Pressable accessibilityRole="button" className="btn btn-sm" onPress={relocate}>
            <Text style={{ fontSize: 14 }}>Refresh location</Text>
          </Pressable>
        </View>
      )}
    </>
  );
}

function Tracking({ track }: { track: string }) {
  switch (track) {
    case 'locating':
      return (
        <>
          <Sk h={148} r={16} />
          <Sk h={160} r={12} />
          <Text className="muted" aria-live="polite">
            Finding your courier…
          </Text>
        </>
      );
    case 'delivered':
      return (
        <View className="eta" accessibilityLabel="Delivered">
          <View className="eta-label">
            <OrderId />
          </View>
          <Text className="metric metric-hero">
            <Text className="metric-num">Delivered</Text>
          </Text>
          <Text className="eta-sub">Left at your door. Enjoy it.</Text>
        </View>
      );
    case 'idle':
      return (
        <View className="card" accessibilityLabel="Active order">
          <View className="order-head">
            <View>
              <View className="order-title">
                <OrderId />
              </View>
              <Text className="muted">3 items · $214 · Arriving today</Text>
            </View>
            <IconTruck />
          </View>
          <CourierMap />
          <Pressable accessibilityRole="button" className="btn btn-primary btn-block" onPress={() => trackOrder()}>
            <Text style={{ fontSize: 14 }}>Track live</Text>
          </Pressable>
        </View>
      );
    default:
      return (
        <>
          <Eta lost={track === 'lost'} />
          <CourierMap />
        </>
      );
  }
}

export function Orders({ onOpen, onShop }: { onOpen: (p: Product) => void; onShop: () => void }) {
  const track = useSig(track$);

  return (
    <>
      <Tracking track={track} />

      {track !== 'locating' && (
        <View className="card" accessibilityLabel="Delivery steps">
          <View className="steps">
            {STEPS.map((s, i) => (
              <Step key={i} cls$={s} label={STEP_LABELS[i]} />
            ))}
          </View>
          {(track === 'live' || track === 'lost') && (
            <Pressable accessibilityRole="button" className="btn" onPress={stopTracking}>
              <Text style={{ fontSize: 14 }}>Stop tracking</Text>
            </Pressable>
          )}
          {track === 'delivered' && (
            <Pressable accessibilityRole="button" className="btn" onPress={onShop}>
              <Text style={{ fontSize: 14 }}>Back to the shop</Text>
            </Pressable>
          )}
        </View>
      )}

      <View className="section" accessibilityLabel="Past orders">
        <Text accessibilityRole="heading" className="section-title">
          Past orders
        </Text>
        <View>
          {PAST_ORDERS.map(
            (o: { id: string; when: string; items: number; total: number; art: keyof typeof PHOTOS }) => (
              <View className="past" key={o.id}>
                <View className="tile" style={{ width: 56, height: 56 }}>
                  <Image className="photo" source={PHOTOS[o.art]} alt="" />
                </View>
                <View className="past-body">
                  <Text className="past-title">{'#' + o.id + ' · ' + money(o.total)}</Text>
                  <Text className="muted">{o.when + ' · ' + o.items + (o.items === 1 ? ' item' : ' items')}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  className="btn btn-sm"
                  onPress={() => onOpen(POPULAR.find((p: Product) => p.art === o.art) ?? POPULAR[0])}
                >
                  <Text style={{ fontSize: 14 }}>View item</Text>
                </Pressable>
              </View>
            ),
          )}
        </View>
      </View>
    </>
  );
}
