import { Image, Pressable, Text, View } from '@bake-native/octane';
import { PAST_ORDERS, POPULAR, money } from './data.js';
import { track$, orderId$, eta$, away$, courierX$, courierY$, lastSeen$, STEPS, ROUTE, ROUTE_POINTS, trackOrder, relocate, stopTracking } from './store.tsrx';
import { PHOTOS } from './photos.js';
import { Sk } from './Skeleton.tsrx';
import { IconSignal, IconTruck } from './Icons.tsrx';

// Orders: live delivery tracking. Once tracking starts, a tick each second writes the ETA, the
// distance, the courier's position on the map (the circle's cx / cy) and the steps' classes:
// signal handles bound to those nodes, so the host updates them and no component renders.

const STEP_LABELS = ['Ordered', 'Packed', 'On the way', 'Delivered'];
const HOME = ROUTE[ROUTE.length - 1];
const SHOP = ROUTE[0];

function Step(props) @{
  <View class={props.class$}>
    <View class="step-dot"></View>
    <Text class="step-label">{props.label}</Text>
  </View>
}

// The map is 640 wide with the route in the middle 320 and is cropped, never stretched
// (preserveAspectRatio slice): a phone shows the route, a wider column shows more streets around it.
// Two layers, each its own <svg> with its own color: a CSS color set on an element inside an
// <svg> is not applied on iOS (the shapes take the <svg>'s color), so the streets and the route
// are separate drawings stacked in one box.
function CourierMap() @{
  <View class="map" accessibilityLabel="Courier on the map">
    <svg class="map-layer streets" width="640" height="160" viewBox="0 0 640 160" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
      <g stroke="currentColor" stroke-width="10" stroke-linecap="round">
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
    <svg class="map-layer route" width="640" height="160" viewBox="0 0 640 160" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
      <g transform="translate(160 0)">
      <polyline points={ROUTE_POINTS} stroke="currentColor" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" />
      <rect x={SHOP[0] - 7} y={SHOP[1] - 7} width="14" height="14" rx="3" fill="currentColor" />
      <circle cx={HOME[0]} cy={HOME[1]} r="8" stroke="currentColor" stroke-width="3" fill="none" />
      <circle cx={courierX$} cy={courierY$} r="7" fill="currentColor" />
      </g>
    </svg>
  </View>
}

export function Orders(props) @{
  const track = track$.get();

  <>
    @switch (track) {
      @case 'locating': {
        <>
          <Sk h={148} r="16px" />
          <Sk h={160} r="12px" />
          <Text class="muted" aria-live="polite">Finding your courier…</Text>
        </>
      }
      @case 'delivered': {
        <View class="eta" accessibilityLabel="Delivered">
          <Text class="eta-label">{'Order #'}{orderId$}</Text>
          <Text class="metric metric-hero"><Text class="metric-num">Delivered</Text></Text>
          <Text class="eta-sub">Left at your door. Enjoy it.</Text>
        </View>
      }
      @case 'idle': {
        <View class="card" accessibilityLabel="Active order">
          <View class="order-head">
            <View>
              <Text class="order-title">{'Order #'}{orderId$}</Text>
              <Text class="muted">3 items · $214 · Arriving today</Text>
            </View>
            <IconTruck />
          </View>
          <CourierMap />
          <Pressable accessibilityRole="button" class="btn btn-primary btn-block" onPress={() => trackOrder()}><Text>Track live</Text></Pressable>
        </View>
      }
      @default: {
        <>
          <View class="eta" accessibilityLabel="Arriving in">
            <Text class="eta-label eta-live"><Text class="live-dot pulse"></Text><Text>{'Order #'}{orderId$}{' · arriving in'}</Text></Text>
            <Text class="metric metric-hero">
              <Text class="metric-num">{eta$}</Text>
              <Text class="metric-unit">min</Text>
            </Text>
            <Text class="eta-sub">{away$}</Text>
          </View>
          @if (track === 'lost') {
            <View class="notice" accessibilityRole="alert">
              <IconSignal class="icon notice-icon" />
              <Text class="notice-text lost-text">
                <Text class="lost-title">Lost the courier's signal</Text>
                <Text>{lastSeen$}</Text>
              </Text>
              <Pressable accessibilityRole="button" class="btn btn-sm" onPress={relocate}><Text>Refresh location</Text></Pressable>
            </View>
          }
          <CourierMap />
        </>
      }
    }

    @if (track !== 'locating') {
      <View class="card" accessibilityLabel="Delivery steps">
        <View class="steps">
          <Step class$={STEPS[0]} label={STEP_LABELS[0]} />
          <Step class$={STEPS[1]} label={STEP_LABELS[1]} />
          <Step class$={STEPS[2]} label={STEP_LABELS[2]} />
          <Step class$={STEPS[3]} label={STEP_LABELS[3]} />
        </View>
        @if (track === 'live' || track === 'lost') {
          <Pressable accessibilityRole="button" class="btn" onPress={stopTracking}><Text>Stop tracking</Text></Pressable>
        }
        @if (track === 'delivered') {
          <Pressable accessibilityRole="button" class="btn" onPress={() => props.onShop()}><Text>Back to the shop</Text></Pressable>
        }
      </View>
    }

    <View class="section" accessibilityLabel="Past orders">
      <Text accessibilityRole="heading" class="section-title">Past orders</Text>
      <View>
        @for (const o of PAST_ORDERS; key o.id) {
          <PastOrder order={o} onOpen={props.onOpen} />
        }
      </View>
    </View>
  </>
}

function PastOrder(props) @{
  const o = props.order;
  <View class="past">
    <View class="tile" style={{ width: '56px', height: '56px' }}><Image class="photo" source={PHOTOS[o.art]} alt="" /></View>
    <View class="past-body">
      <Text class="past-title">{'#' + o.id + ' · ' + money(o.total)}</Text>
      <Text class="muted">{o.when + ' · ' + o.items + (o.items === 1 ? ' item' : ' items')}</Text>
    </View>
    <Pressable accessibilityRole="button" class="btn btn-sm" onPress={() => props.onOpen(POPULAR.find((p) => p.art === o.art) ?? POPULAR[0])}><Text>View item</Text></Pressable>
  </View>
}
